# 数据同步

## 职责与边界

- 负责：持久化数据同步/迁移/对账/查询写入/备份/只读对比任务的定义、校验、调度、执行、断点恢复与错误记录。
- 不负责：数据库连接管理、凭据存储、原生备份、跨系统事务协调或数据库自身的复制/备份机制。

## 真源

- 类型/接口：`internal/syncjob/model.go` 的 `JobDefinition`、`ExecutionOptions`、`TableMapping`；前端 `frontend/src/components/data-sync/model.ts` 的 `DataSyncTaskDefinition`。
- 表并发配置：`ExecutionOptions.TableConcurrency` / 前端 `delivery.tableConcurrency`；后端默认 `syncjob.DefaultTableConcurrency=4`，允许 `1..16`。旧任务缺省值在 `NormalizeDefinition` 和 Wails DTO 解码时都回落为 4。
- 持久化：`internal/syncjob` 的任务 SQLite 存储（任务定义 JSON、运行记录、检查点、错误行）；运行状态由 `syncjob.Manager` 维护。
- 执行配置真源：`internal/app/data_sync_job_executor_parallel.go` 的 `resolveDataSyncTableConcurrency` 与 `endpointSupportsParallelTableSync`；自适应降级在 `internal/app/data_sync_job_concurrency.go`、`internal/app/data_sync_job_executor_pool.go`、`internal/app/data_sync_job_retry.go`。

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
  -> 运行事件 / 检查点 / 错误行落库
```

## 状态与不变量

- `tableConcurrency` 为 1～16 的整数，默认 4；保存/回填与旧载荷解码必须保持该范围与默认值。
- 多表快照并发的实际 worker 数为 `min(configuredTableConcurrency, remainingTables)`；仅当任务不是 compare/backup 且源/目标库类型都在并行白名单内时生效，否则固定为 1。SQLite、DuckDB 等嵌入式库保持串行。
- 每个 worker 同一时刻只处理一张表，表内按批串行写入；每 worker 复用一对源/目标连接，不按行或批次再起子线程。
- 并发压力（连接数上限、超时、死锁、锁等待、序列化冲突等）会触发自动降级：控制器按 `limit/2` 递减，直到 1，并发事件写入运行日志。降级重试仅对可安全重试的映射执行（`insert_only`、写结果未知和永久错误不重试），沿用现有重试退避与累计行数语义。
- 并发数进入任务计划哈希；修改后旧的断点检查点会因计划指纹不匹配而要求重新运行。
- 调度器默认 `MaxConcurrentRuns=4`，多个任务同时运行时表级 worker 理论总数不超过 4×4；单任务上限仍由任务 `tableConcurrency` 和剩余表数决定。

## 失败语义

- 读取/解码失败：缺失 `tableConcurrency` 按 4 处理，非法值在预检/校验阶段阻断保存或运行。
- 连接失败：沿用可复用连接初始化与引擎连接回退；不会把连接失败伪装成并发降级成功。
- 取消/超时：父 context 取消会终止等待中的并发槽位获取与重试；单次数据库超时若被识别为并发压力会先降级重试，达到下限且重试预算耗尽后返回原始错误。
- 降级/回退：并发压力降级不跳过已完成表的单调检查点；失败时按现有规则决定是否可恢复。`insert_only`/追加写入不自动重试，避免重复数据；写结果未知时标记不可恢复。

## 验证

```bash
go test ./internal/syncjob ./internal/sync ./internal/app -run 'DataSync|TableConcurrency|SnapshotMappings|Concurrency|Retry'
npm --prefix frontend test -- --run src/components/data-sync
node frontend/node_modules/typescript/bin/tsc --noEmit -p frontend/tsconfig.json
```

真实数据库并发吞吐与目标库连接上限仍需对应数据库实例回归；单测覆盖并发计算、默认值/校验、向后兼容解码、降级控制器与重试语义。

## 已知边界 / 未确认

- 并发上限目前是任务级配置，不是按 CPU 核数或目标库连接数自动探测；调度器全局并发仍为默认 4 个 run。
- 自动降级依据常见数据库错误文本与错误码识别压力信号，不包含各数据库全部私有错误码；未识别的错误仍按原有重试/失败语义处理。
- 批量元数据/批量 DDL 进一步减少逐表往返的优化尚未包含在本页描述的并发功能内。
