# 数据同步

## 职责与边界

- 负责：持久化数据同步/迁移/对账/查询写入/备份/只读对比任务的定义、校验、调度、执行、断点恢复与错误记录。
- 不负责：数据库连接管理、凭据存储、原生备份、跨系统事务协调或数据库自身的复制/备份机制。

## 真源

- 类型/接口：`internal/syncjob/model.go` 的 `JobDefinition`、`ExecutionOptions`、`TableMapping`；前端 `frontend/src/components/data-sync/model.ts` 的 `DataSyncTaskDefinition`。
- 表并发配置：`ExecutionOptions.TableConcurrency` / 前端 `delivery.tableConcurrency`；`0` 表示自动（默认），`1..64` 表示手动上限。旧任务缺省值在 `NormalizeDefinition` 和 Wails DTO 解码时都保持 `0`（自动）。
- 持久化：`internal/syncjob` 的任务 SQLite 存储（任务定义 JSON、运行记录、检查点、错误行）；运行状态由 `syncjob.Manager` 维护。
- 执行配置真源：`internal/app/data_sync_job_executor_parallel.go` 的 `resolveDataSyncTableConcurrency` / `dataSyncCPUCeiling`；自适应升降、压力识别在 `internal/app/data_sync_job_concurrency.go`；表级池和持久化批处理在 `internal/app/data_sync_job_executor_pool.go`；事件节流在 `internal/app/data_sync_job_events.go`。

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
- 每个 worker 同一时刻只处理一张表，表内按批串行写入；worker 池上限受 CPU/任务配置保护，不按表数为每张表新建 goroutine。
- 大批量小表场景下，检查点每累计 32 个连续完成映射或到达最终表时落盘；进度事件每累计 32 张表或结束时上报；SyncEngine 的逐表 info/progress 事件被节流到 500ms 窗口，warn/error、错误行和检查点不丢弃。结束/失败时会 flush 最新连续检查点和最终进度。
- 调度器默认 `MaxConcurrentRuns=4`，多个任务同时运行时表级 worker 总数仍受各任务 CPU/配置上限和剩余表数约束。

## 失败语义

- 读取/解码失败：缺失 `tableConcurrency` 按 0（自动）处理，非法值在预检/校验阶段阻断保存或运行。
- 连接失败：沿用可复用连接初始化与引擎连接回退；降级重试期间会关闭旧连接并重新获取，不会把连接失败伪装成并发降级成功。
- 取消/超时：父 context 取消会唤醒并退出所有等待并发槽的 goroutine；单次数据库超时若被识别为并发压力会先降级重试，达到下限且重试预算耗尽后返回原始错误。
- 降级/回退：压力降级不会跳过多张表的连续检查点；失败的映射按现有规则决定是否可恢复。`insert_only`/追加写入不自动重试，写结果未知时标记不可恢复。
- 事件/进度写入失败会终止池并保留可恢复语义；最终 flush 仍会尽量保存最新连续检查点，避免已完成的表全部丢失。

## 验证

```bash
go test ./internal/syncjob ./internal/sync ./internal/app -run 'DataSync|TableConcurrency|SnapshotMappings|Concurrency|Retry'
npm --prefix frontend test -- --run src/components/data-sync
node frontend/node_modules/typescript/bin/tsc --noEmit -p frontend/tsconfig.json
```

真实数据库并发吞吐和目标库连接上限仍需对应数据库实例回归；单测覆盖 CPU 天花板/自动模式、升降并发控制器、批量检查点/进度、错误隔离和取消清理。100 倍提速属于需要真实基准测量的目标，不能仅由并发上限推导。

## 已知边界 / 未确认

- 并发上限由本机 `GOMAXPROCS` 与任务配置共同决定，不读取目标数据库的实际 `max_connections`；数据库容量仍是最终限制，压力回退会兜底。
- 自动降级依据常见数据库错误文本与错误码识别压力信号，不包含各数据库全部私有错误码；未识别的错误仍按原有重试/失败语义处理。
- 批量元数据/批量 DDL 合并尚未包含在本页描述的并发策略内。
