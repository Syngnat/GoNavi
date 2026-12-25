# Query Editor

## 职责与边界

负责 SQL / MongoDB / Elasticsearch 查询编辑、语句定位与参数解析、托管事务与取消控制、执行生命周期与纯 SQL 耗时展示，以及多结果集页签装配。不负责数据源底层协议实现与通用虚拟表格渲染；驱动执行由 `internal/db` 完成，结果网格渲染由 `DataGrid` 负责。

## 真源

- 页面与状态编排：`frontend/src/components/QueryEditor.tsx`、`QueryEditorToolbar.tsx`（复用 `frontend/src/components/common/WorkbenchConnectionTreeSelect.tsx` 统一分组树形连接选择器）、`queryEditor/hooks/useQueryEditorCoreState.ts`、`useQueryEditorExecutionStatus.ts`
- 执行与结果构建：`queryEditor/hooks/useQueryEditorRun.ts`、`run/queryEditorSqlRun.ts`、`run/queryEditorRunResultSets.ts`、`queryResultTransport.ts`
- 大结果集流式导出与截断引导：`queryEditor/queryEditorStreamingExport.ts`、`queryEditor/QueryEditorStreamingExportRunner.tsx`、`queryEditor/QueryEditorResultTruncatedBanner.tsx`、`queryEditor/QueryEditorTruncatedResultBannerHost.tsx`、`QueryEditorResultTabContent.tsx`、`QueryEditorResultGrid.tsx`、`QueryEditorEditorPane.tsx`
- 执行生命周期与计时：`queryEditor/queryEditorExecutionLifecycle.ts`、`useQueryEditorExecutionLifecycle.ts`、`queryEditorExecutionTimer.ts`、`QueryEditorEditorPane.tsx`
- 后端绑定与进度事件：`internal/app/query_execution_lifecycle.go`、`methods_db_query_multi.go`、`methods_db_query.go`、`methods_db_transaction_multi.go`、`methods_db_params.go`、`query_result_budget.go`、`query_result_compact.go`、`query_result_compact_guard.go`、`ipc_profile.go`、`internal/rpctimeout/methods.go`
- 状态与耗时展示规则：`frontend/src/utils/queryDurationFormat.ts`、`internal/connection/types.go`（`QueryResult.DurationMs`）
- 大库元数据与缓存控制：`queryEditor/metadata/queryEditorDatabaseMetadataFetch.ts`、`queryEditorMetadataCache.ts`、`queryEditorMetadataCaches.ts`、`internal/app/metadata_cache_budget.go`、`internal/db/metadata_columns_scan.go`

## 运行时路径

```text
编辑器运行 / 快捷键
  -> useQueryEditorRun -> runQueryEditorSqlStatements
  -> 行定位计划 / 参数解析 / GenerateQueryID
  -> DBQueryMultiWithOptionsCompact / DBQueryMultiTransactional* / DBQueryMultiWithParams*
  -> internal/app 建连 (query:progress stage=starting)
  -> lifecycle.markExecuting() -> 驱动执行 SQL (stage=executing，每 1s 心跳)
  -> lifecycle.completeWithDuration(result, queryExecutionDuration) (done/error/cancelled + durationMs)
  -> 写入 SQL 与建连耗时 -> Compact 入口编码并按需压缩 -> IPC 回传
  -> expandCompactQueryResult + collectQueryEditorRunResultSets -> 结果页签与 SQL 日志
```

## 状态与不变量

- 纯 SQL 耗时口径：状态栏与 SQL 日志必须显示同一数字，仅统计驱动执行 SQL 的耗时（`queryExecutionDuration`），不包含前端语句分析/元数据补全、建连/SSH 隧道等待、后端结果编码/gzip 压缩、IPC 传输及前端解码渲染耗时。
- 桌面和 Web 的 Compact 入口复用 `rowValues` 的 JSON 编码来统计 `encodeMs`（微秒）和响应大小。压缩成功时计入 gzip，未采用压缩时记录 JSON 编码耗时。请求诊断按返回的紧凑结构统计字节数，分页和行数仍从原始结果集读取。普通查询保留原有计时路径。
- 运行中状态流转：
  - 预处理与建连（`starting`）：显示 `正在连接数据库`，隐藏计时器且不累加。
  - 执行 SQL（`executing`）：立即对齐后端 SQL 起算点显示并每 100ms 跳动，显示 `正在执行 SQL`。
  - 后端 SQL 完成、结果编码与传输中（`loading === true` 且生命周期进入 `done`）：立即将计时器定格在后端上报的精确 `durationMs` 并停止定时器，状态文本切为 `正在接收结果`。
  - 前端加载结束（`loading === false`）：状态切为 `执行完成`（或由新结果接替），数值保持与传输定格值及 SQL 日志一致，无回跳。
