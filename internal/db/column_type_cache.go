package db

import "sync"

// columnTypeMapCache caches per-table column type maps for a single live DB
// connection so chunked imports/syncs do not re-query SHOW FULL COLUMNS or
// ALL_TAB_COLUMNS on every batch.
type columnTypeMapCache struct {
	mu      sync.RWMutex
	entries map[string]map[string]string
}

func (c *columnTypeMapCache) get(tableName string) (map[string]string, bool) {
	if c == nil {
		return nil, false
	}
	key := normalizeColumnTypeCacheKey(tableName)
	if key == "" {
		return nil, false
	}
	c.mu.RLock()
	defer c.mu.RUnlock()
	if len(c.entries) == 0 {
		return nil, false
	}
	entry, ok := c.entries[key]
	return entry, ok
}

const columnTypeMapCacheMaxEntries = 512

func (c *columnTypeMapCache) set(tableName string, columnTypes map[string]string) {
	if c == nil || len(columnTypes) == 0 {
		return
	}
	key := normalizeColumnTypeCacheKey(tableName)
	if key == "" {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = make(map[string]map[string]string, 8)
	}
	if _, exists := c.entries[key]; !exists && len(c.entries) >= columnTypeMapCacheMaxEntries {
		c.entries = make(map[string]map[string]string, 16)
	}
	c.entries[key] = columnTypes
}

func (c *columnTypeMapCache) clear() {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries = nil
}
