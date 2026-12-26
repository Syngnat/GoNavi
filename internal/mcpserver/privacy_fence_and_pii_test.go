package mcpserver

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/sqlaudit"
)

type fenceTestBackend struct {
	*fakeBackend
	fence               ai.AIFenceSettings
	executeResults      map[string]connection.QueryResult
	inspectSourceResult connection.QueryResult
	sessionsResult      connection.QueryResult
	lockWaitsResult     connection.QueryResult
	auditResult         connection.QueryResult
	savedQueries        []connection.SavedQuery
}

func (f *fenceTestBackend) GetAIFenceSettings() (ai.AIFenceSettings, error) {
	return f.fence, nil
}

func (f *fenceTestBackend) GetEditableSavedConnection(id string) (connection.SavedConnectionView, error) {
	for _, item := range f.savedConnections {
		if item.ID == id {
			return item, nil
		}
	}
	return connection.SavedConnectionView{}, fmt.Errorf("connection %q not found", id)
}

func (f *fenceTestBackend) InspectSQL(_ string, sqlText string) appcore.SQLInspection {
	fields := strings.Fields(strings.TrimSpace(sqlText))
	keyword := "select"
	if len(fields) > 0 {
		keyword = strings.ToLower(fields[0])
	}
	readOnly := keyword == "select" || keyword == "explain" || keyword == "show"
	return appcore.SQLInspection{
		StatementCount: 1,
		ReadOnly:       readOnly,
		Statements: []appcore.SQLStatementInspection{
			{Index: 1, Keyword: keyword, ReadOnly: readOnly},
		},
	}
}

func (f *fenceTestBackend) ExecuteSQLFromMCP(_ context.Context, _ connection.ConnectionConfig, _ string, sqlText string, _ int) connection.QueryResult {
	if res, ok := f.executeResults[strings.TrimSpace(sqlText)]; ok {
		return res
	}
	return connection.QueryResult{Success: false, Message: "unexpected SQL: " + sqlText}
}

func (f *fenceTestBackend) InspectSource(_ context.Context, _ connection.ConnectionConfig, _ appcore.SourceInspectQuery) connection.QueryResult {
	return f.inspectSourceResult
}

func (f *fenceTestBackend) DBListSessions(_ context.Context, _ connection.ConnectionConfig, _ string) connection.QueryResult {
	return f.sessionsResult
}

func (f *fenceTestBackend) DBListLockWaits(_ context.Context, _ connection.ConnectionConfig, _ string) connection.QueryResult {
	return f.lockWaitsResult
}

func (f *fenceTestBackend) GetRecentSQLAuditEvents(_ context.Context, _ int, _ string) connection.QueryResult {
	return f.auditResult
}

func (f *fenceTestBackend) GetSavedQueries(_ context.Context) ([]connection.SavedQuery, error) {
	return f.savedQueries, nil
}

func TestValuePIIPseudonymizationAcrossResultSets(t *testing.T) {
	ai.DefaultPIIPseudonymVault().Reset()
	settings := ai.ResultMaskingSettings{
		Enabled:              true,
		ValuePIIDetection:    true,
		ConsistentPseudonyms: true,
	}
	sets := []connection.ResultSetData{
		{
			StatementIndex: 1,
			Columns:        []string{"order_id", "contact_note", "raw_mobile"},
			Rows: []map[string]interface{}{
				{"order_id": int64(182938475610293847), "contact_note": "客户手机 13812345678 邮箱 bob@example.com", "raw_mobile": "13812345678"},
				{"order_id": int64(182938475610293848), "contact_note": "备用手机 +86-13812345678", "raw_mobile": "13987654321"},
			},
		},
	}

	masked := maskResultSets(settings, "mysql", "SELECT order_id, contact_note, raw_mobile FROM orders", sets)
	rows := masked[0].Rows
	if rows[0]["order_id"] != int64(182938475610293847) {
		t.Fatalf("order_id mutated = %#v", rows[0]["order_id"])
	}
	if rows[0]["raw_mobile"] != "[PHONE_001]" {
		t.Fatalf("row0 raw_mobile = %#v, want [PHONE_001]", rows[0]["raw_mobile"])
	}
	if rows[1]["raw_mobile"] != "[PHONE_002]" {
		t.Fatalf("row1 raw_mobile = %#v, want [PHONE_002]", rows[1]["raw_mobile"])
	}
	note0, _ := rows[0]["contact_note"].(string)
	note1, _ := rows[1]["contact_note"].(string)
	if !strings.Contains(note0, "[PHONE_001]") || !strings.Contains(note0, "[EMAIL_001]") {
		t.Fatalf("note0 = %q, expected [PHONE_001] and [EMAIL_001]", note0)
	}
	if !strings.Contains(note1, "[PHONE_001]") {
		t.Fatalf("note1 = %q, expected +86-13812345678 to map to same [PHONE_001]", note1)
	}
}

