package app

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/synccdc"
	"GoNavi-Wails/internal/syncjob"
	mysqldrv "github.com/go-sql-driver/mysql"
	"github.com/jackc/pgx/v5/pgconn"
)

type appTestCDCAdapter struct{}

func (appTestCDCAdapter) Name() string          { return "test-change-stream" }
func (appTestCDCAdapter) SourceTypes() []string { return []string{"test-cdc-source"} }
func (appTestCDCAdapter) Probe(context.Context, connection.ConnectionConfig) (synccdc.Capability, error) {
	return synccdc.Capability{Adapter: "test-change-stream", Supported: true, Ready: true}, nil
}

type appCaptureCDCProbeAdapter struct {
	database string
}

func (a *appCaptureCDCProbeAdapter) Name() string { return "capture-change-stream" }

// Keep the fake on a test-only source key: NewRegistry already owns mongodb via
// the production adapter, while this test resolves the fake explicitly by name.
func (a *appCaptureCDCProbeAdapter) SourceTypes() []string { return []string{"capture-cdc-source"} }
func (a *appCaptureCDCProbeAdapter) Probe(_ context.Context, config connection.ConnectionConfig) (synccdc.Capability, error) {
	a.database = config.Database
	return synccdc.Capability{Adapter: a.Name(), Supported: true, Ready: true}, nil
}
func (a *appCaptureCDCProbeAdapter) BeginSnapshot(context.Context, synccdc.Request) (synccdc.Barrier, error) {
	return synccdc.Barrier{}, nil
}
func (a *appCaptureCDCProbeAdapter) Open(context.Context, synccdc.Request, synccdc.Position) (synccdc.Stream, error) {
	return nil, io.EOF
}
func (appTestCDCAdapter) BeginSnapshot(context.Context, synccdc.Request) (synccdc.Barrier, error) {
	return synccdc.Barrier{}, nil
}
func (appTestCDCAdapter) Open(context.Context, synccdc.Request, synccdc.Position) (synccdc.Stream, error) {
	return nil, io.EOF
}

func TestProbeDataSyncCDCUsesInjectedRegistry(t *testing.T) {
	registry := synccdc.NewRegistry()
	if err := registry.Register(appTestCDCAdapter{}); err != nil {
		t.Fatalf("register test adapter: %v", err)
	}
	application := NewApp()
	application.dataSyncCDCRegistry = registry
	capability, err := application.probeDataSyncCDC(connection.ConnectionConfig{Type: "test-cdc-source"}, "test-change-stream")
	if err != nil {
		t.Fatalf("probeDataSyncCDC returned error: %v", err)
	}
	if !capability.Supported || !capability.Ready || capability.Adapter != "test-change-stream" {
		t.Fatalf("unexpected CDC capability: %#v", capability)
	}
}

func TestProbeDataSyncCDCAutomaticallyResolvesTheSourceAdapter(t *testing.T) {
	registry := synccdc.NewRegistry()
	if err := registry.Register(appTestCDCAdapter{}); err != nil {
		t.Fatalf("register test adapter: %v", err)
	}
	application := NewApp()
	application.dataSyncCDCRegistry = registry
	capability, err := application.probeDataSyncCDC(connection.ConnectionConfig{Type: "test-cdc-source"}, "")
	if err != nil {
		t.Fatalf("probeDataSyncCDC auto resolution returned error: %v", err)
	}
	if capability.Adapter != "test-change-stream" || !capability.Supported || !capability.Ready {
		t.Fatalf("unexpected auto-resolved CDC capability: %#v", capability)
	}
}

func TestDefaultDataSyncCDCRegistryIncludesMongoDB(t *testing.T) {
	names := NewApp().dataSyncCDCAdapters().Names()
	for _, name := range names {
		if name == "mongodb-change-stream" {
			return
		}
	}
	t.Fatalf("default CDC adapters = %#v, want mongodb-change-stream", names)
}

func TestDataSyncCDCProbeUsesSelectedDatabaseInsteadOfSavedDefault(t *testing.T) {
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "capture-source", Name: "capture", Config: connection.ConnectionConfig{ID: "capture-source", Type: "capture-cdc-source", Database: "default_db"},
	}); err != nil {
		t.Fatalf("save mongo connection: %v", err)
	}
	adapter := &appCaptureCDCProbeAdapter{}
	registry := synccdc.NewRegistry()
	if err := registry.Register(adapter); err != nil {
		t.Fatalf("register capture adapter: %v", err)
	}
	application.dataSyncCDCRegistry = registry
	result := application.DataSyncCDCProbe("capture-source", "selected_db", "", "")
	if !result.Success {
		t.Fatalf("probe selected database: %s", result.Message)
	}
	if adapter.database != "selected_db" {
		t.Fatalf("probed database = %q, want selected_db", adapter.database)
	}
}

