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
  采用独立多行原生按钮样式（不受 v2 `.ant-btn` 固定高度裁切），并加宽到可容纳长表名、字段计数和注释。
- 字段以胶囊标签（chip）排列并自动换行：选中项为浅绿底、绿边、左侧绿色勾选和加粗字段名，
  未选中项为浅色底、灰边、灰字；标签内同时展示后端返回的字段类型和注释（存在时），
  完整信息在悬停提示中展示。
- 单表工作台、批量处理表（单对象数据文件模式）及共享导出配置弹窗在 XLSX / CSV / Markdown / HTML 格式下提供表头选项：
  - “表头使用字段注释”：仅输出字段注释（无注释自动回退字段名，后端按精确匹配 + 确定性忽略大小写兜底）；
  - “注释表头同时保留字段名”（`columnHeaderMode="comment_name"`）与“表头附带字段类型”（`includeColumnTypeInHeader=true`）：
    - **XLSX** 采用多行分层表头（第 1 行加粗深色主表头/中文注释、第 2 行石板灰字段名、第 3 行小号淡灰字段类型，按勾选与元数据存在性动态生成 1~3 行，并自动设置对应 `ySplit` 冻结窗格及 Excel 1,048,576 行上限保护）；
    - **CSV / Markdown / HTML** 保持单行表头以兼容平面格式与 GFM 表格语法（输出 `注释 (字段名)`、`字段名 (类型)`、`注释 (类型)` 或 `注释 (字段名 · 类型)`）；前端传入 `columnTypes`，即席查询未带前端类型或部分计算列缺类型时由 `SetColumnTypes` 延迟补齐。
- XLSX 导出单元格类型与样式（方案 B）：
  - SQL 字符串/非数值列（`VARCHAR`、`CHAR`、`TEXT`、`CLOB`、`JSON`、`DATE`、`TIMESTAMP` 等，流式链路经 `QueryStreamColumnTypeConsumer.SetColumnTypes` 及可选驱动代理 `fieldTypes` 透传，只读/物化链路经 `ColumnTypes` / `GetColumns` 兜底）整列按文本（`inlineStr`）写出，不再按数值解析。
  - 数值列及无类型表达式仍保留短数字为数值单元格以支持求和/排序，但整数部分超过 11 位（`>= 10^11`，覆盖 12 位 UPC-A、13 位 EAN-13、14 位 GTIN-14、15 位 IMEI、16+ 位雪花 ID）强制按文本写出，避免 Excel `General` 格式转为科学计数法。
  - 短数字样文本（长度 `<= 64`）套用内置文本格式 `@`（`numFmtId="49"`）以防编辑后被转数字；长文本/JSON 保持 `General`（`numFmtId="0"`）以避免 Excel `@` 格式超 255 字符显示 `##########`。
  - 工作表自带样式（多层表头视觉层级与底色分割、细灰边框、柔和斑马纹、26pt/21pt/20pt/22pt 行高、全部表头与数据单元格统一左对齐并加 `indent="1"` 留白避免数值列与相邻文本列粘连、自动冻结前 N 行表头及按 CJK/ASCII 视觉宽度限幅 `[11, 48]` 的 `<cols>` 列宽），流式写盘期间仅 O(列数) 内存开销。
- 批量 SQL 可导出结构、仅数据或结构+数据；对象进度按对象计数。
- 共享导出配置弹窗（`DataExportDialog`、`SQLExportOptionsDialog`）及进度弹窗统一禁用 `maskClosable`（显式允许关闭按钮与取消操作），避免误点遮罩或切换页面时意外关闭导出窗口；弹窗内下拉浮层挂在可拖拽弹窗容器内随弹窗移动。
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
