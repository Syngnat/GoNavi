package mcpserver

import (
	"context"
	"runtime/debug"
	"strings"

	"GoNavi-Wails/internal/ai/runharness"
	"GoNavi-Wails/internal/requesttrace"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// ServerOptions 控制 MCP server 对外暴露的工具范围与连接作用域。
type ServerOptions struct {
	// SchemaOnly 仅暴露连接、库表、字段、索引、外键、触发器、DDL 与非 SQL 元数据探查工具，不注册 execute_sql。
	SchemaOnly bool
	// AccessMode 收紧本次 MCP 会话的访问档位（schema-only / readonly / readwrite / full），
	// 只能比全局安全控制更严格，不会放宽全局限制。
	AccessMode string
	// AllowedConnectionIDs 可选连接白名单；非空时仅暴露并允许访问列表内的连接 ID。
	AllowedConnectionIDs []string
	// ExposeWorkspaceContext 显式开启后才向外暴露工作区上下文与保存查询（默认 false）。
	ExposeWorkspaceContext bool
	// ExposePluginTools 显式开启后才向外暴露已启用且获 ai.tools 信任的插件工具与 Skill（默认 false）。
	ExposePluginTools bool
	// WorkspaceSnapshotProvider 可选的实时工作区快照提供者（主进程内 HTTP 服务注入）。
	WorkspaceSnapshotProvider func(context.Context) (*runharness.WorkspaceSnapshot, error)
}

// NewServer creates an MCP server with default full-surface options.
func NewServer(backend Backend) *mcp.Server {
	return NewServerWithOptions(backend, ServerOptions{})
}

// NewServerWithOptions creates an MCP server scoped by ServerOptions.
func NewServerWithOptions(backend Backend, options ServerOptions) *mcp.Server {
	backend = wrapPrivacyFenceBackend(wrapScopedBackend(backend, options), true)
	server := mcp.NewServer(&mcp.Implementation{
		Name:    "gonavi-ai",
		Version: implementationVersion(),
	}, nil)
	if traced, ok := backend.(interface {
		RequestTraceStore() *requesttrace.Store
	}); ok {
		server.AddReceivingMiddleware(newMCPRequestTraceMiddleware(traced.RequestTraceStore()))
	}

	service := NewService(backend)
	service.schemaOnlyServer = effectiveSchemaOnly(options)
	registerMetadataMCPTools(server, service)
	if !service.schemaOnlyServer {
		registerExecutionMCPTools(server, service)
	}
	registerMCPResourcesAndPrompts(server, service)
	registerOptInGatewayCapabilities(server, service, options)
	return server
}

func registerMetadataMCPTools(server *mcp.Server, service *Service) {
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_connections",
		Description: "列出当前 GoNavi 已保存的数据库连接，先调用它获取 connectionId。不会返回明文密码等敏感信息。",
	}, service.GetConnections)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_server_version",
		Description: "根据 connectionId 读取当前数据库的真实服务端版本。生成 SQL 前必须先看版本，避免对低版本库使用高版本语法。",
	}, service.GetServerVersion)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_databases",
		Description: "根据 connectionId 获取数据库/Schema 列表。",
	}, service.GetDatabases)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_tables",
		Description: "根据 connectionId 和可选 dbName 获取表列表，并在返回结果的 views 字段附带视图列表。dbName 为空时优先使用保存连接里的默认数据库。",
	}, service.GetTables)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_views",
		Description: "根据 connectionId 和可选 dbName 获取视图列表。dbName 为空时优先使用保存连接里的默认数据库。",
	}, service.GetViews)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_objects",
		Description: "根据 connectionId 和可选 dbName 获取数据库对象清单，覆盖表、视图、触发器、函数、过程、序列、包、事件，以及消息队列类 topic/queue/exchange 等对象。",
	}, service.GetObjects)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_all_columns",
		Description: "根据 connectionId 和 dbName 获取该数据库下全部表的字段摘要，适合按字段反查表。",
	}, service.GetAllColumns)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_columns",
		Description: "根据 connectionId、可选 dbName、tableName 获取字段定义。",
	}, service.GetColumns)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_indexes",
		Description: "根据 connectionId、可选 dbName、tableName 获取索引定义。",
	}, service.GetIndexes)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_foreign_keys",
		Description: "根据 connectionId、可选 dbName、tableName 获取外键关系。",
	}, service.GetForeignKeys)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_triggers",
		Description: "根据 connectionId、可选 dbName、tableName 获取触发器定义。",
	}, service.GetTriggers)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_table_ddl",
		Description: "根据 connectionId、可选 dbName、tableName 获取建表或建视图语句。",
	}, service.GetTableDDL)
	mcp.AddTool(server, &mcp.Tool{
		Name:        inspectSourceToolName,
		Description: "探查 Nacos、Redis、向量数据库（Milvus、Chroma、Qdrant）或消息队列（MQTT、Kafka、RocketMQ、RabbitMQ、Pulsar）的只读元数据与条目。SQL 数据库请使用 get_databases/get_tables/execute_sql。kind 可选 list_namespaces、list_groups、list_entries、get_entry。",
	}, service.InspectSource)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "search_objects",
		Description: "按关键词或正则检索数据库对象（表、视图、函数、过程、触发器、序列等），适合大库快速定位而无需全量拉表。",
	}, service.SearchObjects)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "search_columns",
		Description: "跨表按字段名、类型或注释关键词/正则检索列定义，支持 tablePattern 预过滤。",
	}, service.SearchColumns)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_er_graph",
		Description: "获取数据库表节点与外键关联边（可选附带按 *_id 规则推断的弱关联边），快速理解表间 ER 关系。",
	}, service.GetERGraph)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "find_join_path",
		Description: "基于外键或命名推断自动计算两张表之间的最短关联路径，并生成可直接使用的 JOIN SQL 片段。",
	}, service.FindJoinPath)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "diff_schema",
		Description: "对比两个连接/数据库之间的表、字段与索引结构差异，并生成带风险注释的审阅用迁移 DDL（纯只读，不修改两端库）。",
	}, service.DiffSchema)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "analyze_sql_risk",
		Description: "静态评估 DDL 锁表风险（MySQL 在线 DDL 算法、PostgreSQL CONCURRENTLY、整表重建）与 DML 影响半径风险（纯结构评估，不读取行数据）。",
	}, service.AnalyzeSQLRisk)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "suggest_type_mapping",
		Description: "为异构数据同步（MySQL / PostgreSQL / Oracle / SQL Server / ClickHouse / DuckDB / SQLite）生成字段类型映射表、精度告警与目标建表 DDL。",
	}, service.SuggestTypeMapping)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "cluster_er_domains",
		Description: "基于表命名前缀与外键关联度将整库表自动聚类为业务子域，识别核心枢纽表与孤立表。",
	}, service.ClusterERDomains)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "diagnose_nonsql_source",
		Description: "对 Redis、Nacos、消息队列或向量库进行命名空间、键前缀热点倾斜与敏感配置键名体检（不读取密文/配置正文）。",
	}, service.DiagnoseNonSQLSource)
}

