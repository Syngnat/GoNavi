package db

import (
	"context"
	"database/sql"
	"sort"
	"strings"
)

const maxTxPreparedStmtCacheEntries = 64

type sqlPreparerExecer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	PrepareContext(ctx context.Context, query string) (*sql.Stmt, error)
}

// txPreparedStmtCache reuses prepared statements within a single transaction or
// pinned connection so repeated UPDATE/DELETE/INSERT shapes avoid per-row
// server-side PREPARE + CLOSE round-trips and hard parsing.
type txPreparedStmtCache struct {
	target sqlPreparerExecer
	stmts  map[string]*sql.Stmt
}

func newTxPreparedStmtCache(target sqlPreparerExecer) *txPreparedStmtCache {
	if target == nil {
		return nil
	}
	return &txPreparedStmtCache{
		target: target,
		stmts:  make(map[string]*sql.Stmt, 8),
	}
}

func (c *txPreparedStmtCache) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if c == nil || c.target == nil {
		return nil, sql.ErrConnDone
	}
	if stmt, ok := c.stmts[query]; ok {
		return stmt.ExecContext(ctx, args...)
	}
	if len(c.stmts) >= maxTxPreparedStmtCacheEntries {
		return c.target.ExecContext(ctx, query, args...)
	}
	stmt, err := c.target.PrepareContext(ctx, query)
	if err != nil {
		// Fall back cleanly if the driver does not support preparing this statement shape.
		return c.target.ExecContext(ctx, query, args...)
	}
	c.stmts[query] = stmt
	return stmt.ExecContext(ctx, args...)
}

func (c *txPreparedStmtCache) Close() {
	if c == nil {
		return
	}
	for key, stmt := range c.stmts {
		if stmt != nil {
			_ = stmt.Close()
		}
		delete(c.stmts, key)
	}
}

func sortedChangeMapKeys(values map[string]interface{}) []string {
	keys := make([]string, 0, len(values))
	for k := range values {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func normalizeColumnTypeCacheKey(tableName string) string {
	return strings.ToLower(strings.TrimSpace(tableName))
}