func TestPrivacyFenceBlocksExternalMCPAndEnforcesSchemaOnlyAndProdAutoMask(t *testing.T) {
	ai.DefaultPIIPseudonymVault().Reset()
	inner := &fakeBackend{
		savedConnections: []connection.SavedConnectionView{
			{ID: "conn-mcp-blocked", Name: "Internal Payroll", EnvironmentType: "dev", Config: connection.ConnectionConfig{Type: "mysql", Database: "hr"}},
			{ID: "conn-schema-only", Name: "Core Ledger", EnvironmentType: "dev", Config: connection.ConnectionConfig{Type: "mysql", Database: "ledger"}},
			{ID: "conn-prod", Name: "Orders Prod", EnvironmentType: "production", Config: connection.ConnectionConfig{Type: "mysql", Database: "orders"}},
		},
		safetyLevel: ai.PermissionReadWrite,
	}

	fb := &fenceTestBackend{
		fakeBackend: inner,
		executeResults: map[string]connection.QueryResult{
			"SELECT mobile FROM users": {
				Success: true,
				Data: []connection.ResultSetData{
					{
						StatementIndex: 1,
						Columns:        []string{"mobile"},
						Rows:           []map[string]interface{}{{"mobile": "13700137000"}},
					},
				},
			},
		},
		fence: ai.NormalizeAIFenceSettings(ai.AIFenceSettings{
			ProductionAutoFence: true,
			Rules: []ai.ConnectionAIFenceRule{
				{ConnectionID: "conn-mcp-blocked", BlockExternalMCP: true},
				{ConnectionID: "conn-schema-only", Mode: ai.FenceModeSchemaOnly},
			},
		}),
	}

	externalWrapped := wrapPrivacyFenceBackend(fb, true)
	extConns, err := externalWrapped.GetSavedConnections()
	if err != nil {
		t.Fatal(err)
	}
	if len(extConns) != 2 {
		t.Fatalf("external connections = %d, want 2 (conn-mcp-blocked hidden)", len(extConns))
	}
	if _, err := externalWrapped.GetEditableSavedConnection("conn-mcp-blocked"); err == nil {
		t.Fatal("expected external MCP GetEditableSavedConnection(conn-mcp-blocked) to fail")
	}

	builtinWrapped := wrapPrivacyFenceBackend(fb, false)
	builtinConns, err := builtinWrapped.GetSavedConnections()
	if err != nil || len(builtinConns) != 3 {
		t.Fatalf("builtin connections = %d (err=%v), want 3", len(builtinConns), err)
	}

	svc := NewService(builtinWrapped)
	callRes, _, err := svc.ExecuteSQL(context.Background(), nil, executeSQLArgs{
		ConnectionID: "conn-schema-only",
		SQL:          "SELECT mobile FROM users",
	})
	if err != nil {
		t.Fatal(err)
	}
	if callRes == nil || !callRes.IsError {
		t.Fatalf("expected schema-only connection to reject execute_sql, got %#v", callRes)
	}

	dmlRes, _, _ := svc.ExecuteSQL(context.Background(), nil, executeSQLArgs{
		ConnectionID:  "conn-prod",
		SQL:           "DELETE FROM users WHERE id = 1",
		AllowMutating: true,
	})
	if dmlRes == nil || !dmlRes.IsError {
		t.Fatalf("expected production auto-fence to reject DELETE even when global safety=readwrite")
	}

	selectRes, out, err := svc.ExecuteSQL(context.Background(), nil, executeSQLArgs{
		ConnectionID: "conn-prod",
		SQL:          "SELECT mobile FROM users",
	})
	if err != nil || (selectRes != nil && selectRes.IsError) {
		t.Fatalf("production SELECT failed: err=%v res=%#v", err, selectRes)
	}
	if len(out.Results) != 1 || out.Results[0].Rows[0]["mobile"] != "[PHONE_001]" {
		t.Fatalf("expected production auto-fence to pseudonymize mobile to [PHONE_001], got %#v", out.Results)
	}
}

