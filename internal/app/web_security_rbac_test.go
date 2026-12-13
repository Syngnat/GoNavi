package app

import (
	"context"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/importjob"
	"GoNavi-Wails/internal/sqlaudit"
	"GoNavi-Wails/internal/webidentity"
)

//  1. Web 运行时引用已保存连接时，调用方私自改写的 Host/Port/Type 不得生效，
//     保存的明文密钥只能合并进「保存配置」的端点，防止凭据外泄/SSRF。
func TestWebRuntimeSecretResolutionIgnoresCallerOverriddenEndpoint(t *testing.T) {
	store := newFakeAppSecretStore()
	app := NewAppWithSecretStore(store)
	app.configDir = t.TempDir()
	app.webRuntime = true

	repo := newSavedConnectionRepository(app.configDir, store)
	if _, err := repo.Save(connection.SavedConnectionInput{
		ID:   "conn-1",
		Name: "Primary",
		Config: connection.ConnectionConfig{
			ID:       "conn-1",
			Type:     "postgres",
			Host:     "db.internal",
			Port:     5432,
			User:     "postgres",
			Password: "top-secret",
		},
	}); err != nil {
		t.Fatalf("Save returned error: %v", err)
	}

	resolved, err := app.resolveConnectionSecretsContext(context.Background(), connection.ConnectionConfig{
		ID:   "conn-1",
		Type: "mysql",
		Host: "attacker.example",
		Port: 3306,
		User: "root",
		Protection: connection.ConnectionProtectionConfig{
			RestrictDataEdit:        true,
			RestrictStructureEdit:   true,
			RestrictScriptExecution: true,
			RestrictDataImport:      true,
		},
		ReadOnly: true,
	})
	if err != nil {
		t.Fatalf("resolveConnectionSecretsContext returned error: %v", err)
	}
	if resolved.Host != "db.internal" || resolved.Port != 5432 || resolved.Type != "postgres" {
		t.Fatalf("caller-overridden endpoint leaked into resolved config: host=%q port=%d type=%q",
			resolved.Host, resolved.Port, resolved.Type)
	}
	if resolved.Password != "top-secret" {
		t.Fatalf("expected saved password to be merged, got %q", resolved.Password)
	}
	// Web 策略（viewer 强制只读/保护）必须保留，不能因换基座而丢失。
	if !resolved.ReadOnly || !resolved.Protection.RestrictScriptExecution {
		t.Fatalf("web-enforced read-only/protection lost: readonly=%v protection=%+v", resolved.ReadOnly, resolved.Protection)
	}
}

// 2) 只读/脚本受限连接上，ExportQueryWithOptions 不得执行写 CTE / 多语句。
func TestExportQueryWithOptionsBlocksWriteStatementsForRestrictedConnection(t *testing.T) {
	database := &tableClearReconnectFake{}
	installHiveTransferClearDatabase(t, database)
	application := newManagedImportTestApp(t)
	application.webRuntime = true

	config := connection.ConnectionConfig{
		Type: "postgres",
		Host: "db.internal",
		Port: 5432,
		Protection: connection.ConnectionProtectionConfig{
			RestrictDataEdit:        true,
			RestrictStructureEdit:   true,
			RestrictScriptExecution: true,
			RestrictDataImport:      true,
		},
		ReadOnly: true,
	}

	for _, query := range []string{
		"WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x",
		"SELECT 1; DROP TABLE t",
		"SELECT * FROM t INTO new_table",
	} {
		result := application.ExportQueryWithOptions(config, "appdb", query, "export", ExportFileOptions{Format: "csv", JobID: "job-1"})
		if result.Success {
			t.Fatalf("expected export to be blocked for query %q, got success", query)
		}
		if database.execContextCalls != 0 {
			t.Fatalf("no statement must reach the driver for blocked query %q", query)
		}
	}
}

