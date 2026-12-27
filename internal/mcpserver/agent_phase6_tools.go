package mcpserver

import (
	"context"
	"encoding/json"

	"GoNavi-Wails/internal/ai/runharness"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func (e *agentToolExecutor) executePhase6Tool(
	ctx context.Context,
	name string,
	request runharness.ToolExecutionRequest,
) (runharness.ToolExecutionResult, bool, error) {
	switch name {
	case "analyze_sql_risk":
		var args analyzeSQLRiskArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.AnalyzeSQLRisk(ctx, nil, args)
		})
		return res, true, err
	case "preview_mutation":
		var args previewMutationArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.PreviewMutation(ctx, nil, args)
		})
		return res, true, err
	case "diagnose_lock_root":
		var args diagnoseLockRootArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.DiagnoseLockRoot(ctx, nil, args)
		})
		return res, true, err
	case "suggest_type_mapping":
		var args suggestTypeMappingArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.SuggestTypeMapping(ctx, nil, args)
		})
		return res, true, err
	case "cluster_er_domains":
		var args clusterERDomainsArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.ClusterERDomains(ctx, nil, args)
		})
		return res, true, err
	case "diagnose_nonsql_source":
		var args diagnoseNonSQLSourceArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.DiagnoseNonSQLSource(ctx, nil, args)
		})
		return res, true, err
	default:
		return runharness.ToolExecutionResult{}, false, nil
	}
}

func phase6ToolDescriptors() []runharness.ToolDescriptor {
	readOnly := func(name, description string, schema json.RawMessage) runharness.ToolDescriptor {
		return runharness.ToolDescriptor{
			Name:           name,
			Description:    description,
			InputSchema:    schema,
			Effect:         runharness.ToolEffectReadOnly,
			Capabilities:   []string{"database", "diagnostics", "read_only"},
			MaxResultBytes: 1 << 20,
		}
	}
	return []runharness.ToolDescriptor{
		readOnly(
			"analyze_sql_risk",
			"Evaluate DDL metadata-lock hazards (MySQL online DDL, PostgreSQL CONCURRENTLY, table rebuilds) and DML blast-radius risks before executing schema or data changes.",
			schemaObject([]string{"sql"}, map[string]any{
				"connectionId":  schemaString("optional saved connection ID to infer dialect"),
				"dialect":       schemaString("optional SQL dialect when connectionId is omitted"),
				"sql":           schemaString("DDL or DML SQL statement to inspect"),
				"estimatedRows": map[string]any{"type": "integer", "minimum": 0},
			}),
		),
		readOnly(
			"preview_mutation",
			"Zero-lock dry-run sandbox for single-table UPDATE or DELETE: estimates affected rows, projects Before/After field diffs via read-only SELECT, evaluates lock risks, and generates compensating Undo SQL without mutating data. Always call this before running UPDATE or DELETE.",
			schemaObject([]string{"connectionId", "sql"}, map[string]any{
				"connectionId": schemaString("saved connection ID"),
				"dbName":       schemaString("optional database or schema"),
				"sql":          schemaString("single-table UPDATE or DELETE statement"),
				"sampleRows":   map[string]any{"type": "integer", "minimum": 1, "maximum": 50},
			}),
		),
		readOnly(
			"diagnose_lock_root",
			"Build a multi-hop lock-wait blocking tree to pinpoint root blocker sessions, cascade victim counts, and dialect-safe query cancellation SQL playbooks.",
			schemaObject([]string{"connectionId"}, map[string]any{
				"connectionId": schemaString("saved connection ID"),
				"dbName":       schemaString("optional database name"),
			}),
		),
		readOnly(
			"suggest_type_mapping",
			"Generate heterogeneous DataSync column type mappings, precision warnings, and target CREATE TABLE DDL across MySQL, PostgreSQL, Oracle, SQL Server, ClickHouse, DuckDB, and SQLite.",
			schemaObject([]string{"sourceConnectionId", "sourceTable"}, map[string]any{
				"sourceConnectionId": schemaString("source connection ID"),
				"sourceDbName":       schemaString("optional source database name"),
				"sourceTable":        schemaString("source table name"),
				"targetDialect":      schemaString("target SQL dialect, e.g. postgres, mysql, clickhouse, duckdb, oracle, sqlserver"),
				"targetConnectionId": schemaString("optional target connection ID to auto-detect target dialect"),
			}),
		),
		readOnly(
			"cluster_er_domains",
			"Cluster database tables into cohesive business domains using naming stems and foreign-key centrality, identifying core hub tables and isolated tables.",
			schemaObject([]string{"connectionId"}, map[string]any{
				"connectionId": schemaString("saved connection ID"),
				"dbName":       schemaString("optional database name"),
				"schemaName":   schemaString("optional schema name"),
				"maxTables":    map[string]any{"type": "integer", "minimum": 1, "maximum": 300},
			}),
		),
		readOnly(
			"diagnose_nonsql_source",
			"Audit Redis, Nacos, Message Queue, or Vector DB namespace/prefix hotspots and unencrypted secret key patterns without reading secret payload values.",
			schemaObject([]string{"connectionId"}, map[string]any{
				"connectionId": schemaString("saved non-SQL connection ID"),
				"namespace":    schemaString("optional namespace or Redis DB index"),
				"pattern":      schemaString("optional key or topic filter pattern"),
			}),
		),
	}
}

