package app

import (
	"context"
	"errors"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/secretstore"
	"GoNavi-Wails/internal/syncjob"
)

type metadataCacheHitStubDB struct {
	cacheConcurrencyDB
	ping       func() error
	tables     []string
	columns    []connection.ColumnDefinition
	allColumns []connection.ColumnDefinitionWithTable
}

func (m *metadataCacheHitStubDB) Ping() error {
	if m.ping != nil {
		return m.ping()
	}
	return nil
}

func (m *metadataCacheHitStubDB) GetTables(string) ([]string, error) {
	return append([]string(nil), m.tables...), nil
}

func (m *metadataCacheHitStubDB) GetColumns(string, string) ([]connection.ColumnDefinition, error) {
	return append([]connection.ColumnDefinition(nil), m.columns...), nil
}

func (m *metadataCacheHitStubDB) GetAllColumns(string) ([]connection.ColumnDefinitionWithTable, error) {
	return append([]connection.ColumnDefinitionWithTable(nil), m.allColumns...), nil
}

func installMetadataHitStubDB(t *testing.T, connect func(connection.ConnectionConfig) error, ping func() error) {
	t.Helper()
	installDatabaseCacheConcurrencyTestHooks(t)
	newDatabaseFunc = func(string) (db.Database, error) {
		return &metadataCacheHitStubDB{
			cacheConcurrencyDB: cacheConcurrencyDB{connect: connect},
			ping:               ping,
			tables:             []string{"users"},
			columns:            []connection.ColumnDefinition{{Name: "id", Type: "bigint"}},
			allColumns:         []connection.ColumnDefinitionWithTable{{TableName: "users", Name: "id", Type: "bigint"}},
		}, nil
	}
}

func newSavedMetadataTestConnection(t *testing.T, cfg connection.ConnectionConfig) (*App, connection.SavedConnectionView) {
	t.Helper()
	application := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	application.configDir = t.TempDir()
	saved, err := application.SaveConnection(connection.SavedConnectionInput{
		ID:     cfg.ID,
		Name:   cfg.ID,
		Config: cfg,
	})
	if err != nil {
		t.Fatalf("SaveConnection(%s): %v", cfg.ID, err)
	}
	return application, saved
}

func metadataContextEndpoints(ctx context.Context) []struct {
	name string
	call func(*App, connection.ConnectionConfig) connection.QueryResult
} {
	return []struct {
		name string
		call func(*App, connection.ConnectionConfig) connection.QueryResult
	}{
		{"DBGetTablesContext", func(a *App, c connection.ConnectionConfig) connection.QueryResult {
			return a.DBGetTablesContext(ctx, c, "app")
		}},
		{"DBGetColumnsContext", func(a *App, c connection.ConnectionConfig) connection.QueryResult {
			return a.DBGetColumnsContext(ctx, c, "app", "users")
		}},
		{"DBGetAllColumnsContext", func(a *App, c connection.ConnectionConfig) connection.QueryResult {
			return a.DBGetAllColumnsContext(ctx, c, "app")
		}},
	}
}

