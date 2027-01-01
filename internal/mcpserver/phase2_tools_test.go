package mcpserver

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/plugin"
	"GoNavi-Wails/internal/sqlaudit"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type phase2TestBackend struct {
	*fakeBackend
	connectionsByID map[string]connection.SavedConnectionView
	tablesByConn    map[string][]string
	colsByTable     map[string][]connection.ColumnDefinition
	fksByTable      map[string][]connection.ForeignKeyDefinition
	idxByTable      map[string][]connection.IndexDefinition
	ddlByTable      map[string]string
	sessionsRes     connection.QueryResult
	lockWaitsRes    connection.QueryResult
	auditRes        connection.QueryResult
	savedQueries    []connection.SavedQuery
	exportDir       string
	pluginMgr       *plugin.Manager
	skillMgr        *plugin.Manager
	queryHook       func(sql string) (connection.QueryResult, bool)
}

func (b *phase2TestBackend) GetEditableSavedConnection(id string) (connection.SavedConnectionView, error) {
	if view, ok := b.connectionsByID[id]; ok {
		return view, nil
	}
	return b.fakeBackend.GetEditableSavedConnection(id)
}

func (b *phase2TestBackend) DBGetTables(_ context.Context, cfg connection.ConnectionConfig, _ string) connection.QueryResult {
	if tables, ok := b.tablesByConn[cfg.ID]; ok {
		return connection.QueryResult{Success: true, Data: tables}
	}
	return b.fakeBackend.tablesResult
}

func (b *phase2TestBackend) DBGetColumns(_ context.Context, cfg connection.ConnectionConfig, _ string, tableName string) connection.QueryResult {
	if cols, ok := b.colsByTable[cfg.ID+":"+tableName]; ok {
		return connection.QueryResult{Success: true, Data: cols}
	}
	if cols, ok := b.colsByTable[tableName]; ok {
		return connection.QueryResult{Success: true, Data: cols}
	}
	return b.fakeBackend.columnsResult
}

func (b *phase2TestBackend) DBGetForeignKeys(_ context.Context, _ connection.ConnectionConfig, _ string, tableName string) connection.QueryResult {
	if fks, ok := b.fksByTable[tableName]; ok {
		return connection.QueryResult{Success: true, Data: fks}
	}
	return connection.QueryResult{Success: true, Data: []connection.ForeignKeyDefinition{}}
}

func (b *phase2TestBackend) DBGetIndexes(_ context.Context, cfg connection.ConnectionConfig, _ string, tableName string) connection.QueryResult {
	if idx, ok := b.idxByTable[cfg.ID+":"+tableName]; ok {
		return connection.QueryResult{Success: true, Data: idx}
	}
	return connection.QueryResult{Success: true, Data: []connection.IndexDefinition{}}
}

func (b *phase2TestBackend) DBShowCreateTable(_ context.Context, _ connection.ConnectionConfig, _ string, tableName string) connection.QueryResult {
	if ddl, ok := b.ddlByTable[tableName]; ok {
		return connection.QueryResult{Success: true, Data: ddl}
	}
	return b.fakeBackend.ddlResult
}

func (b *phase2TestBackend) DBListSessions(context.Context, connection.ConnectionConfig, string) connection.QueryResult {
	return b.sessionsRes
}

func (b *phase2TestBackend) DBListLockWaits(context.Context, connection.ConnectionConfig, string) connection.QueryResult {
	return b.lockWaitsRes
}

func (b *phase2TestBackend) GetRecentSQLAuditEvents(context.Context, int, string) connection.QueryResult {
	return b.auditRes
}

func (b *phase2TestBackend) GetSavedQueries(context.Context) ([]connection.SavedQuery, error) {
	return b.savedQueries, nil
}

func (b *phase2TestBackend) MCPExportRootDir() string {
	return b.exportDir
}

func (b *phase2TestBackend) PluginManager(context.Context) (*plugin.Manager, error) {
	return b.pluginMgr, nil
}

func (b *phase2TestBackend) PluginSkillManager(context.Context) (*plugin.Manager, error) {
	return b.skillMgr, nil
}

func (b *phase2TestBackend) ExecuteSQLFromMCP(ctx context.Context, cfg connection.ConnectionConfig, dbName string, sqlText string, maxRows int) connection.QueryResult {
	if b.queryHook != nil {
		if res, handled := b.queryHook(sqlText); handled {
			return res
		}
	}
	return b.fakeBackend.ExecuteSQLFromMCP(ctx, cfg, dbName, sqlText, maxRows)
}

