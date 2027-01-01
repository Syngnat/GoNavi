# 子系统设计参考

这些页面描述**当前行为**，不是需求历史，也不是提案。
改代码前先读对应子系统；改完后同一 PR 内更新页面，别让下一位 Agent 读到旧结构。

## 核心子系统

| 子系统 | 真源 | 当前文档 |
| --- | --- | --- |
| Wails 绑定与 `QueryResult` | `internal/app/`、`internal/connection/` | 待补 |
| 数据源契约与驱动 | `internal/db/`、`docs/driver-manifest.json` | 待补 |
| 连接、凭据与生产保护 | `internal/app/`、`internal/connection/`、`internal/ssh/`、`internal/secretstore/`、`internal/sqlaudit/` | [connection.md](./connection.md) |
| Query Editor | `frontend/src/components/queryEditor/`、`QueryEditor.tsx` | `docs/subsystems/query-editor.md` |
| 嵌入式 SQL 语言服务（SQL LSP） | `internal/sqllsp/`、`internal/app/methods_sql_lsp.go`、`frontend/src/components/queryEditor/sqlLsp/` | [sql-lsp.md](./sql-lsp.md) |
| DataGrid | `frontend/src/components/DataGrid*.tsx`、`frontend/src/components/dataGrid/` | `docs/subsystems/data-grid.md` |
| 表概览 | `frontend/src/components/TableOverview.tsx`、`frontend/src/components/tableOverview/` | `docs/subsystems/table-overview.md` |
| 整库 / 多表 ER 图 | `internal/app/methods_db_er.go`、`frontend/src/components/erDiagram/` | [er-diagram.md](./er-diagram.md) |
| 数据导入 | `internal/app/import_*`、`frontend/src/components/dataImport/` | `docs/subsystems/data-import.md` |
| 数据导出 | `internal/app/methods_file_export_*`、`frontend/src/components/tableExport/` | `docs/subsystems/data-export.md` |
| Zustand 状态与持久化 | `frontend/src/store.ts`、`store/` | 待补 |
| i18n 与 catalog | `shared/i18n/`、`tools/i18n-scan/` | 待补 |
| 插件运行时 / Driver Agent | `internal/plugin/`、`internal/pluginmarket/`、`cmd/optional-driver-agent/` | 部分：`docs/plugins/README.md`、`docs/subsystems/driver-agent.md` |
| 脚本工作台 | `frontend/src/components/scriptWorkbench/`、Go 执行引擎 | 部分：`docs/features/script-workbench.md` |
| Wails v3 迁移 | `cmd/wails3app/`、`scripts/build-wails3.mjs` | 部分：`WAILS3_MIGRATION.md` |
| Hive 支持 | `internal/db/` 的 Hive 实现、`internal/hivesql/` | 部分：`HIVE_SUPPORT.md` |
| 数据同步 | `internal/sync/`、`internal/syncjob/`、`frontend/src/components/data-sync/` | [data-sync.md](./data-sync.md)（运维与备份见 [DATA_SYNC_TASKS.md](../../DATA_SYNC_TASKS.md)） |
| 应用启动与首屏 | `frontend/src/bootstrap.ts`、`frontend/src/utils/earlyMainWindowReveal.ts`、`frontend/src/i18n/`、`frontend/disk_assets.go` | [app-startup.md](./app-startup.md) |
| 会话工作台 | `internal/db/session*.go`、`internal/app/methods_db_sessions.go`、`frontend/src/components/sessionWorkbench/` | [session-workbench.md](./session-workbench.md) |
| 应用更新与安装 | `internal/app/methods_update*.go`、`update_cleanup.go`、`frontend/src/hooks/appUpdate/` | `docs/subsystems/application-update.md` |
| 消息队列工作台 | `frontend/src/components/MessageQueueWorkbench.tsx`、`frontend/src/components/messageQueue/`、`frontend/src/utils/messageWorkbenchPersistence.ts` | `docs/subsystems/message-workbench.md` |
| 用户管理 | `internal/dbuser/`、`internal/app/methods_user_management*.go`、`frontend/src/components/userManagement/` | [user-management.md](./user-management.md) |

“待补”不是可以跳过：第一次改某个子系统时，先把该页补到能回答下面六个问题，再改代码。

### 侧栏对象与会话入口（当前行为）

