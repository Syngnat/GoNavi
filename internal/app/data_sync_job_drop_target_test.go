package app

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	syncengine "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/syncjob"
)

type dropTargetFakeDB struct {
	fakeMetadataRetryDB
	mu           sync.Mutex
	tableExists  bool
	sourceCols   []connection.ColumnDefinition
	sourceColErr error
	targetCols   []connection.ColumnDefinition
	execs        []string
}

func (f *dropTargetFakeDB) TableExists(dbName, tableName string) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.tableExists, nil
}

func (f *dropTargetFakeDB) GetColumns(dbName, tableName string) ([]connection.ColumnDefinition, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.sourceColErr != nil {
		return nil, f.sourceColErr
	}
	if strings.EqualFold(dbName, "src_db") {
		return append([]connection.ColumnDefinition(nil), f.sourceCols...), nil
	}
	return append([]connection.ColumnDefinition(nil), f.targetCols...), nil
}

func (f *dropTargetFakeDB) Exec(query string) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.execs = append(f.execs, query)
	if strings.HasPrefix(strings.ToUpper(strings.TrimSpace(query)), "DROP TABLE") {
		f.tableExists = false
	}
	return 0, nil
}

func (f *dropTargetFakeDB) executed() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.execs...)
}

func setupDropTargetApp(t *testing.T, fake *dropTargetFakeDB) *App {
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

func TestDataSyncJobDropTargetBeforeSync_DropsExistingTargetAndBuildsRecreatePlan(t *testing.T) {
	fake := &dropTargetFakeDB{
		tableExists: true,
		sourceCols: []connection.ColumnDefinition{
			{Name: "id", Type: "bigint", Key: "PRI", Nullable: "NO"},
			{Name: "title", Type: "varchar(64)", Nullable: "YES"},
		},
		targetCols: []connection.ColumnDefinition{
			{Name: "legacy_col", Type: "int", Nullable: "YES"},
		},
	}
	application := setupDropTargetApp(t, fake)

	source := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "mysql", Host: "10.0.0.1", Port: 3306, User: "root"},
		Database: "src_db",
	}
	target := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "mysql", Host: "10.0.0.2", Port: 3306, User: "root"},
		Database: "dst_db",
	}
	mapping := syncjob.TableMapping{
		SourceTable:         "orders",
		TargetTable:         "orders",
		TargetTableStrategy: "existing_only",
		Enabled:             true,
	}
	migrationDef := syncjob.JobDefinition{
		Kind:            syncjob.JobKindMigration,
		IncrementalMode: syncjob.IncrementalSnapshot,
		Source:          syncjob.EndpointRef{ConnectionID: "src", Database: "src_db"},
		Target:          syncjob.EndpointRef{ConnectionID: "dst", Database: "dst_db"},
		Mappings:        []syncjob.TableMapping{mapping},
		Options: syncjob.ExecutionOptions{
			Content:              "both",
			SyncMode:             "insert_update",
			CreateIndexes:        true,
			DropTargetBeforeSync: true,
		},
	}

	executor := appDataSyncJobExecutor{app: application}
	err := executor.prepareDataSyncDropRecreateMapping(
		context.Background(),
		syncjob.ExecutionRequest{Run: syncjob.RunRecord{ID: "run-1"}},
		migrationDef,
		mapping,
		source,
		target,
		nil,
	)
	if err != nil {
		t.Fatalf("prepareDataSyncDropRecreateMapping failed: %v", err)
	}
	executed := fake.executed()
	if len(executed) != 1 || !strings.Contains(executed[0], "DROP TABLE") || !strings.Contains(executed[0], "orders") {
		t.Fatalf("expected DROP TABLE orders, got %#v", executed)
	}

	engineCfg, err := buildDataSyncJobEngineConfig(migrationDef, "run-1", source, target, mapping)
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig failed: %v", err)
	}
	if engineCfg.TargetTableStrategy != "smart" || !engineCfg.DropTargetBeforeSync || !engineCfg.CreateIndexes || engineCfg.AutoAddColumns {
		t.Fatalf("unexpected migration engine config: strategy=%q drop=%v indexes=%v autoAdd=%v",
			engineCfg.TargetTableStrategy, engineCfg.DropTargetBeforeSync, engineCfg.CreateIndexes, engineCfg.AutoAddColumns)
	}

	// Reconcile tasks must force schema recreation + allow no-key inserts into the freshly created target table.
	reconcileDef := migrationDef
	reconcileDef.Kind = syncjob.JobKindReconcile
	reconcileDef.Options.Content = "data"
	reconcileCfg, err := buildDataSyncJobEngineConfig(reconcileDef, "run-2", source, target, mapping)
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig(reconcile) failed: %v", err)
	}
	if !reconcileCfg.ExistingTargetInsertWithoutKey || reconcileCfg.Content != "data" || reconcileCfg.AutoAddColumns {
		t.Fatalf("unexpected reconcile data config: insertWithoutKey=%v content=%q autoAdd=%v",
			reconcileCfg.ExistingTargetInsertWithoutKey, reconcileCfg.Content, reconcileCfg.AutoAddColumns)
	}
	createCfg, err := buildDataSyncJobTargetCreateConfig(reconcileDef, "run-2", source, target, mapping)
	if err != nil {
		t.Fatalf("buildDataSyncJobTargetCreateConfig failed: %v", err)
	}
	if createCfg.Content != "schema" || createCfg.TargetTableStrategy != "smart" || !createCfg.CreateIndexes {
		t.Fatalf("unexpected reconcile create config: content=%q strategy=%q indexes=%v",
			createCfg.Content, createCfg.TargetTableStrategy, createCfg.CreateIndexes)
	}
}

