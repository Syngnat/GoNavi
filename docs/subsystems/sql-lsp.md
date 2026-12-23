# Embedded SQL Language Service (SQL LSP)

## 职责与边界

负责查询编辑器内的全方言静态 SQL 语言服务：实时语法与元数据语义诊断（波浪线 + 一键 Quick Fix）、按语句与词法作用域严格隔离的限定符补全（`b.`、CTE、派生表、三段式 `db.tbl.`、惰性列拉取）、别名/CTE 定义跳转（`F12`）、作用域悬浮提示与单语句符号重命名（`F2`）。

覆盖 GoNavi 全部 53+ 数据源：SQL 数据源按 13 个方言族精确适配（MySQL/MariaDB/TiDB/Doris/StarRocks/OceanBase/GoldenDB/Sphinx/GBase 8a/GreptimeDB、PostgreSQL/Kingbase/HighGo/Vastbase/OpenGauss/GaussDB/CockroachDB/TimescaleDB/KWDB/GBase 8c、Oracle/Dameng/YashanDB/GBase 8s/OceanBase-Oracle、SQL Server、SQLite、DuckDB、ClickHouse、Hive、Trino/Presto、Firebird、IRIS、TDengine/IoTDB/QuestDB/InfluxDB 以及 `custom`/`plugin:*` 的 ANSI SQL 回退），22 种非 SQL 数据源（Redis、MongoDB、Elasticsearch、Kafka 等）由方言表识别后直接返回 `supported: false` 跳过。

明确不负责：执行 SQL、访问真实数据库连接（所有元数据只消费前端已缓存的内存快照与既有 `DBGetColumns` 惰性加载通道）、替代 SQL 审计/只读保护拦截。

## 真源

- Go 嵌入式语言引擎（零外部依赖）：
  - `internal/sqllsp/types.go`：统一请求/响应与诊断 DTO
  - `internal/sqllsp/dialect.go`：全 53+ 数据源到 13 SQL 方言族 + `nonsql` 的真源映射（`ResolveDialect`）
  - `internal/sqllsp/lexer.go`：1-based UTF-16 列号词法器（支持 Oracle `q'[...]'`、PostgreSQL `$$...$$`、嵌套注释、多方言引号与绑定参数）
  - `internal/sqllsp/splitter.go`：多语句切分（分号、SQL Server `GO`、Oracle `/`、空行及无分号相邻 DML 语句，容忍 `selec` 等拼写错误）
  - `internal/sqllsp/scope.go`、`internal/sqllsp/scope_cte.go`：逐语句层级词法作用域树（表别名、CTE 虚拟列与 `a.*` 展开、派生表、相关子查询外层回溯）
  - `internal/sqllsp/syntax.go`：多方言语法校验与 Quick Fix（括号/CASE 平衡、关键字拼写建议、重复别名、子句顺序、尾随逗号/运算符、`INSERT` 列值数量、过程块自动豁免）
  - `internal/sqllsp/semantics.go`：基于内存快照的语义校验（未知表/限定符/列模糊推荐、歧义列限定修复、无 `WHERE` 的 `UPDATE`/`DELETE` 警告）
  - `internal/sqllsp/completion.go`、`internal/sqllsp/navigation.go`、`internal/sqllsp/service.go`：作用域隔离补全、定义跳转、悬浮与重命名服务入口
- Wails / Web RPC 绑定与 6 语言文案：
  - `internal/app/methods_sql_lsp.go`、`internal/app/web_rpc_context.go`（暴露 `SQLAnalyze`、`SQLComplete`、`SQLDefinition`、`SQLHover`、`SQLRename`）
  - `shared/i18n/{zh-CN,zh-TW,en-US,ja-JP,de-DE,ru-RU}.json`（`sql_lsp.*` 键）与 `shared/i18n/catalog.zip`
- 前端 Monaco LSP 桥接与本地回退保护：
  - `frontend/src/components/queryEditor/sqlLsp/sqlLspTypes.ts`、`sqlLspRpc.ts`、`sqlLspCatalogBuilder.ts`、`sqlLspDiagnostics.ts`、`sqlLspProviders.ts`、`sqlLspCompletionBridge.ts`、`sqlLspClauseSuggestTrigger.ts`、`sqlLspMarkerWidget.css`
  - `frontend/src/components/queryEditor/hooks/useQueryEditorMonacoMount.ts`（挂接诊断、Provider 与 `WHERE`/条件子句字段自动弹出）
  - `frontend/src/components/queryEditor/monaco/queryEditorSqlLanguageProviders.ts`、`queryEditorBoundedStatementContext.ts`、`queryEditorTableReferences.ts`、`queryEditorCompletionCandidates.ts`

## 运行时路径