1. **职责与边界**：侧栏负责智能体会话入口、对象筛选、表/视图复制粘贴；不负责连接管理、会话内容解析和同步任务调度。
2. **真源**：智能体节点在 `frontend/src/components/sidebar/sidebarAgentTreeNodes.tsx`；剪贴板在 `useSidebarTableClipboard.ts`；表/视图多选与拖选在 `sidebarTableMultiSelect.ts`、`useSidebarTableDragSelect.ts`、`sidebarMultiViewActions.ts`；「表」分组刷新目标解析在 `frontend/src/components/sidebar/sidebarTableGroupRefresh.ts`；表/库/视图复制后端在 `internal/app/methods_table_copy.go`、`methods_database_copy.go`、`methods_view_copy.go`；定义页签在 `frontend/src/components/definitionViewer/`；对象概览页在 `frontend/src/components/objectOverview/`。
3. **运行时路径**：侧栏表/视图单击仅选中（除非显式开启 DDL 快捷开关），双击按 `appearance.tableDoubleClickAction` 在左侧树与右侧表/视图概览页一致打开数据或对象设计/视图定义；右键「打开表数据」/「浏览视图数据」始终打开数据；视图在左侧树与右侧 `ObjectOverview` 均支持拖选/Shift 范围多选、Ctrl/Cmd 快捷复制粘贴与多视图右键菜单；Wails `App` 方法执行 DDL/读取定义后通过 `gonavi:sidebar-database-refresh` 刷新侧栏、`ObjectOverview` 与定义页签；带 `schemaName` 且模式节点存在时只刷新对应模式，否则刷新整库；删表/删视图成功另发 `gonavi:table-tabs-dropped` 关闭对应数据页签。
4. **状态与不变量**：`agent-integration` 不受表/视图筛选影响；视图复制要求同一连接，目标可跨数据库或模式，目标名从 `_copy1` 递增且不覆盖；表/库/视图复制成功后必须调用 `invalidateMetadata` 失效服务端元数据缓存并递增连接代次防止在途旧查询回填；侧栏「表」分组右键刷新统一带 `{ ensureFresh: true }`（schema 懒加载仅刷新所属模式），且 `ensureFresh: true` 经 `metadataScope.forceRefresh` 绕过服务端 45s `DBGetTables` 缓存直查最新表；`schemaChanged=true` 时定义页签必须重读；对象编辑页签的“保存”执行整段 DDL；`DROP TABLE` 成功后关闭对应的表数据页签（批删只关实际成功的表，查询页与设计页保留）；强制刷新时必须等新元数据返回后再替换旧子树；侧栏树节点替换采用祖先路径结构共享与对象图标单例缓存，缓存库数受 `SIDEBAR_CACHED_DATABASE_TREE_LIMIT`（4）与节点预算 `SIDEBAR_CACHED_DATABASE_NODE_BUDGET`（10,000）约束，超过预算时优先裁剪已折叠的非活动库；`SidebarObjectQuickList`、`ObjectOverview` 与 `AIContextSelectorModal` 超过 80 行时启用 `useVirtualListWindow` 虚拟窗口渲染。
5. **失败语义**：定义读取失败不保留旧对象；视图定义不可读或跨库复制时返回明确错误；DDL 失败不触发定义刷新；侧栏刷新失败或卡住时保留已加载的库/模式子树，不退化为空树。Doris INSERT 作业目录返回仅限管理员访问的特定错误时，视为对当前账号不可用；超时等其他错误仍提示。
6. **验证**：`npx vitest run src/components/sidebar src/components/DefinitionViewer.object-edit.test.tsx`、`npx tsc --noEmit`、`go test ./internal/app ./shared/i18n`。

已知边界：视图复制依赖宿主已有的视图 DDL 获取能力；智能体会话入口已在浏览器 mock、macOS 1.2.3 和当前源码验证，无条件“点击无反应”未复现。

## 每个页面必须回答

1. **职责与边界**：这个子系统负责什么，明确不负责什么。
2. **真源**：哪个文件/类型/配置是唯一事实来源。
3. **运行时路径**：从用户入口到最终副作用，经过哪些层。
4. **状态与不变量**：哪些状态必须一起变，哪些值不能被默认值覆盖。
5. **失败语义**：读失败、网络失败、取消、超时分别意味着什么。
6. **验证**：最相关的 Go/Vitest/构建命令，以及必须真机验证的平台。

## 写和改的规则

- 只写当前行为；提案写 issue/PR，不写进本目录。
- 引用函数名和文件路径，不复制大段实现。
- 不写“未来计划”“暂定”；未确认就标“未确认”。
- 行为变了就更新页面；只改文档不改代码，或只改代码不改文档，都不算完成。
- 页面控制在能读完的规模；超过 300 行就按运行时路径拆页。

模板见 [`TEMPLATE.md`](./TEMPLATE.md)。