func agentToolDescriptors() []runharness.ToolDescriptor {
	metadataCapabilities := []string{"database", "metadata"}
	readOnly := func(name, description string, schema json.RawMessage) runharness.ToolDescriptor {
		return runharness.ToolDescriptor{
			Name:           name,
			Description:    description,
			InputSchema:    schema,
			Effect:         runharness.ToolEffectReadOnly,
			Capabilities:   append([]string(nil), metadataCapabilities...),
			MaxResultBytes: 1 << 20,
		}
	}
	items := []runharness.ToolDescriptor{
		readOnly("get_connections", "List saved GoNavi database connections. Use the returned connectionId for subsequent calls.", schemaObject(nil, nil)),
		readOnly("get_server_version", "Read the live database server version for a saved connection. Call this before generating SQL so the statement uses syntax that version already supports.", schemaObject([]string{"connectionId"}, map[string]any{"connectionId": schemaString("saved connection ID")})),
		readOnly("get_databases", "List databases or schemas for a saved connection.", schemaObject([]string{"connectionId"}, map[string]any{"connectionId": schemaString("saved connection ID")})),
		readOnly("get_tables", "List tables and views for a saved connection and optional database.", schemaObject([]string{"connectionId"}, map[string]any{"connectionId": schemaString("saved connection ID"), "dbName": schemaString("optional database or schema")})),
		readOnly("get_views", "List views for a saved connection and optional database.", schemaObject([]string{"connectionId"}, map[string]any{"connectionId": schemaString("saved connection ID"), "dbName": schemaString("optional database or schema")})),
		readOnly("get_objects", "List database objects for a saved connection and optional database.", schemaObject([]string{"connectionId"}, map[string]any{"connectionId": schemaString("saved connection ID"), "dbName": schemaString("optional database or schema"), "objectTypes": map[string]any{"type": "array", "items": map[string]any{"type": "string"}}})),
		readOnly("get_all_columns", "List column definitions for every table in a database.", schemaObject([]string{"connectionId", "dbName"}, map[string]any{"connectionId": schemaString("saved connection ID"), "dbName": schemaString("database or schema")})),
		readOnly("get_columns", "List columns for one table or view.", schemaObject([]string{"connectionId", "tableName"}, map[string]any{"connectionId": schemaString("saved connection ID"), "dbName": schemaString("optional database or schema"), "tableName": schemaString("table or view name")})),
		readOnly("get_indexes", "List indexes for one table.", schemaObject([]string{"connectionId", "tableName"}, map[string]any{"connectionId": schemaString("saved connection ID"), "dbName": schemaString("optional database or schema"), "tableName": schemaString("table name")})),
		readOnly("get_foreign_keys", "List foreign keys for one table.", schemaObject([]string{"connectionId", "tableName"}, map[string]any{"connectionId": schemaString("saved connection ID"), "dbName": schemaString("optional database or schema"), "tableName": schemaString("table name")})),
		readOnly("get_triggers", "List triggers for one table.", schemaObject([]string{"connectionId", "tableName"}, map[string]any{"connectionId": schemaString("saved connection ID"), "dbName": schemaString("optional database or schema"), "tableName": schemaString("table name")})),
		readOnly("get_table_ddl", "Return the CREATE statement for one table or view.", schemaObject([]string{"connectionId", "tableName"}, map[string]any{"connectionId": schemaString("saved connection ID"), "dbName": schemaString("optional database or schema"), "tableName": schemaString("table or view name")})),
		{
			Name:        agentSQLToolName,
			Description: "Execute SQL against a saved connection. The same AI safety controls as the built-in assistant apply: read-only queries, read/write DML, full DDL. Calling this tool is the confirmation; allowMutating is a legacy no-op for allowed SQL.",
			InputSchema: schemaObject([]string{"connectionId", "sql"}, map[string]any{
				"connectionId":     schemaString("saved connection ID"),
				"dbName":           schemaString("optional database or schema"),
				"sql":              schemaString("SQL text"),
				"allowMutating":    map[string]any{"type": "boolean", "description": "legacy hint; Harness approval remains required"},
				"maxRowsPerResult": map[string]any{"type": "integer", "minimum": 0, "maximum": maxRowsPerResultLimit},
			}),
			Effect:         runharness.ToolEffectSideEffectUnknown,
			Capabilities:   []string{"database", "sql", "side_effect_dynamic"},
			MaxResultBytes: 1 << 20,
		},
	}
	items = append(items, phase2ToolDescriptors()...)
	items = append(items, scriptToolDescriptors()...)
	items = append(items, inspectSourceDescriptor())
	items = append(items, phase6ToolDescriptors()...)
	return items
}

func schemaString(description string) map[string]any {
	return map[string]any{"type": "string", "description": description}
}

func schemaObject(required []string, properties map[string]any) json.RawMessage {
	if properties == nil {
		properties = map[string]any{}
	}
	payload := map[string]any{"type": "object", "properties": properties, "additionalProperties": false}
	if len(required) > 0 {
		payload["required"] = required
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return json.RawMessage(`{"type":"object"}`)
	}
	return encoded
}
