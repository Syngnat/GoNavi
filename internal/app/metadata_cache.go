package app

import (
	"encoding/json"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/logger"

	"golang.org/x/sync/singleflight"
)

// metadataCacheTTL 是结构元数据（表清单 / 列定义）在服务端的缓存时长。
//
// TTL 与 DDL 钩子（invalidateMetadata，接在 methods_db_*_ddl.go 与 dbQueryWithCancel 上）
// 一起构成失效杠杆：DDL 成功后立即清空，其余情况靠 TTL 兜底。45s 是在「冷启动逐表
// 补全的 IPC 惊群」收益与「外部客户端改结构后最长陈旧窗口」之间取的平衡。
const metadataCacheTTL = 45 * time.Second

// 元数据种类。列级缓存必须同时带上 schema 与表名：Oracle / OceanBase Oracle 模式下
// normalizeMetadataRunConfig 刻意不把 owner 放进连接（同 owner 的元数据请求共用
// 一个连接池），只按表名区分会让 S1.T 与 S2.T 互相串味。
const (
	metadataCacheKindTables       = "tables"
	metadataCacheKindAllColumns   = "allcols"
	metadataCacheKindColumnPrefix = "cols:"
)

// metadataConnectError 区分「元数据通道建连失败」与「目录查询失败」，
// 让 getMetadataDatabase 下沉到 metadataCacheFetch 未命中闭包后，调用方（含 singleflight 跟随者）
// 仍能保留既有的建连错误日志与返回语义。
type metadataConnectError struct {
	err error
}

// Error 返回底层建连错误的消息。
func (e *metadataConnectError) Error() string {
	if e == nil || e.err == nil {
		return ""
	}
	return e.err.Error()
}

// Unwrap 保留底层建连错误，供调用方按类型判断。
func (e *metadataConnectError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.err
}

// prepareMetadataCacheConfig 在查 metadataCache 前解析并校验保存连接、凭据及驱动可用性，
// 防止已删除连接、凭据变更或停用/维护中的驱动误命中旧缓存。
// 返回的 effectiveConfig 带有 ResolvedSavedSnapshot 标记，既作为缓存键输入，
// 也可在未命中时直接传给 getMetadataDatabase 避免二次读盘解析凭据。
func (a *App) prepareMetadataCacheConfig(runConfig connection.ConnectionConfig) (connection.ConnectionConfig, error) {
	if err := a.metadataSessionContextErr(); err != nil {
		return runConfig, err
	}
	if isPluginDataSourceType(runConfig.Type) {
		return runConfig, nil
	}
	effectiveConfig, err := a.resolveMetadataConnectionConfig(runConfig)
	if ctxErr := a.metadataSessionContextErr(); ctxErr != nil {
		return runConfig, ctxErr
	}
	if err != nil {
		return runConfig, err
	}
	if isPluginDataSourceType(effectiveConfig.Type) {
		return effectiveConfig.WithResolvedSavedSnapshot(), nil
	}
	if err := a.checkDatabaseConnectionState(effectiveConfig); err != nil {
		return effectiveConfig, err
	}
	if err := a.checkBuiltinDriverSupport(effectiveConfig, metadataLaneSuffixForConfig(effectiveConfig)); err != nil {
		return effectiveConfig, err
	}
	return effectiveConfig.WithResolvedSavedSnapshot(), nil
}

func (a *App) resolveMetadataConnectionConfig(config connection.ConnectionConfig) (connection.ConnectionConfig, error) {
	if a != nil && a.metadataSession != nil && a.metadataSession.ctx != nil {
		return a.resolveEffectiveConnectionConfigContext(a.metadataSession.ctx, config)
	}
	return a.resolveEffectiveConnectionConfig(config)
}

type metadataCacheEntry struct {
	value         interface{}
	fetchedAt     time.Time
	bytes         int64
	lastAccessSeq uint64
}

