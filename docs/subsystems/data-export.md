# 数据导出工作台

## 职责与边界

- 负责：单表与批量对象导出、SQL 备份/仅数据/结构导出、数据文件格式导出、
  导出字段选择、导出进度与历史摘要。
- 不负责：查询结果页的临时结果导出、跨库数据同步、SQL 文件执行与导入。

## 真源

- Wails 绑定：`internal/app/methods_file_export_table.go`、`methods_file_export_tables.go`
- 工作台状态：`frontend/src/components/tableExport/hooks/useTableExportState.ts`
- 执行动作：`frontend/src/components/tableExport/hooks/useTableExportRunActions.ts`
- 流式导出流水线：`internal/pipeline`、`internal/app/export_pipeline_async.go`、`internal/app/methods_file_export_rows.go`（`streamQueryDataForExportWithContext`）
- 配置界面：`frontend/src/components/tableExport/`
- Tab 构建：`frontend/src/utils/tableExportTab.ts`
- 右键入口：`frontend/src/components/sidebar/useSidebarCopyExportActions.tsx`、
  `frontend/src/components/tableOverview/hooks/useTableOverviewTableActions.tsx`

## 运行时路径

```text
侧栏/表概览右键“打开导出工作台”
  -> buildBatchTableExportWorkbenchTab(initialObjectNames + initialFormat)
  -> table-export 标签页（batch-tables）
  -> 加载数据库/对象/字段元数据
  -> 数据文件格式：ExportTableWithOptions（单对象 + 字段选择）
  -> SQL 格式：ExportTablesSQLWithOptions（可多对象，一个 SQL 文件）
  -> streamQueryDataForExportWithContext
  -> exportPipelineConsumer（有界批次，数据库扫描与文件编码/写盘重叠）
  -> export:progress 事件 -> 当前任务面板与最近任务
```

## 状态与不变量

- 同一连接与数据库的批量表工作台使用稳定 Tab ID；重复打开会更新预设对象和格式，
  不会创建第二套页面。
- 右键“打开导出工作台”默认打开 `batch-tables`、预选当前表、初始格式为 XLSX。
- SQL 工具中的“批量处理表”使用同一工作台；未显式带格式时默认 SQL，
  未显式指定导出内容时默认“仅数据”，选定表后即可配置逐表字段。
- 数据文件格式（CSV/XLSX/JSON/Markdown/HTML）一次只能导出一个对象；
  选择多个对象时格式会回到 SQL。
- 数据文件格式和 SQL 的数据导出都会按表加载字段选择，默认全选；
  字段配置在独立的大尺寸弹窗中完成，弹窗左侧切换表、右侧宽区域选择字段，
  避免在窄侧栏里逐表无限纵向展开。SQL 的“结构”模式不涉及数据字段。
- 弹窗左侧表切换区展示已选表的表注释（通过 `DBGetTableInfo` 读取），
  并加宽到可容纳长表名、字段计数和注释。
- 字段以胶囊标签（chip）排列并自动换行：选中项为浅绿底、绿边、左侧绿色勾选和加粗字段名，
  未选中项为浅色底、灰边、灰字；标签内同时展示后端返回的字段类型和注释（存在时），
  完整信息在悬停提示中展示。
- 批量 SQL 可导出结构、仅数据或结构+数据；对象进度按对象计数。
- 共享导出配置弹窗内的格式、范围、字段等下拉浮层挂在可拖拽弹窗容器内，
  随弹窗移动；不能回落到 `body` 后继续使用上一次的屏幕坐标。
- 数据库流式扫描与文件编码/写盘通过公共 `pipeline.BatchProcessor` 重叠：默认每批最多 256 行 / 8 MiB，队列容量 1 批；`ConsumeRow`/`ConsumeRowValues` 会复制行 map、值切片及 `[]byte`，避免驱动复用缓冲区在异步批次中串数据。
- `streamQueryDataForExportWithContext` 统一包住查询结果、单表/多表、SQL dump/备份、Hive 导出，因此 CSV/JSON/XLSX/Parquet/SQL/HTML/Markdown 等格式共享同一条流水线；Hive 可选 `SetColumnDefinitions` 类型校验在异步边界同步转发。
- 写盘仍由单个 worker 按扫描顺序执行，不并行写同一文件；`streamQueryDataForExportWithContext` 将 processor context 传给源端 `StreamQueryContext`/`QueryContext`，写盘失败会立即取消源查询并优先返回写盘错误；`Finish` 等待期间父 context 取消返回取消错误，不把未写完文件报告为成功。流读取或写盘失败会等待 worker 退出，再由外层 abort 临时文件。
- MongoDB 集合导出：驱动 `GetColumns`（v2/v1）采样前 100 条文档推断顶层字段与 BSON 类型（`internal/app/methods_db_columns.go` 在旧版外部驱动返回空列时同样降级采样）；空集合在无模式数据源上不报错且允许启动导出；整表导出构造带 `projection` 的原生 `find` JSON 命令，总行数查询构造 `count` JSON 命令，筛选/当前页导出构造并放行只读 MongoDB JSON 命令，列裁剪允许无模式集合缺失稀疏字段（输出空值），驱动实现 `StreamQueryExecer` 流式读取游标，CSV/XLSX/Markdown/HTML 单元格中的嵌套对象与数组按紧凑 JSON 输出。

## 失败语义

- 数据库/对象/字段元数据加载失败：保留已有选择，显示原地重试入口并阻止开始。
- 字段选择为空：数据文件导出开始按钮保持禁用。
- 多个对象加数据文件格式：自动切回 SQL，避免生成多个未知目标文件。
- 导出取消、超时与写入失败沿用 `export:progress` 和现有任务结果分类；写盘错误优先于由取消引起的源查询错误，`Finish` 取消不会报告成功。

## 验证

```bash
go test ./internal/pipeline
go test ./internal/app -run 'Export|Dump|Backup|StreamQuery|ExportPipeline'
go vet ./internal/pipeline ./internal/app
```

前端涉及导出工作台时：

```bash
cd frontend
npx vitest run src/utils/tableExportTab.test.ts \
  src/components/sidebar/useSidebarBatchExport.test.ts \
  src/components/TableExportWorkbench.test.tsx \
  src/components/TableExportWorkbench.sql-export-and-history.test.tsx
npx tsc --noEmit
npm run build
```

## 已知边界

- 数据文件批量导出尚未支持多个对象分别生成多个文件；需要该能力时应新增目录选择与
  后端批量数据导出接口，而不是在多个保存对话框中循环。
- SQL 批量导出按 `ExportFileOptions.tableColumns` 传递每张表的字段集合；
  未提供的表仍按全字段导出。
- 右键入口默认 XLSX；SQL 备份入口仍应使用“备份为数据库脚本”或批量处理表的 SQL 模式。
- 流水线重叠的是数据库扫描与本地编码/写盘；不支持 `StreamQueryExecer` 或会话流式的驱动仍会先把结果缓冲到内存，再经同一流水线写出，尚未改为方言原生流式读取。
- 未接入数据库原生服务端导出协议；真实提速受数据库查询、网络、格式编码与磁盘吞吐影响，不能仅由流水线推导固定倍数。
