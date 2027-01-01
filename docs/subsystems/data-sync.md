# 数据同步

## 职责与边界

- 负责：持久化数据同步/迁移/对账/查询写入/备份/只读对比任务的定义、校验、调度、执行、断点恢复与错误记录。
- 不负责：数据库连接管理、凭据存储、原生备份、跨系统事务协调或数据库自身的复制/备份机制。

## 真源

- 类型/接口：`internal/syncjob/model.go` 的 `JobDefinition`、`ExecutionOptions`、`TableMapping`；前端 `frontend/src/components/data-sync/model.ts` 的 `DataSyncTaskDefinition`。
- 表并发配置：`ExecutionOptions.TableConcurrency` / 前端 `delivery.tableConcurrency`；`0` 表示自动（默认），`1..64` 表示手动上限。旧任务缺省值在 `NormalizeDefinition` 和 Wails DTO 解码时都保持 `0`（自动）。
- 持久化：`internal/syncjob` 的任务 SQLite 存储（任务定义 JSON、运行记录、检查点、错误行）；运行状态由 `syncjob.Manager` 维护。
- 执行配置真源：`internal/app/data_sync_job_executor_parallel.go` 的 `resolveDataSyncTableConcurrency` / `dataSyncCPUCeiling`；自适应升降、压力识别在 `internal/app/data_sync_job_concurrency.go`；表级池和持久化批处理在 `internal/app/data_sync_job_executor_pool.go`；事件节流在 `internal/app/data_sync_job_events.go`。
- 公共批量流水线：`internal/pipeline/ordered.go` 的 `RunOrdered`（单生产者、单消费者、有界有序预取）与 `internal/pipeline/batch.go` 的 `BatchProcessor`（单 worker 异步批次消费）。单表分页同步、Hive 流式同步、文件导入、导出、模拟数据写入和失败行重试共用同一套排队、背压、取消和等待退出实现。
- 持续增量同步（CDC）：`internal/synccdc` 的 `Registry` 内置四类原生结构化 CDC 适配器：`mongodb-change-stream`（MongoDB 副本集/分片集群）、`mysql-binlog`（MySQL 5.7+/8.0+/8.4+/9.x、MariaDB、OceanBase MySQL 模式、GoldenDB 等兼容行级 binlog 源）、`postgres-logical`（PostgreSQL 10+ 及 TimescaleDB、Kingbase、HighGo、Vastbase、openGauss、GaussDB、GBase 8c 等兼容 `pgoutput` 逻辑复制源）与 `sqlserver-cdc`（SQL Server 2008+ 原生 Change Data Capture）。全部支持直连、TLS、SSH 隧道与代理（HTTP 隧道对长连接复制流不支持并明确拒绝）；`internal/app/data_sync_job_cdc.go` 与 `data_sync_web_context.go` 统一提供桌面端与 Web RPC 的 `DataSyncCDCProbe` / `DataSyncCDCAdapterList`；前端 `frontend/src/components/data-sync/dataSyncCdcDiagnostics.ts` 负责 CDC 状态归一与中英文诊断提示。

## 运行时路径

```text
数据同步工作台 / 旧任务编辑器
  -> DataSyncStudioStrategyPopover / DeliveryStage 修改 delivery.tableConcurrency
  -> wailsDtoJobEncode -> SaveDataSyncJob（Wails App 绑定）
  -> syncjob.NormalizeDefinition / ValidateDefinition / Store 持久化
  -> syncjob.Manager 认领运行
  -> appDataSyncJobExecutor.Execute
       -> 快照类：executeSnapshotMappings -> runSnapshotMappingsPool
       -> CDC/Watermark：逐表串行
       -> Compare/Backup：各自执行路径
  -> internal/sync.SyncEngine -> 数据库驱动 -> 目标端写入
  -> 运行进度 / 检查点 / 错误行 / 批处理事件落库
```

## 状态与不变量