// metadataCacheStore 是结构元数据的存储体，含「一把锁 + 一张表 + 一个合并组」。
//
// 以指针在 App 实例之间共享：根 App 与它派生的元数据会话（newMetadataSessionWithMode）
// 指向同一个 store，于是跨请求能命中同一份缓存 —— 会话 App 此前拿到的是全新的空 App，
// 缓存永远为空，那正是「冷启动逐表补全 IPC 惊群」的主体。
//
// 共享的是整个 store 而不是裸 map：map 与锁必须同生共死。只把 map 指针赋给会话 App
// 会变成两个 App 各持一把自己的锁去写同一张 map，直接构成数据竞争。
//
// 之所以不做成包级全局：全局存储会让「同进程内任意两个 App」共享缓存，测试里每个用例
// 新建 App 时就会互相读到彼此的条目（实测出现「上一条用例的空结果被下一条用例读到」
// 的假失败）。以 App 为所有者、会话继承，既满足生产上的跨请求共享，又保持实例隔离。
//
// 锁序：只允许 a.mu -> store.mu。store.mu 是叶子锁，持它时不得再取 a.mu。
type metadataCacheStore struct {
	mu            sync.RWMutex
	entries       map[string]metadataCacheEntry
	totalBytes    int64
	maxEntries    int
	maxBytes      int64
	maxEntryBytes int64
	accessSeq     atomic.Uint64
	// 按连接的释放匹配键记录释放代数：只阻止该连接在释放前发起的查询回填或被新请求合并，
	// 不影响其他连接正在进行的元数据查询写入缓存。
	releaseRevisions map[string]uint64
	// sf 合并同 key 的并发拉取。合并组与缓存绑在同一个 store 上，但 flight key 会带上
	// 调用方的会话标识（见 metadataFlightScope），所以跨会话的请求不会互相合并。
	sf singleflight.Group
}

func newMetadataCacheStore() *metadataCacheStore {
	return &metadataCacheStore{
		entries:          make(map[string]metadataCacheEntry),
		releaseRevisions: make(map[string]uint64),
	}
}

// metadataFlightScope 返回调用方的合并作用域。
//
// 合并的前提是「合并进来的请求与领头请求可互换」。会话请求各自带 ctx：会话 A 被取消时，
// 领头 fetch 会带着 A 的取消状态返回部分结果，并且把 A 的连接实例交给 follower。若两条
// 会话共用同一个 flight key，会话 B 会拿到 A 的部分结果与 A 的连接，随后 A 的 Close 会在
// B 仍在查询时把它关掉（实测为「查询尚未退出即关闭数据库」panic）。因此按会话切分作用域：
// 根 App 的请求之间仍合并（同一请求内的逐表补全照旧收敛），每条元数据会话独立合并。
func (a *App) metadataFlightScope() string {
	if a != nil && a.metadataSession != nil {
		return a.metadataSession.flightScope
	}
	return metadataRootFlightScope
}

// metadataRootFlightScope 是根 App（无元数据会话）的合并作用域，取值必须与任何会话的
// flightScope 都不同，且不含 \x00（flight key 用 \x00 拼装）。
const metadataRootFlightScope = "root"

// metadataSessionFlightScopeSeq 给每条元数据会话发一个互不相同的作用域标识。
// 单调递增的序号足够区分会话，不需要可读性。
var metadataSessionFlightScopeSeq atomic.Uint64

func nextMetadataSessionFlightScope() string {
	return "session:" + strconv.FormatUint(metadataSessionFlightScopeSeq.Add(1), 10)
}

// metadataColumnCacheKind 拼出列级缓存的种类段。用 \x00 而不是 "." 分隔 schema 与
// 表名：两者都可能含点号（SQL Server 的点号表名），点号分隔会撞键。
func metadataColumnCacheKind(schemaName, tableName string) string {
	return metadataCacheKindColumnPrefix + schemaName + "\x00" + tableName
}