func newPhase2Session(t *testing.T, server *mcp.Server) (*mcp.ClientSession, func()) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	clientTransport, serverTransport := mcp.NewInMemoryTransports()
	serverSession, err := server.Connect(ctx, serverTransport, nil)
	if err != nil {
		cancel()
		t.Fatalf("server connect: %v", err)
	}
	client := mcp.NewClient(&mcp.Implementation{Name: "phase2-test", Version: "1.0.0"}, nil)
	clientSession, err := client.Connect(ctx, clientTransport, nil)
	if err != nil {
		_ = serverSession.Close()
		cancel()
		t.Fatalf("client connect: %v", err)
	}
	cleanup := func() {
		_ = clientSession.Close()
		_ = serverSession.Close()
		cancel()
	}
	return clientSession, cleanup
}

func TestPhase2SearchERJoinPathAndSchemaDiffTools(t *testing.T) {
	backend := &phase2TestBackend{
		fakeBackend: &fakeBackend{
			objectsResult: connection.QueryResult{
				Success: true,
				Data: []connection.DatabaseObject{
					{Name: "users", Type: "table", Comment: "Customer accounts"},
					{Name: "orders", Type: "table", Comment: "Sales orders"},
					{Name: "order_items", Type: "table", Comment: "Order line items"},
					{Name: "v_active_orders", Type: "view", Comment: "Active order summary"},
				},
			},
			allColumnsResult: connection.QueryResult{
				Success: true,
				Data: []connection.ColumnDefinitionWithTable{
					{TableName: "users", Name: "id", Type: "bigint"},
					{TableName: "users", Name: "email", Type: "varchar(120)", Comment: "User email address"},
					{TableName: "orders", Name: "id", Type: "bigint"},
					{TableName: "orders", Name: "user_id", Type: "bigint"},
				},
			},
		},
		connectionsByID: map[string]connection.SavedConnectionView{
			"src": {ID: "src", Name: "Source", Config: connection.ConnectionConfig{ID: "src", Type: "mysql", Database: "shop"}},
			"tgt": {ID: "tgt", Name: "Target", Config: connection.ConnectionConfig{ID: "tgt", Type: "mysql", Database: "shop"}},
		},
		tablesByConn: map[string][]string{
			"src": {"users", "orders", "order_items", "audit_extra_src"},
			"tgt": {"users", "orders", "legacy_tgt_only"},
		},
		colsByTable: map[string][]connection.ColumnDefinition{
			"src:users": {
				{Name: "id", Type: "bigint", Key: "PRI", Nullable: "NO"},
				{Name: "email", Type: "varchar(255)", Nullable: "NO"},
				{Name: "nickname", Type: "varchar(64)", Nullable: "YES"},
			},
			"tgt:users": {
				{Name: "id", Type: "bigint", Key: "PRI", Nullable: "NO"},
				{Name: "email", Type: "varchar(120)", Nullable: "NO"},
				{Name: "legacy_flag", Type: "tinyint", Nullable: "YES"},
			},
			"orders": {
				{Name: "id", Type: "bigint", Key: "PRI", Nullable: "NO"},
				{Name: "user_id", Type: "bigint", Nullable: "NO"},
			},
			"order_items": {
				{Name: "id", Type: "bigint", Key: "PRI", Nullable: "NO"},
				{Name: "order_id", Type: "bigint", Nullable: "NO"},
			},
		},
		fksByTable: map[string][]connection.ForeignKeyDefinition{
			"orders": {{ColumnName: "user_id", RefTableName: "users", RefColumnName: "id", ConstraintName: "fk_orders_user"}},
		},
		ddlByTable: map[string]string{
			"audit_extra_src": "CREATE TABLE audit_extra_src (id BIGINT PRIMARY KEY)",
		},
	}

	server := NewServer(backend)

	// 1. search_objects (regex + type filter)
	searchObjRes := callServerTool(t, server, "search_objects", map[string]any{
		"connectionId": "src",
		"query":        "^order",
		"regex":        true,
		"objectTypes":  []string{"table"},
	})
	if searchObjRes.IsError {
		t.Fatalf("search_objects failed: %#v", searchObjRes.Content)
	}
	objJSON := marshalStructuredContent(t, searchObjRes.StructuredContent)
	if !strings.Contains(objJSON, `"orders"`) || !strings.Contains(objJSON, `"order_items"`) || strings.Contains(objJSON, `"v_active_orders"`) {
		t.Fatalf("unexpected search_objects payload: %s", objJSON)
	}

	// 2. search_columns
	searchColRes := callServerTool(t, server, "search_columns", map[string]any{
		"connectionId": "src",
		"query":        "email",
	})
	if searchColRes.IsError {
		t.Fatalf("search_columns failed: %#v", searchColRes.Content)
	}
	if !strings.Contains(marshalStructuredContent(t, searchColRes.StructuredContent), `"email"`) {
		t.Fatalf("expected email column in search_columns result")
	}

	// 3. get_er_graph (with inferred edges) & find_join_path (2-hop users <-> order_items via orders)
	erRes := callServerTool(t, server, "get_er_graph", map[string]any{
		"connectionId":    "src",
		"includeInferred": true,
	})
	if erRes.IsError {
		t.Fatalf("get_er_graph failed: %#v", erRes.Content)
	}
	erJSON := marshalStructuredContent(t, erRes.StructuredContent)
	if !strings.Contains(erJSON, `"fk_orders_user"`) || !strings.Contains(erJSON, `"inferred":true`) {
		t.Fatalf("expected explicit FK and inferred edge in ER graph: %s", erJSON)
	}

	joinRes := callServerTool(t, server, "find_join_path", map[string]any{
		"connectionId": "src",
		"fromTable":    "users",
		"toTable":      "order_items",
	})
	if joinRes.IsError {
		t.Fatalf("find_join_path failed: %#v", joinRes.Content)
	}
	joinJSON := marshalStructuredContent(t, joinRes.StructuredContent)
	if !strings.Contains(joinJSON, `"found":true`) || !strings.Contains(joinJSON, `"hops":2`) || !strings.Contains(joinJSON, "JOIN order_items") {
		t.Fatalf("unexpected join path: %s", joinJSON)
	}

	// 4. diff_schema (safe review DDL comments out DROP statements)
	diffRes := callServerTool(t, server, "diff_schema", map[string]any{
		"sourceConnectionId": "src",
		"targetConnectionId": "tgt",
	})
	if diffRes.IsError {
		t.Fatalf("diff_schema failed: %#v", diffRes.Content)
	}
	diffJSON := marshalStructuredContent(t, diffRes.StructuredContent)
	if !strings.Contains(diffJSON, `"audit_extra_src"`) || !strings.Contains(diffJSON, `"legacy_tgt_only"`) || !strings.Contains(diffJSON, "ADD COLUMN") || !strings.Contains(diffJSON, "-- [REVIEW REQUIRED]") {
		t.Fatalf("unexpected diff_schema output: %s", diffJSON)
	}
}

