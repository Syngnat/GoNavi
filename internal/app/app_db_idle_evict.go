package app

import (
	"strings"
	"time"

	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/logger"
)

const (
	metadataLaneIdleEvictTTL = 5 * time.Minute
	queryLaneIdleEvictTTL    = 15 * time.Minute
	dbCacheLastUsedTouchMin  = 30 * time.Second
)

func (a *App) hasActiveManagedSQLTransactions() bool {
	if a == nil {
		return false
	}
	a.sqlTransactionMu.Lock()
	defer a.sqlTransactionMu.Unlock()
	for _, tx := range a.sqlTransactions {
		if tx != nil && !tx.finished {
			return true
		}
	}
	return false
}

func (a *App) touchCachedDatabaseLastUsed(key string, expected db.Database, now time.Time) {
	if a == nil || expected == nil {
		return
	}
	a.mu.Lock()
	if cur, exists := a.dbCache[key]; exists && cur.inst == expected {
		if cur.lastUsedAt.IsZero() || now.Sub(cur.lastUsedAt) >= dbCacheLastUsedTouchMin {
			cur.lastUsedAt = now
			a.dbCache[key] = cur
		}
	}
	a.mu.Unlock()
}

func (a *App) sweepExpiredConnectFailures(now time.Time) int {
	if a == nil {
		return 0
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	removed := 0
	for key, failure := range a.connectFailures {
		if failure.err == nil || failure.occurredAt.IsZero() || now.Sub(failure.occurredAt) >= dbConnectFailureCooldown {
			delete(a.connectFailures, key)
			removed++
		}
	}
	return removed
}

// evictIdleCachedDatabases closes non-keepalive database pools that have been
// untouched past their lane TTL (5 min for stateless metadata pools, 15 min for
// query pools). File databases (SQLite/DuckDB) and entries with keep-alive,
// running queries/exports, or open transactions are never evicted.
func (a *App) evictIdleCachedDatabases(now time.Time) int {
	if a == nil {
		return 0
	}
	a.sweepExpiredConnectFailures(now)
	if !a.noActiveQueryOrExportTasks() || a.hasActiveManagedSQLTransactions() {
		return 0
	}

	type evictionCandidate struct {
		key     string
		inst    db.Database
		summary string
		isMeta  bool
	}
	var evicted []evictionCandidate

	a.mu.Lock()
	for key, entry := range a.dbCache {
		if entry.inst == nil || entry.keepAliveEnabled || entry.keepAliveInFlight {
			continue
		}
		if isFileDatabaseType(entry.config.Type) {
			continue
		}
		lastActive := entry.lastUsedAt
		if lastActive.IsZero() {
			lastActive = entry.lastPing
		}
		if lastActive.IsZero() {
			continue
		}
		isMeta := strings.HasSuffix(key, metadataLaneCacheKeySuffix)
		ttl := queryLaneIdleEvictTTL
		if isMeta {
			ttl = metadataLaneIdleEvictTTL
		}
		if now.Sub(lastActive) < ttl {
			continue
		}
		delete(a.dbCache, key)
		evicted = append(evicted, evictionCandidate{
			key:     key,
			inst:    entry.inst,
			summary: formatConnSummary(entry.config),
			isMeta:  isMeta,
		})
	}
	a.mu.Unlock()

	for _, item := range evicted {
		if err := item.inst.Close(); err != nil {
			logger.Warnf("关闭空闲缓存数据库连接失败：%s 缓存Key=%s 原因=%v", item.summary, shortCacheKey(item.key), err)
			continue
		}
		lane := "query"
		if item.isMeta {
			lane = "metadata"
		}
		logger.Infof("[idle-evict] 已回收空闲数据库连接：通道=%s %s 缓存Key=%s", lane, item.summary, shortCacheKey(item.key))
	}
	evictedRedis := evictIdleRedisClients(now, queryLaneIdleEvictTTL)
	evictedXxlJob := evictIdleXxlJobClients(now, queryLaneIdleEvictTTL)
	return len(evicted) + evictedRedis + evictedXxlJob
}