func TestMetadataCacheHitSkipsPhysicalConnectInIsolatedSessions(t *testing.T) {
	cases := []struct {
		name string
		call func(*App, connection.ConnectionConfig, string) connection.QueryResult
	}{
		{"DBGetTablesWithCancel", func(a *App, c connection.ConnectionConfig, s string) connection.QueryResult {
			return a.DBGetTablesWithCancel(c, "app", "tables-"+s)
		}},
		{"DBGetColumnsWithCancel", func(a *App, c connection.ConnectionConfig, s string) connection.QueryResult {
			return a.DBGetColumnsWithCancel(c, "app", "users", "cols-"+s)
		}},
		{"DBGetAllColumnsWithCancel", func(a *App, c connection.ConnectionConfig, s string) connection.QueryResult {
			return a.DBGetAllColumnsWithCancel(c, "app", "allcols-"+s)
		}},
		{"DBGetTablesContext", func(a *App, c connection.ConnectionConfig, _ string) connection.QueryResult {
			return a.DBGetTablesContext(context.Background(), c, "app")
		}},
		{"DBGetColumnsContext", func(a *App, c connection.ConnectionConfig, _ string) connection.QueryResult {
			return a.DBGetColumnsContext(context.Background(), c, "app", "users")
		}},
		{"DBGetAllColumnsContext", func(a *App, c connection.ConnectionConfig, _ string) connection.QueryResult {
			return a.DBGetAllColumnsContext(context.Background(), c, "app")
		}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var connectCalls atomic.Int32
			installMetadataHitStubDB(t, func(connection.ConnectionConfig) error {
				connectCalls.Add(1)
				return nil
			}, nil)

			application := newDatabaseCacheConcurrencyTestApp()
			config := connection.ConnectionConfig{Type: "postgres", Host: "127.0.0.1", Port: 5432, User: "postgres", Database: "app"}
			if res := tc.call(application, config, "miss"); !res.Success || connectCalls.Load() != 1 {
				t.Fatalf("cold miss: success=%v msg=%q connectCalls=%d", res.Success, res.Message, connectCalls.Load())
			}
			if res := tc.call(application, config, "hit"); !res.Success || connectCalls.Load() != 1 {
				t.Fatalf("warm hit: success=%v msg=%q connectCalls=%d (want 1)", res.Success, res.Message, connectCalls.Load())
			}
		})
	}
}

func TestMetadataCacheMissConnectFailureReturnsErrorWithoutRetry(t *testing.T) {
	cases := []struct {
		name string
		call func(*App, connection.ConnectionConfig) connection.QueryResult
	}{
		{"DBGetTables", func(a *App, c connection.ConnectionConfig) connection.QueryResult { return a.DBGetTables(c, "app") }},
		{"DBGetColumns", func(a *App, c connection.ConnectionConfig) connection.QueryResult {
			return a.DBGetColumns(c, "app", "users")
		}},
		{"DBGetAllColumns", func(a *App, c connection.ConnectionConfig) connection.QueryResult { return a.DBGetAllColumns(c, "app") }},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var connectCalls atomic.Int32
			installMetadataHitStubDB(t, func(connection.ConnectionConfig) error {
				connectCalls.Add(1)
				return errors.New("broken pipe")
			}, nil)

			application := newDatabaseCacheConcurrencyTestApp()
			config := connection.ConnectionConfig{Type: "postgres", Host: "127.0.0.1", Port: 5432, User: "postgres", Database: "app"}
			res := tc.call(application, config)
			if res.Success || !strings.Contains(res.Message, "broken pipe") || connectCalls.Load() != 1 {
				t.Fatalf("connect failure: success=%v msg=%q connectCalls=%d", res.Success, res.Message, connectCalls.Load())
			}
		})
	}
}