- `tableConcurrency` 为 `0..64` 的整数；`0` 是自动模式，`1..64` 是手动上限，`1` 表示强制串行。保存/回填与旧载荷解码保持该范围与默认值。
- CPU 核数参与上限与起步保护：`runtime.GOMAXPROCS(0)`（默认跟随逻辑 CPU，且遵守容器 CPU 配额）乘以 8 后夹在 `[8, 64]` 作为 CPU 并发天花板；自动模式直接使用该天花板，手动模式取 `min(手动值, CPU 天花板)`，再受剩余表数约束。
- 表级并发的初始 worker 数固定为 `min(最大并发, 4)`；成功完成映射后按自适应控制器逐步试探上升（每次约 ×1.5，达到上限停止），遇到连接数上限、超时、死锁、锁等待、序列化冲突等并发压力时减半并回退。实际 active worker 始终不超过当前 `limit`。
- 多表快照并发仅在任务不是 compare/backup、且源/目标库类型都在并行白名单内时生效；SQLite、DuckDB 等嵌入式库、备份、只读对比和 CDC/水位线保持串行。
- 每个 worker 同一时刻只处理一张表；表内目标写入仍由单个消费者按批顺序提交，保证顺序与行错误索引，但源分页读取/解析与上一批目标写入通过有界流水线重叠。worker 池上限受 CPU/任务配置保护，不按表数为每张表新建 goroutine。
- 大批量小表场景下，检查点每累计 32 个连续完成映射或到达最终表时落盘；进度事件每累计 32 张表或结束时上报；SyncEngine 的逐表 info/progress 事件被节流到 500ms 窗口，warn/error、错误行和检查点不丢弃。结束/失败时会 flush 最新连续检查点和最终进度。
- 调度器默认 `MaxConcurrentRuns=4`，多个任务同时运行时表级 worker 总数仍受各任务 CPU/配置上限和剩余表数约束。

### 单表大数据量与公共流水线

- 单表分页直导（`insert_only` / `full_overwrite`）：支持单列主键以及全部非空、非 ClickHouse 排序键的复合主键；按主键 keyset 分页读取，无法取得稳定最后一页键值时回退到同主键 `ORDER BY` + `OFFSET`。源端读取下一页与目标端写入上一页通过 `RunOrdered`（`Buffer=1`）重叠，最多预取一页；仅当 `RunSyncContext` 且源驱动实现 `QueryContext` 时启用预取，否则使用 `RunOrdered.Serial` 在调用线程串行读取/写入，避免目标失败后等待不可取消的源查询。复合主键按精确列名去重，保留大小写敏感方言中的大小写差异列。首页仍先读取并校验目标列/字段后再清空目标表，保留「清空失败/仅写入 N 行」的错误语义。
- 单表分页差异（`insert_update`）与 SQL 结果集分页：生产者只读取源端分页；目标端主键查询、差异计算、删除阶段和 `ApplyChanges` 全部在同一个消费者 goroutine 顺序执行，因此同一目标数据库上的查询与写入不会并发。已成功读取的页会在返回源读取错误前按序消费。
- Hive 表/查询流式同步：`applyHiveStreamInBatches` 把已经读到的 Hive 批次放入有界队列，由单个 worker 应用目标写入；流读取与目标批次写入重叠，`SetColumnDefinitions` 等类型校验仍在流端同步执行。`stream` 回调使用 `BatchProcessor.Context()`，目标写入失败会立即取消 Hive 查询并返回写库错误。
- 文件导入：`internal/app/import_pipeline_async.go` 把解析线程产出的行交给公共 `BatchProcessor`（1000 行 / 16 MiB 上限，队列容量 1），行映射、断点跳过、批次写入在单个 worker 内保持源顺序；解析错误时 `Stop` 通过互斥队列确定边界：只让 worker 已取出的当前批次完成，丢弃尚未取出的排队/缓冲行，并把 `Stop` 返回的写库错误与解析/源错误合并；`Finish` 刷完尾部并等待 worker 后才做最终 `Flush`，等待期间父 context 取消返回取消错误。解析错误产物按解析侧已接受行数（含断点跳过前缀）+ 1 记录真实源行。失败行重试和模拟数据写入复用同一包装器。
- 导出：`internal/app/export_pipeline_async.go` 在 `streamQueryDataForExportWithContext` 外层接入公共 `BatchProcessor`（256 行 / 8 MiB 上限），数据库流式扫描与文件编码/写盘重叠；查询结果、单表/多表、SQL dump/备份、Hive 导出都共享该路径。`ConsumeRow`/`ConsumeRowValues` 复制行 map、值切片及 `[]byte`，避免驱动复用缓冲区在异步批次中串数据；Hive 可选字段定义校验同步转发。源端 `StreamQueryContext`/`QueryContext` 使用 processor context，写盘失败会取消源查询并优先返回写盘错误。
- 内存与泄漏边界：所有队列都有界（页预取默认 1 页；导入/导出队列容量 1 批）；消费者失败会取消生产者等待其退出，生产者失败会等待已产出页写完；`Stop` 不取消正在执行的整批写入，`Abort` 会取消并等待 worker。函数返回前保证相关 goroutine 已结束，不按数据量无限累积缓冲。

