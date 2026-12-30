package app

import (
	"context"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/syncjob"
)

type tdengineAppFakeDB struct {
	fakeMetadataRetryDB
	createStmts map[string]string
	queryRows   map[string][]map[string]interface{}
	execs       []string
}

func (f *tdengineAppFakeDB) GetCreateStatement(dbName, tableName string) (string, error) {
	if stmt, ok := f.createStmts[dbName+"."+tableName]; ok {
		return stmt, nil
	}
	return f.createStmts[tableName], nil
}

func (f *tdengineAppFakeDB) Query(query string) ([]map[string]interface{}, []string, error) {
	if rows, ok := f.queryRows[query]; ok {
		return rows, nil, nil
	}
	return nil, nil, nil
}

func (f *tdengineAppFakeDB) Exec(query string) (int64, error) {
	f.execs = append(f.execs, query)
	return 0, nil
}

func setupTDengineAppForTest(t *testing.T, fake db.Database) *App {
	t.Helper()
	installFakeOptionalDriverRuntime(t)
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	newDatabaseFunc = func(string) (db.Database, error) { return fake, nil }
	resolveDialConfigWithProxyFunc = func(config connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return config, nil
	}
	t.Cleanup(func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	})
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.Shutdown)
	return application
}

func TestDropTable_TDengineUsesDropStableForSuperTableAndDropTableForNormalOrChild(t *testing.T) {
	fake := &tdengineAppFakeDB{
		createStmts: map[string]string{
			"metrics.meters":     "CREATE STABLE `meters` (`ts` TIMESTAMP, `val` FLOAT) TAGS (`loc` NCHAR(32))",
			"metrics.d1001":      "CREATE TABLE `d1001` USING `meters` TAGS (\"bj\")",
			"metrics.sensor_log": "CREATE TABLE `sensor_log` (`ts` TIMESTAMP, `val` DOUBLE)",
		},
	}
	application := setupTDengineAppForTest(t, fake)
	cfg := connection.ConnectionConfig{Type: "tdengine", Host: "127.0.0.1", Port: 6041, Database: "metrics"}

	if res := application.DropTable(cfg, "metrics", "meters"); !res.Success {
		t.Fatalf("DropTable(meters) failed: %s", res.Message)
	}
	if res := application.DropTable(cfg, "metrics", "d1001"); !res.Success {
		t.Fatalf("DropTable(d1001) failed: %s", res.Message)
	}
	if res := application.DropTable(cfg, "metrics", "sensor_log"); !res.Success {
		t.Fatalf("DropTable(sensor_log) failed: %s", res.Message)
	}

	if len(fake.execs) != 3 {
		t.Fatalf("expected 3 DROP statements, got %v", fake.execs)
	}
	if !strings.HasPrefix(fake.execs[0], "DROP STABLE ") {
		t.Fatalf("expected DROP STABLE for super table meters, got %q", fake.execs[0])
	}
	if !strings.HasPrefix(fake.execs[1], "DROP TABLE ") {
		t.Fatalf("expected DROP TABLE for child table d1001, got %q", fake.execs[1])
	}
	if !strings.HasPrefix(fake.execs[2], "DROP TABLE ") {
		t.Fatalf("expected DROP TABLE for normal table sensor_log, got %q", fake.execs[2])
	}
}

func TestOrderTDengineSyncJobMappingsAndEnrichObjectList(t *testing.T) {
	fake := &tdengineAppFakeDB{
		queryRows: map[string][]map[string]interface{}{
			"SHOW STABLES FROM `metrics`": {
				{"stable_name": "meters"},
			},
			"SHOW TABLES FROM `metrics`": {
				{"table_name": "d1001", "stable_name": "meters"},
				{"table_name": "sensor_log", "stable_name": ""},
			},
		},
	}
	application := setupTDengineAppForTest(t, fake)

	source := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "tdengine", Host: "127.0.0.1", Port: 6041, Database: "metrics"},
		Database: "metrics",
	}
	target := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "tdengine", Host: "127.0.0.1", Port: 6041, Database: "archive"},
		Database: "archive",
	}

	mappings := []syncjob.TableMapping{
		{Enabled: true, SourceTable: "d1001", TargetTable: "d1001"},
		{Enabled: true, SourceTable: "sensor_log", TargetTable: "sensor_log"},
		{Enabled: true, SourceTable: "meters", TargetTable: "meters_v2"},
	}
	ordered, err := orderTDengineSyncJobMappings(context.Background(), application, source, target, mappings)
	if err != nil {
		t.Fatalf("orderTDengineSyncJobMappings returned error: %v", err)
	}
	if ordered[0].SourceTable != "meters" || ordered[1].SourceTable != "sensor_log" || ordered[2].SourceTable != "d1001" {
		t.Fatalf("unexpected TDengine mapping order: %+v", ordered)
	}

	def := syncjob.JobDefinition{
		Kind:     syncjob.JobKindMigration,
		Mappings: mappings,
	}
	baseHash, err := dataSyncJobDefinitionHash(def)
	if err != nil {
		t.Fatalf("dataSyncJobDefinitionHash error = %v", err)
	}
	orderedHash, err := dataSyncJobEffectiveDefinitionHash(def, ordered)
	if err != nil {
		t.Fatalf("dataSyncJobEffectiveDefinitionHash error = %v", err)
	}
	if orderedHash == baseHash {
		t.Fatalf("expected reordered TDengine mappings to produce a distinct checkpoint hash")
	}

	engineCfg, err := buildDataSyncJobEngineConfig(def, "run-1", source, target, mappings[0])
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig error = %v", err)
	}
	if engineCfg.TDengineParentTargets["meters"].Name != "meters_v2" {
		t.Fatalf("expected single-mapping child SyncConfig to receive renamed parent meters_v2, got %+v", engineCfg.TDengineParentTargets)
	}

	raw := connection.QueryResult{
		Success: true,
		Data: []map[string]string{
			{"Table": "d1001"},
			{"Table": "meters"},
			{"Table": "sensor_log"},
		},
	}
	enriched := application.enrichTDengineDataSyncObjectList(context.Background(), source, raw)
	rows, ok := enriched.Data.([]map[string]string)
	if !ok || len(rows) != 3 {
		t.Fatalf("expected 3 enriched rows, got %#v", enriched.Data)
	}
	if rows[0]["tableKind"] != "child" || rows[0]["parentStable"] != "meters" {
		t.Fatalf("expected d1001 enriched as child of meters, got %#v", rows[0])
	}
	if rows[1]["tableKind"] != "stable" {
		t.Fatalf("expected meters enriched as stable, got %#v", rows[1])
	}
	if rows[2]["tableKind"] != "normal" {
		t.Fatalf("expected sensor_log enriched as normal, got %#v", rows[2])
	}
}