func TestMetadataCacheRejectsDeletedSavedConnectionAndInvalidatesOnDDL(t *testing.T) {
	var connectCalls atomic.Int32
	installMetadataHitStubDB(t, func(connection.ConnectionConfig) error {
		connectCalls.Add(1)
		return nil
	}, nil)

	application, saved := newSavedMetadataTestConnection(t, connection.ConnectionConfig{
		ID: "saved-pg-meta", Type: "postgres", Host: "127.0.0.1", Port: 5432, User: "postgres", Password: "saved-pg-password", Database: "app",
	})
	endpoints := []struct {
		name string
		call func(connection.ConnectionConfig, string) connection.QueryResult
	}{
		{"DBGetTablesWithCancel", func(c connection.ConnectionConfig, s string) connection.QueryResult {
			return application.DBGetTablesWithCancel(c, "app", "del-tables-"+s)
		}},
		{"DBGetColumnsWithCancel", func(c connection.ConnectionConfig, s string) connection.QueryResult {
			return application.DBGetColumnsWithCancel(c, "app", "users", "del-cols-"+s)
		}},
		{"DBGetAllColumnsWithCancel", func(c connection.ConnectionConfig, s string) connection.QueryResult {
			return application.DBGetAllColumnsWithCancel(c, "app", "del-allcols-"+s)
		}},
	}

	if res := endpoints[0].call(saved.Config, "warm-ddl"); !res.Success {
		t.Fatalf("warm tables failed: %s", res.Message)
	}
	application.invalidateMetadata(saved.Config, "app")
	if res := endpoints[0].call(saved.Config, "after-ddl"); !res.Success || connectCalls.Load() != 2 {
		t.Fatalf("invalidateMetadata did not clear saved-connection cache: success=%v calls=%d", res.Success, connectCalls.Load())
	}

	for _, ep := range endpoints[1:] {
		if res := ep.call(saved.Config, "warm"); !res.Success {
			t.Fatalf("%s warm failed: %s", ep.name, res.Message)
		}
	}
	if err := application.DeleteConnection(saved.ID); err != nil {
		t.Fatalf("DeleteConnection: %v", err)
	}
	for _, ep := range endpoints {
		if res := ep.call(saved.Config, "after-delete"); res.Success {
			t.Fatalf("%s served cached metadata after DeleteConnection: %#v", ep.name, res.Data)
		}
	}
}

func TestMetadataCacheScopedDiscoveryRespectsSchemaFilterAcrossIDOnlyAndFullConfig(t *testing.T) {
	installDatabaseCacheConcurrencyTestHooks(t)
	inst := &fakeMetadataRetryDB{
		tables: []string{"public.users", "archive.logs"},
		allColumns: []connection.ColumnDefinitionWithTable{
			{TableName: "public.users", Name: "id", Type: "bigint"},
			{TableName: "archive.logs", Name: "id", Type: "bigint"},
		},
		queryRows: []map[string]interface{}{{
			"schemaname": "public", "tablename": "users",
			"table_schema": "public", "table_name": "users",
			"column_name": "id", "data_type": "bigint",
		}},
	}
	newDatabaseFunc = func(string) (db.Database, error) { return inst, nil }

	application, saved := newSavedMetadataTestConnection(t, connection.ConnectionConfig{
		ID: "saved-pg-scoped", Type: "postgres", Host: "127.0.0.1", Port: 5432, User: "postgres", Password: "scope-password", Database: "app",
	})
	publicScope := &connection.MetadataDiscoveryScope{
		Schemas: &connection.MetadataSchemaScope{Mode: "include", Names: []string{"public"}, CaseSensitive: true},
	}
	fullScoped := saved.Config
	fullScoped.MetadataScope = publicScope

	for _, cfg := range []connection.ConnectionConfig{{ID: saved.ID, MetadataScope: publicScope}, fullScoped} {
		tablesRes := application.DBGetTablesContext(context.Background(), cfg, "app")
		if rows, _ := tablesRes.Data.([]map[string]string); !tablesRes.Success || len(rows) != 1 || rows[0]["Table"] != "public.users" {
			t.Fatalf("scoped tables mismatch: success=%v rows=%#v", tablesRes.Success, rows)
		}
		colsRes := application.DBGetAllColumnsContext(context.Background(), cfg, "app")
		if cols, _ := colsRes.Data.([]connection.ColumnDefinitionWithTable); !colsRes.Success || len(cols) != 1 || cols[0].TableName != "public.users" {
			t.Fatalf("scoped all-columns mismatch: success=%v cols=%#v", colsRes.Success, cols)
		}
	}
	if inst.tableCalls != 0 || inst.allColumnCalls != 0 {
		t.Fatalf("scoped discovery fell back to unscoped methods: tables=%d allCols=%d", inst.tableCalls, inst.allColumnCalls)
	}
}