## 失败语义

- 读取/解码失败：缺失 `tableConcurrency` 按 0（自动）处理，非法值在预检/校验阶段阻断保存或运行。
- 连接失败：沿用可复用连接初始化与引擎连接回退；降级重试期间会关闭旧连接并重新获取，不会把连接失败伪装成并发降级成功。
- 取消/超时：父 context 取消会唤醒并退出所有等待并发槽的 goroutine；单次数据库超时若被识别为并发压力会先降级重试，达到下限且重试预算耗尽后返回原始错误。单表分页预取、Hive 流流水线和导入/导出 worker 同样继承 context，取消后会等待生产者/消费者退出后再返回。`BatchProcessor.Finish` 在等待尾部批次期间若父 context 取消会返回取消错误，不会把未写完的数据报告为成功。
- 单表流水线错误传播：源读取失败时，先消费完失败前已成功产出的队列项再返回读取错误；目标写入失败时取消并等待源预取退出；不支持 `QueryContext` 的源改为串行处理，避免在飞查询无法取消。导入解析失败使用 `Stop` 语义，仅让 worker 已取出的当前整批完成，丢弃其余队列/缓冲并合并 `Stop` 写库错误，不把批次中途打断成结果未知。导出读取/写盘失败会通过 processor context 取消源查询、等待 worker 退出，写盘错误不被取消错误覆盖，再由外层 abort 临时文件。
- 降级/回退：压力降级不会跳过多张表的连续检查点；失败的映射按现有规则决定是否可恢复。`insert_only`/追加写入不自动重试，写结果未知时标记不可恢复。
- 事件/进度写入失败会终止池并保留可恢复语义；最终 flush 仍会尽量保存最新连续检查点，避免已完成的表全部丢失。
- CDC 能力探测与未支持源：`DataSyncCDCProbe` 遇到未注册 CDC 适配器的源类型（`synccdc.ErrAdapterNotRegistered`）时，返回 `Success: true` 与 `Capability{Supported: false, Ready: false}` 及 `shared/i18n` 本地化原因（键 `data_sync.cdc.adapter_unavailable`），前端将其显示为「不支持」并在 Studio 配置页提供「切换为差异同步」一键转化，不再暴露裸英文错误；`preflightDataSyncJobContext` 与 `executeCDCJob` 仍以 `cdc_adapter_unavailable` 阻断启用与运行。
  - **关系型 CDC 开箱即用体验**：MySQL / PostgreSQL / SQL Server 关系型 CDC 支持在启动前自动补建缺失目标库/目标表（含索引）并自动推导源→目标 1:1 字段映射（无模式 MongoDB 仍保持 `existing_only` + 显式字段映射要求）；适配器可通过可选接口 `synccdc.PreflightValidator` 在预检期校验表级前置条件（如 SQL Server `sp_cdc_enable_table`、PG 自定义 publication），并通过 `synccdc.ResourceCleaner` 在任务删除或重置检查点时自动回收 GoNavi 托管的 PG `gonavi_cdc_*` slot / `gonavi_pub_*` publication（不触碰用户自定义槽位/发布）；Studio 配置页内联展示 CDC 就绪卡（绿色就绪态、缺失表自动建表提示、一键「先同步历史存量」、未就绪态可复制修复 SQL/配置与「重新检测」），同时锁定不适用于 CDC 的写入/触发/删表重建选项。
  - **MySQL Binlog（`mysql-binlog`）**：要求 `log_bin = ON`、`binlog_format = ROW`、`binlog_row_image = FULL`、非零 `server_id`、无 `PARTIAL_JSON` 以及 `REPLICATION SLAVE` / `REPLICATION CLIENT`（或 `BINLOG MONITOR`）权限；兼容 MySQL 8.4+/9.x 的 `SHOW BINARY LOG STATUS` 与旧版 `SHOW MASTER STATUS`，在事务提交（`XID` / `COMMIT`）边界推进位点，主键变更拆分为同事务内 `delete` + `insert`，遇到 `server_uuid` 漂移或 binlog 已被 purge 时要求显式重置检查点。
  - **PostgreSQL 逻辑复制（`postgres-logical`）**：要求 PostgreSQL 10+、`wal_level = logical`、`max_replication_slots >= 1`、`max_wal_senders >= 1`、`REPLICATION` 角色权限与 `pg_hba.conf` 复制连接放行；采用原生 `pgoutput` 协议，支持用户指定或自动管理 `gonavi_pub_*` / `gonavi_cdc_*` publication 与 slot，在客户端检查点落盘后通过 `StandbyStatusUpdate` 推进服务端 slot `confirmed_flush_lsn`，遇未发送的 unchanged TOAST 列显式报错提示配置 `REPLICA IDENTITY FULL` 而不静默覆盖为 `NULL`，遇 slot 丢失或 `system_id` 漂移要求重置检查点。
  - **SQL Server 原生 CDC（`sqlserver-cdc`）**：要求目标库已启用 `sys.sp_cdc_enable_db`、所选表已启用 `sys.sp_cdc_enable_table` 且 SQL Server Agent 捕获作业正在运行；通过 `sys.fn_cdc_get_max_lsn` 建立位点并通过 `cdc.fn_cdc_get_all_changes_<capture_instance>` 按 `__$start_lsn` 事务边界有序消费（含 `all update old` 用于主键变更拆分），若检查点 LSN 早于捕获表 `min_lsn` 则要求重置检查点。
  - **暂不支持原生 CDC 的源**：Oracle / 达梦（LogMiner 仅提供 SQL 文本 `SQL_REDO` 且需独立补充日志与归档解析，当前无实机验证环境）、SQLite / DuckDB（本地嵌入式无服务端复制日志）、ClickHouse / Doris / StarRocks / Hive / Presto / Trino / 时序与非关系型引擎（请使用定时对账/水位线增量同步）。

