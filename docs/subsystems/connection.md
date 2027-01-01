# Connection And SSH Tunnels

## 职责与边界

负责把保存的连接配置归一化成 RPC 请求、校验只读/生产保护、建立直连、代理、HTTP 隧道或 SSH 隧道，并把失败转换成可展示的连接结果。具体数据库协议由 `internal/db/*_impl.go` 执行；本层不实现驱动 SQL、结果渲染或凭据明文存储。

## 真源

- 连接配置与跨层 DTO：`internal/connection/types.go`、`frontend/src/typeDefs/connectionTypes.ts`
- 前端 Store 连接配置归一化：`frontend/src/store/storeConnectionConfig.ts`
- 表单归一化：`frontend/src/components/connectionModal/connectionModalBuildConfig.ts`
- RPC 归一化：`frontend/src/utils/connectionRpcConfig.ts`
- 建连与缓存：`internal/app/app_db_connect.go`、`internal/app/db_proxy.go`
- 只读 SQL 静态拦截与数据库事务级强制：`internal/app/sql_readonly.go`、`internal/app/sql_readonly_side_effects.go`、`internal/app/query_readonly_enforcement.go`、`internal/db/query_readonly.go`
- SSH 会话、认证与本地转发：`internal/ssh/ssh.go`、`internal/ssh/ssh_exec_fallback.go`
- MySQL SSH 自定义 network：`internal/db/mysql_impl_uri.go`

## 运行时路径

```text
ConnectionModal
  -> buildConnectionConfig
  -> buildRpcConnectionConfig
  -> App Connect / TestConnection
  -> resolveDialConfigWithProxy
  -> driver Connect
  -> ssh.RegisterSSHNetwork / DialContextThroughSSH
  -> SSH direct-tcpip
      -> success: database protocol
      -> Prohibited + ssh.execFallback=true: SSH exec channel + nc/ncat/busybox nc
```

SSH 隧道会按目标、用户、认证材料、known_hosts/指纹和运行时信任库派生稳定缓存键；同一目标的 `mysql.RegisterDialContext` network 名和 local forwarder 缓存键也包含 `execFallback`，避免不同回退策略错误复用同一个 driver 闭包或监听器。

## 状态与不变量

- SSH 服务器身份验证是必需项，未知或变化的 host key 必须走显式信任流程。
- `useSSH=false` 时不得保留或发送可用的 SSH 密码或私钥口令草稿；`ssh.keyPath` 为空时也不得保留或发送可用的 `ssh.keyPassphrase` 草稿，保存时自动清空。
- `ssh.keyPassphrase` 与 `ssh.password` 同级隔离存储在 `secretstore`（通过 `HasSSHKeyPassphrase` / `ClearSSHKeyPassphrase` 管理），不落入连接元数据、日志或明文前端状态；`sshAuthFingerprint` 纳入 `KeyPassphrase`，避免修改口令后误复用旧 SSH 客户端缓存。
- `parseSSHPrivateKey` 先尝试无口令解析 `ssh.ParsePrivateKey`，仅在遇到 `*ssh.PassphraseMissingError` 时使用 `ssh.ParsePrivateKeyWithPassphrase` 解密；加密私钥缺失或口令错误时返回英文错误且不泄露口令原文。
- `ssh.execFallback` 默认关闭；只有用户显式开启后才允许在 `direct-tcpip` 被策略拒绝时使用 SSH exec 通道。`storeConnectionConfig.ts`（含多 Profile 归一化）、`getNacosClientCacheKey`、`getXxlJobClientCacheKey`、`pluginTunnelLeaseKey` 与 `DialThroughSSH` 均必须保留或尊重 `execFallback`，避免测试连接生效但保存后建连退回 `false` 或复用旧转发租约；`sshExecConn` 必须实现 `CloseWrite()` 以保证 `LocalForwarder` 半关闭 EOF 正常传递。
- `classifyConnectFailureForLog` 会先剥离 MySQL 建连方案包装标签（`[默认方案（multiStatements=true）]` / `[兼容回退方案（multiStatements=false）]`），并优先按 SSH 隧道、代理、TLS、认证、选库（含 PgBouncer `no such database`）、连接参数兼容（含 `unsupported startup parameter`）、TCP 超时/拒绝、网络路由与连接中断归类，最后再匹配 `MySQL参数兼容`，避免网络错误或未知错误被包装文案误判为 `MySQL参数兼容`；`shouldRetryMySQLCompatibilityPlan` 对 SSH 隧道/转发/exec/握手/主机指纹错误直接返回 `false`，避免无意义重连 `multiStatements=false`。
- PostgreSQL 建连遇到 PgBouncer 等拒绝 `search_path` / `default_transaction_read_only` 启动参数（`08P01` / `unsupported startup parameter`）的代理时，`PostgresDB` 会自动降级为通过 `postgresSessionInitConnector` 在每条新物理连接上执行安全引用的会话初始化语句（`SET default_transaction_read_only = on` 始终 fail-closed 叠加 `BEGIN READ ONLY` 护栏；自动探测 `search_path` 在 `SET search_path` 同样被拒绝时告警并沿用服务端默认值；显式 `search_path` 则 fail-closed 报错）；数据库留空时的默认库回退（`postgres` → `template1` → 用户名）仅在目标库不存在、无权访问或库级拒连（`shouldTryNextPostgresDatabase`，兼容 `*pq.Error` 与 `SQLState()` 接口，排除 SSL 模式拒绝与普通认证失败）时继续尝试，避免无关的 `no such database: template1` 污染主错误。
- exec 回退只支持 `tcp/tcp4` 的安全主机名或 IPv4 字面量，主机不能以 `-` 开头，目标端口必须是 1-65535。
- exec 回退命令只执行 `nc`、`ncat` 或 `busybox nc`，不得拼接用户可控的任意 shell 片段。
- 建连失败冷却按最终 effective config 和通道后缀缓存；SSH/代理改写后的 key 不能丢后缀。`DBGetDatabases` / `DBGetTables` 收到 `MetadataScope.ForceRefresh` 时会按同实例匹配键清理 `connectFailures`（不关闭 `dbCache` 中的健康连接），左侧栏 Host 展开、双击、刷新与可见性弹窗拉库统一携带 `metadataScope.forceRefresh`，避免人工刷新持续命中陈旧冷却而只有错误提示里的“重试”能连上。
- 数据库连接缓存与 SSH client/forwarder 缓存必须在 App 关闭或明确释放时回收。
- 只读连接（`ReadOnly` / `RestrictScriptExecution`）以及 AI/MCP/CLI 只读安全边界（`PermissionReadOnly` 或未授权写操作）采用双层纵深防御：Layer 1 由 `isReadOnlySQLQuery` / `sqlHasSideEffectFunctionCall` 在进入驱动前拦截已知副作用函数（序列修改、会话与配置控制、服务端文件/adminpack/大对象、动态 SQL 包装函数、`dblink*` 等，含无空格引号、注释、PostgreSQL `U&"..."` Unicode 转义与 `E'...'`/反斜杠转义混淆）；Layer 2 由 `shouldEnforceReadOnlyTransaction` 对 PostgreSQL 系、MySQL/MariaDB 事务系、SQLite 及对应 `custom` 驱动强制通过 `db.ReadOnlyQueryContexter` / `db.ReadOnlyQueryArgsContexter` 在数据库只读事务（`BEGIN READ ONLY`、`START TRANSACTION READ ONLY`、`PRAGMA query_only = ON`）内执行并回滚，并在派发前做单语句与非事务控制校验、缺少接口时 fail-closed；同时 PostgreSQL/Kingbase/HighGo/Vastbase/GaussDB/GBase8c 只读连接 DSN 强制写入 `default_transaction_read_only=on` 并清除 `options` 中的冲突覆盖。

