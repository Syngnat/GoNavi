package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	resourceConnectionsURI  = "gonavi://connections"
	resourceAuditRecentURI  = "gonavi://audit/recent"
	resourceSchemaTemplate  = "gonavi://connection/{connectionId}/schema/{dbName}"
	resourceTableDDLTempl   = "gonavi://connection/{connectionId}/table/{dbName}/{tableName}/ddl"
	resourceSavedQueriesURI = "gonavi://workspace/saved-queries"
)

func registerMCPResourcesAndPrompts(server *mcp.Server, service *Service) {
	registerMCPResources(server, service)
	registerMCPPrompts(server)
}

func registerMCPResources(server *mcp.Server, service *Service) {
	server.AddResource(&mcp.Resource{
		URI:         resourceConnectionsURI,
		Name:        "gonavi_connections",
		Title:       "GoNavi Saved Connections",
		Description: "当前 GoNavi 允许访问的已保存数据库连接摘要（不含密码与私钥）。",
		MIMEType:    "application/json",
	}, func(ctx context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		_, payload, err := service.GetConnections(ctx, nil, emptyArgs{})
		if err != nil {
			return nil, err
		}
		return jsonResourceResult(req.Params.URI, payload)
	})

	server.AddResource(&mcp.Resource{
		URI:         resourceAuditRecentURI,
		Name:        "gonavi_audit_recent",
		Title:       "Recent SQL Audit Events",
		Description: "近期 SQL 审计事件摘要（已自动脱敏且受当前连接白名单约束）。",
		MIMEType:    "application/json",
	}, func(ctx context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		auditBackend, ok := service.backend.(sqlAuditBackend)
		if !ok {
			return jsonResourceResult(req.Params.URI, map[string]any{"items": []any{}, "total": 0})
		}
		res := auditBackend.GetRecentSQLAuditEvents(ctx, 30, "")
		if !res.Success {
			return nil, fmt.Errorf("读取审计日志失败: %s", strings.TrimSpace(res.Message))
		}
		return jsonResourceResult(req.Params.URI, res.Data)
	})

	server.AddResourceTemplate(&mcp.ResourceTemplate{
		URITemplate: resourceSchemaTemplate,
		Name:        "gonavi_database_schema",
		Title:       "Database Schema Overview",
		Description: "按连接 ID 与数据库名读取表、视图及列结构摘要。",
		MIMEType:    "application/json",
	}, func(ctx context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		connID, dbName, err := parseSchemaResourceURI(req.Params.URI)
		if err != nil {
			return nil, mcp.ResourceNotFoundError(req.Params.URI)
		}
		tablesRes, tablesData, _ := service.GetTables(ctx, nil, databaseArgs{ConnectionID: connID, DBName: dbName})
		if tablesRes != nil && tablesRes.IsError {
			return nil, fmt.Errorf("%s", extractToolResultText(tablesRes))
		}
		colsRes, colsData, _ := service.GetAllColumns(ctx, nil, databaseArgs{ConnectionID: connID, DBName: dbName})
		var cols interface{}
		if colsRes == nil || !colsRes.IsError {
			cols = colsData.Columns
		}
		return jsonResourceResult(req.Params.URI, map[string]any{
			"connectionId": connID,
			"dbName":       tablesData.DBName,
			"tables":       tablesData.Tables,
			"views":        tablesData.Views,
			"columns":      cols,
		})
	})

	server.AddResourceTemplate(&mcp.ResourceTemplate{
		URITemplate: resourceTableDDLTempl,
		Name:        "gonavi_table_ddl",
		Title:       "Table DDL Statement",
		Description: "按连接 ID、数据库名与表名读取完整建表/建视图 DDL。",
		MIMEType:    "text/plain",
	}, func(ctx context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		connID, dbName, tableName, err := parseTableDDLResourceURI(req.Params.URI)
		if err != nil {
			return nil, mcp.ResourceNotFoundError(req.Params.URI)
		}
		ddlRes, ddlData, _ := service.GetTableDDL(ctx, nil, tableArgs{
			ConnectionID: connID,
			DBName:       dbName,
			TableName:    tableName,
		})
		if ddlRes != nil && ddlRes.IsError {
			return nil, fmt.Errorf("%s", extractToolResultText(ddlRes))
		}
		return &mcp.ReadResourceResult{
			Contents: []*mcp.ResourceContents{{
				URI:      req.Params.URI,
				MIMEType: "text/plain",
				Text:     ddlData.DDL,
			}},
		}, nil
	})
}

func extractToolResultText(res *mcp.CallToolResult) string {
	if res == nil {
		return ""
	}
	for _, item := range res.Content {
		if text, ok := item.(*mcp.TextContent); ok && strings.TrimSpace(text.Text) != "" {
			return strings.TrimSpace(text.Text)
		}
	}
	return "MCP tool returned error"
}

func jsonResourceResult(uri string, payload any) (*mcp.ReadResourceResult, error) {
	data, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return nil, err
	}
	return &mcp.ReadResourceResult{
		Contents: []*mcp.ResourceContents{{
			URI:      uri,
			MIMEType: "application/json",
			Text:     string(data),
		}},
	}, nil
}