func TestSQLiteIDOnlyDBGetTablesContextPreservesRowsAndPropagatesConnectError(t *testing.T) {
	installDatabaseCacheConcurrencyTestHooks(t)
	var failConnect atomic.Bool
	newDatabaseFunc = func(string) (db.Database, error) {
		return &tableStatsTestDB{
			releaseRecordingDB: releaseRecordingDB{
				connect: func(connection.ConnectionConfig) error {
					if failConnect.Load() {
						return errors.New("sqlite file unavailable")
					}
					return nil
				},
			},
			tables:    []string{"items"},
			rowCounts: map[string]int64{"items": 2},
		}, nil
	}

	application, saved := newSavedMetadataTestConnection(t, connection.ConnectionConfig{
		ID: "saved-sqlite-rows", Type: "sqlite", Host: "sample.sqlite",
	})
	idOnly := connection.ConnectionConfig{ID: saved.ID}

	for attempt := 1; attempt <= 2; attempt++ {
		res := application.DBGetTablesContext(context.Background(), idOnly, "main")
		if row := findTableStatRow(t, res, "items"); row["Rows"] != "2" {
			t.Fatalf("attempt %d Rows = %q, want 2", attempt, row["Rows"])
		}
	}

	failConnect.Store(true)
	res := application.DBGetTablesContext(context.Background(), idOnly, "main")
	if res.Success || !strings.Contains(res.Message, "sqlite file unavailable") {
		t.Fatalf("expected SQLite cache-hit connect error, got success=%v msg=%q", res.Success, res.Message)
	}
}

func TestMetadataCacheRejectsCanceledReusedSession(t *testing.T) {
	installMetadataHitStubDB(t, nil, nil)
	config := connection.ConnectionConfig{Type: "postgres"}
	calls := []struct {
		name string
		read func(*App, connection.ConnectionConfig, string) connection.QueryResult
	}{
		{"tables", (*App).DBGetTables},
		{"columns", func(a *App, c connection.ConnectionConfig, dbName string) connection.QueryResult {
			return a.DBGetColumns(c, dbName, "users")
		}},
		{"all columns", (*App).DBGetAllColumns},
	}

	for _, mode := range []struct {
		name        string
		synchronous bool
	}{{name: "async"}, {name: "synchronous", synchronous: true}} {
		t.Run(mode.name, func(t *testing.T) {
			app := newDatabaseCacheConcurrencyTestApp()
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			session := newMetadataSessionWithMode(app, ctx, mode.synchronous)
			defer session.Close()

			for _, call := range calls {
				if result := call.read(session.app, config, "app"); !result.Success {
					t.Fatalf("warm %s: %s", call.name, result.Message)
				}
			}
			cancel()
			for _, call := range calls {
				if result := call.read(session.app, config, "app"); result.Success || result.Message != context.Canceled.Error() {
					t.Errorf("%s after cancellation: success=%t message=%q", call.name, result.Success, result.Message)
				}
			}
		})
	}
}

