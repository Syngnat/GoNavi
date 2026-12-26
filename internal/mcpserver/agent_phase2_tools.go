package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func (c *AgentToolCatalog) resolvePhase2Effect(
	_ context.Context,
	name string,
	arguments json.RawMessage,
) (runharness.ToolEffect, bool, error) {
	if name != "explain_sql" {
		return "", false, nil
	}
	var args explainSQLArgs
	if err := decodeAgentToolArguments(arguments, &args); err != nil {
		return "", true, err
	}
	if !args.Analyze {
		return runharness.ToolEffectReadOnly, true, nil
	}
	if c == nil || c.service == nil || c.service.backend == nil {
		return "", true, errors.New("MCP backend is unavailable")
	}
	if normalizeSQLSafetyLevel(c.service.backend.GetSQLSafetyLevel()) == ai.PermissionReadOnly {
		return "", true, fmt.Errorf("%w: EXPLAIN ANALYZE is blocked in read-only AI safety mode; use analyze=false", ErrAgentToolPolicyDenied)
	}
	if view, errRes := c.service.resolveConnection(args.ConnectionID); errRes == nil {
		if fence, fenceErr := c.service.effectiveConnectionPrivacyFence(view); fenceErr == nil && (fence.ForceReadOnly || view.Config.ReadOnly || fence.Mode == ai.FenceModeSchemaOnly) {
			return "", true, fmt.Errorf("%w: EXPLAIN ANALYZE is blocked by connection read-only or privacy fence policy; use analyze=false", ErrAgentToolPolicyDenied)
		}
	}
	return runharness.ToolEffectSideEffect, true, nil
}

func (e *agentToolExecutor) executePhase2Tool(
	ctx context.Context,
	name string,
	request runharness.ToolExecutionRequest,
) (runharness.ToolExecutionResult, bool, error) {
	switch name {
	case "search_objects":
		var args searchObjectsArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.SearchObjects(ctx, nil, args)
		})
		return res, true, err
	case "search_columns":
		var args searchColumnsArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.SearchColumns(ctx, nil, args)
		})
		return res, true, err
	case "get_er_graph":
		var args getERGraphArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.GetERGraph(ctx, nil, args)
		})
		return res, true, err
	case "find_join_path":
		var args findJoinPathArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.FindJoinPath(ctx, nil, args)
		})
		return res, true, err
	case "diff_schema":
		var args diffSchemaArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.DiffSchema(ctx, nil, args)
		})
		return res, true, err
	case "explain_sql":
		res, err := e.executeExplainSQL(ctx, request)
		return res, true, err
	case "profile_table":
		var args profileTableArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.ProfileTable(ctx, nil, args)
		})
		return res, true, err
	case "inspect_sessions":
		var args inspectSessionsArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.InspectSessions(ctx, nil, args)
		})
		return res, true, err
	case "export_query_to_file":
		var args exportQueryToFileArgs
		if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
			return failedAgentToolResult("malformed_tool_call"), true, err
		}
		res, err := e.call(ctx, func() (*mcp.CallToolResult, any, error) {
			return e.catalog.service.ExportQueryToFile(ctx, nil, args)
		})
		return res, true, err
	default:
		return runharness.ToolExecutionResult{}, false, nil
	}
}

func (e *agentToolExecutor) executeExplainSQL(
	ctx context.Context,
	request runharness.ToolExecutionRequest,
) (runharness.ToolExecutionResult, error) {
	var args explainSQLArgs
	if err := decodeAgentToolArguments(request.Arguments, &args); err != nil {
		return failedAgentToolResult("malformed_tool_call"), err
	}
	effect, _, err := e.catalog.resolvePhase2Effect(ctx, "explain_sql", request.Arguments)
	if err != nil {
		return failedAgentToolResult("policy_denied"), err
	}
	if effect == runharness.ToolEffectSideEffect && request.Effect == runharness.ToolEffectReadOnly {
		return failedAgentToolResult("effect_mismatch"), fmt.Errorf("%w: EXPLAIN ANALYZE cannot execute under read_only classification", ErrAgentToolEffect)
	}
	return e.call(ctx, func() (*mcp.CallToolResult, any, error) {
		return e.catalog.service.ExplainSQL(ctx, nil, args)
	})
}