func TestPrivacyFenceEnforcesScriptsSourceSessionsExplainAuditAndLocality(t *testing.T) {
	ai.DefaultPIIPseudonymVault().Reset()
	inner := &fakeBackend{
		savedConnections: []connection.SavedConnectionView{
			{ID: "conn-disabled", Name: "Vault Secret", EnvironmentType: "dev", Config: connection.ConnectionConfig{Type: "mysql", Database: "vault"}},
			{ID: "conn-local", Name: "Local Compliance", EnvironmentType: "dev", Config: connection.ConnectionConfig{Type: "mysql", Database: "compliance"}},
			{ID: "conn-schema-only", Name: "Redis Schema", EnvironmentType: "dev", Config: connection.ConnectionConfig{Type: "redis", Database: "0"}},
			{ID: "conn-prod", Name: "Prod Core", EnvironmentType: "production", Config: connection.ConnectionConfig{Type: "mysql", Database: "core"}},
		},
		safetyLevel: ai.PermissionReadWrite,
		scriptRunResult: connection.QueryResult{
			Success: true,
			Data: appcore.ScriptWorkbenchRunSnapshot{
				RunID:  "run-prod-1",
				Status: "succeeded",
			},
		},
		scriptOutputResult: connection.QueryResult{
			Success: true,
			Data: appcore.ScriptWorkbenchOutputPage{
				OutputIndex: 0,
				Name:        "contacts",
				Columns:     []string{"phone"},
				Rows:        []map[string]any{{"phone": "13812345678"}},
				Total:       1,
				Page:        1,
				PageSize:    20,
			},
		},
	}

	fb := &fenceTestBackend{
		fakeBackend: inner,
		fence: ai.NormalizeAIFenceSettings(ai.AIFenceSettings{
			ProductionAutoFence: true,
			Rules: []ai.ConnectionAIFenceRule{
				{ConnectionID: "conn-disabled", Mode: ai.FenceModeDisabled},
				{ConnectionID: "conn-local", Mode: ai.FenceModeLocalOnly},
				{ConnectionID: "conn-schema-only", Mode: ai.FenceModeSchemaOnly},
			},
		}),
		executeResults: map[string]connection.QueryResult{
			"SELECT 1": {
				Success: true,
				Data: []connection.ResultSetData{
					{StatementIndex: 1, Columns: []string{"1"}, Rows: []map[string]interface{}{{"1": 1}}},
				},
			},
		},
		inspectSourceResult: connection.QueryResult{
			Success: true,
			Data:    map[string]any{"value": "contact=13812345678 email=ops@example.com"},
		},
		sessionsResult: connection.QueryResult{
			Success: true,
			Data: connection.SessionListPayload{
				Engine:     "mysql",
				Capability: connection.SessionCapability{Supported: true},
				Sessions: []connection.DatabaseSession{
					{
						Key:        "42",
						SessionID:  "42",
						State:      "active",
						DurationMs: 2500,
						Statement:  "SELECT * FROM users WHERE mobile = '13812345678'",
					},
				},
			},
		},
		lockWaitsResult: connection.QueryResult{Success: true, Data: connection.LockWaitPayload{}},
		auditResult: connection.QueryResult{
			Success: true,
			Data: sqlaudit.Page{
				Total: 3,
				Items: []sqlaudit.Event{
					{ID: "ev-disabled", ConnectionID: "conn-disabled", SQLText: "SELECT secret FROM vault"},
					{ID: "ev-schema", ConnectionID: "conn-schema-only", SQLText: "SELECT val FROM kv"},
					{ID: "ev-prod", ConnectionID: "conn-prod", SQLText: "SELECT * FROM core WHERE mobile = '13812345678'"},
				},
			},
		},
		savedQueries: []connection.SavedQuery{
			{ID: "sq-disabled", ConnectionID: "conn-disabled", Name: "Secret", SQL: "SELECT * FROM vault"},
			{ID: "sq-prod", ConnectionID: "conn-prod", Name: "Lookup", SQL: "SELECT * FROM core WHERE mobile = '13812345678'"},
		},
	}

	wrapped := wrapPrivacyFenceBackend(fb, false)
	svc := NewService(wrapped)

	// 1. Per-run locality isolation: cloud LLM blocked from local_only connection; local loopback allowed.
	cloudCtx := withAgentProviderLocality(context.Background(), false)
	localCtx := withAgentProviderLocality(context.Background(), true)

	if cloudRes, _, _ := svc.ExecuteSQL(cloudCtx, nil, executeSQLArgs{ConnectionID: "conn-local", SQL: "SELECT 1"}); cloudRes == nil || !cloudRes.IsError {
		t.Fatal("expected cloud LLM context to be blocked from local_only connection")
	}
	if localRes, _, err := svc.ExecuteSQL(localCtx, nil, executeSQLArgs{ConnectionID: "conn-local", SQL: "SELECT 1"}); err != nil || (localRes != nil && localRes.IsError) {
		t.Fatalf("expected local loopback context to access local_only connection, err=%v res=%#v", err, localRes)
	}

	// 2. Script workbench: schema_only blocked, ForceReadOnly blocks allowWrite, ForceValueMasking scrubs output rows.
	if res := wrapped.RunScriptWorkbench(localCtx, appcore.ScriptWorkbenchRunRequest{
		Script:      "gonavi.output('x', []);",
		Connections: []appcore.ScriptWorkbenchConnection{{Alias: "db", ConnectionID: "conn-schema-only"}},
	}); res.Success {
		t.Fatal("expected RunScriptWorkbench on schema_only connection to be blocked")
	}
	if res := wrapped.RunScriptWorkbench(localCtx, appcore.ScriptWorkbenchRunRequest{
		Script:      "gonavi.output('x', []);",
		AllowWrite:  true,
		Connections: []appcore.ScriptWorkbenchConnection{{Alias: "db", ConnectionID: "conn-prod"}},
	}); res.Success {
		t.Fatal("expected RunScriptWorkbench with allowWrite=true on ForceReadOnly prod connection to be blocked")
	}
	runRes := wrapped.RunScriptWorkbench(localCtx, appcore.ScriptWorkbenchRunRequest{
		Script:      "gonavi.output('contacts', [{phone:'13812345678'}]);",
		AllowWrite:  false,
		Connections: []appcore.ScriptWorkbenchConnection{{Alias: "db", ConnectionID: "conn-prod"}},
	})
	if !runRes.Success {
		t.Fatalf("expected read-only RunScriptWorkbench on prod to succeed, got %s", runRes.Message)
	}
	outRes := wrapped.GetScriptWorkbenchOutput(localCtx, "run-prod-1", 0, 1, 20)
	if !outRes.Success {
		t.Fatalf("GetScriptWorkbenchOutput failed: %s", outRes.Message)
	}
	outPage, ok := scriptOutputPageFromResult(outRes.Data)
	if !ok || len(outPage.Rows) != 1 || outPage.Rows[0]["phone"] != "[PHONE_001]" {
		t.Fatalf("expected script output PII masked to [PHONE_001], got %#v", outRes.Data)
	}

	// 3. InspectSource: get_entry blocked on schema_only; PII scrubbed on prod ForceValueMasking.
	if srcErrRes, _, _ := svc.InspectSource(localCtx, nil, inspectSourceArgs{
		ConnectionID: "conn-schema-only",
		Kind:         "get_entry",
		Name:         "secret:key",
	}); srcErrRes == nil || !srcErrRes.IsError {
		t.Fatal("expected InspectSource get_entry on schema_only connection to be blocked")
	}
	srcProdRes, srcOut, err := svc.InspectSource(localCtx, nil, inspectSourceArgs{
		ConnectionID: "conn-prod",
		Kind:         "get_entry",
		Name:         "config:key",
	})
	if err != nil || (srcProdRes != nil && srcProdRes.IsError) {
		t.Fatalf("InspectSource on prod failed: err=%v res=%#v", err, srcProdRes)
	}
	if strings.Contains(fmt.Sprintf("%v", srcOut.Data), "13812345678") || !strings.Contains(fmt.Sprintf("%v", srcOut.Data), "[PHONE_001]") {
		t.Fatalf("expected InspectSource output PII scrubbed, got %#v", srcOut.Data)
	}

	// 4. InspectSessions: blocked on schema_only; session SQL PII scrubbed on prod.
	if sessErrRes, _, _ := svc.InspectSessions(localCtx, nil, inspectSessionsArgs{ConnectionID: "conn-schema-only"}); sessErrRes == nil || !sessErrRes.IsError {
		t.Fatal("expected InspectSessions on schema_only connection to be blocked")
	}
	sessProdRes, sessOut, err := svc.InspectSessions(localCtx, nil, inspectSessionsArgs{ConnectionID: "conn-prod"})
	if err != nil || (sessProdRes != nil && sessProdRes.IsError) {
		t.Fatalf("InspectSessions on prod failed: err=%v res=%#v", err, sessProdRes)
	}
	if strings.Contains(fmt.Sprintf("%+v", sessOut), "13812345678") {
		t.Fatalf("expected active session SQL PII scrubbed, got %+v", sessOut)
	}

	// 5. ExplainSQL: blocked on schema_only; analyze=true blocked on ForceReadOnly prod.
	if expSchemaRes, _, _ := svc.ExplainSQL(localCtx, nil, explainSQLArgs{ConnectionID: "conn-schema-only", SQL: "SELECT 1"}); expSchemaRes == nil || !expSchemaRes.IsError {
		t.Fatal("expected ExplainSQL on schema_only connection to be blocked")
	}
	if expAnalyzeRes, _, _ := svc.ExplainSQL(localCtx, nil, explainSQLArgs{ConnectionID: "conn-prod", SQL: "SELECT 1", Analyze: true}); expAnalyzeRes == nil || !expAnalyzeRes.IsError {
		t.Fatal("expected ExplainSQL analyze=true on ForceReadOnly prod connection to be blocked")
	}

	// 6. Audit events & saved queries: fenced connections filtered out and prod SQL PII scrubbed.
	pfBackend := wrapped.(*privacyFenceBackend)
	auditRes := pfBackend.GetRecentSQLAuditEvents(localCtx, 20, "")
	if !auditRes.Success {
		t.Fatalf("GetRecentSQLAuditEvents failed: %s", auditRes.Message)
	}
	var auditPage sqlaudit.Page
	if err := remarshal(auditRes.Data, &auditPage); err != nil {
		t.Fatal(err)
	}
	if len(auditPage.Items) != 1 || auditPage.Items[0].ID != "ev-prod" || strings.Contains(auditPage.Items[0].SQLText, "13812345678") {
		t.Fatalf("expected only scrubbed ev-prod in audit events, got %+v", auditPage.Items)
	}

	savedList, err := pfBackend.GetSavedQueries(localCtx)
	if err != nil {
		t.Fatal(err)
	}
	if len(savedList) != 1 || savedList[0].ID != "sq-prod" || strings.Contains(savedList[0].SQL, "13812345678") {
		t.Fatalf("expected only scrubbed sq-prod in saved queries, got %+v", savedList)
	}
}
