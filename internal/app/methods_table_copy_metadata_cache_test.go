package app

import (
	"slices"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

type cacheInvalidationCopyDB struct {
	fakeCopyTableDB
	tablesByDB map[string][]string
	getCalls   int
}

func (f *cacheInvalidationCopyDB) GetTables(dbName string) ([]string, error) {
	f.getCalls++
	return append([]string(nil), f.tablesByDB[dbName]...), nil
}

func (f *cacheInvalidationCopyDB) Exec(query string) (int64, error) {
	if _, err := f.fakeCopyTableDB.Exec(query); err != nil {
		return 0, err
	}
	trimmed := strings.TrimSpace(query)
	if strings.HasPrefix(strings.ToUpper(trimmed), "CREATE TABLE ") {
		if targetDB, targetTable := extractCreatedCopyTarget(trimmed); targetTable != "" {
			if targetDB == "" {
				for dbKey := range f.tablesByDB {
					targetDB = dbKey
					break
				}
			}
			if !slices.Contains(f.tablesByDB[targetDB], targetTable) {
				f.tablesByDB[targetDB] = append(f.tablesByDB[targetDB], targetTable)
			}
		}
	}
	return 0, nil
}

func extractCreatedCopyTarget(sql string) (string, string) {
	rest := strings.TrimSpace(sql[len("CREATE TABLE "):])
	token := strings.Fields(rest)[0]
	token = strings.TrimRight(token, "(")
	clean := func(part string) string {
		return strings.Trim(strings.TrimSpace(part), "`\"")
	}
	if left, right, ok := strings.Cut(token, "."); ok {
		return clean(left), clean(right)
	}
	return "", clean(token)
}

func extractTableNamesFromQueryResult(t *testing.T, res connection.QueryResult) []string {
	t.Helper()
	if !res.Success {
		t.Fatalf("DBGetTables failed: %s", res.Message)
	}
	rows, ok := res.Data.([]map[string]string)
	if !ok {
		t.Fatalf("DBGetTables Data type = %T, want []map[string]string", res.Data)
	}
	names := make([]string, 0, len(rows))
	for _, row := range rows {
		names = append(names, row["Table"])
	}
	return names
}

func TestCopyTableInvalidatesCachedTables(t *testing.T) {
	tests := []struct {
		name         string
		dbType       string
		dbName       string
		schemaName   string
		sourceTable  string
		wantNewTable string
	}{
		{
			name:         "mysql",
			dbType:       "mysql",
			dbName:       "business_travel",
			schemaName:   "",
			sourceTable:  "app_information",
			wantNewTable: "app_information_copy1",
		},
		{
			name:         "postgres",
			dbType:       "postgres",
			dbName:       "business_travel",
			schemaName:   "public",
			sourceTable:  "app_information",
			wantNewTable: "app_information_copy1",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			fakeDB := &cacheInvalidationCopyDB{
				fakeCopyTableDB: fakeCopyTableDB{
					columns: []connection.ColumnDefinition{{Name: "id", Type: "int"}},
				},
				tablesByDB: map[string][]string{
					tc.dbName: {tc.sourceTable},
				},
			}
			app := installCopyTableTestDatabase(t, fakeDB)
			cfg := connection.ConnectionConfig{
				Type:     tc.dbType,
				Host:     "127.0.0.1",
				Port:     3306,
				User:     "root",
				Database: tc.dbName,
			}

			// Warm the 45s backend metadata cache with the initial table list.
			initial := extractTableNamesFromQueryResult(t, app.DBGetTables(cfg, tc.dbName))
			if !slices.Equal(initial, []string{tc.sourceTable}) {
				t.Fatalf("initial DBGetTables = %v, want [%s]", initial, tc.sourceTable)
			}

			// CopyTable creates <source>_copy1 directly via dbInst.Exec.
			copyRes := app.CopyTable(cfg, tc.dbName, tc.schemaName, tc.sourceTable)
			if !copyRes.Success {
				t.Fatalf("CopyTable failed: %s", copyRes.Message)
			}
			if got, _ := copyRes.Data.(string); got != tc.wantNewTable {
				t.Fatalf("CopyTable target = %q, want %q", got, tc.wantNewTable)
			}

			// For postgres, simulate schema-qualified table listing after creation.
			if tc.dbType == "postgres" {
				fakeDB.tablesByDB[tc.dbName] = []string{tc.sourceTable, tc.wantNewTable}
			}

			// Immediate DBGetTables must see the copied table instead of the 45s cache.
			refreshed := extractTableNamesFromQueryResult(t, app.DBGetTables(cfg, tc.dbName))
			if !slices.Contains(refreshed, tc.wantNewTable) {
				t.Fatalf("DBGetTables after CopyTable = %v, missing %q (stale metadataCache)", refreshed, tc.wantNewTable)
			}
		})
	}
}

