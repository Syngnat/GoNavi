package db

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"sync"
)

const (
	defaultDamengInsertBatchSize = 200
	maxDamengInsertBatchArgs     = 4000
)

// SchemaCacheInvalidator is an optional interface for database drivers that
// cache per-table column metadata on a live connection.
type SchemaCacheInvalidator interface {
	InvalidateSchemaCache()
}

// InvalidateSchemaCache clears driver-local table metadata cache if supported.
func InvalidateSchemaCache(database Database) {
	if invalidator, ok := database.(SchemaCacheInvalidator); ok && invalidator != nil {
		invalidator.InvalidateSchemaCache()
	}
}

type damengColumnMetaCacheEntry struct {
	identityColumns map[string]struct{}
	columnTypes     map[string]string
}

type damengColumnMetaCache struct {
	mu      sync.RWMutex
	entries map[string]damengColumnMetaCacheEntry
}

func damengColumnMetaCacheKey(schema, table string) string {
	return strings.ToUpper(strings.TrimSpace(schema)) + "\x00" + strings.ToUpper(strings.TrimSpace(table))
}

func (c *damengColumnMetaCache) get(schema, table string) (map[string]struct{}, map[string]string, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if len(c.entries) == 0 {
		return nil, nil, false
	}
	entry, ok := c.entries[damengColumnMetaCacheKey(schema, table)]
	if !ok {
		return nil, nil, false
	}
	return entry.identityColumns, entry.columnTypes, true
}

func (c *damengColumnMetaCache) set(schema, table string, identityColumns map[string]struct{}, columnTypes map[string]string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = make(map[string]damengColumnMetaCacheEntry, 8)
	}
	c.entries[damengColumnMetaCacheKey(schema, table)] = damengColumnMetaCacheEntry{
		identityColumns: identityColumns,
		columnTypes:     columnTypes,
	}
}

func (c *damengColumnMetaCache) clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries = nil
}

func quoteDamengIdent(name string) string {
	n := strings.TrimSpace(name)
	n = strings.Trim(n, "\"")
	n = strings.ReplaceAll(n, "\"", "\"\"")
	if n == "" {
		return "\"\""
	}
	return `"` + n + `"`
}

func execDamengInsertBatches(
	ctx context.Context,
	execer func(context.Context, string, ...interface{}) (sql.Result, error),
	qualifiedTable string,
	rows []map[string]interface{},
	normalizeValue func(column string, value interface{}) interface{},
) error {
	if len(rows) == 0 {
		return nil
	}
	if normalizeValue == nil {
		normalizeValue = func(_ string, value interface{}) interface{} { return value }
	}
	var unknownWriteErr error
	err := execParameterizedInsertBatches(parameterizedInsertConfig{
		Table:       qualifiedTable,
		Rows:        rows,
		QuoteColumn: quoteDamengIdent,
		Placeholder: func(index int) string {
			return fmt.Sprintf(":%d", index)
		},
		Value: func(column string, value interface{}) (interface{}, bool) {
			return normalizeValue(column, value), false
		},
		Exec: func(query string, args ...interface{}) (sql.Result, error) {
			res, execErr := execer(ctx, query, args...)
			execErr = markWriteOutcomeUnknownIfAmbiguous(ctx, execErr)
			if IsWriteOutcomeUnknown(execErr) {
				unknownWriteErr = execErr
			}
			return res, execErr
		},
		MaxRows: defaultDamengInsertBatchSize,
		MaxArgs: maxDamengInsertBatchArgs,
	})
	if err != nil {
		if unknownWriteErr != nil {
			return unknownWriteErr
		}
		return fmt.Errorf("插入失败：%w", err)
	}
	return nil
}