func registerExecutionMCPTools(server *mcp.Server, service *Service) {
	mcp.AddTool(server, &mcp.Tool{
		Name:        "execute_sql",
		Description: "执行 SQL；Redis 连接执行单条 Redis 命令，dbName 为 DB 编号。受 GoNavi「安全控制」约束：只读允许查询，读写允许普通数据写入，完全允许管理及未知命令。调用本工具即视为确认，不必再传 allowMutating。查询结果默认每结果集最多 50 行、上限 200。",
	}, service.ExecuteSQL)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "explain_sql",
		Description: "对单条只读 SELECT/WITH 查询执行跨方言 EXPLAIN，返回执行计划并自动标记全表扫描、Filesort 与临时表风险。",
	}, service.ExplainSQL)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "profile_table",
		Description: "快速画像指定表：聚合表基础信息、行数、索引数、主要列的空值率/基数与脱敏样本行。",
	}, service.ProfileTable)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "inspect_sessions",
		Description: "查看数据库活跃会话、慢查询与锁等待阻塞链（自动汇总 rootBlockers 根阻塞者，纯只读监控）。",
	}, service.InspectSessions)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "preview_mutation",
		Description: "写操作零锁沙箱预演：对单表 UPDATE/DELETE 通过只读 SELECT 投影估算影响行数、对比变更前后字段 Diff、评估锁表风险并生成补偿回滚 Undo SQL（不产生真实写入）。",
	}, service.PreviewMutation)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "diagnose_lock_root",
		Description: "构建多跳锁等待阻塞树，定位 Root Blocker 根阻塞会话、级联受害会话数，并生成各数据库方言安全取消查询的处置 SQL 预案（纯只读诊断）。",
	}, service.DiagnoseLockRoot)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "export_query_to_file",
		Description: "将单条只读查询结果（自动套用脱敏规则）流式导出到 GoNavi 托管导出目录的 CSV/JSONL/XLSX 文件并返回路径，突破单次 200 行限制。",
	}, service.ExportQueryToFile)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_script_library",
		Description: "列出当前用户可见的 GoNavi 脚本和文件夹。返回脚本 ID、名称、说明、连接别名、输入别名和 revision，不返回完整源码；需要源码时调用 get_script。",
	}, service.GetScriptLibrary)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_script",
		Description: "读取一个已保存脚本的完整 JavaScript 源码、连接/输入绑定、写入开关和运行限制。运行脚本库脚本前先用它确认源码与 revision。",
	}, service.GetScript)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "save_script",
		Description: "创建或更新 GoNavi 脚本库脚本。更新已有脚本时必须传 get_script 返回的 revision；该工具只保存源码和绑定，不执行脚本。",
	}, service.SaveScript)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "list_script_input_sheets",
		Description: "读取 CSV/JSON/XLSX 输入文件的工作表名称。XLSX 有多个工作表时先调用它，再把选中的 sheetName 传给 run_script 的 inputs。",
	}, service.ListScriptInputSheets)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "prepare_script_write",
		Description: "为生产库写入脚本申请一次性 writeApprovalToken。仅当脚本 allowWrite=true 且绑定未受保护的生产连接时返回 token；非生产写或只读脚本不需要 token。",
	}, service.PrepareScriptWrite)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "run_script",
		Description: "启动 GoNavi 脚本工作台 JavaScript。支持 scriptId 或内联 script、连接别名、CSV/JSON/XLSX 输入、批大小、IN 分片、超时、调用次数、输出行数和内存限制。返回 runId 和运行快照；脚本可调用 gonavi.db.query、gonavi.db.execute、事务、gonavi.files 和 gonavi.output。只读安全等级禁止 allowWrite；读写等级禁止 DDL；完全等级才允许 DDL。",
	}, service.RunScript)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_script_run",
		Description: "读取脚本运行的当前状态、阶段、进度、最近日志、错误和输出流摘要。run_script 等待超时后用它继续轮询，直到状态为 succeeded/failed/cancelled/timed_out。",
	}, service.GetScriptRun)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_script_output",
		Description: "分页读取 gonavi.output 的输出行。先看 get_script_run 返回的 outputs，再按 outputIndex 取行；默认每页 50 行，最大 200。",
	}, service.GetScriptOutput)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "cancel_script_run",
		Description: "取消仍在排队或运行的脚本。取消会停止后续数据库调用并返回最终运行快照。",
	}, service.CancelScriptRun)
}

func implementationVersion() string {
	if info, ok := debug.ReadBuildInfo(); ok {
		version := strings.TrimSpace(info.Main.Version)
		if version != "" && version != "(devel)" {
			return version
		}
	}
	return "dev"
}
