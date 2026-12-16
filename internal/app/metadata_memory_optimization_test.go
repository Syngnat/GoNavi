package app

import (
	"fmt"
	"strconv"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
)

func TestMetadataCacheActivelyDeletesExpiredEntriesOnMiss(t *testing.T) {
	application := NewApp()
	store := application.metadataStore()
	key := "conn1\x00cache1\x00app\x00tables"
	store.setIfCurrent(key, "conn1", []string{"users", "orders"}, 0)

	store.mu.Lock()
	entry := store.entries[key]
	entry.fetchedAt = time.Now().Add(-metadataCacheTTL - time.Second)
	store.entries[key] = entry
	store.mu.Unlock()

	if _, ok := application.metadataCacheGet(key); ok {
		t.Fatal("expected expired entry to miss")
	}

	store.mu.RLock()
	remaining := len(store.entries)
	totalBytes := store.totalBytes
	store.mu.RUnlock()
	if remaining != 0 || totalBytes != 0 {
		t.Fatalf("expected expired entry to be deleted on miss, remaining=%d totalBytes=%d", remaining, totalBytes)
	}
}

func TestMetadataCacheEnforcesByteBudgetAndEvictsOldest(t *testing.T) {
	store := newMetadataCacheStore()
	store.maxEntries = 10
	store.maxBytes = 1024
	store.maxEntryBytes = 600

	// Each entry is ~450 bytes, so inserting 3 entries should evict the oldest to stay <= 1024 bytes.
	makeTables := func(prefix string) []string {
		out := make([]string, 12)
		for i := range out {
			out[i] = prefix + "_table_name_padding_" + strconv.Itoa(i)
		}
		return out
	}

	store.setIfCurrent("k1", "", makeTables("db1"), 0)
	store.setIfCurrent("k2", "", makeTables("db2"), 0)
	store.setIfCurrent("k3", "", makeTables("db3"), 0)

	store.mu.RLock()
	defer store.mu.RUnlock()
	if store.totalBytes > store.maxBytes {
		t.Fatalf("totalBytes=%d exceeded maxBytes=%d", store.totalBytes, store.maxBytes)
	}
	if _, exists := store.entries["k1"]; exists {
		t.Fatalf("expected oldest entry k1 to be evicted")
	}
	if _, exists := store.entries["k3"]; !exists {
		t.Fatalf("expected newest entry k3 to remain cached")
	}

	// Oversized single entry (> maxEntryBytes) must not be pinned in cache.
	oversized := make([]string, 80)
	for i := range oversized {
		oversized[i] = "oversized_table_name_" + strconv.Itoa(i)
	}
	store.mu.RUnlock()
	store.setIfCurrent("huge", "", oversized, 0)
	store.mu.RLock()
	if _, exists := store.entries["huge"]; exists {
		t.Fatalf("oversized entry should not be cached")
	}
}

func TestReclaimMemoryClearsMetadataCache(t *testing.T) {
	origTrim := fileTransferMemoryTrimFn
	fileTransferMemoryTrimFn = func() {}
	t.Cleanup(func() { fileTransferMemoryTrimFn = origTrim })

	application := NewApp()
	store := application.metadataStore()
	store.setIfCurrent("k1", "", []string{"t1", "t2"}, 0)

	application.ReclaimMemory()

	store.mu.RLock()
	count := len(store.entries)
	bytes := store.totalBytes
	store.mu.RUnlock()
	if count != 0 || bytes != 0 {
		t.Fatalf("ReclaimMemory should clear metadata cache, got count=%d bytes=%d", count, bytes)
	}
}

func TestErMapLookupMatchesDirectNormalizedAndUniqueShortNames(t *testing.T) {
	source := map[string]int{
		"public.orders":        1,
		"sales.customers":      2,
		"archive.customers":    3,
		"`Billing`.`Invoices`": 4,
	}
	lookup := newErMapLookup(source)

	if v, ok := lookup.get("public.orders"); !ok || v != 1 {
		t.Fatalf("direct match failed: v=%d ok=%v", v, ok)
	}
	if v, ok := lookup.get("orders"); !ok || v != 1 {
		t.Fatalf("unique short-name match failed: v=%d ok=%v", v, ok)
	}
	if _, ok := lookup.get("customers"); ok {
		t.Fatalf("ambiguous short-name must not match")
	}
	if v, ok := lookup.get("billing.invoices"); !ok || v != 4 {
		t.Fatalf("normalized match failed: v=%d ok=%v", v, ok)
	}
}

func TestQueryResultRowStatsRecognizesMetadataPayloads(t *testing.T) {
	cols := make([]connection.ColumnDefinitionWithTable, 25000)
	rows, bytes := queryResultRowStats(cols)
	if rows != 25000 || bytes <= 0 || !shouldReleaseQueryMemory(rows, bytes) {
		t.Fatalf("expected large column payload to trigger memory release, rows=%d bytes=%d", rows, bytes)
	}
}

