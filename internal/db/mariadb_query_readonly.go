//go:build gonavi_full_drivers || gonavi_mariadb_driver

package db

import "context"

var (
	_ ReadOnlyQueryContexter     = (*MariaDB)(nil)
	_ ReadOnlyQueryArgsContexter = (*MariaDB)(nil)
)

// QueryReadOnlyContext requires a server-side read-only transaction.
func (m *MariaDB) QueryReadOnlyContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
	return querySQLReadOnlyContextWithArgs(ctx, m.conn, "mariadb", query, nil)
}

// QueryReadOnlyContextWithArgs runs a parameterized MariaDB query inside a read-only transaction.
func (m *MariaDB) QueryReadOnlyContextWithArgs(ctx context.Context, query string, args []any) ([]map[string]interface{}, []string, error) {
	return querySQLReadOnlyContextWithArgs(ctx, m.conn, "mariadb", query, args)
}