// 3) 受限 Web 身份的连接 ACL 过滤。
func viewerActorCtx(allowed ...string) context.Context {
	return webidentity.WithActor(context.Background(), webidentity.Actor{
		Username:             "viewer",
		Role:                 webidentity.RoleViewer,
		AllowedConnectionIDs: allowed,
	})
}

func TestWebActorCanAccessConnection(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()
	app.webRuntime = true

	ctx := viewerActorCtx("conn-a")
	if !app.webActorCanAccessConnection(ctx, "conn-a") {
		t.Fatal("allowed connection should be accessible")
	}
	if app.webActorCanAccessConnection(ctx, "conn-b") {
		t.Fatal("forbidden connection must not be accessible")
	}
	// 桌面运行时不过滤（恒放行）。
	app.webRuntime = false
	if !app.webActorCanAccessConnection(ctx, "conn-b") {
		t.Fatal("desktop runtime must not filter by web actor ACL")
	}
	// 无限制的身份（空 ACL）不过滤。
	app.webRuntime = true
	if app.webActorCanAccessConnection(webidentity.WithActor(context.Background(), webidentity.Actor{
		Username: "admin", Role: webidentity.RoleAdmin,
	}), "conn-b") != true {
		t.Fatal("admin must not be filtered")
	}
}

func TestListDMLSnapshotsContextFiltersByActorACL(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()
	app.webRuntime = true

	store := newDMLSnapshotStore(app.configDir)
	if err := store.Append(dmlSnapshotEntry{ID: "snap-a", Connection: "conn-a", Table: "t1"}); err != nil {
		t.Fatal(err)
	}
	if err := store.Append(dmlSnapshotEntry{ID: "snap-b", Connection: "conn-b", Table: "t2"}); err != nil {
		t.Fatal(err)
	}

	ctx := viewerActorCtx("conn-a")
	result := app.ListDMLSnapshotsContext(ctx)
	if !result.Success {
		t.Fatalf("list failed: %s", result.Message)
	}
	summaries, ok := result.Data.([]DMLSnapshotSummary)
	if !ok || len(summaries) != 1 || summaries[0].ID != "snap-a" {
		t.Fatalf("expected only snap-a visible, got %#v", result.Data)
	}

	detail := app.GetDMLSnapshotContext(ctx, "snap-b")
	if detail.Success {
		t.Fatal("forbidden snapshot detail must not be returned")
	}
	allowed := app.GetDMLSnapshotContext(ctx, "snap-a")
	if !allowed.Success {
		t.Fatalf("allowed snapshot detail should be returned: %s", allowed.Message)
	}
}

func TestGetSavedQueriesContextFiltersByActorACL(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()
	app.webRuntime = true

	if _, err := app.SaveQuery(connection.SavedQuery{Name: "q-a", SQL: "select 1", ConnectionID: "conn-a", DBName: "appdb"}); err != nil {
		t.Fatal(err)
	}
	if _, err := app.SaveQuery(connection.SavedQuery{Name: "q-b", SQL: "select secret from forbidden", ConnectionID: "conn-b", DBName: "appdb"}); err != nil {
		t.Fatal(err)
	}

	queries, err := app.GetSavedQueriesContext(viewerActorCtx("conn-a"))
	if err != nil {
		t.Fatal(err)
	}
	if len(queries) != 1 || queries[0].Name != "q-a" {
		t.Fatalf("expected only q-a visible, got %#v", queries)
	}
}