func parseEscapedResourceSegments(rawURI string) ([]string, error) {
	u, err := url.Parse(rawURI)
	if err != nil || u.Scheme != "gonavi" || u.Host != "connection" {
		return nil, fmt.Errorf("invalid gonavi connection resource uri")
	}
	escaped := u.EscapedPath()
	if escaped == "" {
		escaped = u.Path
	}
	trimmed := strings.Trim(escaped, "/")
	if trimmed == "" {
		return nil, fmt.Errorf("empty resource uri path")
	}
	return strings.Split(trimmed, "/"), nil
}

func unescapeNonEmptyResourceSegment(seg string) (string, error) {
	val, err := url.PathUnescape(seg)
	if err != nil {
		return "", err
	}
	val = strings.TrimSpace(val)
	if val == "" {
		return "", fmt.Errorf("empty resource segment")
	}
	return val, nil
}

func parseSchemaResourceURI(rawURI string) (string, string, error) {
	parts, err := parseEscapedResourceSegments(rawURI)
	if err != nil || len(parts) != 3 || parts[1] != "schema" {
		return "", "", fmt.Errorf("invalid schema uri path")
	}
	connID, err := unescapeNonEmptyResourceSegment(parts[0])
	if err != nil {
		return "", "", err
	}
	dbName, err := unescapeNonEmptyResourceSegment(parts[2])
	if err != nil {
		return "", "", err
	}
	return connID, dbName, nil
}

func parseTableDDLResourceURI(rawURI string) (string, string, string, error) {
	parts, err := parseEscapedResourceSegments(rawURI)
	if err != nil || len(parts) != 5 || parts[1] != "table" || parts[4] != "ddl" {
		return "", "", "", fmt.Errorf("invalid table ddl uri path")
	}
	connID, err := unescapeNonEmptyResourceSegment(parts[0])
	if err != nil {
		return "", "", "", err
	}
	dbName, err := unescapeNonEmptyResourceSegment(parts[2])
	if err != nil {
		return "", "", "", err
	}
	tableName, err := unescapeNonEmptyResourceSegment(parts[3])
	if err != nil {
		return "", "", "", err
	}
	return connID, dbName, tableName, nil
}

