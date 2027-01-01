package app

import (
	"context"
	"sync"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

type metadataLaneRecordingDB struct {
	mu           sync.Mutex
	hasDeadlines []bool
	deadlines    []time.Duration
	queries      []string
}

var (
	_ db.Database      = (*metadataLaneRecordingDB)(nil)
	_ db.QueryContexter = (*metadataLaneRecordingDB)(nil)
)

func (f *metadataLaneRecordingDB) Connect(connection.ConnectionConfig) error { return nil }
func (f *metadataLaneRecordingDB) Close() error                              { return nil }
func (f *metadataLaneRecordingDB) Ping() error                               { return nil }
func (f *metadataLaneRecordingDB) Query(sql string) ([]map[string]interface{}, []string, error) {
	f.mu.Lock()
	f.queries = append(f.queries, sql)
	f.hasDeadlines = append(f.hasDeadlines, false)
	f.mu.Unlock()
	return []map[string]interface{}{{"schema_name": "dbo"}}, []string{"schema_name"}, nil
}
func (f *metadataLaneRecordingDB) QueryContext(ctx context.Context, sql string) ([]map[string]interface{}, []string, error) {
	f.mu.Lock()
	f.queries = append(f.queries, sql)
	if deadline, ok := ctx.Deadline(); ok {
		f.hasDeadlines = append(f.hasDeadlines, true)
		f.deadlines = append(f.deadlines, time.Until(deadline))
	} else {
		f.hasDeadlines = append(f.hasDeadlines, false)
	}
	f.mu.Unlock()
	return []map[string]interface{}{{"schema_name": "dbo"}}, []string{"schema_name"}, nil
}
func (f *metadataLaneRecordingDB) Exec(string) (int64, error)             { return 1, nil }
func (f *metadataLaneRecordingDB) GetDatabases() ([]string, error)        { return nil, nil }
func (f *metadataLaneRecordingDB) GetTables(string) ([]string, error)     { return nil, nil }
func (f *metadataLaneRecordingDB) GetCreateStatement(string, string) (string, error) {
	return "", nil
}
func (f *metadataLaneRecordingDB) GetColumns(string, string) ([]connection.ColumnDefinition, error) {
	return nil, nil
}
func (f *metadataLaneRecordingDB) GetAllColumns(string) ([]connection.ColumnDefinitionWithTable, error) {
	return nil, nil
}
func (f *metadataLaneRecordingDB) GetIndexes(string, string) ([]connection.IndexDefinition, error) {
	return nil, nil
}
func (f *metadataLaneRecordingDB) GetForeignKeys(string, string) ([]connection.ForeignKeyDefinition, error) {
	return nil, nil
}
func (f *metadataLaneRecordingDB) GetTriggers(string, string) ([]connection.TriggerDefinition, error) {
	return nil, nil
}

func TestDBQueryWithMetadataScopeUsesIsolatedMetadataLaneAndBoundedTimeout(t *testing.T) {
	origSupport := driverRuntimeSupportStatusFunc
	driverRuntimeSupportStatusFunc = func(string) (bool, string) { return true, "" }
	t.Cleanup(func() { driverRuntimeSupportStatusFunc = origSupport })

	application := NewApp()
	baseConfig := connection.ConnectionConfig{
		Type:     "sqlserver",
		Host:     "127.0.0.1",
		Port:     1433,
		User:     "sa",
		Database: "LeYanERP",
	}
	queryLaneDB := &metadataLaneRecordingDB{}
	metadataLaneDB := &metadataLaneRecordingDB{}
	now := time.Now()
	baseKey := getCacheKey(baseConfig)
	application.dbCache[baseKey] = cachedDatabase{inst: queryLaneDB, lastPing: now, lastUsedAt: now}
	application.dbCache[baseKey+metadataLaneSuffixForConfig(baseConfig)] = cachedDatabase{inst: metadataLaneDB, lastPing: now, lastUsedAt: now}

	// 1) Read-only catalog query carrying MetadataScope routes to the isolated metadata lane
	//    and enforces defaultMetadataQueryTimeout even when QueryTimeout == 0.
	metaCfg := baseConfig
	metaCfg.MetadataScope = &connection.MetadataDiscoveryScope{}
	res := application.DBQuery(metaCfg, "LeYanERP", "SELECT name AS schema_name FROM sys.schemas")
	if !res.Success {
		t.Fatalf("metadata DBQuery failed: %s", res.Message)
	}
	if len(metadataLaneDB.queries) != 1 || len(queryLaneDB.queries) != 0 {
		t.Fatalf("expected query on metadata lane only, got meta=%d query=%d", len(metadataLaneDB.queries), len(queryLaneDB.queries))
	}
	if len(metadataLaneDB.hasDeadlines) != 1 || !metadataLaneDB.hasDeadlines[0] {
		t.Fatalf("expected bounded deadline on metadata-lane DBQuery, got %v", metadataLaneDB.hasDeadlines)
	}
	if metadataLaneDB.deadlines[0] <= 0 || metadataLaneDB.deadlines[0] > defaultMetadataQueryTimeout+time.Second {
		t.Fatalf("unexpected metadata deadline duration: %v", metadataLaneDB.deadlines[0])
	}

	// 2) Normal user query (MetadataScope == nil) stays on the user query lane with no forced deadline.
	userRes := application.DBQuery(baseConfig, "LeYanERP", "SELECT 1")
	if !userRes.Success {
		t.Fatalf("user DBQuery failed: %s", userRes.Message)
	}
	if len(queryLaneDB.queries) != 1 || len(metadataLaneDB.queries) != 1 {
		t.Fatalf("expected user query on query lane, got meta=%d query=%d", len(metadataLaneDB.queries), len(queryLaneDB.queries))
	}
	if queryLaneDB.hasDeadlines[0] {
		t.Fatalf("user query with QueryTimeout=0 should not receive a forced deadline")
	}

	// 3) Write statement never enters the metadata lane even if MetadataScope is attached.
	writeRes := application.DBQuery(metaCfg, "LeYanERP", "DELETE FROM dbo.logs WHERE id = 1")
	if !writeRes.Success {
		t.Fatalf("write DBQuery failed: %s", writeRes.Message)
	}
	if len(metadataLaneDB.queries) != 1 {
		t.Fatalf("write statement must never use metadata lane, got meta=%d", len(metadataLaneDB.queries))
	}
}