func TestDataSyncJobPreflightProbesSelectedCDCSourceDatabase(t *testing.T) {
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "capture-source", Name: "capture", Config: connection.ConnectionConfig{ID: "capture-source", Type: "capture-cdc-source", Database: "default_db"},
	}); err != nil {
		t.Fatalf("save source connection: %v", err)
	}
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "capture-target", Name: "target", Config: connection.ConnectionConfig{ID: "capture-target", Type: "mysql", Database: "target_db"},
	}); err != nil {
		t.Fatalf("save target connection: %v", err)
	}
	adapter := &appCaptureCDCProbeAdapter{}
	registry := synccdc.NewRegistry()
	if err := registry.Register(adapter); err != nil {
		t.Fatalf("register capture adapter: %v", err)
	}
	application.dataSyncCDCRegistry = registry

	definition := syncjob.JobDefinition{
		Name: "capture CDC", Lifecycle: syncjob.JobLifecycleReady,
		Kind: syncjob.JobKindReconcile, IncrementalMode: syncjob.IncrementalCDC,
		Source: syncjob.EndpointRef{ConnectionID: "capture-source", Database: "selected_db"},
		Target: syncjob.EndpointRef{ConnectionID: "capture-target", Database: "target_db"},
		Mappings: []syncjob.TableMapping{{
			SourceTable: "events", TargetTable: "events", Enabled: true,
			KeyColumns: []string{"id"}, Columns: []syncjob.ColumnMapping{{Source: "id", Target: "id"}},
		}},
		Options:  syncjob.ExecutionOptions{Content: "data", SyncMode: "insert_update", TargetTableStrategy: "existing_only", BatchSize: 1000, ErrorPolicy: syncjob.ErrorPolicyStop, RetryBackoffMillis: 500},
		Schedule: syncjob.ScheduleSpec{Kind: syncjob.ScheduleManual},
		CDC:      &syncjob.CDCSpec{},
	}
	_ = application.preflightDataSyncJob(definition, time.Now())
	if adapter.database != "selected_db" {
		t.Fatalf("preflight probed database = %q, want selected_db", adapter.database)
	}
}

func TestDefaultDataSyncCDCRegistryIncludesAllBuiltInAdapters(t *testing.T) {
	names := NewApp().dataSyncCDCAdapters().Names()
	present := make(map[string]bool, len(names))
	for _, name := range names {
		present[name] = true
	}
	for _, want := range []string{"mongodb-change-stream", "mysql-binlog", "postgres-logical", "sqlserver-cdc"} {
		if !present[want] {
			t.Fatalf("default CDC adapters = %#v, missing %q", names, want)
		}
	}
}

func TestDataSyncCDCProbeReturnsLocalizedUnsupportedCapabilityForUnregisteredSource(t *testing.T) {
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "oracle-source", Name: "oracle-prod", Config: connection.ConnectionConfig{ID: "oracle-source", Type: "oracle", Database: "ORCL"},
	}); err != nil {
		t.Fatalf("save oracle connection: %v", err)
	}

	desktopResult := application.DataSyncCDCProbe("oracle-source", "ORCL", "", "")
	if !desktopResult.Success {
		t.Fatalf("DataSyncCDCProbe returned failure: %s", desktopResult.Message)
	}
	desktopCap, ok := desktopResult.Data.(synccdc.Capability)
	if !ok {
		t.Fatalf("DataSyncCDCProbe data type = %T, want synccdc.Capability", desktopResult.Data)
	}
	if desktopCap.Supported || desktopCap.Ready {
		t.Fatalf("expected unsupported capability, got %+v", desktopCap)
	}
	if strings.Contains(desktopCap.Reason, "CDC adapter is not registered") {
		t.Fatalf("reason leaked raw English sentinel: %q", desktopCap.Reason)
	}
	if !strings.Contains(desktopCap.Reason, "oracle") || !strings.Contains(desktopCap.Reason, "MySQL") {
		t.Fatalf("reason missing sourceType or supported hint: %q", desktopCap.Reason)
	}

	webResult := application.dataSyncCDCProbeContext(context.Background(), "oracle-source", "ORCL", "", "")
	if !webResult.Success {
		t.Fatalf("dataSyncCDCProbeContext returned failure: %s", webResult.Message)
	}
	webCap, ok := webResult.Data.(synccdc.Capability)
	if !ok || webCap.Supported || webCap.Reason != desktopCap.Reason {
		t.Fatalf("web capability mismatch: got %+v, want %+v", webCap, desktopCap)
	}
}

