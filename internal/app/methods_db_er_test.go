package app

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

type fakeErFallbackDB struct {
	tables        []string
	columnsByName map[string][]connection.ColumnDefinition
	fksByName     map[string][]connection.ForeignKeyDefinition
	indexesByName map[string][]connection.IndexDefinition
	failColumnsOn string
	colCalls      atomic.Int32
	fkCalls       atomic.Int32
	idxCalls      atomic.Int32
}

func (f *fakeErFallbackDB) Connect(connection.ConnectionConfig) error           { return nil }
func (f *fakeErFallbackDB) Close() error                                        { return nil }
func (f *fakeErFallbackDB) Ping() error                                         { return nil }
func (f *fakeErFallbackDB) Query(string) ([]map[string]interface{}, []string, error) {
	return nil, nil, nil
}
func (f *fakeErFallbackDB) Exec(string) (int64, error)                          { return 0, nil }
func (f *fakeErFallbackDB) GetDatabases() ([]string, error)                     { return []string{"shop"}, nil }
func (f *fakeErFallbackDB) GetTables(string) ([]string, error)                  { return f.tables, nil }
func (f *fakeErFallbackDB) GetCreateStatement(string, string) (string, error)   { return "", nil }
func (f *fakeErFallbackDB) GetAllColumns(string) ([]connection.ColumnDefinitionWithTable, error) {
	return nil, nil
}
func (f *fakeErFallbackDB) GetTriggers(string, string) ([]connection.TriggerDefinition, error) {
	return nil, nil
}
func (f *fakeErFallbackDB) ApplyChanges(string, connection.ChangeSet) error { return nil }

func (f *fakeErFallbackDB) GetColumns(_ string, tableName string) ([]connection.ColumnDefinition, error) {
	f.colCalls.Add(1)
	if f.failColumnsOn != "" && tableName == f.failColumnsOn {
		return nil, errors.New("permission denied")
	}
	return f.columnsByName[tableName], nil
}

func (f *fakeErFallbackDB) GetForeignKeys(_ string, tableName string) ([]connection.ForeignKeyDefinition, error) {
	f.fkCalls.Add(1)
	return f.fksByName[tableName], nil
}

func (f *fakeErFallbackDB) GetIndexes(_ string, tableName string) ([]connection.IndexDefinition, error) {
	f.idxCalls.Add(1)
	return f.indexesByName[tableName], nil
}

type fakeErBatchDB struct {
	fakeErFallbackDB
	batchColCalls atomic.Int32
	batchFKCalls  atomic.Int32
}

var (
	_ db.Database                   = (*fakeErBatchDB)(nil)
	_ db.TableColumnsBatcher        = (*fakeErBatchDB)(nil)
	_ db.DatabaseForeignKeyProvider = (*fakeErBatchDB)(nil)
)

func (f *fakeErBatchDB) GetColumnsBatch(_ string, tableNames []string) (map[string][]connection.ColumnDefinition, error) {
	f.batchColCalls.Add(1)
	out := make(map[string][]connection.ColumnDefinition, len(tableNames))
	for _, name := range tableNames {
		if cols, ok := f.columnsByName[name]; ok {
			out[name] = cols
		}
	}
	return out, nil
}

func (f *fakeErBatchDB) GetDatabaseForeignKeys(_ string) (map[string][]connection.ForeignKeyDefinition, error) {
	f.batchFKCalls.Add(1)
	return f.fksByName, nil
}