func TestDataSyncJobDropTargetBeforeSync_RefusesDropWhenSourceUnreadableOrSameObject(t *testing.T) {
	fake := &dropTargetFakeDB{
		tableExists:  true,
		sourceColErr: errors.New("source table missing"),
	}
	application := setupDropTargetApp(t, fake)

	source := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "mysql", Host: "10.0.0.1", Port: 3306, User: "root"},
		Database: "src_db",
	}
	target := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "mysql", Host: "10.0.0.2", Port: 3306, User: "root"},
		Database: "dst_db",
	}
	mapping := syncjob.TableMapping{SourceTable: "orders", TargetTable: "orders", Enabled: true}
	definition := syncjob.JobDefinition{
		Kind:            syncjob.JobKindReconcile,
		IncrementalMode: syncjob.IncrementalSnapshot,
		Source:          syncjob.EndpointRef{ConnectionID: "src", Database: "src_db"},
		Target:          syncjob.EndpointRef{ConnectionID: "dst", Database: "dst_db"},
		Mappings:        []syncjob.TableMapping{mapping},
		Options:         syncjob.ExecutionOptions{DropTargetBeforeSync: true},
	}

	executor := appDataSyncJobExecutor{app: application}
	err := executor.prepareDataSyncDropRecreateMapping(context.Background(), syncjob.ExecutionRequest{}, definition, mapping, source, target, nil)
	if err == nil || !strings.Contains(err.Error(), "read source table") {
		t.Fatalf("expected source read error before drop, got %v", err)
	}
	if len(fake.executed()) != 0 {
		t.Fatalf("DROP TABLE must not run when source cannot be read, executed=%#v", fake.executed())
	}

	// Same physical object must be rejected before reading or dropping.
	sameDef := definition
	sameDef.Target = sameDef.Source
	if err := dataSyncJobMappingCanDropAndRecreate(sameDef, mapping, syncengine.ResolveMigrationCapability(source.Config, source.Config), source); err == nil {
		t.Fatal("same physical object must not allow DropTargetBeforeSync")
	}
}

func TestPreflightDropTargetBeforeSync_WarnsInsteadOfBlockingOnIncompatibleOldTarget(t *testing.T) {
	fake := &dropTargetFakeDB{
		tableExists: true,
		sourceCols: []connection.ColumnDefinition{
			{Name: "id", Type: "bigint", Key: "PRI", Nullable: "NO"},
			{Name: "amount", Type: "decimal(12,2)", Nullable: "NO"},
		},
		targetCols: []connection.ColumnDefinition{
			{Name: "completely_different", Type: "text", Nullable: "YES"},
		},
	}
	application := setupDropTargetApp(t, fake)
	session := newMetadataSessionWithMode(application, context.Background(), true)
	defer session.Close()

	source := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "mysql", Host: "10.0.0.1", Port: 3306, User: "root"},
		Database: "src_db",
	}
	target := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "mysql", Host: "10.0.0.2", Port: 3306, User: "root"},
		Database: "dst_db",
	}
	mapping := syncjob.TableMapping{SourceTable: "orders", TargetTable: "orders", Enabled: true}
	definition := syncjob.JobDefinition{
		Kind:            syncjob.JobKindReconcile,
		IncrementalMode: syncjob.IncrementalSnapshot,
		Source:          syncjob.EndpointRef{ConnectionID: "src", Database: "src_db"},
		Target:          syncjob.EndpointRef{ConnectionID: "dst", Database: "dst_db"},
		Mappings:        []syncjob.TableMapping{mapping},
		Options:         syncjob.ExecutionOptions{Content: "data", SyncMode: "insert_update", DropTargetBeforeSync: true},
	}

	issues := application.preflightDataSyncMappingContext(context.Background(), session, definition, source, target, mapping, nil)
	if hasPreflightBlocker(issues) {
		t.Fatalf("expected no blockers when target will be dropped and recreated, got %+v", issues)
	}
	foundWarning := false
	for _, issue := range issues {
		if issue.Code == "target_table_will_be_dropped_and_recreated" && issue.Severity == DataSyncJobPreflightWarning {
			foundWarning = true
		}
	}
	if !foundWarning {
		t.Fatalf("expected target_table_will_be_dropped_and_recreated warning, got %+v", issues)
	}
}