func TestExecuteMySQLCDCJobRealEndToEnd(t *testing.T) {
	portText := strings.TrimSpace(os.Getenv("GONAVI_TEST_MYSQL_CDC_PORT"))
	if portText == "" {
		t.Skip("set GONAVI_TEST_MYSQL_CDC_PORT to run real MySQL CDC full-stack test")
	}
	port, err := strconv.Atoi(portText)
	if err != nil || port <= 0 {
		t.Fatalf("invalid GONAVI_TEST_MYSQL_CDC_PORT=%q", portText)
	}
	host := strings.TrimSpace(os.Getenv("GONAVI_TEST_MYSQL_CDC_HOST"))
	if host == "" {
		host = "127.0.0.1"
	}
	user := strings.TrimSpace(os.Getenv("GONAVI_TEST_MYSQL_CDC_USER"))
	if user == "" {
		user = "root"
	}
	password := os.Getenv("GONAVI_TEST_MYSQL_CDC_PASSWORD")

	dsnCfg := mysqldrv.NewConfig()
	dsnCfg.User = user
	dsnCfg.Passwd = password
	dsnCfg.Net = "tcp"
	dsnCfg.Addr = fmt.Sprintf("%s:%d", host, port)
	dsnCfg.TLSConfig = "false"
	dsnCfg.AllowNativePasswords = true
	sqlDB, err := sql.Open("mysql", dsnCfg.FormatDSN())
	if err != nil {
		t.Fatalf("open sql db: %v", err)
	}
	defer func() { _ = sqlDB.Close() }()

	setupCtx, setupCancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer setupCancel()
	for _, stmt := range []string{
		"DROP DATABASE IF EXISTS cdc_src",
		"DROP DATABASE IF EXISTS cdc_dst",
		"CREATE DATABASE cdc_src CHARACTER SET utf8mb4",
		"CREATE DATABASE cdc_dst CHARACTER SET utf8mb4",
		"CREATE TABLE cdc_src.orders (id BIGINT UNSIGNED NOT NULL PRIMARY KEY, title VARCHAR(100) NOT NULL, amount DECIMAL(10,2) NOT NULL) ENGINE=InnoDB",
		"CREATE TABLE cdc_dst.orders (id BIGINT UNSIGNED NOT NULL PRIMARY KEY, title VARCHAR(100) NOT NULL, amount DECIMAL(10,2) NOT NULL) ENGINE=InnoDB",
	} {
		if _, execErr := sqlDB.ExecContext(setupCtx, stmt); execErr != nil {
			t.Fatalf("setup SQL %q: %v", stmt, execErr)
		}
	}

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.shutdownDataSyncJobs)
	baseCfg := connection.ConnectionConfig{Type: "mysql", Host: host, Port: port, User: user, Password: password}
	srcCfg := baseCfg
	srcCfg.ID = "mysql-src"
	srcCfg.Database = "cdc_src"
	dstCfg := baseCfg
	dstCfg.ID = "mysql-dst"
	dstCfg.Database = "cdc_dst"
	if _, err := application.SaveConnection(connection.SavedConnectionInput{ID: srcCfg.ID, Name: "mysql-src", Config: srcCfg}); err != nil {
		t.Fatalf("save src connection: %v", err)
	}
	if _, err := application.SaveConnection(connection.SavedConnectionInput{ID: dstCfg.ID, Name: "mysql-dst", Config: dstCfg}); err != nil {
		t.Fatalf("save dst connection: %v", err)
	}

	probe := application.DataSyncCDCProbe(srcCfg.ID, "cdc_src", "", "")
	if !probe.Success {
		t.Fatalf("DataSyncCDCProbe failed: %s", probe.Message)
	}
	probeCap, ok := probe.Data.(synccdc.Capability)
	if !ok || !probeCap.Supported || !probeCap.Ready || probeCap.Adapter != "mysql-binlog" {
		t.Fatalf("unexpected DataSyncCDCProbe capability: %+v", probe.Data)
	}

	definition := syncjob.JobDefinition{
		ID:              "mysql-cdc-e2e",
		Name:            "MySQL CDC E2E",
		Lifecycle:       syncjob.JobLifecycleReady,
		Kind:            syncjob.JobKindReconcile,
		IncrementalMode: syncjob.IncrementalCDC,
		Source:          syncjob.EndpointRef{ConnectionID: srcCfg.ID, Database: "cdc_src"},
		Target:          syncjob.EndpointRef{ConnectionID: dstCfg.ID, Database: "cdc_dst"},
		Mappings: []syncjob.TableMapping{{
			SourceTable: "orders",
			TargetTable: "orders",
			Enabled:     true,
			KeyColumns:  []string{"id"},
			Columns: []syncjob.ColumnMapping{
				{Source: "id", Target: "id"},
				{Source: "title", Target: "title"},
				{Source: "amount", Target: "amount"},
			},
		}},
		Options: syncjob.ExecutionOptions{
			Content:             "data",
			SyncMode:            "insert_update",
			TargetTableStrategy: "existing_only",
			PropagateDeletes:    true,
			BatchSize:           100,
			ErrorPolicy:         syncjob.ErrorPolicyStop,
			RetryBackoffMillis:  500,
		},
		Schedule: syncjob.ScheduleSpec{Kind: syncjob.ScheduleContinuous},
		CDC:      &syncjob.CDCSpec{StartPosition: "latest"},
	}

	preflight := application.preflightDataSyncJob(definition, time.Now())
	if !preflight.Success {
		t.Fatalf("preflight blocked: %+v", preflight.Issues)
	}
	if preflight.Definition.CDC == nil || preflight.Definition.CDC.Adapter != "mysql-binlog" {
		t.Fatalf("preflight resolved adapter = %+v, want mysql-binlog", preflight.Definition.CDC)
	}

	// Also test brand-new missing target table auto-creation with empty Columns (zero manual config!),
	// executing through the REAL DataSyncJobSave -> DataSyncRunStart -> syncjob.Manager -> SQLite Store lifecycle.
	if _, execErr := sqlDB.ExecContext(setupCtx, "DROP TABLE IF EXISTS cdc_dst.orders"); execErr != nil {
		t.Fatalf("drop target table for auto-create test: %v", execErr)
	}
	autoDef := definition
	autoDef.Options.TargetTableStrategy = "smart"
	autoDef.Mappings = []syncjob.TableMapping{{
		SourceTable: "orders",
		TargetTable: "orders",
		Enabled:     true,
		KeyColumns:  []string{"id"},
	}}
	saveRes := application.DataSyncJobSave(autoDef, "")
	if !saveRes.Success {
		t.Fatalf("auto-create MySQL CDC DataSyncJobSave failed: %s (%+v)", saveRes.Message, saveRes.Data)
	}
	savedJob := saveRes.Data.(syncjob.JobDefinition)
	startRes := application.DataSyncRunStart(savedJob.ID, savedJob.Revision, "")
	if !startRes.Success {
		t.Fatalf("DataSyncRunStart failed: %s", startRes.Message)
	}
	run1 := startRes.Data.(syncjob.RunRecord)
	defer func() {
		_ = application.DataSyncRunCancel(run1.ID)
	}()

	// Wait for bootstrap checkpoint to be persisted into the real SQLite store.
	waitForRealCDCCheckpoint(t, application, savedJob.ID, run1.ID, 0)

	// Execute real INSERT, UPDATE, and DELETE on source.
	for _, stmt := range []string{
		"INSERT INTO cdc_src.orders (id, title, amount) VALUES (1, 'first', 10.50), (2, 'second', 20.00)",
		"UPDATE cdc_src.orders SET title = 'first-updated', amount = 15.75 WHERE id = 1",
		"DELETE FROM cdc_src.orders WHERE id = 2",
	} {
		if _, execErr := sqlDB.ExecContext(setupCtx, stmt); execErr != nil {
			t.Fatalf("source mutation %q: %v", stmt, execErr)
		}
	}

	// Poll target table until all 3 transactions converge.
	converged := false
	waitDeadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(waitDeadline) {
		if runRes := application.DataSyncRunGet(run1.ID); runRes.Success {
			if cur := runRes.Data.(syncjob.RunRecord); cur.Status == syncjob.RunStatusFailed {
				t.Fatalf("MySQL CDC run1 failed: %s", cur.Message)
			}
		}
		var count int
		var title, amount string
		if err := sqlDB.QueryRowContext(setupCtx, "SELECT COUNT(*) FROM cdc_dst.orders").Scan(&count); err == nil && count == 1 {
			if err := sqlDB.QueryRowContext(setupCtx, "SELECT title, CAST(amount AS CHAR) FROM cdc_dst.orders WHERE id = 1").Scan(&title, &amount); err == nil {
				if title == "first-updated" && amount == "15.75" {
					converged = true
					break
				}
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	if !converged {
		t.Fatalf("target cdc_dst.orders did not converge (run=%+v)", application.DataSyncRunGet(run1.ID).Data)
	}

	// Cancel run1 cleanly, insert while stopped, then resume from durable SQLite checkpoint.
	cancelAndWaitRun(t, application, run1.ID)
	if _, execErr := sqlDB.ExecContext(setupCtx, "INSERT INTO cdc_src.orders (id, title, amount) VALUES (3, 'after-resume', 30.00)"); execErr != nil {
		t.Fatalf("source insert while stopped: %v", execErr)
	}
	resumeRes := application.DataSyncRunResume(run1.ID)
	if !resumeRes.Success {
		t.Fatalf("DataSyncRunResume failed: %s", resumeRes.Message)
	}
	run2 := resumeRes.Data.(syncjob.RunRecord)
	resumedConverged := false
	waitDeadline = time.Now().Add(10 * time.Second)
	for time.Now().Before(waitDeadline) {
		var title string
		if err := sqlDB.QueryRowContext(setupCtx, "SELECT title FROM cdc_dst.orders WHERE id = 3").Scan(&title); err == nil && title == "after-resume" {
			resumedConverged = true
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	cancelAndWaitRun(t, application, run2.ID)
	if !resumedConverged {
		t.Fatalf("target cdc_dst.orders did not receive resumed row id=3 (run2=%+v)", application.DataSyncRunGet(run2.ID).Data)
	}
	if delRes := application.DataSyncJobDelete(savedJob.ID); !delRes.Success {
		t.Fatalf("DataSyncJobDelete failed: %s", delRes.Message)
	}
}

func TestExecutePostgresCDCJobRealEndToEnd(t *testing.T) {
	portText := strings.TrimSpace(os.Getenv("GONAVI_TEST_PG_CDC_PORT"))
	if portText == "" {
		t.Skip("set GONAVI_TEST_PG_CDC_PORT to run real PostgreSQL CDC full-stack test")
	}
	port, err := strconv.Atoi(portText)
	if err != nil || port <= 0 {
		t.Fatalf("invalid GONAVI_TEST_PG_CDC_PORT=%q", portText)
	}
	host := strings.TrimSpace(os.Getenv("GONAVI_TEST_PG_CDC_HOST"))
	if host == "" {
		host = "127.0.0.1"
	}
	user := strings.TrimSpace(os.Getenv("GONAVI_TEST_PG_CDC_USER"))
	if user == "" {
		user = "postgres"
	}
	password := os.Getenv("GONAVI_TEST_PG_CDC_PASSWORD")
	database := strings.TrimSpace(os.Getenv("GONAVI_TEST_PG_CDC_DB"))
	if database == "" {
		database = "postgres"
	}

	setupCtx, setupCancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer setupCancel()
	pgCfg, err := pgconn.ParseConfig(fmt.Sprintf("host=%s port=%d user=%s dbname=%s sslmode=disable", host, port, user, database))
	if err != nil {
		t.Fatalf("parse pg config: %v", err)
	}
	pgCfg.Password = password
	adminConn, err := pgconn.ConnectConfig(setupCtx, pgCfg)
	if err != nil {
		t.Fatalf("connect pg admin: %v", err)
	}
	defer func() { _ = adminConn.Close(context.Background()) }()

	for _, stmt := range []string{
		"DROP SCHEMA IF EXISTS src_cdc CASCADE",
		"DROP SCHEMA IF EXISTS dst_cdc CASCADE",
		"CREATE SCHEMA src_cdc",
		"CREATE SCHEMA dst_cdc",
		"CREATE TABLE src_cdc.orders (id BIGINT PRIMARY KEY, title TEXT NOT NULL, amount NUMERIC(10,2) NOT NULL)",
		"CREATE TABLE dst_cdc.orders (id BIGINT PRIMARY KEY, title TEXT NOT NULL, amount NUMERIC(10,2) NOT NULL)",
	} {
		if _, execErr := adminConn.Exec(setupCtx, stmt).ReadAll(); execErr != nil {
			t.Fatalf("setup SQL %q: %v", stmt, execErr)
		}
	}

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.shutdownDataSyncJobs)
	baseCfg := connection.ConnectionConfig{Type: "postgres", Host: host, Port: port, User: user, Password: password, Database: database}
	srcCfg := baseCfg
	srcCfg.ID = "pg-src"
	dstCfg := baseCfg
	dstCfg.ID = "pg-dst"
	if _, err := application.SaveConnection(connection.SavedConnectionInput{ID: srcCfg.ID, Name: "pg-src", Config: srcCfg}); err != nil {
		t.Fatalf("save src connection: %v", err)
	}
	if _, err := application.SaveConnection(connection.SavedConnectionInput{ID: dstCfg.ID, Name: "pg-dst", Config: dstCfg}); err != nil {
		t.Fatalf("save dst connection: %v", err)
	}

	probe := application.DataSyncCDCProbe(srcCfg.ID, database, "", "")
	if !probe.Success {
		t.Fatalf("DataSyncCDCProbe failed: %s", probe.Message)
	}
	probeCap, ok := probe.Data.(synccdc.Capability)
	if !ok || !probeCap.Supported || !probeCap.Ready || probeCap.Adapter != "postgres-logical" {
		t.Fatalf("unexpected DataSyncCDCProbe capability: %+v", probe.Data)
	}

	// Use GoNavi UI's real schema-qualified table names (SourceSchema="" + SourceTable="src_cdc.orders")
	// to verify end-to-end matching across synccdc, executor, and ChangeEventSession.
	definition := syncjob.JobDefinition{
		ID:              "pg-cdc-e2e",
		Name:            "PostgreSQL CDC E2E",
		Lifecycle:       syncjob.JobLifecycleReady,
		Kind:            syncjob.JobKindReconcile,
		IncrementalMode: syncjob.IncrementalCDC,
		Source:          syncjob.EndpointRef{ConnectionID: srcCfg.ID, Database: database},
		Target:          syncjob.EndpointRef{ConnectionID: dstCfg.ID, Database: database},
		Mappings: []syncjob.TableMapping{{
			SourceTable: "src_cdc.orders",
			TargetTable: "dst_cdc.orders",
			Enabled:     true,
			KeyColumns:  []string{"id"},
			Columns: []syncjob.ColumnMapping{
				{Source: "id", Target: "id"},
				{Source: "title", Target: "title"},
				{Source: "amount", Target: "amount"},
			},
		}},
		Options: syncjob.ExecutionOptions{
			Content:             "data",
			SyncMode:            "insert_update",
			TargetTableStrategy: "existing_only",
			PropagateDeletes:    true,
			BatchSize:           100,
			ErrorPolicy:         syncjob.ErrorPolicyStop,
			RetryBackoffMillis:  500,
		},
		Schedule: syncjob.ScheduleSpec{Kind: syncjob.ScheduleContinuous},
		CDC:      &syncjob.CDCSpec{StartPosition: "latest"},
	}

	preflight := application.preflightDataSyncJob(definition, time.Now())
	if !preflight.Success {
		t.Fatalf("preflight blocked: %+v", preflight.Issues)
	}
	if preflight.Definition.CDC == nil || preflight.Definition.CDC.Adapter != "postgres-logical" {
		t.Fatalf("preflight resolved adapter = %+v, want postgres-logical", preflight.Definition.CDC)
	}

	// Also verify auto-creating a missing PostgreSQL target table with empty Columns
	// through the REAL DataSyncJobSave -> DataSyncRunStart -> syncjob.Manager -> SQLite Store lifecycle.
	if _, execErr := adminConn.Exec(setupCtx, "DROP TABLE IF EXISTS dst_cdc.orders").ReadAll(); execErr != nil {
		t.Fatalf("drop dst_cdc.orders: %v", execErr)
	}
	autoDef := definition
	autoDef.Options.TargetTableStrategy = "smart"
	autoDef.Mappings = []syncjob.TableMapping{{
		SourceTable: "src_cdc.orders",
		TargetTable: "dst_cdc.orders",
		Enabled:     true,
		KeyColumns:  []string{"id"},
	}}
	saveRes := application.DataSyncJobSave(autoDef, "")
	if !saveRes.Success {
		t.Fatalf("auto-create PG CDC DataSyncJobSave failed: %s (%+v)", saveRes.Message, saveRes.Data)
	}
	savedJob := saveRes.Data.(syncjob.JobDefinition)
	startRes := application.DataSyncRunStart(savedJob.ID, savedJob.Revision, "")
	if !startRes.Success {
		t.Fatalf("PG DataSyncRunStart failed: %s", startRes.Message)
	}
	run1 := startRes.Data.(syncjob.RunRecord)
	defer func() {
		_ = application.DataSyncRunCancel(run1.ID)
	}()

	waitForRealCDCCheckpoint(t, application, savedJob.ID, run1.ID, 0)

	for _, stmt := range []string{
		"INSERT INTO src_cdc.orders (id, title, amount) VALUES (1, 'pg-first', 10.50), (2, 'pg-second', 20.00)",
		"UPDATE src_cdc.orders SET title = 'pg-updated', amount = 15.75 WHERE id = 1",
		"DELETE FROM src_cdc.orders WHERE id = 2",
	} {
		if _, execErr := adminConn.Exec(setupCtx, stmt).ReadAll(); execErr != nil {
			t.Fatalf("source mutation %q: %v", stmt, execErr)
		}
	}

	converged := false
	waitDeadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(waitDeadline) {
		if runRes := application.DataSyncRunGet(run1.ID); runRes.Success {
			if cur := runRes.Data.(syncjob.RunRecord); cur.Status == syncjob.RunStatusFailed {
				t.Fatalf("PG CDC run1 failed: %s", cur.Message)
			}
		}
		res, qErr := adminConn.Exec(setupCtx, "SELECT COUNT(*), COALESCE(MAX(title), ''), COALESCE(MAX(amount::text), '') FROM dst_cdc.orders").ReadAll()
		if qErr == nil && len(res) == 1 && len(res[0].Rows) == 1 && len(res[0].Rows[0]) == 3 {
			cnt := string(res[0].Rows[0][0])
			title := string(res[0].Rows[0][1])
			amount := string(res[0].Rows[0][2])
			if cnt == "1" && title == "pg-updated" && amount == "15.75" {
				converged = true
				break
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	cancelAndWaitRun(t, application, run1.ID)
	if !converged {
		t.Fatalf("target dst_cdc.orders did not converge (run1=%+v)", application.DataSyncRunGet(run1.ID).Data)
	}
	if delRes := application.DataSyncJobDelete(savedJob.ID); !delRes.Success {
		t.Fatalf("PG DataSyncJobDelete failed: %s", delRes.Message)
	}
}

func waitForRealCDCCheckpoint(t *testing.T, application *App, jobID, runID string, minSequence int64) syncjob.Checkpoint {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if runRes := application.DataSyncRunGet(runID); runRes.Success {
			if cur := runRes.Data.(syncjob.RunRecord); cur.Status == syncjob.RunStatusFailed {
				t.Fatalf("CDC run %s failed while waiting for checkpoint: %s", runID, cur.Message)
			}
		}
		if cpRes := application.DataSyncCheckpointGet(jobID); cpRes.Success {
			cp := cpRes.Data.(syncjob.Checkpoint)
			if cp.BatchSequence >= minSequence && strings.TrimSpace(cp.Table) != "" {
				return cp
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("CDC checkpoint was not persisted in real SQLite store (run=%+v)", application.DataSyncRunGet(runID).Data)
	return syncjob.Checkpoint{}
}

func cancelAndWaitRun(t *testing.T, application *App, runID string) {
	t.Helper()
	_ = application.DataSyncRunCancel(runID)
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if runRes := application.DataSyncRunGet(runID); runRes.Success {
			cur := runRes.Data.(syncjob.RunRecord)
			switch cur.Status {
			case syncjob.RunStatusCanceled, syncjob.RunStatusFailed, syncjob.RunStatusSucceeded, syncjob.RunStatusInterrupted:
				return
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
}

type appValidatingCleanupCDCAdapter struct {
	validateErr  error
	cleanupCalls []bool
}

func (a *appValidatingCleanupCDCAdapter) Name() string { return "validating-cleanup-cdc" }
func (a *appValidatingCleanupCDCAdapter) SourceTypes() []string {
	return []string{"validating-cdc-src"}
}
func (a *appValidatingCleanupCDCAdapter) Probe(context.Context, connection.ConnectionConfig) (synccdc.Capability, error) {
	return synccdc.Capability{Adapter: a.Name(), Supported: true, Ready: true}, nil
}
func (a *appValidatingCleanupCDCAdapter) BeginSnapshot(context.Context, synccdc.Request) (synccdc.Barrier, error) {
	return synccdc.Barrier{}, nil
}
func (a *appValidatingCleanupCDCAdapter) Open(context.Context, synccdc.Request, synccdc.Position) (synccdc.Stream, error) {
	return nil, io.EOF
}
func (a *appValidatingCleanupCDCAdapter) ValidateObjects(context.Context, synccdc.Request) error {
	return a.validateErr
}
func (a *appValidatingCleanupCDCAdapter) Cleanup(_ context.Context, _ synccdc.Request, dropPublication bool) error {
	a.cleanupCalls = append(a.cleanupCalls, dropPublication)
	return nil
}

func TestDataSyncCDCPreflightValidatorAndCleanupLifecycle(t *testing.T) {
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "val-src", Name: "val-src", Config: connection.ConnectionConfig{ID: "val-src", Type: "validating-cdc-src", Database: "appdb"},
	}); err != nil {
		t.Fatalf("save source connection: %v", err)
	}
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "val-dst", Name: "val-dst", Config: connection.ConnectionConfig{ID: "val-dst", Type: "mysql", Database: "dst"},
	}); err != nil {
		t.Fatalf("save target connection: %v", err)
	}
	adapter := &appValidatingCleanupCDCAdapter{validateErr: fmt.Errorf("EXEC sys.sp_cdc_enable_table missing for dbo.orders")}
	registry := synccdc.NewRegistry()
	if err := registry.Register(adapter); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	application.dataSyncCDCRegistry = registry

	definition := syncjob.JobDefinition{
		ID:              "cdc-val-job",
		Name:            "CDC validate",
		Lifecycle:       syncjob.JobLifecycleReady,
		Kind:            syncjob.JobKindReconcile,
		IncrementalMode: syncjob.IncrementalCDC,
		Source:          syncjob.EndpointRef{ConnectionID: "val-src", Database: "appdb"},
		Target:          syncjob.EndpointRef{ConnectionID: "val-dst", Database: "dst"},
		Mappings: []syncjob.TableMapping{{
			SourceTable: "orders", TargetTable: "orders", Enabled: true,
			KeyColumns: []string{"id"}, Columns: []syncjob.ColumnMapping{{Source: "id", Target: "id"}},
		}},
		Options:  syncjob.ExecutionOptions{Content: "data", SyncMode: "insert_update", TargetTableStrategy: "existing_only", BatchSize: 100, ErrorPolicy: syncjob.ErrorPolicyStop, RetryBackoffMillis: 500},
		Schedule: syncjob.ScheduleSpec{Kind: syncjob.ScheduleContinuous},
		CDC:      &syncjob.CDCSpec{Adapter: adapter.Name()},
	}
	preflight := application.preflightDataSyncJob(definition, time.Now())
	foundValidatorIssue := false
	for _, issue := range preflight.Issues {
		if issue.Code == "cdc_adapter_not_ready" && strings.Contains(issue.Message, "sp_cdc_enable_table") {
			foundValidatorIssue = true
		}
	}
	if !foundValidatorIssue {
		t.Fatalf("expected object-level validator blocker in preflight, got issues=%+v", preflight.Issues)
	}

	// Verify cleanup hook passes dropPublication=false on checkpoint reset and true on delete.
	application.cleanupDataSyncCDCResources(context.Background(), definition, false)
	application.cleanupDataSyncCDCResources(context.Background(), definition, true)
	if len(adapter.cleanupCalls) != 2 || adapter.cleanupCalls[0] != false || adapter.cleanupCalls[1] != true {
		t.Fatalf("cleanupCalls = %v, want [false true]", adapter.cleanupCalls)
	}

	// Verify relational CDC allows target creation while MongoDB CDC still requires existing targets.
	mysqlCDC := syncjob.JobDefinition{Kind: syncjob.JobKindReconcile, IncrementalMode: syncjob.IncrementalCDC, Source: syncjob.EndpointRef{ConnectionType: "mysql"}}
	pgCDC := syncjob.JobDefinition{Kind: syncjob.JobKindReconcile, IncrementalMode: syncjob.IncrementalCDC, Source: syncjob.EndpointRef{ConnectionType: "postgres"}}
	mongoCDC := syncjob.JobDefinition{Kind: syncjob.JobKindReconcile, IncrementalMode: syncjob.IncrementalCDC, Source: syncjob.EndpointRef{ConnectionType: "mongodb"}}
	if !dataSyncJobCreatesTargets(mysqlCDC) || !dataSyncJobCreatesTargets(pgCDC) {
		t.Fatal("relational CDC sources must allow target auto-creation")
	}
	if dataSyncJobCreatesTargets(mongoCDC) {
		t.Fatal("MongoDB CDC must continue requiring existing targets")
	}
}