func TestPhase2ExplainProfileSessionsAndSafeExportTools(t *testing.T) {
	exportDir := t.TempDir()
	backend := &phase2TestBackend{
		fakeBackend: &fakeBackend{
			safetyLevel: ai.PermissionReadOnly,
			editableConnection: connection.SavedConnectionView{
				ID:     "dev",
				Config: connection.ConnectionConfig{ID: "dev", Type: "mysql", Database: "app"},
			},
			inspection: appcore.SQLInspection{
				StatementCount: 1,
				ReadOnly:       true,
				Statements:     []appcore.SQLStatementInspection{{Index: 1, Keyword: "select", ReadOnly: true}},
			},
			queryResult: connection.QueryResult{
				Success: true,
				Data: []connection.ResultSetData{{
					Columns: []string{"id", "type", "key", "Extra", "phone"},
					Rows: []map[string]interface{}{
						{"id": 1, "type": "ALL", "Extra": "Using filesort; Using temporary", "phone": "13800138000"},
						{"id": 2, "type": "ref", "key": "idx_user", "phone": "13900139000"},
					},
				}},
			},
			maskingSettings: ai.ResultMaskingSettings{
				Enabled:        true,
				FullMaskFields: []string{"phone"},
			},
			columnsResult: connection.QueryResult{
				Success: true,
				Data: []connection.ColumnDefinition{
					{Name: "id", Type: "bigint", Key: "PRI", Nullable: "NO"},
					{Name: "phone", Type: "varchar(20)", Nullable: "YES"},
				},
			},
		},
		sessionsRes: connection.QueryResult{
			Success: true,
			Data: connection.SessionListPayload{
				Engine:     "mysql",
				Capability: connection.SessionCapability{Supported: true},
				Sessions: []connection.DatabaseSession{
					{Key: "1", SessionID: "101", State: "Running", DurationMs: 2500, Statement: "SELECT * FROM big_table"},
					{Key: "2", SessionID: "102", State: "Sleep", DurationMs: 5000},
				},
			},
		},
		lockWaitsRes: connection.QueryResult{
			Success: true,
			Data: connection.LockWaitPayload{
				Engine:     "mysql",
				Capability: connection.LockWaitCapability{Supported: true},
				Waits: []connection.DatabaseLockWait{
					{WaitingSessionID: "103", BlockingSessionID: "101"},
					{WaitingSessionID: "104", BlockingSessionID: "103"},
				},
			},
		},
		exportDir: exportDir,
	}

	server := NewServer(backend)

	// 1. explain_sql detects fullTableScan + filesort + temporaryTable
	expRes := callServerTool(t, server, "explain_sql", map[string]any{
		"connectionId": "dev",
		"sql":          "SELECT * FROM users ORDER BY created_at",
	})
	if expRes.IsError {
		t.Fatalf("explain_sql failed: %#v", expRes.Content)
	}
	expJSON := marshalStructuredContent(t, expRes.StructuredContent)
	if !strings.Contains(expJSON, `"fullTableScan":true`) || !strings.Contains(expJSON, `"filesort":true`) || !strings.Contains(expJSON, `"temporaryTable":true`) {
		t.Fatalf("expected scan/sort/temp warnings in explain_sql: %s", expJSON)
	}

	// explain_sql rejects mutating SQL
	backend.inspection.ReadOnly = false
	if badExp := callServerTool(t, server, "explain_sql", map[string]any{"connectionId": "dev", "sql": "DELETE FROM users"}); !badExp.IsError {
		t.Fatalf("expected explain_sql to reject mutating SQL")
	}
	backend.inspection.ReadOnly = true

	// 2. profile_table masks sample phone column and returns column metadata
	profRes := callServerTool(t, server, "profile_table", map[string]any{
		"connectionId": "dev",
		"tableName":    "users",
		"sampleRows":   2,
	})
	if profRes.IsError {
		t.Fatalf("profile_table failed: %#v", profRes.Content)
	}
	profJSON := marshalStructuredContent(t, profRes.StructuredContent)
	if strings.Contains(profJSON, "13800138000") || !strings.Contains(profJSON, `"tableName":"users"`) {
		t.Fatalf("unexpected profile_table payload: %s", profJSON)
	}

	// 3. inspect_sessions identifies active/slow sessions and root blocker "101"
	sessRes := callServerTool(t, server, "inspect_sessions", map[string]any{"connectionId": "dev"})
	if sessRes.IsError {
		t.Fatalf("inspect_sessions failed: %#v", sessRes.Content)
	}
	sessJSON := marshalStructuredContent(t, sessRes.StructuredContent)
	if !strings.Contains(sessJSON, `"rootBlockers":["101"]`) || !strings.Contains(sessJSON, `"slowSessions":1`) {
		t.Fatalf("unexpected inspect_sessions payload: %s", sessJSON)
	}

	// 3. export_query_to_file writes CSV & XLSX strictly inside managed exportDir (sanitizes path traversal) and masks phone
	for _, format := range []string{"csv", "jsonl", "xlsx"} {
		outRes := callServerTool(t, server, "export_query_to_file", map[string]any{
			"connectionId": "dev",
			"sql":          "SELECT id, phone FROM users",
			"format":       format,
			"fileName":     "../../escape-attempt." + format,
		})
		if outRes.IsError {
			t.Fatalf("export_query_to_file(%s) failed: %#v", format, outRes.Content)
		}
		var parsed exportQueryToFileResult
		raw, _ := json.Marshal(outRes.StructuredContent)
		_ = json.Unmarshal(raw, &parsed)
		if filepath.Dir(parsed.FilePath) != exportDir {
			t.Fatalf("exported file escaped managed dir: got %q, want dir %q", parsed.FilePath, exportDir)
		}
		if parsed.RowCount != 2 || parsed.Bytes == 0 {
			t.Fatalf("unexpected export metadata for %s: %#v", format, parsed)
		}
		if format == "csv" || format == "jsonl" {
			content, err := os.ReadFile(parsed.FilePath)
			if err != nil {
				t.Fatalf("read exported %s: %v", format, err)
			}
			if strings.Contains(string(content), "13800138000") {
				t.Fatalf("expected masked phone in exported %s, got:\n%s", format, string(content))
			}
		}
	}
}

