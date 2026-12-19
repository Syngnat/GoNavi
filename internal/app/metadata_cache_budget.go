package app

import (
	"time"

	"GoNavi-Wails/internal/connection"
)

const (
	// metadataCacheMaxEntries 与 metadataCacheMaxBytes 限制服务端结构元数据缓存的总内存占用，
	// 避免依次浏览多个大库后，过期的全库表/列切片在堆上无限堆积。
	metadataCacheMaxEntries    = 256
	metadataCacheMaxBytes      = 32 << 20
	metadataCacheEntryMaxBytes = 16 << 20
)

func estimateMetadataCacheValueBytes(value interface{}) int64 {
	switch typed := value.(type) {
	case nil:
		return 0
	case []string:
		total := int64(len(typed))*16 + 64
		for _, item := range typed {
			total += int64(len(item))
		}
		return total
	case []connection.ColumnDefinitionWithTable:
		total := int64(len(typed))*64 + 64
		for _, col := range typed {
			total += int64(len(col.TableName) + len(col.Name) + len(col.Type) + len(col.Comment))
		}
		return total
	case []connection.ColumnDefinition:
		total := int64(len(typed))*112 + 64
		for _, col := range typed {
			total += int64(len(col.Name) + len(col.Type) + len(col.Nullable) + len(col.Key) + len(col.Extra) + len(col.Comment))
			if col.Default != nil {
				total += int64(len(*col.Default)) + 16
			}
		}
		return total
	case []connection.DatabaseObject:
		total := int64(len(typed))*128 + 64
		for _, obj := range typed {
			total += int64(len(obj.Database) + len(obj.Schema) + len(obj.Name) + len(obj.Type) + len(obj.Parent) + len(obj.RawType) + len(obj.ObjectStatus) + len(obj.Comment))
		}
		return total
	case []map[string]string:
		total := int64(len(typed))*96 + 64
		for _, row := range typed {
			for k, v := range row {
				total += int64(len(k) + len(v) + 32)
			}
		}
		return total
	default:
		return 1024
	}
}

func (store *metadataCacheStore) budgetLimits() (int, int64, int64) {
	maxEntries := store.maxEntries
	if maxEntries <= 0 {
		maxEntries = metadataCacheMaxEntries
	}
	maxBytes := store.maxBytes
	if maxBytes <= 0 {
		maxBytes = metadataCacheMaxBytes
	}
	maxEntryBytes := store.maxEntryBytes
	if maxEntryBytes <= 0 {
		maxEntryBytes = metadataCacheEntryMaxBytes
	}
	if maxEntryBytes > maxBytes {
		maxEntryBytes = maxBytes
	}
	return maxEntries, maxBytes, maxEntryBytes
}

// deleteEntryLocked 必须在调用方已持有 store.mu 写锁时调用。
func (store *metadataCacheStore) deleteEntryLocked(key string) {
	if store == nil || store.entries == nil {
		return
	}
	entry, ok := store.entries[key]
	if !ok {
		return
	}
	delete(store.entries, key)
	store.totalBytes -= entry.bytes
	if store.totalBytes < 0 {
		store.totalBytes = 0
	}
}

// sweepExpiredLocked 清理全部已过期的缓存条目；调用方必须持有 store.mu 写锁。
func (store *metadataCacheStore) sweepExpiredLocked(now time.Time) {
	if store == nil || len(store.entries) == 0 {
		return
	}
	for key, entry := range store.entries {
		if now.Sub(entry.fetchedAt) > metadataCacheTTL {
			store.deleteEntryLocked(key)
		}
	}
}

// evictForBudgetLocked 按写入先后顺序（FIFO）淘汰最旧条目，直至总条数与总字节数均满足上限；
// 读取路径保持纯 RLock 无写争用。调用方必须持有 store.mu 写锁。
func (store *metadataCacheStore) evictForBudgetLocked(maxEntries int, maxBytes int64) {
	for len(store.entries) > maxEntries || store.totalBytes > maxBytes {
		var (
			victimKey string
			victimSeq uint64
			hasVictim bool
		)
		for key, entry := range store.entries {
			if !hasVictim || entry.lastAccessSeq < victimSeq {
				victimKey = key
				victimSeq = entry.lastAccessSeq
				hasVictim = true
			}
		}
		if !hasVictim {
			break
		}
		store.deleteEntryLocked(victimKey)
	}
}

// clearMetadataCache 清空服务端结构元数据缓存，配合 ReclaimMemory 释放已驻留的大库元数据。
func (a *App) clearMetadataCache() {
	store := a.peekMetadataStore()
	if store == nil {
		return
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if len(store.entries) == 0 {
		return
	}
	store.entries = make(map[string]metadataCacheEntry)
	store.totalBytes = 0
}