func TestDataSyncJobDropTargetBeforeSync_UsesEndpointTargetSchemaWhenMappingSchemaEmpty(t *testing.T) {
	fake := &dropTargetFakeDB{
		tableExists: true,
		sourceCols:  []connection.ColumnDefinition{{Name: "id", Type: "bigint", Key: "PRI", Nullable: "NO"}},
	}
	application := setupDropTargetApp(t, fake)

	source := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "postgres", Host: "10.0.0.1", Port: 5432, User: "postgres"},
		Database: "src_db",
		Schema:   "public",
	}
	target := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "postgres", Host: "10.0.0.2", Port: 5432, User: "postgres"},
		Database: "dst_db",
		Schema:   "analytics",
	}
	mapping := syncjob.TableMapping{SourceTable: "orders", TargetTable: "orders", Enabled: true}
	definition := syncjob.JobDefinition{
		Kind:            syncjob.JobKindMigration,
		IncrementalMode: syncjob.IncrementalSnapshot,
		Source:          syncjob.EndpointRef{ConnectionID: "src", Database: "src_db", Schema: "public"},
		Target:          syncjob.EndpointRef{ConnectionID: "dst", Database: "dst_db", Schema: "analytics"},
		Mappings:        []syncjob.TableMapping{mapping},
		Options:         syncjob.ExecutionOptions{Content: "both", DropTargetBeforeSync: true},
	}

	executor := appDataSyncJobExecutor{app: application}
	if err := executor.prepareDataSyncDropRecreateMapping(context.Background(), syncjob.ExecutionRequest{Run: syncjob.RunRecord{ID: "run-schema"}}, definition, mapping, source, target, nil); err != nil {
		t.Fatalf("prepareDataSyncDropRecreateMapping failed: %v", err)
	}
	executed := fake.executed()
	if len(executed) != 1 || executed[0] != `DROP TABLE "analytics"."orders"` {
		t.Fatalf("expected DROP TABLE \"analytics\".\"orders\", got %#v", executed)
	}
}

func TestBuildDataSyncJobEngineConfig_CrossSchemaDropTargetEnablesNoPKInsert(t *testing.T) {
	source := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "dameng", Host: "10.0.0.1", Port: 5236, User: "SYSDBA"},
		Database: "XC_YTH",
		Schema:   "XC_YTH",
	}
	target := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "dameng", Host: "10.0.0.2", Port: 5236, User: "SYSDBA"},
		Database: "YTH",
		Schema:   "YTH",
	}
	mapping := syncjob.TableMapping{
		SourceSchema: "XC_YTH",
		SourceTable:  "FC_PROJECT_ZDRY_QUERY",
		TargetSchema: "YTH",
		TargetTable:  "FC_PROJECT_ZDRY_QUERY",
		Enabled:      true,
	}
	reconcileDef := syncjob.JobDefinition{
		Kind:            syncjob.JobKindReconcile,
		IncrementalMode: syncjob.IncrementalSnapshot,
		Source:          syncjob.EndpointRef{ConnectionID: "src", Database: "XC_YTH", Schema: "XC_YTH"},
		Target:          syncjob.EndpointRef{ConnectionID: "dst", Database: "YTH", Schema: "YTH"},
		Mappings:        []syncjob.TableMapping{mapping},
		Options: syncjob.ExecutionOptions{
			Content:              "data",
			SyncMode:             "insert_update",
			DropTargetBeforeSync: true,
		},
	}

	cfg, err := buildDataSyncJobEngineConfig(reconcileDef, "run-cross-schema-no-pk", source, target, mapping)
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig failed: %v", err)
	}
	if !cfg.ExistingTargetInsertWithoutKey {
		t.Fatalf("expected ExistingTargetInsertWithoutKey=true for cross-schema DropTargetBeforeSync reconcile mapping, got false")
	}
	if !cfg.DropTargetBeforeSync {
		t.Fatalf("expected DropTargetBeforeSync=true, got false")
	}
}