func TestPhase2ResourcesPromptsAndOptInGateway(t *testing.T) {
	backend := &phase2TestBackend{
		fakeBackend: &fakeBackend{
			savedConnections: []connection.SavedConnectionView{
				{ID: "dev", Name: "Dev", Config: connection.ConnectionConfig{ID: "dev", Type: "mysql", Database: "shop"}},
				{ID: "prod", Name: "Prod", Config: connection.ConnectionConfig{ID: "prod", Type: "mysql", Database: "shop"}},
			},
			tablesResult: connection.QueryResult{Success: true, Data: []string{"users"}},
			ddlResult:    connection.QueryResult{Success: true, Data: "CREATE TABLE users (id BIGINT PRIMARY KEY)"},
		},
		connectionsByID: map[string]connection.SavedConnectionView{
			"dev": {ID: "dev", Name: "Dev", Config: connection.ConnectionConfig{ID: "dev", Type: "mysql", Database: "shop"}},
		},
		auditRes: connection.QueryResult{
			Success: true,
			Data: sqlaudit.Page{
				Items: []sqlaudit.Event{
					{ID: "ev-dev", ConnectionID: "dev", SQLText: "SELECT 1"},
					{ID: "ev-prod", ConnectionID: "prod", SQLText: "SELECT secret"},
				},
				Total: 2,
			},
		},
		savedQueries: []connection.SavedQuery{
			{ID: "q-dev", Name: "Dev Revenue", ConnectionID: "dev", SQL: "SELECT 1"},
			{ID: "q-prod", Name: "Prod Secret", ConnectionID: "prod", SQL: "SELECT 2"},
		},
	}

	// Default server: Opt-in workspace gateway MUST be OFF!
	defaultTools := listServerToolNames(t, NewServer(backend))
	assertToolAbsent(t, defaultTools, "get_saved_queries")

	// Scoped server with Opt-in Workspace ON:
	server := NewServerWithOptions(backend, ServerOptions{
		AllowedConnectionIDs:   []string{"dev"},
		ExposeWorkspaceContext: true,
	})
	optInTools := listServerToolNames(t, server)
	assertToolPresent(t, optInTools, "get_saved_queries")

	session, cleanup := newPhase2Session(t, server)
	defer cleanup()
	ctx := context.Background()

	// Check Resources & ResourceTemplates
	connRes, err := session.ReadResource(ctx, &mcp.ReadResourceParams{URI: resourceConnectionsURI})
	if err != nil || len(connRes.Contents) == 0 {
		t.Fatalf("ReadResource connections failed: %v", err)
	}
	if !strings.Contains(connRes.Contents[0].Text, `"dev"`) || strings.Contains(connRes.Contents[0].Text, `"prod"`) {
		t.Fatalf("connections resource violated allowlist: %s", connRes.Contents[0].Text)
	}

	auditRes, err := session.ReadResource(ctx, &mcp.ReadResourceParams{URI: resourceAuditRecentURI})
	if err != nil || len(auditRes.Contents) == 0 {
		t.Fatalf("ReadResource audit failed: %v", err)
	}
	if !strings.Contains(auditRes.Contents[0].Text, `"ev-dev"`) || strings.Contains(auditRes.Contents[0].Text, `"ev-prod"`) {
		t.Fatalf("audit resource violated allowlist: %s", auditRes.Contents[0].Text)
	}

	ddlRes, err := session.ReadResource(ctx, &mcp.ReadResourceParams{URI: "gonavi://connection/dev/table/shop/users/ddl"})
	if err != nil || len(ddlRes.Contents) == 0 || !strings.Contains(ddlRes.Contents[0].Text, "CREATE TABLE users") {
		t.Fatalf("ReadResource table ddl failed: res=%#v err=%v", ddlRes, err)
	}

	savedQRes, err := session.ReadResource(ctx, &mcp.ReadResourceParams{URI: resourceSavedQueriesURI})
	if err != nil || len(savedQRes.Contents) == 0 {
		t.Fatalf("ReadResource saved queries failed: %v", err)
	}
	if !strings.Contains(savedQRes.Contents[0].Text, `"q-dev"`) || strings.Contains(savedQRes.Contents[0].Text, `"q-prod"`) {
		t.Fatalf("saved queries resource violated allowlist: %s", savedQRes.Contents[0].Text)
	}

	// Check Prompts
	promptsList, err := session.ListPrompts(ctx, &mcp.ListPromptsParams{})
	if err != nil || len(promptsList.Prompts) < 5 {
		t.Fatalf("ListPrompts failed or missing prompts: %#v err=%v", promptsList, err)
	}
	promptRes, err := session.GetPrompt(ctx, &mcp.GetPromptParams{
		Name: "sql_optimize",
		Arguments: map[string]string{
			"connectionId": "dev",
			"dbName":       "shop",
			"sql":          "SELECT * FROM users",
		},
	})
	if err != nil || len(promptRes.Messages) == 0 {
		t.Fatalf("GetPrompt(sql_optimize) failed: %v", err)
	}
}