func TestListObjectsPreservesStarRocksSyncAndAsyncMVsAndPGLegacyRoutines(t *testing.T) {
	// StarRocks: information_schema.materialized_views (async MV) must NOT stop SHOW MATERIALIZED VIEWS (sync MV).
	srFake := &starRocksMaterializedViewFakeDB{
		queryFunc: func(sql string) ([]map[string]interface{}, []string, error) {
			lower := strings.ToLower(sql)
			if strings.Contains(lower, "information_schema.materialized_views") {
				return []map[string]interface{}{{"schema_name": "analytics", "object_name": "mv_async"}}, nil, nil
			}
			if strings.Contains(lower, "show materialized views from") {
				return []map[string]interface{}{{"database_name": "analytics", "name": "mv_sync"}}, nil, nil
			}
			return nil, nil, nil
		},
	}
	mvs, err := listObjectsByQueries(
		srFake,
		connection.ConnectionConfig{Type: "starrocks", Database: "analytics"},
		"analytics",
		"materialized_view",
		buildMaterializedViewMetadataQueries("starrocks", "analytics"),
	)
	if err != nil {
		t.Fatalf("listObjectsByQueries failed: %v", err)
	}
	names := make(map[string]bool)
	for _, mv := range mvs {
		names[mv.Name] = true
	}
	if !names["mv_async"] || !names["mv_sync"] {
		t.Fatalf("expected both async and sync StarRocks MVs, got %#v", mvs)
	}

	// PG <= 10: Query 1 (p.prokind) fails -> Query 2 (information_schema.routines) returns fn_std
	// -> Query 3 (pg_proc fallback) must still run to return trigger function fn_trg.
	pgFake := &starRocksMaterializedViewFakeDB{
		queryFunc: func(sql string) ([]map[string]interface{}, []string, error) {
			if strings.Contains(sql, "p.prokind") {
				return nil, nil, fmt.Errorf("column p.prokind does not exist")
			}
			if strings.Contains(sql, "information_schema.routines") {
				return []map[string]interface{}{{"schema_name": "public", "routine_name": "fn_std", "routine_type": "FUNCTION"}}, nil, nil
			}
			if strings.Contains(sql, "FROM pg_proc") {
				return []map[string]interface{}{{"schema_name": "public", "routine_name": "fn_trg", "routine_type": "FUNCTION"}}, nil, nil
			}
			return nil, nil, nil
		},
	}
	routines, err := listRoutineObjects(
		pgFake,
		connection.ConnectionConfig{Type: "postgres", Database: "app"},
		"app",
		pgObjectRoutineQueries("", ""),
	)
	if err != nil {
		t.Fatalf("listRoutineObjects failed: %v", err)
	}
	routineNames := make(map[string]bool)
	for _, r := range routines {
		routineNames[r.Name] = true
	}
	if !routineNames["fn_std"] || !routineNames["fn_trg"] {
		t.Fatalf("expected both standard and pg_proc fallback routines on PG<=10, got %#v", routines)
	}
}

func BenchmarkERMapLookup_Indexed(b *testing.B) {
	const tableCount = 1500
	source := make(map[string]int, tableCount)
	targets := make([]string, tableCount)
	for i := 0; i < tableCount; i++ {
		source[fmt.Sprintf("public.table_%05d", i)] = i
		targets[i] = fmt.Sprintf("PUBLIC.TABLE_%05d", i)
	}
	b.ReportAllocs()
	b.ResetTimer()
	for n := 0; n < b.N; n++ {
		lookup := newErMapLookup(source)
		found := 0
		for _, target := range targets {
			if _, ok := lookup.get(target); ok {
				found++
			}
		}
		if found != tableCount {
			b.Fatalf("found=%d want=%d", found, tableCount)
		}
	}
}

func BenchmarkERMapLookup_LegacyLinear(b *testing.B) {
	const tableCount = 1500
	source := make(map[string]int, tableCount)
	targets := make([]string, tableCount)
	for i := 0; i < tableCount; i++ {
		source[fmt.Sprintf("public.table_%05d", i)] = i
		targets[i] = fmt.Sprintf("PUBLIC.TABLE_%05d", i)
	}
	legacyLookup := func(src map[string]int, targetTable string) (int, bool) {
		if direct, ok := src[targetTable]; ok {
			return direct, true
		}
		targetKey := normalizeErLookupKey(targetTable)
		for key, val := range src {
			if normalizeErLookupKey(key) == targetKey {
				return val, true
			}
		}
		return 0, false
	}
	b.ReportAllocs()
	b.ResetTimer()
	for n := 0; n < b.N; n++ {
		found := 0
		for _, target := range targets {
			if _, ok := legacyLookup(source, target); ok {
				found++
			}
		}
		if found != tableCount {
			b.Fatalf("found=%d want=%d", found, tableCount)
		}
	}
}

func BenchmarkRowStringCI(b *testing.B) {
	row := map[string]interface{}{
		"SCHEMA_NAME": "public",
		"TABLE_NAME":  "orders",
		"COMMENT":     "order records",
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if got := rowStringCI(row, "schema_name", "schemaname", "owner"); got != "public" {
			b.Fatalf("unexpected %q", got)
		}
	}
}

func BenchmarkDedupeSortDatabaseObjects(b *testing.B) {
	objects := make([]connection.DatabaseObject, 5000)
	for i := range objects {
		objects[i] = connection.DatabaseObject{
			Database: "bigdb",
			Schema:   "public",
			Name:     fmt.Sprintf("Table_%05d", 5000-i),
			Type:     strings.ToUpper("table"),
		}
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		got := dedupeSortDatabaseObjects(objects, false)
		if len(got) != 5000 {
			b.Fatalf("unexpected len %d", len(got))
		}
	}
}