func phase2ToolDescriptors() []runharness.ToolDescriptor {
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
	return []runharness.ToolDescriptor{
		readOnly("search_objects", "Search database objects (tables, views, functions, procedures, triggers, sequences) by keyword or regex without listing the entire database.", schemaObject([]string{"connectionId", "query"}, map[string]any{
			"connectionId": schemaString("saved connection ID"),
			"dbName":       schemaString("optional database or schema"),
			"query":        schemaString("keyword or regex pattern"),
			"regex":        map[string]any{"type": "boolean"},
			"objectTypes":  map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
			"limit":        map[string]any{"type": "integer", "minimum": 1, "maximum": maxSearchLimit},
		})),
		readOnly("search_columns", "Search column definitions across tables by column name, type, or comment keyword/regex.", schemaObject([]string{"connectionId", "query"}, map[string]any{
			"connectionId": schemaString("saved connection ID"),
			"dbName":       schemaString("optional database or schema"),
			"query":        schemaString("keyword or regex pattern"),
			"tablePattern": schemaString("optional table name filter"),
			"regex":        map[string]any{"type": "boolean"},
			"limit":        map[string]any{"type": "integer", "minimum": 1, "maximum": maxSearchLimit},
		})),
		readOnly("get_er_graph", "Inspect table nodes and foreign-key edges (plus optional *_id inferred edges) to understand schema relationships.", schemaObject([]string{"connectionId"}, map[string]any{
			"connectionId":    schemaString("saved connection ID"),
			"dbName":          schemaString("optional database or schema"),
			"schemaName":      schemaString("optional schema filter"),
			"tableNames":      map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
			"maxTables":       map[string]any{"type": "integer", "minimum": 1, "maximum": maxERMaxTables},
			"includeInferred": map[string]any{"type": "boolean"},
		})),
		readOnly("find_join_path", "Compute the shortest join path between two tables using foreign keys or *_id naming inference and render a JOIN SQL snippet.", schemaObject([]string{"connectionId", "fromTable", "toTable"}, map[string]any{
			"connectionId":    schemaString("saved connection ID"),
			"dbName":          schemaString("optional database or schema"),
			"schemaName":      schemaString("optional schema"),
			"fromTable":       schemaString("starting table name"),
			"toTable":         schemaString("target table name"),
			"maxHops":         map[string]any{"type": "integer", "minimum": 1, "maximum": maxJoinMaxHops},
			"includeInferred": map[string]any{"type": "boolean"},
		})),
		readOnly("diff_schema", "Compare tables, columns, and indexes across two connections/databases and produce review-only migration DDL without modifying either side.", schemaObject([]string{"sourceConnectionId", "targetConnectionId"}, map[string]any{
			"sourceConnectionId": schemaString("source connection ID"),
			"sourceDbName":       schemaString("optional source database or schema"),
			"targetConnectionId": schemaString("target connection ID"),
			"targetDbName":       schemaString("optional target database or schema"),
			"tables":             map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
			"includeDdl":         map[string]any{"type": "boolean"},
		})),
		{
			Name:        "explain_sql",
			Description: "Run dialect-aware EXPLAIN on a single read-only SELECT/WITH query and flag full-table scan, filesort, and temporary-table risks.",
			InputSchema: schemaObject([]string{"connectionId", "sql"}, map[string]any{
				"connectionId": schemaString("saved connection ID"),
				"dbName":       schemaString("optional database or schema"),
				"sql":          schemaString("single read-only SELECT/WITH statement"),
				"analyze":      map[string]any{"type": "boolean"},
			}),
			Effect:         runharness.ToolEffectSideEffectUnknown,
			Capabilities:   []string{"database", "sql", "side_effect_dynamic"},
			MaxResultBytes: 1 << 20,
		},
		readOnly("profile_table", "Profile a table with row count, index count, column null/distinct ratios, and masked sample rows.", schemaObject([]string{"connectionId", "tableName"}, map[string]any{
			"connectionId": schemaString("saved connection ID"),
			"dbName":       schemaString("optional database or schema"),
			"schemaName":   schemaString("optional schema"),
			"tableName":    schemaString("target table name"),
			"sampleRows":   map[string]any{"type": "integer", "minimum": 0, "maximum": maxProfileSampleRows},
		})),
		readOnly("inspect_sessions", "Inspect active database sessions, slow queries, and lock-wait chains including root blockers.", schemaObject([]string{"connectionId"}, map[string]any{
			"connectionId":     schemaString("saved connection ID"),
			"dbName":           schemaString("optional database"),
			"includeIdle":      map[string]any{"type": "boolean"},
			"minDurationMs":    map[string]any{"type": "integer", "minimum": 0},
			"includeLockWaits": map[string]any{"type": "boolean"},
		})),
		{
			Name:        "export_query_to_file",
			Description: "Execute a single read-only query with result masking and export up to 50,000 rows to CSV/JSONL/XLSX inside GoNavi's managed export directory.",
			InputSchema: schemaObject([]string{"connectionId", "sql"}, map[string]any{
				"connectionId": schemaString("saved connection ID"),
				"dbName":       schemaString("optional database or schema"),
				"sql":          schemaString("single read-only SELECT/WITH statement"),
				"format":       map[string]any{"type": "string", "enum": []string{"csv", "jsonl", "xlsx"}},
				"fileName":     schemaString("optional base file name inside managed export directory"),
				"maxRows":      map[string]any{"type": "integer", "minimum": 1, "maximum": hardExportMaxRows},
			}),
			Effect:         runharness.ToolEffectSideEffect,
			Capabilities:   []string{"database", "export"},
			MaxResultBytes: 1 << 20,
		},
	}
}