func TestResolveDataSyncTableConcurrencyForCPU_SerializesTDengineDropTargetBeforeSync(t *testing.T) {
	source := resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "tdengine"}}
	target := resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "tdengine"}}

	defDrop := syncjob.JobDefinition{
		Kind:    syncjob.JobKindMigration,
		Options: syncjob.ExecutionOptions{DropTargetBeforeSync: true},
	}
	if got := resolveDataSyncTableConcurrencyForCPU(defDrop, source, target, 10, 8); got != 1 {
		t.Fatalf("expected serial concurrency=1 for TDengine DropTargetBeforeSync, got %d", got)
	}

	defSchema := syncjob.JobDefinition{
		Kind:    syncjob.JobKindMigration,
		Options: syncjob.ExecutionOptions{Content: "both", DropTargetBeforeSync: false},
	}
	if got := resolveDataSyncTableConcurrencyForCPU(defSchema, source, target, 10, 8); got != 1 {
		t.Fatalf("expected serial concurrency=1 for TDengine structure migration, got %d", got)
	}

	defDataOnly := syncjob.JobDefinition{
		Kind:    syncjob.JobKindReconcile,
		Options: syncjob.ExecutionOptions{Content: "data", DropTargetBeforeSync: false},
	}
	if got := resolveDataSyncTableConcurrencyForCPU(defDataOnly, source, target, 10, 8); got <= 1 {
		t.Fatalf("expected parallel concurrency > 1 for data-only reconcile, got %d", got)
	}
}

func TestPreflightTDengineTargetIssues_FlagsKindMismatchAndStableCascadeDrop(t *testing.T) {
	fake := &tdengineAppFakeDB{
		createStmts: map[string]string{
			"metrics.meters": "CREATE STABLE `meters` (`ts` TIMESTAMP, `val` FLOAT) TAGS (`loc` NCHAR(32))",
			"archive.meters": "CREATE TABLE `meters` (`ts` TIMESTAMP, `val` FLOAT)",
			"archive.st_old": "CREATE STABLE `st_old` (`ts` TIMESTAMP, `val` FLOAT) TAGS (`loc` NCHAR(32))",
		},
	}
	application := setupTDengineAppForTest(t, fake)
	session := &metadataSession{app: application}
	source := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "tdengine", Host: "127.0.0.1", Port: 6041, Database: "metrics"},
		Database: "metrics",
	}
	target := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "tdengine", Host: "127.0.0.1", Port: 6041, Database: "archive"},
		Database: "archive",
	}

	mismatchIssues := application.preflightTDengineTargetIssuesContext(
		context.Background(),
		session,
		syncjob.JobDefinition{Kind: syncjob.JobKindMigration, Options: syncjob.ExecutionOptions{Content: "both"}},
		source,
		target,
		syncjob.TableMapping{Enabled: true, SourceTable: "meters", TargetTable: "meters"},
		nil,
		nil,
		"meters->meters",
	)
	if len(mismatchIssues) != 1 || mismatchIssues[0].Code != "target_tdengine_table_kind_mismatch" || mismatchIssues[0].Severity != DataSyncJobPreflightBlocker {
		t.Fatalf("expected kind mismatch blocker, got %+v", mismatchIssues)
	}

	cascadeIssues := application.preflightTDengineTargetIssuesContext(
		context.Background(),
		session,
		syncjob.JobDefinition{Kind: syncjob.JobKindMigration, Options: syncjob.ExecutionOptions{Content: "both", DropTargetBeforeSync: true}},
		source,
		target,
		syncjob.TableMapping{Enabled: true, SourceTable: "meters", TargetTable: "st_old"},
		nil,
		nil,
		"meters->st_old",
	)
	if len(cascadeIssues) != 1 || cascadeIssues[0].Code != "target_tdengine_stable_cascade_drop" || cascadeIssues[0].Severity != DataSyncJobPreflightWarning {
		t.Fatalf("expected stable cascade drop warning, got %+v", cascadeIssues)
	}
}
