# 数据导入

## 职责与边界

- 负责：表数据导入的 CSV / JSON / XLSX 流式解析、列预览、按文件推断建表结构、
  分批写入、导入进度与错误记录。
- 不负责：连接管理、驱动 SQL 生成、SQL 文件执行、数据同步、连接包导入；
  这些入口各有独立实现。

## 真源

- 绑定层：`internal/app/methods_file_import_data.go`、`internal/app/methods_file_import_schema.go`
- 解析与执行：`internal/app/import_pipeline_stream.go`、`internal/app/import_pipeline_batch.go`
- 公共异步流水线：`internal/pipeline`、`internal/app/import_pipeline_async.go`；失败行重试（`internal/app/import_job_recovery.go`）和模拟数据写入（`internal/app/methods_mock_data.go`）复用同一包装器
- XLSX：`internal/app/xlsx_import_stream.go`、`internal/app/xlsx_import_rows.go`
- 建表推断与自动建表：`internal/app/import_schema_inference.go`、`internal/app/import_auto_create.go`
- 跨层契约：`ImportFileOptions`、`ImportTableSchemaInference`、
  `frontend/src/components/dataImport/importTableTypeMapping.types.ts`
- 前端入口：`frontend/src/components/DataImportWorkbench.tsx`、
  `frontend/src/components/dataImport/hooks/useImportTableCreateInference.ts`、
  `frontend/src/components/dataImport/importTableIndexSql.ts`、
  `frontend/src/components/dataImport/DataImportExecutionHeader.tsx`

## 运行时路径

```text
DataImportWorkbench
  -> SelectDataImportFile
  -> 按文件新建表：InferImportTableSchema
  -> inferImportTableSchema -> 读取表头/类型行/注释行 -> 采样数据行
  -> 前端生成 CREATE TABLE（含可选字段普通/唯一索引与列注释）并提交 AutoCreateTable
  -> 点击「开始导入」立即加锁防重复提交，导入启动后切入独立执行页展示进度与结果
  -> ImportDataWithProgressOptions
  -> streamImportFileWithOptionsContext
  -> CSV / JSON / XLSX 解析器逐行产生记录
  -> asyncImportFileConsumer -> pipeline.BatchProcessor（有界队列）
  -> importBatchConsumer -> importRowWriter 按批或逐行写入目标表
```

## 状态与不变量

- 结构推断只读取前 500 个数据行；`sampledRows <= sampleLimit`。
- 达到采样上限是正常结束，不是解析失败。格式解析层可能包装哨兵错误，
  调用方必须用 `errors.Is` 判断。
- 500 行只限制类型推断；确认建表后，正式导入会继续流式读取全文件。
- 类型行和注释行只作为元数据读取，不进入数据导入。
- 正式导入按 `defaultImportApplyBatchSize` 和字节上限分批；大文件不应整文件
  解析成 `[]map[string]interface{}` 后再写库。
- 解析与写库通过公共 `pipeline.BatchProcessor` 重叠：流水线默认每批最多 1000 行 / 16 MiB，队列容量 1 批，解析最多领先写库约两批；`SetColumns` 仍在解析线程同步校验，行映射、断点跳过和批次写入在单个 worker 上按源顺序执行。
- 解析错误时 `Stop` 通过互斥队列确定边界：只让 worker 已取出的当前批次完成（不取消在途整批），丢弃尚未取出的排队/缓冲行，并把 `Stop` 返回的写库错误与解析/源错误合并，避免把正在提交的批次中断成结果未知；正常结束时先 `Finish` 刷完并等待 worker，再做最终 `Flush`。
- 解析错误产物使用 `importSourceRowTracker` 记录解析侧已接受行数 + 1（含断点跳过前缀），不受异步写库进度影响。
- 目标表写入仍由单个 worker 顺序提交，不并行写同一张表；重试失败行和模拟数据写入使用相同的有界批次流水线。
- 自动建表白名单：首句必须是目标表的 `CREATE TABLE`（禁止 `AS SELECT`），后续仅允许列/表注释语句以及指向同一目标表的 `CREATE [UNIQUE] INDEX` 语句，且会在执行任何 DDL 前统一校验目标表名。
- 列名、逻辑类型与 `ImportFileOptions` JSON 字段是前端、Wails 绑定和 Web RPC 共用契约。

## 失败语义

- 文件打不开、格式不支持、表头缺失：返回失败并中止，不进入写库阶段。
- 采样达到上限：停止继续解析，保留已采样列类型并返回成功。
- 解析错误：带格式和真实源行号返回；正式导入会把解析失败记录为错误产物。
- 取消/超时：`context.Context` 传到解析器、公共流水线和写入层；取消不当作成功，函数返回前会等待后台 worker 退出。`Finish` 等待尾部批次期间父 context 取消会返回取消错误，不报告成功。
- 写入模式：支持批量且 fail-fast 时按批提交；开启 `continueOnError` 时逐行写入，
  以便定位具体失败行。

## 验证

```bash
go test ./internal/pipeline
go test ./internal/app -run '^(TestInferImportTableSchema|TestImportHeaderMetadata|TestXLSX|TestAsyncImport|TestStreamImport|TestRetryImport|TestMockData)' -count=1
go test ./internal/app -count=1
go vet ./internal/pipeline ./internal/app
```

前端涉及按文件新建表或导入弹窗时：

```bash
cd frontend
npx vitest run src/components/dataImport src/components/DataImportWorkbench.auto-create.test.tsx
npx tsc --noEmit
```

## 已知边界 / 未确认

- `.xls` 二进制工作簿不支持，需先转为 `.xlsx` 或 CSV。
- XLSX 仍受压缩包条目、总解压大小、共享字符串数量/字节数和单行/单元格字节上限约束。
- 700,000 行真实工作簿尚未在当前开发机做端到端导入；回归用例覆盖了 500 行采样边界。