func TestPhase2PluginGatewayReadOnlyAndOptInEnforcement(t *testing.T) {
	packagePath := buildCatalogPackage(t, "./hello", "./hello/gonavi.plugin.json")
	pluginCtx, pluginMgr, pluginCatalog := openCatalogPackage(t, packagePath)
	pluginToolDesc := waitCatalogTool(t, pluginCtx, pluginCatalog)

	skillMgr, skillCatalog, skillCtx := activeSkillCatalog(t, "# Triage Guide\nAlways check server version.")
	skillToolName := firstSkillName(t, skillCtx, skillCatalog)

	backend := &phase2TestBackend{
		fakeBackend: &fakeBackend{
			safetyLevel: ai.PermissionReadOnly,
		},
		pluginMgr: pluginMgr,
		skillMgr:  skillMgr,
	}

	// 1. In ReadOnly safety mode, side_effect_unknown plugin__* tools MUST NOT be exposed, while read_only skills remain available.
	roServer := NewServerWithOptions(backend, ServerOptions{
		ExposePluginTools: true,
	})
	roTools := listServerToolNames(t, roServer)
	assertToolAbsent(t, roTools, pluginToolDesc.Name)
	assertToolPresent(t, roTools, skillToolName)

	// 2. In ReadWrite safety mode, plugin__* tool IS exposed and executes; if safetyLevel is lowered to ReadOnly dynamically, runtime check blocks execution!
	backend.safetyLevel = ai.PermissionReadWrite
	rwServer := NewServerWithOptions(backend, ServerOptions{
		ExposePluginTools: true,
	})
	rwTools := listServerToolNames(t, rwServer)
	assertToolPresent(t, rwTools, pluginToolDesc.Name)
	assertToolPresent(t, rwTools, skillToolName)

	okRes := callServerTool(t, rwServer, pluginToolDesc.Name, map[string]any{"name": "MCP"})
	if okRes.IsError {
		t.Fatalf("expected plugin tool execution in readwrite mode, got error: %#v", okRes.Content)
	}

	backend.safetyLevel = ai.PermissionReadOnly
	blockedRes := callServerTool(t, rwServer, pluginToolDesc.Name, map[string]any{"name": "MCP"})
	if !blockedRes.IsError {
		t.Fatalf("expected plugin tool execution to be blocked after safety downgraded to readonly")
	}
}