func registerMCPPrompts(server *mcp.Server) {
	server.AddPrompt(&mcp.Prompt{
		Name:        "sql_optimize",
		Title:       "SQL 性能分析与改写优化",
		Description: "基于真实数据库版本、执行计划（explain_sql）与表索引/数据分布，给出可验证的 SQL 与索引优化方案。",
		Arguments: []*mcp.PromptArgument{
			{Name: "connectionId", Description: "目标数据库连接 ID", Required: true},
			{Name: "dbName", Description: "可选数据库/Schema 名称"},
			{Name: "sql", Description: "需要优化的 SQL 语句", Required: true},
		},
	}, func(_ context.Context, req *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		connID := strings.TrimSpace(req.Params.Arguments["connectionId"])
		dbName := strings.TrimSpace(req.Params.Arguments["dbName"])
		sqlText := strings.TrimSpace(req.Params.Arguments["sql"])
		return singleUserPromptResult(
			"SQL 性能诊断与优化工作流",
			fmt.Sprintf(
				"请使用 GoNavi MCP 工具分析并优化以下 SQL：\n- connectionId: %s\n- dbName: %s\n- SQL:\n```sql\n%s\n```\n\n执行步骤：\n1. 先调用 get_server_version 确认数据库方言与版本；\n2. 调用 explain_sql 获取执行计划与扫描/排序风险；\n3. 调用 get_indexes 与 profile_table 核对相关表的索引与列基数；\n4. 输出瓶颈定位、最小改写 SQL 及推荐索引 DDL（注明锁表风险）。",
				connID, dbName, sqlText,
			),
		), nil
	})

	server.AddPrompt(&mcp.Prompt{
		Name:        "schema_review",
		Title:       "表结构设计与索引规范评审",
		Description: "审查指定库或表的 DDL、主键/索引设计、字段可空性与外键关系。",
		Arguments: []*mcp.PromptArgument{
			{Name: "connectionId", Description: "目标数据库连接 ID", Required: true},
			{Name: "dbName", Description: "可选数据库/Schema 名称"},
			{Name: "tableName", Description: "可选目标表名；为空时抽查库内核心表"},
		},
	}, func(_ context.Context, req *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		connID := strings.TrimSpace(req.Params.Arguments["connectionId"])
		dbName := strings.TrimSpace(req.Params.Arguments["dbName"])
		tableName := strings.TrimSpace(req.Params.Arguments["tableName"])
		return singleUserPromptResult(
			"数据库表结构评审工作流",
			fmt.Sprintf(
				"请对连接 %s（dbName=%s, tableName=%s）进行表结构评审：\n1. 先调用 get_server_version；\n2. 若指定了 tableName，调用 get_table_ddl、get_columns、get_indexes、get_foreign_keys；否则先用 search_objects/get_er_graph 梳理核心表；\n3. 从主键策略、冗余/缺失索引、字段类型容量、字符集/默认值与关联完整性五个维度输出分级改进建议。",
				connID, dbName, tableName,
			),
		), nil
	})

	server.AddPrompt(&mcp.Prompt{
		Name:        "release_diff_check",
		Title:       "发版前库表结构差异与风险核查",
		Description: "对比开发/预发与目标环境结构差异，输出向后兼容检查与安全迁移 SQL。",
		Arguments: []*mcp.PromptArgument{
			{Name: "sourceConnectionId", Description: "源环境连接 ID（如预发/开发）", Required: true},
			{Name: "targetConnectionId", Description: "目标环境连接 ID（如生产/测试）", Required: true},
			{Name: "sourceDbName", Description: "可选源库名"},
			{Name: "targetDbName", Description: "可选目标库名"},
		},
	}, func(_ context.Context, req *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		return singleUserPromptResult(
			"发版结构差异核查工作流",
			fmt.Sprintf(
				"请执行发版前结构差异核查：\n- 源连接: %s (db=%s)\n- 目标连接: %s (db=%s)\n\n执行步骤：\n1. 调用 diff_schema（includeDdl=true）对比表、字段、索引差异；\n2. 逐项评估破坏性变更（DROP/类型收窄/新增 NOT NULL 无默认值）及锁表风险；\n3. 输出分阶段灰度迁移步骤与回滚预案，不要直接执行破坏性 DDL。",
				strings.TrimSpace(req.Params.Arguments["sourceConnectionId"]),
				strings.TrimSpace(req.Params.Arguments["sourceDbName"]),
				strings.TrimSpace(req.Params.Arguments["targetConnectionId"]),
				strings.TrimSpace(req.Params.Arguments["targetDbName"]),
			),
		), nil
	})

	server.AddPrompt(&mcp.Prompt{
		Name:        "incident_triage",
		Title:       "线上数据库慢查与锁阻塞应急排查",
		Description: "基于活跃会话、锁等待根阻塞者与近期审计日志快速定位线上抖动原因。",
		Arguments: []*mcp.PromptArgument{
			{Name: "connectionId", Description: "异常数据库连接 ID", Required: true},
			{Name: "dbName", Description: "可选数据库名"},
			{Name: "symptom", Description: "异常现象描述（如接口超时、死锁、CPU 飙高）"},
		},
	}, func(_ context.Context, req *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		return singleUserPromptResult(
			"数据库故障应急排查工作流",
			fmt.Sprintf(
				"请排查数据库连接 %s（db=%s）的线上异常：%s\n\n执行步骤：\n1. 立即调用 inspect_sessions（includeLockWaits=true）识别慢查询、活跃堆积与 rootBlockers；\n2. 读取资源 gonavi://audit/recent 排查近期变更/高耗时语句；\n3. 对可疑慢 SQL 调用 explain_sql 定位全表扫描或锁冲突原因；\n4. 输出根因结论与止血建议（切勿擅自执行 KILL 或写操作）。",
				strings.TrimSpace(req.Params.Arguments["connectionId"]),
				strings.TrimSpace(req.Params.Arguments["dbName"]),
				strings.TrimSpace(req.Params.Arguments["symptom"]),
			),
		), nil
	})

	server.AddPrompt(&mcp.Prompt{
		Name:        "nl_to_report_script",
		Title:       "自然语言生成报表导出或对账脚本",
		Description: "先精准检索表与关联路径，再通过 export_query_to_file 或 Script Workbench 输出可复跑报表。",
		Arguments: []*mcp.PromptArgument{
			{Name: "connectionId", Description: "目标数据库连接 ID", Required: true},
			{Name: "dbName", Description: "可选数据库名"},
			{Name: "goal", Description: "报表或对账需求描述", Required: true},
		},
	}, func(_ context.Context, req *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		return singleUserPromptResult(
			"报表与批处理脚本生成工作流",
			fmt.Sprintf(
				"请基于连接 %s（db=%s）完成数据报表/对账需求：%s\n\n执行步骤：\n1. 调用 get_server_version，并用 search_objects / search_columns 定位相关表；\n2. 多表关联时先调用 find_join_path 核实关联键；\n3. 若单条查询结果超过 200 行，使用 export_query_to_file 导出 CSV/XLSX；若涉及跨库核对、本地 Excel 对账或分批处理，优先编写并运行 Script Workbench 脚本（run_script）。",
				strings.TrimSpace(req.Params.Arguments["connectionId"]),
				strings.TrimSpace(req.Params.Arguments["dbName"]),
				strings.TrimSpace(req.Params.Arguments["goal"]),
			),
		), nil
	})
}

func singleUserPromptResult(description string, text string) *mcp.GetPromptResult {
	return &mcp.GetPromptResult{
		Description: description,
		Messages: []*mcp.PromptMessage{{
			Role:    "user",
			Content: &mcp.TextContent{Text: text},
		}},
	}
}