// buildMetadataCacheKey 共享查询与元数据通道的结构缓存。完整配置隔离缓存值，
// 释放匹配键允许在没有物理连接时也按连接释放所有库的条目。
func (a *App) buildMetadataCacheKey(config connection.ConnectionConfig, dbName, kind string) string {
	key := metadataCacheDatabasePrefix(config, dbName) + kind
	if isPluginDataSourceType(config.Type) {
		return pluginMetadataUncachedPrefix + key
	}
	return key
}

func metadataCacheDatabasePrefix(config connection.ConnectionConfig, dbName string) string {
	return getConnectionReleaseMatchKey(config) + "\x00" + getCacheKey(config) + "\x00" + dbName + "\x00"
}

func metadataCacheReleaseMatchKey(key string) string {
	matchKey, _, ok := strings.Cut(key, "\x00")
	if !ok {
		return ""
	}
	return matchKey
}

// buildScopedMetadataCacheKey 隔离不同模式范围，并保留按连接和库失效全部目录缓存的前缀。
func (a *App) buildScopedMetadataCacheKey(config connection.ConnectionConfig, dbName, kind string, scope *connection.MetadataDiscoveryScope) string {
	key := a.buildMetadataCacheKey(config, dbName, kind)
	if scope == nil || scope.Schemas == nil {
		return key
	}
	// 结构只含字符串、布尔和字符串切片，JSON 编码不存在不支持的值。
	encoded, _ := json.Marshal(scope.Schemas)
	return key + "\x00" + string(encoded)
}

