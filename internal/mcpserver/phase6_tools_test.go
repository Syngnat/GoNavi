package mcpserver

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"
	"GoNavi-Wails/internal/connection"
)

func TestPhase6DryRunLockRootMappingDomainAndNonSQLTools(t *testing.T) {
	ai.DefaultPIIPseudonymVault().Reset()
	inner := &fakeBackend{
		savedConnections: []connection.SavedConnectionView{
			{ID: "conn-mysql", Name: "Orders MySQL", EnvironmentType: "production", Config: connection.ConnectionConfig{Type: "mysql", Database: "shop"}},
			{ID: "conn-schema", Name: "Schema Only DB", EnvironmentType: "dev", Config: connection.ConnectionConfig{Type: "postgres", Database: "app"}},
			{ID: "conn-redis", Name: "Cache Redis", EnvironmentType: "dev", Config: connection.ConnectionConfig{Type: "redis", Database: "0"}},
		},
		safetyLevel: ai.PermissionReadOnly,
		maskingSettings: ai.NormalizeResultMaskingSettings(ai.ResultMaskingSettings{
			Enabled:              true,
			ValuePIIDetection:    true,
			ConsistentPseudonyms: true,
			FullMaskFields:       []string{"secret_pin"},
		}),
		tablesResult: connection.QueryResult{
			Success: true,
			Data:    []map[string]any{{"name": "t_order_main"}, {"name": "t_order_item"}, {"name": "t_user_profile"}, {"name": "audit_standalone"}},
		},
		columnsResult: connection.QueryResult{
			Success: true,
			Data: []connection.ColumnDefinition{
				{Name: "id", Type: "BIGINT", Nullable: "NO", Key: "PRI"},
				{Name: "mobile", Type: "VARCHAR(32)", Nullable: "YES"},
				{Name: "pay_status", Type: "TINYINT(1)", Nullable: "NO"},
				{Name: "payload", Type: "JSON", Nullable: "YES"},
			},
		},
		foreignKeysResult: connection.QueryResult{
			Success: true,
			Data: []connection.ForeignKeyDefinition{
				{ColumnName: "order_id", RefTableName: "t_order_main", RefColumnName: "id"},
			},
		},
	}

	fb := &fenceTestBackend{
		fakeBackend: inner,
		fence: ai.NormalizeAIFenceSettings(ai.AIFenceSettings{
			ProductionAutoFence: true,
			Rules: []ai.ConnectionAIFenceRule{
				{ConnectionID: "conn-schema", Mode: ai.FenceModeSchemaOnly},
			},
		}),
		executeResults: map[string]connection.QueryResult{
			"SELECT COUNT(*) AS affected_estimate FROM t_order_main WHERE id = 10": {
				Success: true,
				Data: []connection.ResultSetData{
					{StatementIndex: 1, Columns: []string{"affected_estimate"}, Rows: []map[string]any{{"affected_estimate": int64(1)}}},
				},
			},
			"SELECT t_order_main.*, (1) AS __gn_after_0, ('13812345678') AS __gn_after_1, ('998877') AS __gn_after_2 FROM t_order_main WHERE id = 10 LIMIT 5": {
				Success: true,
				Data: []connection.ResultSetData{
					{
						StatementIndex: 1,
						Columns:        []string{"id", "mobile", "pay_status", "secret_pin", "__gn_after_0", "__gn_after_1", "__gn_after_2"},
						Rows: []map[string]any{{
							"id":           int64(10),
							"mobile":       "13900001111",
							"pay_status":   int64(0),
							"secret_pin":   "112233",
							"__gn_after_0": int64(1),
							"__gn_after_1": "13812345678",
							"__gn_after_2": "998877",
						}},
					},
				},
			},
		},
		sessionsResult: connection.QueryResult{
			Success: true,
			Data: connection.SessionListPayload{
				Engine:     "mysql",
				Capability: connection.SessionCapability{Supported: true},
				Sessions: []connection.DatabaseSession{
					{Key: "101", SessionID: "101", User: "app", State: "active", DurationMs: 9200, Statement: "UPDATE t_order_main SET mobile='13812345678' WHERE id=10"},
					{Key: "102", SessionID: "102", User: "app", State: "lock wait", DurationMs: 4100},
				},
			},
		},
		lockWaitsResult: connection.QueryResult{
			Success: true,
			Data: connection.LockWaitPayload{
				Waits: []connection.DatabaseLockWait{
					{BlockingSessionID: "101", WaitingSessionID: "102", WaitDurationMs: 4100},
				},
			},
		},
		inspectSourceResult: connection.QueryResult{
			Success: true,
			Data: []map[string]any{
				{"name": "order:lock:1"},
				{"name": "order:lock:2"},
				{"name": "order:lock:3"},
				{"name": "order:jwt_secret_token"},
				{"name": "user:profile:1"},
			},
		},
	}

	svc := NewService(wrapPrivacyFenceBackend(fb, false))
	ctx := context.Background()

	// 1. preview_mutation works safely even in global read-only mode (via pure SELECT projection),
	// masks PII in UndoSQL/Diffs on production connections, and blocks schema_only connections.
	if blockedRes, _, _ := svc.PreviewMutation(ctx, nil, previewMutationArgs{
		ConnectionID: "conn-schema",
		SQL:          "DELETE FROM app_users WHERE id = 1",
	}); blockedRes == nil || !blockedRes.IsError {
		t.Fatal("expected preview_mutation blocked on schema_only connection")
	}

	dryRes, dryOut, err := svc.PreviewMutation(ctx, nil, previewMutationArgs{
		ConnectionID: "conn-mysql",
		SQL:          "UPDATE t_order_main SET pay_status = 1, mobile = '13812345678', secret_pin = '998877' WHERE id = 10",
		SampleRows:   5,
	})
	if err != nil || (dryRes != nil && dryRes.IsError) {
		t.Fatalf("PreviewMutation failed: err=%v res=%#v", err, dryRes)
	}
	if dryOut.EstimatedRows != 1 || len(dryOut.Diffs) != 1 || len(dryOut.UndoSQL) != 1 {
		t.Fatalf("unexpected dry-run result: %+v", dryOut)
	}
	if strings.Contains(dryOut.UndoSQL[0], "13900001111") || strings.Contains(dryOut.UndoSQL[0], "112233") {
		t.Fatalf("expected PII and FullMaskFields scrubbed from UndoSQL, got: %s", dryOut.UndoSQL[0])
	}
	rawDiffJSON, _ := json.Marshal(dryOut.Diffs)
	if strings.Contains(string(rawDiffJSON), "13812345678") || strings.Contains(string(rawDiffJSON), "998877") {
		t.Fatalf("expected projected __gn_after values scrubbed for PII and FullMaskFields, got: %s", string(rawDiffJSON))
	}

	// 2. analyze_sql_risk works even on schema_only connections.
	riskRes, riskOut, err := svc.AnalyzeSQLRisk(ctx, nil, analyzeSQLRiskArgs{
		ConnectionID: "conn-schema",
		SQL:          "CREATE INDEX idx_orders_uid ON t_orders(uid)",
	})
	if err != nil || (riskRes != nil && riskRes.IsError) || riskOut.Severity != "high" {
		t.Fatalf("AnalyzeSQLRisk unexpected: err=%v res=%#v out=%+v", err, riskRes, riskOut)
	}

	// 3. diagnose_lock_root builds root blocker tree, scrubs PII, and outputs KILL QUERY playbook.
	lockRes, lockOut, err := svc.DiagnoseLockRoot(ctx, nil, diagnoseLockRootArgs{ConnectionID: "conn-mysql"})
	if err != nil || (lockRes != nil && lockRes.IsError) {
		t.Fatalf("DiagnoseLockRoot failed: err=%v res=%#v", err, lockRes)
	}
	if len(lockOut.RootBlockerTree) != 1 || lockOut.RootBlockerTree[0].CascadeBlockedCount != 1 {
		t.Fatalf("unexpected lock tree: %+v", lockOut)
	}
	if strings.Contains(lockOut.RootBlockerTree[0].Statement, "13812345678") || lockOut.RootBlockerTree[0].SafeCancelPlaybookSQL != "KILL QUERY 101;" {
		t.Fatalf("expected scrubbed statement and KILL QUERY 101 playbook, got %+v", lockOut.RootBlockerTree[0])
	}

	// 4. suggest_type_mapping maps MySQL -> PostgreSQL (TINYINT(1)->BOOLEAN, JSON->JSONB).
	mapRes, mapOut, err := svc.SuggestTypeMapping(ctx, nil, suggestTypeMappingArgs{
		SourceConnectionID: "conn-mysql",
		SourceTable:        "t_order_main",
		TargetDialect:      "postgres",
	})
	if err != nil || (mapRes != nil && mapRes.IsError) {
		t.Fatalf("SuggestTypeMapping failed: err=%v res=%#v", err, mapRes)
	}
	if !strings.Contains(mapOut.TargetDDL, "BOOLEAN") || !strings.Contains(mapOut.TargetDDL, "JSONB") {
		t.Fatalf("expected BOOLEAN and JSONB in target PG DDL:\n%s", mapOut.TargetDDL)
	}

	// 5. cluster_er_domains groups tables by domain prefix and identifies hubs/isolated tables.
	erRes, erOut, err := svc.ClusterERDomains(ctx, nil, clusterERDomainsArgs{ConnectionID: "conn-mysql"})
	if err != nil || (erRes != nil && erRes.IsError) || erOut.TotalTables != 4 || len(erOut.Domains) < 2 {
		t.Fatalf("ClusterERDomains unexpected: err=%v out=%+v", err, erOut)
	}

	// 6. diagnose_nonsql_source detects hotspot prefix and secret key pattern on Redis.
	nsRes, nsOut, err := svc.DiagnoseNonSQLSource(ctx, nil, diagnoseNonSQLSourceArgs{ConnectionID: "conn-redis"})
	if err != nil || (nsRes != nil && nsRes.IsError) || len(nsOut.TopPrefixes) == 0 || nsOut.TopPrefixes[0].Prefix != "order" {
		t.Fatalf("DiagnoseNonSQLSource unexpected: err=%v out=%+v", err, nsOut)
	}
	if len(nsOut.Findings) == 0 {
		t.Fatalf("expected Redis secret key pattern flagged in Findings, got %+v", nsOut)
	}
}

func TestWorkbenchActionToolCatalogEmitsNonExecutingProposal(t *testing.T) {
	cat := NewWorkbenchActionToolCatalog()
	ctx := context.Background()
	_, exec, err := cat.Resolve(ctx, "open_workbench_action")
	if err != nil {
		t.Fatalf("Resolve open_workbench_action: %v", err)
	}
	res, err := exec.Execute(ctx, runharness.ToolExecutionRequest{
		ToolName:  "open_workbench_action",
		Arguments: json.RawMessage(`{"action":"open_query_tab","title":"复查退款订单","connectionId":"conn-1","sql":"SELECT * FROM t_refund LIMIT 20"}`),
	})
	if err != nil || res.Status != "completed" {
		t.Fatalf("Execute open_workbench_action: err=%v res=%+v", err, res)
	}
	proposal, ok := res.Value.(WorkbenchActionProposal)
	if !ok {
		t.Fatalf("expected WorkbenchActionProposal value, got %T (%#v)", res.Value, res.Value)
	}
	if proposal.ProposalKind != "gonavi_workbench_action" || proposal.Action != "open_query_tab" || proposal.Title != "复查退款订单" {
		t.Fatalf("unexpected proposal: %+v", proposal)
	}
}