```text
编辑器内容变更 / 切换模型 / 元数据代次递增（零轮询）
  -> attachQueryEditorSqlLspDiagnostics (280ms 防抖，丢弃过期序号)
  -> buildSqlLspCatalogSnapshot (bounded 2000 表 + 已预载/惰性缓存列，过滤 Oracle `/...` 内部同义词)
  -> App.SQLAnalyze (Wails v3 进程内直调 / Web RPC)
  -> internal/sqllsp.Service.Analyze -> 6 语言本地化 -> monaco.editor.setModelMarkers
  -> 光标命中红/黄线 -> registerQueryEditorSqlLspProviders (CodeAction Quick Fix)

键入限定符 `b.` / 光标补全
  -> queryEditorSqlLanguageProviders.provideCompletionItems
  -> resolveSqlLspQualifierCompletion -> App.SQLComplete
  -> 若返回 needsColumns（大库懒加载表），调用既有 getCompletionColumnsForAlias 拉列后重试一次
  -> 命中当前语句别名/CTE/派生表列：直接返回；未命中且非库/Schema：`stopFallthrough` 返回空列表
  -> Go RPC 不可用时走本地回退：非表源位置优先表别名，相邻无分号 DML 语句按边界切分，未命中限定符直接返回空列表

F12 / Hover / F2
  -> sqlLspProviders -> App.SQLDefinition / App.SQLHover / App.SQLRename -> Monaco 导航与单语句重命名
```

## 状态与不变量

- **严格零轮询与无状态内存**：`internal/sqllsp.Service` 无长驻 AST 或每 Tab 状态缓存，空闲内存增量约 `0 MB`；前端诊断严格由编辑器内容/语言/模型事件与 `sharedQueryEditorMetadataGenerationListeners` 驱动，禁止任何 `setInterval`。
- **单语句作用域严格隔离**：多条 SQL 共存同一窗口（含无分号或无空行相连的语句）时，语句 2 的 `b.` 只查询语句 2 的作用域树；未命中任何当前语句别名、CTE 或已知库/Schema 时必须返回空列表（`stopFallthrough: true`），严禁回落到全局表或 Oracle `SYS./...` JVM 内部同义词。
- **元数据边界**：前端快照最多携带 `2000` 张表，`80` 表以上仅附带当前 SQL 引用表的列；单文档超过 `256 KiB` 跳过诊断，单次最多返回 `100` 条诊断；未加载表或列元数据时不报 `unknown_table` / `unknown_column` 假阳性。
- **方言过程块豁免**：`CREATE PROCEDURE/FUNCTION/TRIGGER/PACKAGE`、`DECLARE ... BEGIN ... END`、`DO $$ ... $$` 块跳过普通 DML 语法/语义诊断，避免误报。

## 失败语义

- **非 SQL 数据源或非 SQL Monaco 语言**（`elasticsearch-console`、Redis 等）：`SQLAnalyze` 返回 `supported: false` 或前端直接短路并清空既有 markers，不产生任何噪音。
- **Go RPC 不可用 / 超时 / 请求过期**：`sqlLspRpc.ts` 返回 `null`；诊断静默保留上一有效状态或清空；补全自动降级到修复后的本地作用域解析器（同样保持无分号隔离、优先别名、`selec` 容错、阻止回落与过滤 Oracle `/...` 同义词）。
- **取消与卸载**：补全按 Monaco `CancellationToken` 短路；编辑器 `onDidDispose` 取消待执行防抖定时器、解除元数据监听并清空 `gonavi-sql-lsp` markers。

## 验证

```bash
go test -race ./internal/sqllsp ./internal/app -run "Test.*SQL|TestResolve|TestComplete|TestDiagnostics|TestZeroFalse|TestDefinition|TestUTF16|TestAppSQLLSP"
go test ./shared/i18n ./internal/webserver
go vet ./internal/sqllsp ./internal/app
cd frontend
npx vitest run src/components/queryEditor/sqlLsp src/components/queryEditor/QueryEditorHelpers.test.ts src/components/queryEditor/queryEditorCompletionMatch.test.ts src/components/QueryEditor.external-sql-save.completion-matching-and-quoting.test.tsx src/components/QueryEditor.external-sql-save.results-panel-and-alias-columns.test.tsx src/components/QueryEditor.external-sql-save.cross-line-table-sources.test.tsx src/components/QueryEditor.external-sql-save.ai-prompts-and-providers.test.tsx
npx tsc --noEmit
npm run i18n:scan
```

## 已知边界 / 未确认

- 过程语言（PL/SQL、T-SQL 存储过程、PL/pgSQL 函数体）内部语句暂不做深度语法检查（刻意跳过以保零误报）。
- 未确认：真实 Oracle/PostgreSQL/MySQL 大库下 Wails v3 桌面端交互流畅度与波浪线视觉呈现需在 `wails3 dev` 真机验证。
