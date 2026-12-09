# 整库 / 多表 ER 图工作台

## 职责与边界

- 负责：以独立工作台页签（`er-diagram`）展示某个数据库、模式（Schema）或用户多选表集合的实体关系图；支持全库元数据一次拉取、左侧表筛选与定位、大库阈值保护、连通分量 + 孤立表网格排布（LR / TB）、可选的隐式逻辑关联推断（虚线区分）、以及 Mermaid / Markdown / 矢量 SVG / 2× PNG 导出。
- 不负责：单表 DataGrid 辅助视图的局部邻域展开（由 `DataGridErDiagram.tsx` 负责）、表结构 DDL 修改、连接生命周期管理。

## 真源

- 跨层 DTO：`internal/connection/er_types.go`（`ErDiagramDatabaseSnapshot`、`ErDiagramTableSnapshot`）。
- 后端聚合接口：`internal/app/methods_db_er.go`（`DBGetDatabaseErSnapshot` / `DBGetDatabaseErSnapshotContext`），Web RPC 注册在 `internal/app/web_rpc_context.go`。
- 驱动批量查询：`internal/db/mysql_metadata_batch.go`、`mariadb_metadata_batch.go`、`oceanbase_metadata_batch.go`、`pglike_metadata_batch.go`、`sqlserver_metadata_batch.go`、`oracle_metadata_batch.go`、`dameng_metadata_batch.go`、`kingbase_metadata_batch.go`、`vastbase_metadata_batch.go`、`highgo_metadata_batch.go`。
- 导出后端：`internal/app/methods_file_export_text.go`（`md` / `mmd` / `svg`）、`internal/app/methods_file_export_image.go`（`ExportImageFile`，仅白名单 `png`）。
- 前端页签工厂与能力门控：`frontend/src/utils/erDiagramTab.ts`、`frontend/src/tabTypes.ts`、`frontend/src/components/WorkbenchTabContent.tsx`。
- 前端模型、推断、布局、导出：`frontend/src/components/erDiagram/databaseErDiagramModel.ts`、`erRelationInference.ts`、`databaseErLayout.ts`、`erDiagramExporters.ts`。
- 前端工作台 UI：`frontend/src/components/erDiagram/DatabaseErDiagramWorkbench.tsx`、`DatabaseErDiagramToolbar.tsx`、`DatabaseErDiagramTablePanel.tsx`、`DatabaseErDiagramCanvas.tsx`、`useDatabaseErDiagram.ts`。

## 运行时路径

```text
侧栏(库/模式/表分组/多选表) 或 表概览(顶部按钮/多选右键)
  -> buildDatabaseErDiagramTab -> store.addTab (type: 'er-diagram')
  -> WorkbenchTabContent -> DatabaseErDiagramWorkbench
  -> useDatabaseErDiagram -> DBGetDatabaseErSnapshot(config, dbName, schemaName, [])
  -> 优先调用驱动 TableColumnsBatcher / DatabaseForeignKeyProvider；缺失或不支持时受控并发回退
  -> computeInitialSelectedTableKeys（>60 表触发大库保护）
  -> buildDatabaseErGraph（物理外键 + 可选 inferImplicitErRelations）
  -> computeDatabaseErLayout（连通分量 dagre + 孤立表网格）
  -> DatabaseErDiagramCanvas（ReactFlow + MiniMap + 1 跳高亮）
  -> 导出：复制 Mermaid / ExportTextFile(mmd/md/svg) / renderErSvgToPngDataUrl + ExportImageFile(png)
```

## 状态与不变量

- 同一 `connectionId + dbName + schemaName` 复用同一个 `er-diagram` 页签；通过每次更新 `erDiagramRequestKey` 让重复从多选表或整库入口触发时刷新当前选表集合。
- 仅对关系型/支持表元数据的数据源开放入口（`canOpenDatabaseErDiagram` 过滤 Redis、Nacos、MQ、JVM、MongoDB、搜索/向量库等）。
- 隐式关联推断默认关闭；开启后绝不覆盖或重复已有物理外键，且前端连线与 Mermaid 导出均以虚线明确区分。
- 单节点展开/收起字段与点击高亮保留用户手动拖拽后的节点位置；切换方向、增删表或点击「自动重排」时重新执行连通分量布局。
- 导出 SVG 基于画布实时坐标生成纯原生矢量图形（不依赖 `foreignObject`），再经 Canvas 栅格化为 2× PNG，规避桌面 WebView 跨域污染问题。
- 重启恢复：`workbenchSessionSnapshot.ts` 将 `'er-diagram'` 标记为 `true`。

## 失败语义

- 连接失败或整库表列表不可读：返回错误并在画布顶部展示 Error Alert，不伪造空表。
- 单表或单类元数据读取失败：后端记录脱敏告警并返回 `partial: true`，前端保留已获取表并展示 Warning Alert。
- 导出取消：桌面端返回 `"已取消"` 时静默结束，不弹错误提示；非 PNG 负载或超限（>32MB）由后端拒绝。

## 验证

```bash
go test -v ./internal/db -run "TestQueryMySQLFamilyDatabaseForeignKeys|TestQueryPGLikeColumnsBatch|TestParsePGLikeDatabaseForeignKeys|TestParseOracleDatabaseForeignKeys"
go test -v ./internal/app -run "TestBuildErDatabaseSnapshot|TestResolveErSnapshotTables|TestExportImageFile|TestExportTextFileSupportsSVGAndMermaid"
go test ./shared/i18n
cd frontend
npx vitest run src/components/erDiagram src/utils/erDiagramTab.test.ts
npx tsc --noEmit
npm run i18n:scan
npm run build
```