- 锁与线程安全：后端 `queryExecutionLifecycle` 绝不在持有 `mu` 时调用 `uievents.EmitWith` 或 `queryExecutionCancellable`。
- 取消与孤儿事务：页面卸载或切换取消时按 `queryId` 触发 `CancelQuery`；若卸载期间刚启动托管事务，前端兜底调用 `DBRollbackTransactionWithTrigger`。
- 交互预览 IPC 安全上限与大结果集流式导出：查询编辑器不改写用户 SQL（不静默追加 `LIMIT`），但前端传入的 `-1`（`unlimited`）在后端被收口到交互预览硬上限（扫描层 `200,000` 行 / `64 MiB`，紧凑编码层 `48 MiB` 原始 JSON / `32 MiB` 线上传输字节），超限时截断并置 `Truncated = true`，避免 Wails v3 WebView2/WebKit/V8 单响应内存或字符串上限溢出导致 `Unexpected end of JSON input`。结果区顶部展示 `QueryEditorResultTruncatedBanner` 引导一键调用 `ExportQueryWithOptions` 走后端流式导出；编辑器工具栏更多菜单同时提供「流式导出查询数据…」，可直接针对选中/光标所在单条 `SELECT` / `WITH`（或只读 MongoDB 查询）发起后端流式导出，导出 RPC 已纳入 `rpctimeout.IsLongRunningAppMethod` 豁免短超时。
- 大库按需列元数据：当单库表数超过 `QUERY_EDITOR_EAGER_ALL_COLUMNS_MAX_TABLES`（500）时，`fetchQueryEditorDatabaseMetadata` 与 AI 内联预热跳过整库 `DBGetAllColumns`，将 `columnsIncomplete` 标为 `true`，改由 SQL 补全/悬浮/跳转按实际引用的表通过 `DBGetColumns` 惰性加载并缓存；表备注补全按库记录尝试状态，避免无备注表触发每次按键重复拉表；单库快照在多查询页签间直接复用共享数组引用。后端结构元数据缓存受 `metadataCacheMaxEntries`（256）与 `metadataCacheMaxBytes`（32 MiB）约束并在 `ReclaimMemory` 时清空，驱动全库列扫描直扫 `sql.NullString` 并对表名/类型字符串驻留去重。
- KingbaseES `search_path` 与系统目录隔离：KingbaseES 在 `search_path` 未显式包含 `sys_catalog` 时会将 `sys_catalog` 隐式置于搜索路径最前，导致未限定业务表（如 `sys_user`）命中 `sys_catalog.sys_user` 而报列不存在。`applyQueryEditorSchemaSearchPath`（Kingbase 分支）、`KingbaseDB`（`getDSN` / `getSearchPathStr`）与 `OptionalDriverAgentDB`（`Connect` / `ensureKingbaseSearchPath`）统一在未显式指定 `sys_catalog` 时将其追加到 `search_path` 末尾，并保留用户显式声明的 `sys_catalog` 顺序；同时 Kingbase 目录元数据与补全查询过滤 `sys_catalog` / `sys_toast` / `sys_temp*` 系统模式，防止 `sys_catalog.sys_user` 等系统视图污染对象树与列补全。
- 多 SQL 日志与影响行结果页一致展示：`LogPanelList` 对超长 SQL（> 600 字符）提供显式「展开完整 SQL / 收起」与「复制 SQL」按钮（保留双击切换）；单条影响行结果页（`QueryEditorAffectedRowsResult`）在执行成功与影响行数下方直接呈现完整「已执行 SQL」并支持一键复制；当一次多语句执行含事务控制或会话控制语句与 DML 组合（非查询语句条目 > 1 且产出影响行结果）时，`aggregateQueryEditorStatementResults` 汇总为逐条「执行摘要」表（非数据语句隐藏无意义的 `0` 影响行但不误标 DDL 说明），且「执行摘要」表对超长/多行成功 SQL 同样提供「查看 SQL」完整弹窗与复制能力。

## 失败语义

- 建连失败（`starting` 阶段失败）：`hasDurationMs` 为 `false`，不展示虚假的 `0ms` 耗时。
- 执行失败或取消：按实际是否进入执行阶段上报已执行的 SQL 耗时；触发结构变更的 RPC 异常走 `outcomeUnknown` 语义并提示用户核对数据。
- RPC 连接中断但后端仍在执行（`shouldRetainQueryEditorRunAfterRpcFailure`）：保留运行状态并由 `query:progress` 终态事件收口。
- 结果集传输或 JSON 解析失败（`Unexpected end of JSON input` / `Invalid string length` 等）：`sqlErrorSemantics.ts` 归类为 `result_transport_failed`（非数据库报错），提示用户缩小预览范围或改用后端流式导出。
- Web 运行时若未配置/暂未收到 `query:progress` 事件，ES 控制台等无进度事件路径保留本地计时回退。

## 验证

```bash
go test -race ./internal/app -run "TestQueryExecution|TestEmitQueryExecution|TestCancelQuery|TestDBQueryMulti|TestDBQueryWithCancel|TestCompactQuery|TestEncodeCompact|TestIpcProfile"
go test ./shared/i18n
go vet ./internal/app ./shared/i18n
cd frontend
npx vitest run src/components/queryEditor/queryEditorExecutionTimer.test.ts src/components/queryEditor/queryEditorExecutionLifecycle.test.ts src/components/queryEditor/useQueryEditorExecutionLifecycle.test.tsx src/components/queryEditor/QueryEditorExecutionStatus.test.tsx src/components/QueryEditorToolbar.layout.test.tsx
npx tsc --noEmit
npm run i18n:scan
npm run build
```

## 已知边界 / 未确认

- 未确认：Wails v3 桌面版与 Web 运行时在大结果集压缩与 IPC 传输期间，`query:progress` 终态事件的真实实时推送延迟仍需在运行中的应用中手工复测。