## 失败语义

- SSH 认证、host key、known_hosts 或私钥错误直接失败，不进入数据库协议握手。
- 服务器返回 `administratively prohibited` 且未开启 exec fallback 时，错误会提示用户可显式启用 SSH execution-channel fallback。
- 开启 exec fallback 但远端没有 `nc/ncat/busybox nc`、命令退出或目标不可达时，保留 SSH 错误并附加 exec stderr 摘要。
- 回退连接不支持 `SetDeadline`，与 `golang.org/x/crypto/ssh` 的 channel connection 语义一致。
- 连接失败摘要不得包含密码、私钥、完整 DSN 或 token。

## 验证

```bash
go test ./internal/ssh -run 'TestSSHExec|TestBuildSSHExec|TestSSHNetworkName|TestDialThroughSSH|Test.*Passphrase' -count=1
go test ./internal/db -run 'TestShouldRetryMySQLCompatibilityPlan|TestPostgresDSNEnforcesDefaultTransactionReadOnly|TestReadOnlyQuery|TestPostgresReadOnlyQuery|TestMySQLReadOnlyQuery' -count=1
go test -tags 'gonavi_mariadb_driver,gonavi_sqlite_driver' ./internal/db -run 'TestMariaDBReadOnlyQuery|TestSQLiteReadOnlyQuery' -count=1
go test ./internal/app -run 'Test.*Connect|Test.*SSHKeyPassphrase|Test.*SSHExecFallback|TestClassifyConnectFailureForLog|TestPluginTunnel|TestInspectSQLBlocksSideEffectFunctions|TestReadOnlyConnectionsEnforceReadOnlyTransactionsForUDFs' -count=1
go test ./internal/mcpserver -run 'TestMCPExecuteSQLBlocksSideEffectFunctionsOnReadOnlyConnection' -count=1
cd frontend
npx vitest run src/store/storeConnectionConfig.sshExecFallback.test.ts src/components/connectionModal/connectionModalConfig.sshExecFallback.test.ts src/components/connectionModal/useConnectionModalTypeSelect.sshExecFallback.test.ts src/components/connectionModal/connectionModalConfig.sshKeyPassphrase.test.ts src/components/connectionModal/ConnectionModalNetworkSecuritySection.redis-ssh.test.tsx src/utils/connectionRpcConfig.test.ts
npx tsc --noEmit
```

真实 SSH 服务器验证至少需要：禁止 `direct-tcpip`、允许 shell exec、存在 `nc/ncat/busybox nc`，再确认数据库协议能穿过回退通道。

## 已知边界

- exec fallback 不支持 IPv6 目标；避免不同 `nc` 实现的参数差异。
- 是否允许 exec 回退属于服务器策略；GoNavi 不自动绕过，默认关闭并由用户显式开启。
- 本次 Issue #1673 的外部服务器未提供可复用的测试凭据，因此以本地 SSH 服务端集成测试验证“拒绝转发但允许 exec”的完整链路。
- 数据库级只读事务（`BEGIN READ ONLY` / `START TRANSACTION READ ONLY` / `PRAGMA query_only = ON`）与静态 SQL 扫描无法约束**服务端预先存在、且在当前只读事务之外产生副作用的用户自定义函数（UDF）**，例如内部包裹 `dblink` / `dblink_exec` 另开读写连接的函数，或内部包裹 `pg_terminate_backend` 中断其他会话的函数。生产环境及 MCP/AI 只读连接必须配合**最小权限数据库角色**使用（不授予 `SUPERUSER`、`pg_signal_backend` 以及 `dblink*` / `adminpack` / 大对象等高风险扩展与函数的 `EXECUTE` 权限；详见根目录 `SECURITY.md`）。