func TestPhase2CRHardeningEscapedURIDialectsScopingAndFormulaExport(t *testing.T) {
	exportDir := t.TempDir()
	backend := &phase2TestBackend{
		fakeBackend: &fakeBackend{
			safetyLevel: ai.PermissionReadOnly,
			savedConnections: []connection.SavedConnectionView{
				{ID: "dev", Name: "Dev", Config: connection.ConnectionConfig{ID: "dev", Type: "mysql", Database: "app"}},
				{ID: "mssql-conn", Name: "MSSQL", Config: connection.ConnectionConfig{ID: "mssql-conn", Type: "sqlserver", Database: "app"}},
				{ID: "prod", Name: "Prod", Config: connection.ConnectionConfig{ID: "prod", Type: "postgres", Database: "prod_db"}},
			},
			inspection: appcore.SQLInspection{
				StatementCount: 1,
				ReadOnly:       true,
				Statements:     []appcore.SQLStatementInspection{{Index: 1, Keyword: "select", ReadOnly: true}},
			},
		},
		connectionsByID: map[string]connection.SavedConnectionView{
			"dev":        {ID: "dev", Name: "Dev", Config: connection.ConnectionConfig{ID: "dev", Type: "mysql", Database: "app"}},
			"mssql-conn": {ID: "mssql-conn", Name: "MSSQL", Config: connection.ConnectionConfig{ID: "mssql-conn", Type: "sqlserver", Database: "app"}},
			"prod":       {ID: "prod", Name: "Prod", Config: connection.ConnectionConfig{ID: "prod", Type: "postgres", Database: "prod_db"}},
		},
		tablesByConn: map[string][]string{
			"dev": {"users"},
		},
		colsByTable: map[string][]connection.ColumnDefinition{
			"dev:users": {
				{Name: "id", Type: "bigint", Key: "PRI", Nullable: "NO"},
				{Name: "payload", Type: "json", Nullable: "YES"},
			},
		},
		ddlByTable: map[string]string{
			"public/users": "CREATE TABLE \"public/users\" (id INT)",
		},
		savedQueries: []connection.SavedQuery{
			{ID: "q-dev", Name: "Dev Q", ConnectionID: "dev", SQL: "SELECT 1"},
			{ID: "q-unbound", Name: "Unbound Global Q", ConnectionID: "", SQL: "SELECT secret_prod"},
			{ID: "q-prod", Name: "Prod Q", ConnectionID: "prod", SQL: "SELECT prod_only"},
		},
		exportDir: exportDir,
	}

	var executedSQL []string
	backend.queryHook = func(sqlText string) (connection.QueryResult, bool) {
		executedSQL = append(executedSQL, sqlText)
		if strings.Contains(sqlText, "__null_0") {
			// Simulate column aggregate failure to verify COUNT(*) fallback.
			return connection.QueryResult{Success: false, Message: "aggregate unsupported"}, true
		}
		if strings.Contains(sqlText, "SELECT COUNT(*) AS __total_rows") {
			return connection.QueryResult{
				Success: true,
				Data: []connection.ResultSetData{{
					Columns: []string{"__total_rows"},
					Rows:    []map[string]interface{}{{"__total_rows": 42}},
				}},
			}, true
		}
		return connection.QueryResult{
			Success: true,
			Data: []connection.ResultSetData{{
				Columns: []string{"formula", "negative"},
				Rows: []map[string]interface{}{
					{"formula": "=CMD|'/C calc'!A0", "negative": "-42.5"},
				},
			}},
		}, true
	}

	snapshotProvider := func(context.Context) (*runharness.WorkspaceSnapshot, error) {
		return &runharness.WorkspaceSnapshot{
			SchemaVersion:    1,
			SourceKind:       runharness.WorkspaceDesktop,
			SourceID:         "desktop",
			SourceInstanceID: "inst-1",
			Revision:         1,
			ActiveTabID:      "tab-prod",
			ActiveContext:    map[string]any{"connectionId": "prod", "sql": "SELECT secret FROM prod"},
			Tabs: []runharness.WorkspaceTab{
				{ID: "tab-dev", Title: "Dev Query", ConnectionID: "dev", Draft: "SELECT 1"},
				{ID: "tab-prod", Title: "Prod Query", ConnectionID: "prod", Draft: "SELECT secret FROM prod"},
			},
			SQLActivity: []runharness.WorkspaceSQLActivity{
				{ID: "act-1", Statement: "SELECT secret_activity FROM prod"},
			},
		}, nil
	}

	server := NewServerWithOptions(backend, ServerOptions{
		AllowedConnectionIDs:      []string{"dev", "mssql-conn"},
		ExposeWorkspaceContext:    true,
		WorkspaceSnapshotProvider: snapshotProvider,
	})
	session, cleanup := newPhase2Session(t, server)
	defer cleanup()
	ctx := context.Background()

	// 1. Escaped %2F in ResourceTemplate URI must unescape cleanly after path splitting.
	ddlRes, err := session.ReadResource(ctx, &mcp.ReadResourceParams{
		URI: "gonavi://connection/dev/table/my%2Fapp/public%2Fusers/ddl",
	})
	if err != nil || len(ddlRes.Contents) == 0 || !strings.Contains(ddlRes.Contents[0].Text, `CREATE TABLE "public/users"`) {
		t.Fatalf("escaped %%2F resource read failed: res=%#v err=%v", ddlRes, err)
	}

	// 2. explain_sql rejects analyze=true in ReadOnly mode & rejects SQL Server EXPLAIN cleanly.
	if res := callServerTool(t, server, "explain_sql", map[string]any{"connectionId": "dev", "sql": "SELECT 1", "analyze": true}); !res.IsError {
		t.Fatalf("expected explain_sql(analyze=true) to be rejected in ReadOnly mode")
	}
	if res := callServerTool(t, server, "explain_sql", map[string]any{"connectionId": "mssql-conn", "sql": "SELECT 1"}); !res.IsError {
		t.Fatalf("expected explain_sql on sqlserver to return explicit unsupported error")
	}

	// 3. profile_table skips COUNT(DISTINCT json_col), honors sampleRows=0, and falls back to COUNT(*)=42.
	executedSQL = nil
	profRes := callServerTool(t, server, "profile_table", map[string]any{
		"connectionId": "dev",
		"tableName":    "users",
		"sampleRows":   0,
	})
	if profRes.IsError {
		t.Fatalf("profile_table failed: %#v", profRes.Content)
	}
	for _, q := range executedSQL {
		if strings.Contains(q, "COUNT(DISTINCT `payload`)") {
			t.Fatalf("expected JSON column to skip COUNT(DISTINCT), got SQL: %s", q)
		}
		if strings.Contains(q, "LIMIT ") {
			t.Fatalf("expected sampleRows=0 to skip sample query, got SQL: %s", q)
		}
	}
	if profJSON := marshalStructuredContent(t, profRes.StructuredContent); !strings.Contains(profJSON, `"rowCount":42`) {
		t.Fatalf("expected fallback rowCount=42 in profile_table: %s", profJSON)
	}

	// 4. get_saved_queries excludes unbound & disallowed queries under allowlist, and honors includeSql=false.
	sqRes := callServerTool(t, server, "get_saved_queries", map[string]any{"includeSql": false})
	if sqRes.IsError {
		t.Fatalf("get_saved_queries failed: %#v", sqRes.Content)
	}
	sqJSON := marshalStructuredContent(t, sqRes.StructuredContent)
	if !strings.Contains(sqJSON, `"q-dev"`) || strings.Contains(sqJSON, `"q-unbound"`) || strings.Contains(sqJSON, `"q-prod"`) || strings.Contains(sqJSON, "SELECT 1") {
		t.Fatalf("unexpected scoped get_saved_queries(includeSql=false): %s", sqJSON)
	}

	// 5. Workspace snapshot tools exclude prod tabs, prod activeContext, and unattributed SQLActivity.
	tabsRes := callServerTool(t, server, "inspect_workspace_tabs", map[string]any{})
	if tabsRes.IsError {
		t.Fatalf("inspect_workspace_tabs failed: %#v", tabsRes.Content)
	}
	tabsText := extractToolResultText(tabsRes)
	if !strings.Contains(tabsText, "tab-dev") || strings.Contains(tabsText, "tab-prod") || strings.Contains(tabsText, "SELECT secret FROM prod") {
		t.Fatalf("workspace tabs leaked disallowed connection data: %s", tabsText)
	}
	actRes := callServerTool(t, server, "inspect_recent_sql_activity", map[string]any{})
	if strings.Contains(extractToolResultText(actRes), "secret_activity") {
		t.Fatalf("workspace SQL activity leaked unattributed SQL under allowlist: %s", extractToolResultText(actRes))
	}

	// 6. export_query_to_file neutralizes spreadsheet formula injection while preserving negative numbers.
	expFileRes := callServerTool(t, server, "export_query_to_file", map[string]any{
		"connectionId": "dev",
		"sql":          "SELECT formula, negative FROM t",
		"format":       "csv",
	})
	if expFileRes.IsError {
		t.Fatalf("export_query_to_file failed: %#v", expFileRes.Content)
	}
	var exported exportQueryToFileResult
	rawExport, _ := json.Marshal(expFileRes.StructuredContent)
	_ = json.Unmarshal(rawExport, &exported)
	csvBytes, err := os.ReadFile(exported.FilePath)
	if err != nil {
		t.Fatalf("read exported csv: %v", err)
	}
	csvText := string(csvBytes)
	if !strings.Contains(csvText, "'=CMD|'/C calc'!A0") || !strings.Contains(csvText, ",-42.5") {
		t.Fatalf("expected formula neutralization and preserved negative number, got:\n%s", csvText)
	}
}
