# 会话工作台

## 职责与边界

- 负责：按连接列出服务器当前会话与锁等待链，支持按数据库/关键词/“只看执行中”过滤，以及取消查询、终止会话与批量终止；不含 Redis 节点连接。
- 不负责：长事务与锁等待轮询告警规则持久化（见 `frontend/src/components/sessionAlerts/`）、通用 SQL 查询执行、连接管理。

## 真源

- 引擎能力与查询清单：`internal/db/session_specs.go`、`session_specs_oceanbase.go`、`session_specs_yashandb.go`、`session_rows.go`、`session_actions.go`、`session.go`
- Wails 绑定与保护策略：`internal/app/methods_db_sessions.go`
- 会话模型与动作编排：`frontend/src/components/sessionWorkbench/sessionWorkbenchModel.ts`、`useSessionWorkbench.ts`
- 执行态与系统会话判定：`frontend/src/components/sessionWorkbench/sessionExecutionFilter.ts`
- 视图与汇总组件：`SessionWorkbench.tsx`、`SessionToolbar.tsx`、`SessionSummary.tsx`、`SessionTable.tsx`、`lockWaitModel.ts`
- 文案：`shared/i18n/*.json`（`session_workbench.*`）

## 运行时路径

```text
会话工作台 / 锁等待视图
  -> useSessionWorkbench / useLockWaits
  -> Wails App (DBListSessions / DBListSessionDatabases / DBExecuteSessionAction / DBExecuteSessionActions)
  -> internal/db.NewSessionOperator (隔离连接，附带 SQL 审计与生产保护)
  -> 前端按 runningOnly -> databaseOptions -> filter 链式筛选，并同步汇总“执行中”计数
```

## 状态与不变量

- 能力与目标 ID 严格按适配器声明路由：从不跨 `sessionId` / `queryId` 回退；需要 RAC `instanceId + serialNumber` 或 `requiresSerial` 缺失时隐藏动作。
- 系统内部会话 `isServerInternalSession`（`state` 为 `daemon` / `background`，或 `user` 为 `system user` / `event_scheduler`；不匹配 Oracle 合法账号 `SYSTEM`）不开放单行取消/终止，也不计入 `terminableSessions` 批量终止目标。
- “只看执行中”与顶部汇总计数共用 `isExecutingSession(session)`，同时满足：
  1. 非系统内部会话，且 `user` 不是 `unauthenticated user`；
  2. `isSessionExecuting(state)` 为真（`Connect` / `preconnect` 归入 `neutral` 且返回 `false`，不含 `idle` / `idle in transaction` / `danger` / MySQL 非查询命令）；
  3. `hasExecutingSessionPayload(session)` 为真：存在非权限占位且非流复制握手命令（`START_REPLICATION`）的 `statement`，或存在 `queryId`（含 Oracle/崖山 `SQL_ID`），或属于权限占位符且有明确 `databaseOrTenant`（SQL Server 活动请求若无 SQL 文本则由后端回退 `r.command`；过滤掉既无库又无语句的系统空连接）。
- 切换连接或数据库会递增作用域修订号并重置筛选与“只看执行中”，过期响应与批量动作立即标记 `stale` 中止。
- 默认作用域为“全部数据库”（`databaseName = ''`）：从标题栏打开会话工作台或切换连接时，不继承无关查询/表页签的 `dbName`，也不自动借用 `connection.config.database` 过滤会话行，确保 `DB = NULL` 与跨库会话全部可见（建连所需默认库由后端 `normalizeRunConfig` 保留）。库目录 `loadDatabases` 按连接独立版本防竞态，不因会话刷新或已选库而丢弃。
- MySQL / MariaDB / GoldenDB 主查询统一使用 `SHOW FULL PROCESSLIST`（兼顾 PolarDB/RDS 读写分离代理与 MySQL 8.0/8.4 弃用 `INFORMATION_SCHEMA.PROCESSLIST`），并将 `INFORMATION_SCHEMA.PROCESSLIST` 作为回退；后端归一化阶段会剔除当前隔离连接自身的全部 `SHOW FULL PROCESSLIST` 行（含 PolarDB/PolarProxy 多节点广播下同一代理连接 ID 的全部副本与空闲影子行）并按 `durationMs` 降序排列，同时支持 MariaDB `Time_ms`。
- 会话行键 `key` 在后端归一化（`ensureUniqueSessionKeys`）与前端载荷归一化（`deduplicateSessionKeys`）两层强制保证唯一，避免多节点代理返回相同 `sessionId` 导致 React 表格复用/卸载异常而残留已过滤的「空闲」行或历史刷新行；批量终止按服务端目标标识去重（`terminableSessions`）且 `skippedCount` 仅统计真正不可终止的会话。
- 批量终止必须先输入筛选条件或勾选“只看执行中”，且单批上限 1000 条，服务端按单连接顺序执行。

## 失败语义

- 不支持的引擎（如 MongoDB、SQLite 等）：`Capability.Supported = false` 返回成功空载荷并展示 N/A / 不支持提示，不发起查询。
- 列表查询或版本回退全部失败：返回主视图的脱敏错误文案，不伪造空会话列表。
- 服务端拒绝或会话已结束（`ErrSessionActionRejected`）：提示对应动作未执行并保持审计记录。
- 批量终止中途切换作用域：停止后续提交并提示 `stale`，不覆盖新作用域列表。

## 验证

```bash
cd frontend
npx vitest run src/components/sessionWorkbench src/components/sessionAlerts
npx tsc --noEmit && npm run build

cd ..
go test ./internal/db ./internal/app ./shared/i18n
go vet ./internal/db ./internal/app
```

真实库验证需覆盖 PolarDB/MySQL（含 `system user` / `Connect` / 跨库无默认库查询）、PostgreSQL/openGauss 后台线程与 Oracle `sql_id` 场景；无实机时必须在变更记录写明未运行实机联调。

## 已知边界 / 未确认

- MySQL 系列对“连接中（`Connect`）”复制线程与无活动语句的系统连接依赖前端规范化字段判定，未在后端 `SHOW FULL PROCESSLIST` / `INFORMATION_SCHEMA.PROCESSLIST` 中硬过滤以保持全量可见。