// metadataStore 返回本 App 的缓存存储体，必要时惰性创建。
//
// 生产路径由 NewAppWithSecretStore 预先创建、会话 App 直接继承；惰性创建只为兜住测试里
// 手工构造的 &App{...} 字面量，避免「没走构造函数就没有缓存」这类隐性差异。
//
// 锁序：本函数只取 a.mu（写），返回后由调用方单独取 store.mu，两者不嵌套持有。
func (a *App) metadataStore() *metadataCacheStore {
	if a == nil {
		return nil
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.metadataCache == nil {
		a.metadataCache = newMetadataCacheStore()
	}
	return a.metadataCache
}

// peekMetadataStore 只读取存储体，不创建。用 a.mu 的读锁保护字段读写：字面量构造的
// App 可能被并发地惰性初始化，无锁读会与那次写构成数据竞争。
func (a *App) peekMetadataStore() *metadataCacheStore {
	if a == nil {
		return nil
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.metadataCache
}

func (a *App) metadataCacheGet(key string) (interface{}, bool) {
	if isPluginMetadataUncachedKey(key) {
		return nil, false
	}
	store := a.peekMetadataStore()
	if store == nil {
		return nil, false
	}
	store.mu.RLock()
	entry, ok := store.entries[key]
	if !ok {
		store.mu.RUnlock()
		return nil, false
	}
	if time.Since(entry.fetchedAt) > metadataCacheTTL {
		store.mu.RUnlock()
		// 升级写锁主动删除过期条目，避免超大元数据切片滞留在 map 中无法被 GC 释放。
		store.mu.Lock()
		if current, exists := store.entries[key]; exists && time.Since(current.fetchedAt) > metadataCacheTTL {
			store.deleteEntryLocked(key)
		}
		store.mu.Unlock()
		return nil, false
	}
	value := entry.value
	store.mu.RUnlock()
	return value, true
}

func (store *metadataCacheStore) currentReleaseRevision(releaseMatchKey string) uint64 {
	if releaseMatchKey == "" {
		return 0
	}
	store.mu.RLock()
	defer store.mu.RUnlock()
	return store.releaseRevisions[releaseMatchKey]
}

func (store *metadataCacheStore) setIfCurrent(key, releaseMatchKey string, value interface{}, releaseRevision uint64) {
	if isPluginMetadataUncachedKey(key) {
		return
	}
	entryBytes := estimateMetadataCacheValueBytes(value)
	now := time.Now()
	store.mu.Lock()
	defer store.mu.Unlock()
	if releaseMatchKey != "" && store.releaseRevisions[releaseMatchKey] != releaseRevision {
		return
	}
	maxEntries, maxBytes, maxEntryBytes := store.budgetLimits()
	store.sweepExpiredLocked(now)
	store.deleteEntryLocked(key)
	// 单条超大载荷超过单条预算时不长期驻留堆上，由调用方返回后立即交由 GC 回收。
	if entryBytes > maxEntryBytes {
		return
	}
	if store.entries == nil {
		store.entries = make(map[string]metadataCacheEntry)
	}
	store.entries[key] = metadataCacheEntry{
		value:         value,
		fetchedAt:     now,
		bytes:         entryBytes,
		lastAccessSeq: store.accessSeq.Add(1),
	}
	store.totalBytes += entryBytes
	store.evictForBudgetLocked(maxEntries, maxBytes)
}

func (a *App) metadataCacheDelete(key string) {
	store := a.peekMetadataStore()
	if store == nil {
		return
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	store.deleteEntryLocked(key)
}

// metadataCacheFetch 双检 + singleflight：命中直接返回缓存值；未命中时同 key 的并发
// 请求合并为一次后端查询，避免冷启动逐表补全时的 IPC 惊群。
//
// 契约：
//   - fetchFn 必须返回不可变副本（调用方不得改写返回切片），因为同一份值会被多个
//     goroutine 读取；本函数不再二次拷贝，以免每次命中都多一轮分配。
//   - 取消中的请求绝不落缓存。会话 App（MCP/Web）的 ctx 被取消时，驱动可能只取到
//     部分元数据；写进缓存会让后续 45s 内的正常请求读到不完整结果。
//   - fetchFn 返回 error 时，value 仍会透传给调用方但不落缓存：Pulsar 这类驱动会
//     「部分成功」（表列表与错误同时返回），调用方需要它渲染降级提示。
func (a *App) metadataCacheFetch(key string, fetchFn func() (interface{}, error)) (interface{}, error) {
	if err := a.metadataSessionContextErr(); err != nil {
		return nil, err
	}
	if isPluginMetadataUncachedKey(key) {
		return fetchFn()
	}
	if value, ok := a.metadataCacheGet(key); ok {
		return value, a.metadataSessionContextErr()
	}
	store := a.metadataStore()
	if store == nil {
		return fetchFn()
	}
	releaseMatchKey := metadataCacheReleaseMatchKey(key)
	releaseRevision := store.currentReleaseRevision(releaseMatchKey)

	fetch := func() (interface{}, error) {
		if value, ok := a.metadataCacheGet(key); ok {
			return value, a.metadataSessionContextErr()
		}
		value, err := fetchFn()
		if err != nil {
			return value, err
		}
		if a.metadataSessionContextErr() != nil {
			return value, nil
		}
		store.setIfCurrent(key, releaseMatchKey, value, releaseRevision)
		return value, nil
	}

	flightKey := a.metadataFlightScope() + "\x00" + strconv.FormatUint(releaseRevision, 10) + "\x00" + key
	value, err, _ := store.sf.Do(flightKey, fetch)
	return value, err
}

// metadataCacheFetchFresh 跳过缓存命中与旧 singleflight，直接查询最新元数据并在成功时回填缓存。
// 供前端显式强制刷新（例如侧栏右键刷新）使用，避免命中 45s 服务端缓存或合并进刷新前的旧请求。
func (a *App) metadataCacheFetchFresh(key string, fetchFn func() (interface{}, error)) (interface{}, error) {
	if err := a.metadataSessionContextErr(); err != nil {
		return nil, err
	}
	if isPluginMetadataUncachedKey(key) {
		return fetchFn()
	}
	store := a.metadataStore()
	if store == nil {
		return fetchFn()
	}
	releaseMatchKey := metadataCacheReleaseMatchKey(key)
	releaseRevision := store.currentReleaseRevision(releaseMatchKey)
	value, err := fetchFn()
	if err != nil {
		return value, err
	}
	if a.metadataSessionContextErr() != nil {
		return value, nil
	}
	store.setIfCurrent(key, releaseMatchKey, value, releaseRevision)
	return value, nil
}

// invalidateMetadata 清除指定连接+库的全部缓存元数据，由 DDL（DROP / RENAME / CREATE /
// ALTER）成功后调用，避免缓存继续返回已删除或已改名的表结构。
//
// 内部必须先做 normalizeMetadataRunConfig：缓存键是由「归一化后的运行配置」算出来的
// （网络库会把 Database 改写成 dbName，OceanBase Oracle 模式会清掉 Database），而 DDL
// 调用点手上是原始 config。直接 getCacheKey(config) 会算出另一个哈希，前缀一条都匹配
// 不上，失效会静默变成空操作。
//
// 有意保持非导出：前端对该方法零调用点，导出会进入 Wails 绑定面并触发绑定一致性
// 变更，而本次不改绑定。
func (a *App) invalidateMetadata(config connection.ConnectionConfig, dbName string) {
	store := a.peekMetadataStore()
	if store == nil {
		return
	}
	trimmedDBName := strings.TrimSpace(dbName)
	runConfig := normalizeMetadataRunConfig(config, trimmedDBName)
	prefixFor := func(cfg connection.ConnectionConfig) string {
		if trimmedDBName == "" {
			// 连接级查询未指定库（例如右键连接新建查询后执行 CREATE TABLE db.t），
			// 清空该连接下所有库的元数据缓存，避免目标库 45s 内仍读到旧表清单。
			return getConnectionReleaseMatchKey(cfg) + "\x00"
		}
		return metadataCacheDatabasePrefix(cfg, trimmedDBName)
	}
	prefixes := []string{prefixFor(runConfig)}
	if effectiveConfig, err := a.resolveEffectiveConnectionConfig(runConfig); err == nil {
		effectivePrefix := prefixFor(effectiveConfig)
		if effectivePrefix != prefixes[0] {
			prefixes = append(prefixes, effectivePrefix)
		}
		normalizedEffective := normalizeMetadataRunConfig(effectiveConfig, trimmedDBName)
		normalizedPrefix := prefixFor(normalizedEffective)
		if normalizedPrefix != prefixes[0] && normalizedPrefix != effectivePrefix {
			prefixes = append(prefixes, normalizedPrefix)
		}
	}
	store.mu.Lock()
	if store.releaseRevisions == nil {
		store.releaseRevisions = make(map[string]uint64)
	}
	bumpedMatchKeys := make(map[string]struct{}, len(prefixes))
	for _, prefix := range prefixes {
		dropMetadataEntriesByPrefix(store, prefix)
		// 递增该连接的释放代数：阻止 DDL/强制刷新前已发起的在途查询把旧快照回填进缓存，
		// 同时让后续查询拿到新 flightKey，不再合并进旧 singleflight。
		if matchKey := metadataCacheReleaseMatchKey(prefix); matchKey != "" {
			if _, seen := bumpedMatchKeys[matchKey]; !seen {
				bumpedMatchKeys[matchKey] = struct{}{}
				store.releaseRevisions[matchKey]++
			}
		}
	}
	store.mu.Unlock()
	// 先放锁再写日志：日志要走文件 I/O，不该占着缓存写锁。
	logger.Infof("已失效元数据缓存：库=%s 前缀=%s", trimmedDBName, shortenCacheKey(prefixes[0]))
}

// invalidateMetadataAfterDDL 在结构变更成功后失效该连接该库的元数据缓存。
//
// 只在成功时清：失败的 DDL 没有改变真实结构，清了只会让侧栏白刷一次。传进来的必须是
// 原始 config（不是 DDL 用的 runConfig）——invalidateMetadata 内部自己做
// normalizeMetadataRunConfig，与缓存键的算法保持一致。
func (a *App) invalidateMetadataAfterDDL(result connection.QueryResult, config connection.ConnectionConfig, dbName string) {
	if !result.Success {
		return
	}
	a.invalidateMetadata(config, dbName)
}

// invalidateMetadataAfterSQLDDL 在 SQL 编辑器执行 DDL 成功后失效当前库及语句显式引用的跨库元数据缓存。
func (a *App) invalidateMetadataAfterSQLDDL(result connection.QueryResult, config connection.ConnectionConfig, dbName string, statements []string) {
	if !result.Success {
		return
	}
	a.invalidateMetadata(config, dbName)
	if strings.TrimSpace(dbName) == "" {
		return
	}
	dbType := resolveDDLDBType(config)
	seen := map[string]struct{}{strings.ToLower(strings.TrimSpace(dbName)): {}}
	for _, targetDB := range extractCrossDatabaseDDLTargets(dbType, statements) {
		key := strings.ToLower(strings.TrimSpace(targetDB))
		if key == "" {
			continue
		}
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		a.invalidateMetadata(config, targetDB)
	}
}

func extractCrossDatabaseDDLTargets(dbType string, statements []string) []string {
	if len(statements) == 0 {
		return nil
	}
	targets := make([]string, 0, 2)
	appendTarget := func(raw string) {
		name := strings.TrimSpace(raw)
		if name == "" {
			return
		}
		targets = append(targets, name)
		// 达梦/Oracle 未加引号的跨库限定名在系统表里是大写，同时失效大写形式。
		if (dbType == "dameng" || dbType == "oracle") && strings.ToUpper(name) != name {
			targets = append(targets, strings.ToUpper(name))
		}
	}
	for _, stmt := range statements {
		cleaned := strings.TrimSpace(stripLeadingSQLComments(stmt))
		if cleaned == "" {
			continue
		}
		upper := strings.ToUpper(cleaned)
		if strings.HasPrefix(upper, "USE ") || strings.HasPrefix(upper, "USE\t") || strings.HasPrefix(upper, "USE\n") {
			rest := strings.TrimSpace(cleaned[3:])
			if ident, _ := readLeadingSQLIdentifierPath(rest, dbType); len(ident) > 0 {
				appendTarget(ident[0])
			}
			continue
		}
		if !isMetadataAffectingDDL(cleaned) {
			continue
		}
		if rest, ok := stripLeadingTableOrViewDDLPrefix(cleaned); ok {
			parts, consumed := readLeadingSQLIdentifierPath(rest, dbType)
			if len(parts) >= 2 {
				if dbType == "sqlserver" {
					if len(parts) >= 3 {
						appendTarget(parts[0])
					}
				} else if !isPostgresSchemaDDLDBType(dbType) && dbType != "duckdb" {
					appendTarget(parts[0])
				}
			}
			// RENAME TABLE db1.t1 TO db2.t2 需要同时失效目标库 db2。
			if strings.HasPrefix(upper, "RENAME") && consumed < len(rest) {
				after := strings.TrimSpace(rest[consumed:])
				if len(after) >= 3 && strings.EqualFold(after[:2], "TO") && (after[2] == ' ' || after[2] == '\t' || after[2] == '\r' || after[2] == '\n') {
					if toParts, _ := readLeadingSQLIdentifierPath(strings.TrimSpace(after[2:]), dbType); len(toParts) >= 2 {
						if dbType == "sqlserver" {
							if len(toParts) >= 3 {
								appendTarget(toParts[0])
							}
						} else if !isPostgresSchemaDDLDBType(dbType) && dbType != "duckdb" {
							appendTarget(toParts[0])
						}
					}
				}
			}
		}
	}
	return targets
}

func stripLeadingSQLComments(sqlText string) string {
	text := sqlText
	for {
		text = strings.TrimSpace(text)
		switch {
		case strings.HasPrefix(text, "--"):
			if idx := strings.IndexByte(text, '\n'); idx >= 0 {
				text = text[idx+1:]
				continue
			}
			return ""
		case strings.HasPrefix(text, "/*"):
			if idx := strings.Index(text[2:], "*/"); idx >= 0 {
				text = text[idx+4:]
				continue
			}
			return ""
		default:
			return text
		}
	}
}

func stripLeadingTableOrViewDDLPrefix(cleaned string) (string, bool) {
	pos := 0
	readWord := func() (string, int) {
		for pos < len(cleaned) && (cleaned[pos] == ' ' || cleaned[pos] == '\t' || cleaned[pos] == '\r' || cleaned[pos] == '\n') {
			pos++
		}
		start := pos
		for pos < len(cleaned) {
			ch := cleaned[pos]
			if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_' {
				pos++
				continue
			}
			break
		}
		return strings.ToUpper(cleaned[start:pos]), pos
	}
	verb, _ := readWord()
	switch verb {
	case "CREATE":
		for {
			word, _ := readWord()
			switch word {
			case "OR", "REPLACE", "TEMPORARY", "TEMP", "GLOBAL", "LOCAL", "UNLOGGED", "EXTERNAL", "MATERIALIZED", "FORCE", "NOFORCE", "ALGORITHM":
				continue
			case "TABLE", "VIEW":
				saved := pos
				w1, _ := readWord()
				if w1 == "IF" {
					w2, _ := readWord()
					w3, _ := readWord()
					if w2 == "NOT" && w3 == "EXISTS" {
						return strings.TrimSpace(cleaned[pos:]), true
					}
				}
				return strings.TrimSpace(cleaned[saved:]), true
			default:
				return "", false
			}
		}
	case "ALTER":
		word, _ := readWord()
		if word != "TABLE" && word != "VIEW" {
			return "", false
		}
		saved := pos
		w1, _ := readWord()
		if w1 == "IF" {
			if w2, _ := readWord(); w2 == "EXISTS" {
				saved = pos
				w1, _ = readWord()
			}
		}
		if w1 == "ONLY" {
			return strings.TrimSpace(cleaned[pos:]), true
		}
		return strings.TrimSpace(cleaned[saved:]), true
	case "DROP":
		word, _ := readWord()
		if word == "TEMPORARY" || word == "MATERIALIZED" {
			word, _ = readWord()
		}
		if word != "TABLE" && word != "VIEW" {
			return "", false
		}
		saved := pos
		w1, _ := readWord()
		if w1 == "IF" {
			if w2, _ := readWord(); w2 == "EXISTS" {
				return strings.TrimSpace(cleaned[pos:]), true
			}
		}
		return strings.TrimSpace(cleaned[saved:]), true
	case "RENAME":
		if word, _ := readWord(); word == "TABLE" {
			return strings.TrimSpace(cleaned[pos:]), true
		}
		return "", false
	default:
		return "", false
	}
}

func readLeadingSQLIdentifierPath(text string, dbType string) ([]string, int) {
	pos := 0
	parts := make([]string, 0, 3)
	for {
		for pos < len(text) && (text[pos] == ' ' || text[pos] == '\t' || text[pos] == '\r' || text[pos] == '\n') {
			pos++
		}
		if pos >= len(text) {
			break
		}
		ch := text[pos]
		var part string
		switch {
		case ch == '`' || ch == '"':
			quote := ch
			pos++
			var sb strings.Builder
			for pos < len(text) {
				if text[pos] == quote {
					if pos+1 < len(text) && text[pos+1] == quote {
						sb.WriteByte(quote)
						pos += 2
						continue
					}
					pos++
					break
				}
				sb.WriteByte(text[pos])
				pos++
			}
			part = sb.String()
		case ch == '[' && dbType == "sqlserver":
			pos++
			var sb strings.Builder
			for pos < len(text) {
				if text[pos] == ']' {
					if pos+1 < len(text) && text[pos+1] == ']' {
						sb.WriteByte(']')
						pos += 2
						continue
					}
					pos++
					break
				}
				sb.WriteByte(text[pos])
				pos++
			}
			part = sb.String()
		default:
			start := pos
			for pos < len(text) {
				c := text[pos]
				if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '$' || c == '#' || c >= 0x80 {
					pos++
					continue
				}
				break
			}
			part = text[start:pos]
		}
		if part == "" {
			break
		}
		parts = append(parts, part)
		for pos < len(text) && (text[pos] == ' ' || text[pos] == '\t') {
			pos++
		}
		if pos < len(text) && text[pos] == '.' {
			pos++
			continue
		}
		break
	}
	return parts, pos
}

// isMetadataAffectingDDL 判断 SQL 首关键词是否属于影响元数据缓存的 DDL。
// 命中后 dbQueryWithCancel 的成功写路径会调用 invalidateMetadata，让 SQL 编辑器里
// 建表/删表/改表后侧栏树立刻可见，而不是等 TTL 到期。
//
// 宁可多失效也不能漏：误把普通写判成 DDL 只是多刷一次元数据，漏判则会让树长期陈旧。
// 首关键词解析复用 sqlDataOperationInfo（已处理前导注释与 WITH 前缀）。
func isMetadataAffectingDDL(query string) bool {
	keyword, _ := sqlDataOperationInfo(query)
	switch keyword {
	case "create", "drop", "alter", "rename":
		return true
	}
	return false
}

// statementsAffectMetadata 判断多语句批次里是否**任意一条**是 DDL。
//
// 逐条判定而不是只看整批的首关键词：SQL 编辑器常把「建表 + 建索引」或
// 「SELECT ...; DROP TABLE ...」一次性提交，只看第一条会把后面的结构变更漏掉，
// 那些表要等 TTL 才在侧栏出现或消失。逐条判定在单语句路径之上严格扩大覆盖面，
// 且仍只命中 create/drop/alter/rename，普通写不会误清缓存。
//
// 空批次直接返回 false：没有语句下发过，结构不可能改变。
func statementsAffectMetadata(statements []string) bool {
	for _, statement := range statements {
		if isMetadataAffectingDDL(statement) {
			return true
		}
	}
	return false
}

// releaseMetadataCacheLocked 与物理连接释放共用 a.mu。会话与宿主共享元数据存储，
// 因此释放匹配的条目即使没有对应的宿主物理连接也要失效。
func (a *App) releaseMetadataCacheLocked(releaseMatchKey string) {
	store := a.metadataCache
	if store == nil || strings.TrimSpace(releaseMatchKey) == "" {
		return
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.releaseRevisions == nil {
		store.releaseRevisions = make(map[string]uint64)
	}
	store.releaseRevisions[releaseMatchKey]++
	dropMetadataEntriesByPrefix(store, releaseMatchKey+"\x00")
}

// dropMetadataEntriesByPrefix 必须在调用方已持有 store.mu 时调用。
func dropMetadataEntriesByPrefix(store *metadataCacheStore, prefix string) {
	if store == nil || strings.TrimSpace(prefix) == "" {
		return
	}
	for key := range store.entries {
		if strings.HasPrefix(key, prefix) {
			store.deleteEntryLocked(key)
		}
	}
}

// PruneExpired 删除所有已超过 metadataCacheTTL 的缓存条目，避免空闲期间长期滞留内存。
func (s *metadataCacheStore) PruneExpired(now time.Time) int {
	if s == nil {
		return 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	removed := 0
	for key, entry := range s.entries {
		if entry.fetchedAt.IsZero() || now.Sub(entry.fetchedAt) >= metadataCacheTTL {
			s.deleteEntryLocked(key)
			removed++
		}
	}
	return removed
}

func (a *App) pruneExpiredMetadataCache(now time.Time) int {
	if a == nil || a.metadataCache == nil {
		return 0
	}
	return a.metadataCache.PruneExpired(now)
}

// metadataSessionContextErr 返回当前元数据请求的取消状态。只有会话 App（MCP/Web
// 元数据请求）持有 ctx；普通 Wails 调用没有会话，恒为 nil。
func (a *App) metadataSessionContextErr() error {
	if a == nil || a.metadataSession == nil || a.metadataSession.ctx == nil {
		return nil
	}
	return a.metadataSession.ctx.Err()
}
