package app

import (
	"context"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/importjob"
	"GoNavi-Wails/internal/webidentity"
)

// 1) Web 运行时引用已保存连接时，调用方私自改写的 Host/Port/Type 不得生效，
//    保存的明文密钥只能合并进「保存配置」的端点，防止凭据外泄/SSRF。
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
		ID:       "conn-1",
		Type:     "mysql",
		Host:     "attacker.example",
		Port:     3306,
		User:     "root",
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
