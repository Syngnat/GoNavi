package db

import (
	"context"
	"errors"
	"strings"
)

var (
	_ ReadOnlyQueryContexter     = (*CustomDB)(nil)
	_ ReadOnlyQueryArgsContexter = (*CustomDB)(nil)
)

// QueryReadOnlyContext runs a custom SQL driver query inside a database-enforced
// read-only transaction (or PRAGMA query_only = ON for SQLite drivers).
func (c *CustomDB) QueryReadOnlyContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
	return c.queryReadOnlyContextWithArgs(ctx, query, nil)
}

// QueryReadOnlyContextWithArgs runs a parameterized custom SQL driver query
// inside a database-enforced read-only transaction.
func (c *CustomDB) QueryReadOnlyContextWithArgs(ctx context.Context, query string, args []any) ([]map[string]interface{}, []string, error) {
	return c.queryReadOnlyContextWithArgs(ctx, query, args)
}

func (c *CustomDB) queryReadOnlyContextWithArgs(ctx context.Context, query string, args []any) ([]map[string]interface{}, []string, error) {
	if c == nil || c.conn == nil {
		return nil, nil, errors.New("connection not open")
	}
	switch strings.ToLower(strings.TrimSpace(c.driver)) {
	case "sqlite", "sqlite3":
		return querySQLiteReadOnlyContextWithArgs(ctx, c.conn, query, args)
	default:
		return querySQLReadOnlyContextWithArgs(ctx, c.conn, c.scanDialect(), query, args)
	}
}