func TestCopyDatabaseInvalidatesTargetDatabaseMetadataCache(t *testing.T) {
	fakeDB := &cacheInvalidationCopyDB{
		tablesByDB: map[string][]string{
			"business_travel":       {"app_information"},
			"business_travel_copy1": {},
		},
	}
	app := installCopyTableTestDatabase(t, fakeDB)
	cfg := connection.ConnectionConfig{
		Type: "mysql",
		Host: "127.0.0.1",
		Port: 3306,
		User: "root",
	}

	// Warm stale empty cache for target database before CopyDatabase.
	before := extractTableNamesFromQueryResult(t, app.DBGetTables(cfg, "business_travel_copy1"))
	if len(before) != 0 {
		t.Fatalf("before CopyDatabase = %v, want empty", before)
	}

	copyRes := app.CopyDatabase(cfg, "business_travel")
	if !copyRes.Success {
		t.Fatalf("CopyDatabase failed: %s", copyRes.Message)
	}

	after := extractTableNamesFromQueryResult(t, app.DBGetTables(cfg, "business_travel_copy1"))
	if !slices.Contains(after, "app_information") {
		t.Fatalf("DBGetTables after CopyDatabase = %v, missing copied table (stale metadataCache)", after)
	}
}

func TestDBGetTablesForceRefreshBypassesStaleMetadataCache(t *testing.T) {
	fakeDB := &cacheInvalidationCopyDB{
		tablesByDB: map[string][]string{
			"business_travel": {"app_information"},
		},
	}
	app := installCopyTableTestDatabase(t, fakeDB)
	cfg := connection.ConnectionConfig{
		Type:     "mysql",
		Host:     "127.0.0.1",
		Port:     3306,
		User:     "root",
		Database: "business_travel",
	}

	// Warm the 45s cache.
	initial := extractTableNamesFromQueryResult(t, app.DBGetTables(cfg, "business_travel"))
	if !slices.Equal(initial, []string{"app_information"}) {
		t.Fatalf("initial DBGetTables = %v, want [app_information]", initial)
	}

	// Simulate an out-of-band table creation (no GoNavi DDL invalidation hook).
	fakeDB.tablesByDB["business_travel"] = []string{"app_information", "app_information_copy1"}

	// Normal read still hits cache within TTL.
	cached := extractTableNamesFromQueryResult(t, app.DBGetTables(cfg, "business_travel"))
	if !slices.Equal(cached, []string{"app_information"}) {
		t.Fatalf("cached DBGetTables = %v, want [app_information]", cached)
	}

	// Explicit ForceRefresh bypasses stale cache and updates cache with the fresh list.
	forceCfg := cfg
	forceCfg.MetadataScope = &connection.MetadataDiscoveryScope{ForceRefresh: true}
	forced := extractTableNamesFromQueryResult(t, app.DBGetTables(forceCfg, "business_travel"))
	if !slices.Equal(forced, []string{"app_information", "app_information_copy1"}) {
		t.Fatalf("forced DBGetTables = %v, want [app_information app_information_copy1]", forced)
	}

	// Subsequent normal read sees the refreshed cache without hitting the DB again.
	callsBefore := fakeDB.getCalls
	afterNormal := extractTableNamesFromQueryResult(t, app.DBGetTables(cfg, "business_travel"))
	if !slices.Equal(afterNormal, []string{"app_information", "app_information_copy1"}) {
		t.Fatalf("subsequent DBGetTables = %v, want refreshed list", afterNormal)
	}
	if fakeDB.getCalls != callsBefore {
		t.Fatalf("subsequent normal DBGetTables hit DB (%d -> %d), want refreshed cache hit", callsBefore, fakeDB.getCalls)
	}
}

func TestInvalidateMetadataPreventsInFlightStaleBackfill(t *testing.T) {
	app := NewApp()
	cfg := connection.ConnectionConfig{
		Type:     "mysql",
		Host:     "127.0.0.1",
		Port:     3306,
		User:     "root",
		Database: "business_travel",
	}
	runCfg := normalizeMetadataRunConfig(cfg, "business_travel")
	key := app.buildMetadataCacheKey(runCfg, "business_travel", metadataCacheKindTables)

	started := make(chan struct{})
	release := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, _ = app.metadataCacheFetch(key, func() (interface{}, error) {
			close(started)
			<-release
			return []string{"stale_table"}, nil
		})
	}()

	<-started
	app.invalidateMetadata(cfg, "business_travel")
	close(release)
	<-done

	if value, ok := app.metadataCacheGet(key); ok {
		t.Fatalf("stale in-flight fetch backfilled cache after invalidateMetadata: %v", value)
	}
}