func TestMetadataCachePreparationTimesOutWhileSavedConnectionLocked(t *testing.T) {
	app := newDatabaseCacheConcurrencyTestApp()
	app.configDir = t.TempDir()
	config := connection.ConnectionConfig{ID: "metadata-lock", Type: "postgres"}

	savedConnectionsMu.Lock()
	locked := true
	defer func() {
		if locked {
			savedConnectionsMu.Unlock()
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	session := newMetadataSession(app, ctx)
	defer session.Close()

	_, err := session.app.prepareMetadataCacheConfig(config)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("metadata preparation: got %v, want deadline exceeded", err)
	}
	// 解锁后确认没有残留后台协程继续访问配置目录或创建锁文件。
	savedConnectionsMu.Unlock()
	locked = false
	time.Sleep(30 * time.Millisecond)
	entries, readErr := os.ReadDir(app.configDir)
	if readErr != nil {
		t.Fatal(readErr)
	}
	if len(entries) != 0 {
		t.Fatalf("canceled metadata preparation left background activity in configDir: %v", entries)
	}
}

func TestMetadataCacheUnavailableDriverClosesOnlyOwnConnection(t *testing.T) {
	installDatabaseCacheConcurrencyTestHooks(t)
	database := &releaseRecordingDB{}
	newDatabaseFunc = func(string) (db.Database, error) { return database, nil }
	app := newDatabaseCacheConcurrencyTestApp()
	config := connection.ConnectionConfig{Type: "oceanbase", Host: "localhost", Port: 2881}
	if result := app.DBGetTables(config, "app"); !result.Success {
		t.Fatal(result.Message)
	}
	driverRuntimeSupportStatusFunc = func(string) (bool, string) { return false, "driver unavailable" }

	// 独立会话拒绝请求时不得关闭主 App 缓存中的连接（主 App 可能正有查询在运行）。
	if result := app.DBGetTablesContext(context.Background(), config, "app"); result.Success || !strings.Contains(result.Message, "driver unavailable") {
		t.Fatalf("session request with unavailable driver: %#v", result)
	}
	if database.closed != 0 || len(app.dbCache) != 1 {
		t.Fatalf("session evicted owner connection: Close calls=%d, cached=%d", database.closed, len(app.dbCache))
	}
	// 主 App 自身调用时仍清理自己缓存的连接。
	if result := app.DBGetTables(config, "app"); result.Success || !strings.Contains(result.Message, "driver unavailable") {
		t.Fatalf("owner request with unavailable driver: %#v", result)
	}
	if database.closed != 1 || len(app.dbCache) != 0 {
		t.Fatalf("Close calls=%d, remaining physical connections=%d", database.closed, len(app.dbCache))
	}
}

func TestBackupPreflightFailsWhenSourceUnavailableDespiteWarmCache(t *testing.T) {
	var connectCalls atomic.Int32
	var connectErr, pingErr error
	installMetadataHitStubDB(t, func(connection.ConnectionConfig) error {
		connectCalls.Add(1)
		return connectErr
	}, func() error { return pingErr })

	app, saved := newSavedMetadataTestConnection(t, connection.ConnectionConfig{
		ID: "backup-warm-source", Type: "postgres", Host: "127.0.0.1", Port: 5432, User: "postgres", Password: "backup-password", Database: "app",
	})
	if res := app.DBGetColumnsContext(context.Background(), saved.Config, "app", "orders"); !res.Success {
		t.Fatalf("warm source columns: %s", res.Message)
	}

	definition := syncjob.NormalizeDefinition(syncjob.JobDefinition{
		Name: "backup-warm", Kind: syncjob.JobKindBackup, Lifecycle: syncjob.JobLifecycleReady,
		Source: syncjob.EndpointRef{ConnectionID: saved.ID, Database: "app"},
		Backup: &syncjob.BackupSpec{Directory: t.TempDir(), Content: "both"},
		Mappings: []syncjob.TableMapping{
			{SourceTable: "orders", Enabled: true},
			{SourceTable: "items", Enabled: true},
		},
	})
	// 正常状态下 1 张暖缓存表 + 1 张冷表共用预检会话内同一条连接，返回后不残留到主 App 缓存。
	connectCalls.Store(0)
	if checked := app.preflightBackupJob(context.Background(), definition, time.Now()); !checked.Success {
		t.Fatalf("healthy backup preflight failed: %+v", checked.Issues)
	}
	if got := connectCalls.Load(); got != 1 {
		t.Fatalf("healthy backup preflight connect calls = %d, want 1", got)
	}
	app.mu.RLock()
	cached := len(app.dbCache)
	app.mu.RUnlock()
	if cached != 0 {
		t.Fatalf("backup preflight leaked %d cached connections", cached)
	}

	// 两张表的列均已命中暖缓存，源库建连或 Ping 失败时预检仍必须失败。
	connectErr = errors.New("dial tcp 127.0.0.1:5432: connection refused")
	if checked := app.preflightBackupJob(context.Background(), definition, time.Now()); checked.Success {
		t.Fatalf("backup preflight succeeded when source connect failed despite warm cache: %+v", checked)
	}
	connectErr = nil
	pingErr = errors.New("password authentication failed")
	if checked := app.preflightBackupJob(context.Background(), definition, time.Now()); checked.Success {
		t.Fatalf("backup preflight succeeded when source ping failed despite warm cache: %+v", checked)
	}
}

func TestMetadataCacheSessionHonorsOwnerMaintenanceAndShutdown(t *testing.T) {
	installMetadataHitStubDB(t, nil, nil)
	app := NewAppWithSecretStore(nil)
	ctx := context.Background()
	config := connection.ConnectionConfig{Type: "sqlserver", Host: "127.0.0.1", Port: 1433, Database: "app"}
	endpoints := metadataContextEndpoints(ctx)

	for _, ep := range endpoints {
		if res := ep.call(app, config); !res.Success {
			t.Fatalf("warm %s: %s", ep.name, res.Message)
		}
	}

	app.mu.Lock()
	app.driverMaintenance["sqlserver"] = 1
	app.mu.Unlock()
	for _, ep := range endpoints {
		if res := ep.call(app, config); res.Success {
			t.Fatalf("%s cache hit bypassed owner driver maintenance", ep.name)
		}
	}

	app.mu.Lock()
	delete(app.driverMaintenance, "sqlserver")
	app.mu.Unlock()
	app.beginDatabaseShutdown()
	if res := app.DBGetTablesContext(ctx, config, "app"); res.Success || res.Message != errDatabaseConnectionShutdown.Error() {
		t.Fatalf("tables during owner shutdown: success=%t message=%q", res.Success, res.Message)
	}
}

func TestMetadataCacheReleaseInvalidatesSessionAndInFlightFetches(t *testing.T) {
	t.Run("explicit release clears session entries", func(t *testing.T) {
		installDatabaseCacheConcurrencyTestHooks(t)
		newDatabaseFunc = func(string) (db.Database, error) { return &cacheConcurrencyDB{}, nil }
		app := newDatabaseCacheConcurrencyTestApp()
		ctx := context.Background()
		config := connection.ConnectionConfig{Type: "postgres", Database: "defaultdb"}
		if result := app.DBGetTablesContext(ctx, config, "analytics"); !result.Success {
			t.Fatal(result.Message)
		}
		if result := app.DBReleaseConnection(config); !result.Success {
			t.Fatal(result.Message)
		}
		newDatabaseFunc = func(string) (db.Database, error) { return nil, errors.New("database offline") }
		result := app.DBGetTablesContext(ctx, config, "analytics")
		if result.Success || !strings.Contains(result.Message, "database offline") {
			t.Errorf("metadata after release: success=%t message=%q", result.Success, result.Message)
		}
	})

	t.Run("in-flight release isolates released connection", func(t *testing.T) {
		app := newMetadataCacheTestApp()
		releasedConfig := metadataTestConfig("released")
		unrelatedConfig := metadataTestConfig("unrelated")
		releasedKey := app.buildMetadataCacheKey(normalizeMetadataRunConfig(releasedConfig, "analytics"), "analytics", metadataCacheKindTables)
		unrelatedKey := app.buildMetadataCacheKey(normalizeMetadataRunConfig(unrelatedConfig, "analytics"), "analytics", metadataCacheKindTables)

		if _, err := app.metadataCacheFetch(releasedKey, func() (interface{}, error) {
			app.releaseCachedDatabaseConnectionsForConfig(releasedConfig)
			return []string{"stale"}, nil
		}); err != nil {
			t.Fatal(err)
		}
		if _, ok := app.metadataCacheGet(releasedKey); ok {
			t.Fatal("fetch started before release restored the metadata entry")
		}

		if _, err := app.metadataCacheFetch(unrelatedKey, func() (interface{}, error) {
			app.releaseCachedDatabaseConnectionsForConfig(releasedConfig)
			return []string{"fresh"}, nil
		}); err != nil {
			t.Fatal(err)
		}
		if _, ok := app.metadataCacheGet(unrelatedKey); !ok {
			t.Fatal("releasing another connection prevented unrelated in-flight metadata from being cached")
		}
	})
}
