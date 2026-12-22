package db

import "context"

var (
	_ ReadOnlyQueryContexter     = (*MySQLDB)(nil)
	_ ReadOnlyQueryArgsContexter = (*MySQLDB)(nil)
)

// QueryReadOnlyContext requires a server-side read-only transaction; unsupported
// servers and the stateless Navicat HTTP tunnel return an error from BeginTx.
func (m *MySQLDB) QueryReadOnlyContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
	return querySQLReadOnlyContextWithArgs(ctx, m.conn, "mysql", query, nil)
}

// QueryReadOnlyContextWithArgs runs a parameterized MySQL query inside a read-only transaction.
func (m *MySQLDB) QueryReadOnlyContextWithArgs(ctx context.Context, query string, args []any) ([]map[string]interface{}, []string, error) {
	return querySQLReadOnlyContextWithArgs(ctx, m.conn, "mysql", query, args)
}