## 验证

```bash
go test ./internal/pipeline ./internal/syncjob ./internal/sync ./internal/synccdc ./shared/i18n
go test ./internal/app -run 'DataSync|TableConcurrency|SnapshotMappings|Concurrency|Retry|Paged|Pipeline|AsyncImport|ExportPipeline|MockData'
go vet ./internal/pipeline ./internal/sync ./internal/synccdc ./internal/app
npm --prefix frontend test -- --run src/components/data-sync
node frontend/node_modules/typescript/bin/tsc --noEmit -p frontend/tsconfig.json
```

真实数据库并发吞吐、单表读写交叠收益和目标库连接上限仍需对应数据库实例基准回归；单测覆盖 CPU 天花板/自动模式、升降并发控制器、批量检查点/进度、错误隔离、分页读写交叠、复合主键 keyset、导入/导出顺序、取消与 goroutine 清理。100 倍提速属于需要真实基准测量的目标，不能仅由并发上限或流水线推导。

## 已知边界 / 未确认

- 并发上限由本机 `GOMAXPROCS` 与任务配置共同决定，不读取目标数据库的实际 `max_connections`；数据库容量仍是最终限制，压力回退会兜底。
- 自动降级依据常见数据库错误文本与错误码识别压力信号，不包含各数据库全部私有错误码；未识别的错误仍按原有重试/失败语义处理。
- 批量元数据/批量 DDL 合并尚未包含在本页描述的并发策略内。
- 本页的公共流水线覆盖单表分页直导、Hive 流式同步、文件导入、导出、模拟数据写入和失败行重试；SQL 文件执行已有独立的自适应批处理实现，不在本次流水线改造内。
- 无主键、可空主键、ClickHouse 排序键、显式字段映射以及多列主键的 `insert_update` 差异同步仍走整表快照路径，尚未消除整表读取；复合主键分页目前只用于直导（`insert_only` / `full_overwrite`），且带行选择时保守回退快照。
- 当前未接入数据库原生 `LOAD DATA` / `COPY` 等批量协议；重叠的是分页/流式读取与本地批次写入，真实提速取决于数据库延迟、网络、事务和索引，不保证恒定倍数。
- Hive 流式流水线按批行数限制内存，尚未对单个 Hive 批次额外估算字节上限。
- 未标记可取消的 legacy 驱动在分页同步中不启用预取，保持串行读取/写入以兼容不可取消的 `Query`。