func TestBuildErDatabaseSnapshotUsesBatchProvidersAndSkipsIndexesWhenPKPresent(t *testing.T) {
	driver := &fakeErBatchDB{
		fakeErFallbackDB: fakeErFallbackDB{
			tables: []string{"users", "orders"},
			columnsByName: map[string][]connection.ColumnDefinition{
				"users":  {{Name: "id", Type: "bigint", Key: "PRI"}},
				"orders": {{Name: "id", Type: "bigint", Key: "PRI"}, {Name: "user_id", Type: "bigint"}},
			},
			fksByName: map[string][]connection.ForeignKeyDefinition{
				"orders": {{Name: "fk_orders_user", ColumnName: "user_id", RefTableName: "users", RefColumnName: "id"}},
			},
		},
	}

	snap := buildErDatabaseSnapshot(
		context.Background(),
		driver,
		connection.ConnectionConfig{Type: "mysql"},
		"shop",
		"",
		driver.tables,
	)

	if snap.TotalTableCount != 2 || len(snap.Tables) != 2 {
		t.Fatalf("unexpected snapshot table counts: %#v", snap)
	}
	if driver.batchColCalls.Load() != 1 || driver.batchFKCalls.Load() != 1 {
		t.Fatalf("expected 1 batch columns and 1 batch FK call, got cols=%d fks=%d", driver.batchColCalls.Load(), driver.batchFKCalls.Load())
	}
	if driver.colCalls.Load() != 0 || driver.fkCalls.Load() != 0 || driver.idxCalls.Load() != 0 {
		t.Fatalf("expected zero per-table fallback calls, got cols=%d fks=%d idx=%d", driver.colCalls.Load(), driver.fkCalls.Load(), driver.idxCalls.Load())
	}
	if len(snap.Tables[1].ForeignKeys) != 1 || snap.Tables[1].ForeignKeys[0].RefTableName != "users" {
		t.Fatalf("expected orders foreign key to be populated, got %#v", snap.Tables[1].ForeignKeys)
	}
}

func TestBuildErDatabaseSnapshotFallbackWithPartialWarningAndUniqueKeyLookup(t *testing.T) {
	driver := &fakeErFallbackDB{
		tables: []string{"users", "broken", "items"},
		columnsByName: map[string][]connection.ColumnDefinition{
			"users": {{Name: "id", Type: "int", Key: "PRI"}},
			"items": {{Name: "sku", Type: "varchar(64)"}},
		},
		fksByName: map[string][]connection.ForeignKeyDefinition{
			"items": {{Name: "fk_items_user", ColumnName: "user_id", RefTableName: "users", RefColumnName: "id"}},
		},
		indexesByName: map[string][]connection.IndexDefinition{
			"items": {{Name: "uk_sku", ColumnName: "sku", NonUnique: 0, SeqInIndex: 1}},
		},
		failColumnsOn: "broken",
	}

	snap := buildErDatabaseSnapshot(
		context.Background(),
		driver,
		connection.ConnectionConfig{Type: "sqlite"},
		"main",
		"",
		driver.tables,
	)

	if !snap.Partial || len(snap.Warnings) == 0 {
		t.Fatalf("expected partial warning when one table fails columns lookup, got %#v", snap)
	}
	if len(snap.Tables) != 3 {
		t.Fatalf("expected all 3 table slots preserved, got %d", len(snap.Tables))
	}
	// users already has PRI, so only broken + items need index lookup
	if len(snap.Tables[2].UniqueKeyGroups) != 1 || snap.Tables[2].UniqueKeyGroups[0][0] != "sku" {
		t.Fatalf("expected unique key fallback for items, got %#v", snap.Tables[2].UniqueKeyGroups)
	}
}

func TestResolveErSnapshotTablesFiltersBySchema(t *testing.T) {
	driver := &fakeErFallbackDB{
		tables: []string{"public.users", "public.orders", "audit.logs"},
	}
	got, err := resolveErSnapshotTables(driver, "app", "public", nil)
	if err != nil {
		t.Fatalf("resolveErSnapshotTables returned error: %v", err)
	}
	if len(got) != 2 || got[0] != "public.users" || got[1] != "public.orders" {
		t.Fatalf("unexpected schema-filtered tables: %#v", got)
	}
}

func TestResolveErSnapshotTablesKeepsBareTablesWhenDriverReturnsUnqualifiedNames(t *testing.T) {
	driver := &fakeErFallbackDB{
		tables: []string{"USERS", "ORDERS"},
	}
	got, err := resolveErSnapshotTables(driver, "HR", "HR", nil)
	if err != nil {
		t.Fatalf("resolveErSnapshotTables returned error: %v", err)
	}
	if len(got) != 2 || got[0] != "USERS" || got[1] != "ORDERS" {
		t.Fatalf("expected bare Oracle/MySQL tables to be preserved when schemaName is set, got %#v", got)
	}
}