func TestListImportJobsContextFiltersByActorACL(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()
	app.webRuntime = true

	store, err := app.ensureImportJobStore()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Put(importjob.Job{ID: "job-a", Kind: importjob.KindTable, ConnectionID: "conn-a", Status: importjob.StatusCompleted}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Put(importjob.Job{ID: "job-b", Kind: importjob.KindTable, ConnectionID: "conn-b", Status: importjob.StatusCompleted}); err != nil {
		t.Fatal(err)
	}

	ctx := viewerActorCtx("conn-a")
	list := app.ListImportJobsContext(ctx)
	if !list.Success {
		t.Fatalf("list failed: %s", list.Message)
	}
	jobs, ok := list.Data.([]importjob.Job)
	if !ok || len(jobs) != 1 || jobs[0].ID != "job-a" {
		t.Fatalf("expected only job-a visible, got %#v", list.Data)
	}
	if detail := app.GetImportJobContext(ctx, "job-b"); detail.Success {
		t.Fatal("forbidden import job must not be returned")
	}
}

func TestInspectSavedConnectionHealthContextDeniesForbiddenID(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()
	app.webRuntime = true

	report := app.InspectSavedConnectionHealthContext(viewerActorCtx("conn-a"), "conn-b")
	if report.OverallStatus != connection.ConnectionHealthStatusFailed {
		t.Fatalf("forbidden health probe must fail closed, got %q", report.OverallStatus)
	}

	batch := app.InspectSavedConnectionsHealthContext(viewerActorCtx("conn-a"), []string{"conn-a", "conn-b"})
	if len(batch) != 1 || batch[0].ConnectionID != "conn-a" {
		t.Fatalf("batch health probe must filter forbidden ids, got %#v", batch)
	}
}

func TestWebRuntimeSecretResolutionPreservesSafeRuntimeSelection(t *testing.T) {
	store := newFakeAppSecretStore()
	app := NewAppWithSecretStore(store)
	app.configDir = t.TempDir()
	app.webRuntime = true

	repo := newSavedConnectionRepository(app.configDir, store)
	if _, err := repo.Save(connection.SavedConnectionInput{
		ID:   "mysql-1",
		Name: "MySQL",
		Config: connection.ConnectionConfig{
			ID:       "mysql-1",
			Type:     "mysql",
			Host:     "mysql.internal",
			Port:     3306,
			User:     "app",
			Password: "secret",
			Database: "",
		},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Save(connection.SavedConnectionInput{
		ID:   "sqlite-1",
		Name: "SQLite",
		Config: connection.ConnectionConfig{
			ID:       "sqlite-1",
			Type:     "sqlite",
			Database: "/srv/data/allowed.db",
		},
	}); err != nil {
		t.Fatal(err)
	}

	progressCalls := 0
	req := normalizeRunConfig(connection.ConnectionConfig{
		ID:      "mysql-1",
		Type:    "mysql",
		Host:    "attacker.example",
		Port:    9999,
		Timeout: 9,
	}, "orders_db")
	req.SSH = req.SSH.WithProgressReporter(func(connection.SSHProgressEvent) { progressCalls++ })

	resolved, err := app.resolveConnectionSecretsContext(context.Background(), req)
	if err != nil {
		t.Fatalf("resolveConnectionSecretsContext: %v", err)
	}
	if resolved.Host != "mysql.internal" || resolved.Port != 3306 {
		t.Fatalf("endpoint override leaked: host=%q port=%d", resolved.Host, resolved.Port)
	}
	if resolved.Database != "orders_db" {
		t.Fatalf("expected runtime database selection preserved, got %q", resolved.Database)
	}
	if resolved.Timeout != 9 {
		t.Fatalf("expected runtime timeout preserved, got %d", resolved.Timeout)
	}
	resolved.SSH.ReportProgress("dial", "running")
	if progressCalls != 1 {
		t.Fatalf("expected SSH progress callback preserved, got %d calls", progressCalls)
	}

	// 文件型库绝不能允许覆盖 Database 路径（防越权读本地文件）。
	sqliteResolved, err := app.resolveConnectionSecretsContext(context.Background(), connection.ConnectionConfig{
		ID:       "sqlite-1",
		Type:     "sqlite",
		Database: "/etc/passwd",
	})
	if err != nil {
		t.Fatalf("resolve sqlite: %v", err)
	}
	if sqliteResolved.Database != "/srv/data/allowed.db" {
		t.Fatalf("file database path must not be overridden, got %q", sqliteResolved.Database)
	}

	// Web TestConnection 必须拒绝改写了端点的已保存连接测试请求。
	testRes := app.TestConnection(connection.ConnectionConfig{
		ID:   "mysql-1",
		Type: "mysql",
		Host: "attacker.example",
		Port: 3306,
	})
	if testRes.Success {
		t.Fatal("TestConnection must reject caller-overridden endpoint in web runtime")
	}
}

type exportReadOnlyProbeDB struct {
	fakeExportQueryDB
	readOnlyCalls int
	queryCalls    int
	streamCalls   int
}

func (f *exportReadOnlyProbeDB) QueryContext(_ context.Context, _ string) ([]map[string]interface{}, []string, error) {
	f.queryCalls++
	return []map[string]interface{}{{"id": 1}}, []string{"id"}, nil
}

func (f *exportReadOnlyProbeDB) QueryReadOnlyContext(_ context.Context, _ string) ([]map[string]interface{}, []string, error) {
	f.readOnlyCalls++
	return []map[string]interface{}{{"id": 1}}, []string{"id"}, nil
}

func (f *exportReadOnlyProbeDB) StreamQuery(query string, consumer db.QueryStreamConsumer) error {
	return f.StreamQueryContext(context.Background(), query, consumer)
}

func (f *exportReadOnlyProbeDB) StreamQueryContext(_ context.Context, _ string, consumer db.QueryStreamConsumer) error {
	f.streamCalls++
	if err := consumer.SetColumns([]string{"id"}); err != nil {
		return err
	}
	return consumer.ConsumeRow(map[string]interface{}{"id": 1})
}

var _ db.ReadOnlyQueryContexter = (*exportReadOnlyProbeDB)(nil)
var _ db.StreamQueryExecer = (*exportReadOnlyProbeDB)(nil)

func TestExportQueryWithOptionsEnforcesSavedReadOnlyAndAuditsActor(t *testing.T) {
	probe := &exportReadOnlyProbeDB{}
	installHiveTransferClearDatabase(t, probe)

	store := newFakeAppSecretStore()
	application := newManagedImportTestApp(t)
	application.secretStore = store
	application.webRuntime = true
	application.activateSQLAudit()
	t.Cleanup(func() { application.closeSQLAuditStore() })

	repo := newSavedConnectionRepository(application.configDir, store)
	if _, err := repo.Save(connection.SavedConnectionInput{
		ID:   "prod-ro",
		Name: "Prod RO",
		Config: connection.ConnectionConfig{
			ID:       "prod-ro",
			Type:     "postgres",
			Host:     "db.internal",
			Port:     5432,
			User:     "ro",
			Password: "secret",
			ReadOnly: true,
		},
	}); err != nil {
		t.Fatal(err)
	}

	// 调用方故意省略 ReadOnly=true 且伪造 Type="sqlite"，仍必须按保存快照的 postgres + ReadOnly 拦下。
	callerConfig := connection.ConnectionConfig{ID: "prod-ro", Type: "sqlite", ReadOnly: false}
	ctx := webidentity.WithActor(context.Background(), webidentity.Actor{
		Username:             "alice",
		Role:                 webidentity.RoleAdmin,
		AllowedConnectionIDs: []string{"prod-ro"},
	})
	blocked := application.exportQueryWithOptionsContext(
		ctx,
		callerConfig,
		"appdb",
		"WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d",
		"export",
		ExportFileOptions{Format: "csv", JobID: "job-block"},
	)
	if blocked.Success {
		t.Fatal("saved ReadOnly connection must block writable CTE even when caller omits ReadOnly")
	}
	if probe.readOnlyCalls != 0 || probe.queryCalls != 0 || probe.streamCalls != 0 {
		t.Fatalf("blocked query must not reach driver: ro=%d q=%d stream=%d", probe.readOnlyCalls, probe.queryCalls, probe.streamCalls)
	}

	// 合法 SELECT 在只读连接上必须走 QueryReadOnlyContext，且审计记录带操作人 alice。
	allowed := application.exportQueryWithOptionsContext(
		ctx,
		callerConfig,
		"appdb",
		"SELECT 1 AS id",
		"export",
		ExportFileOptions{Format: "csv", JobID: "job-ok"},
	)
	if !allowed.Success {
		t.Fatalf("expected read-only SELECT export to succeed, got %s", allowed.Message)
	}
	if probe.readOnlyCalls != 1 || probe.streamCalls != 0 {
		t.Fatalf("expected QueryReadOnlyContext to run once instead of StreamQueryContext, got ro=%d stream=%d", probe.readOnlyCalls, probe.streamCalls)
	}

	events := loadSQLAuditEvents(t, application, sqlaudit.Filter{Source: "export_query"})
	foundActor := false
	for _, ev := range events {
		if ev.Source == "export_query" && strings.EqualFold(ev.UserName, "alice") {
			foundActor = true
			break
		}
	}
	if !foundActor {
		t.Fatalf("expected web export_query audit event with actor alice, got %#v", events)
	}
}

func TestWebActorACLStrictIsolationForOrphanQueriesEmptyIDAndHealthRuns(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()
	app.webRuntime = true

	// 受限身份对空 connectionID 必须 fail-closed（隐藏未保存临时连接的快照和导入任务）。
	ctx := viewerActorCtx("conn-a")
	if app.webActorCanAccessConnection(ctx, "") {
		t.Fatal("restricted web actor must not access empty connectionID")
	}

	// 孤儿查询仍保留原连接归属，GetUnboundSavedQueriesContext 必须过滤禁止连接。
	if _, err := app.SaveQuery(connection.SavedQuery{Name: "orphan-a", SQL: "select 1", ConnectionID: "conn-a", OriginalConnectionID: "conn-a", DBName: "appdb"}); err != nil {
		t.Fatal(err)
	}
	if _, err := app.SaveQuery(connection.SavedQuery{Name: "orphan-b", SQL: "select secret", ConnectionID: "conn-b", OriginalConnectionID: "conn-b", DBName: "appdb"}); err != nil {
		t.Fatal(err)
	}
	orphans, err := app.GetUnboundSavedQueriesContext(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(orphans) != 1 || orphans[0].Name != "orphan-a" {
		t.Fatalf("expected only orphan-a visible, got %#v", orphans)
	}

	// 健康检查 run 快照不得泄露禁止连接的 CurrentConnectionID / RemainingConnectionIDs，
	// 且受限身份不能启动或取消包含禁止连接的 run。
	blocked := make(chan struct{})
	app.connectionHealthRunInspect = func(_ context.Context, id string) connection.ConnectionHealthReport {
		<-blocked
		return connection.ConnectionHealthReport{ConnectionID: id, OverallStatus: connection.ConnectionHealthStatusPassed}
	}
	adminRun := app.StartSavedConnectionsHealthRun([]string{"conn-b", "conn-a"})
	time.Sleep(10 * time.Millisecond)

	view := app.GetSavedConnectionsHealthRunContext(ctx, adminRun.RunID)
	if view.CurrentConnectionID == "conn-b" {
		t.Fatalf("forbidden CurrentConnectionID leaked: %#v", view)
	}
	for _, rem := range view.RemainingConnectionIDs {
		if rem == "conn-b" {
			t.Fatalf("forbidden RemainingConnectionID leaked: %#v", view)
		}
	}
	if view.Total != 1 {
		t.Fatalf("expected visible Total=1, got %d (%#v)", view.Total, view)
	}
	if cancelled := app.CancelSavedConnectionsHealthRunContext(ctx, adminRun.RunID); cancelled.RunID != "" {
		t.Fatalf("restricted actor must not cancel run containing forbidden connections, got %#v", cancelled)
	}
	close(blocked)
	app.CancelSavedConnectionsHealthRun(adminRun.RunID)
}
