//go:build gonavi_full_drivers || gonavi_sqlite_driver

package db

import "context"

var (
	_ ReadOnlyQueryContexter     = (*SQLiteDB)(nil)
	_ ReadOnlyQueryArgsContexter = (*SQLiteDB)(nil)
)

// QueryReadOnlyContext enforces database-level read-only execution on SQLite by
// enabling PRAGMA query_only = ON on a pinned connection and rolling back the
// surrounding transaction. modernc.org/sqlite ignores sql.TxOptions.ReadOnly,
// so PRAGMA query_only is required to make SQLite reject writes inside queries.
func (s *SQLiteDB) QueryReadOnlyContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
	if s == nil {
		return querySQLiteReadOnlyContextWithArgs(ctx, nil, query, nil)
	}
	return querySQLiteReadOnlyContextWithArgs(ctx, s.conn, query, nil)
}

// QueryReadOnlyContextWithArgs executes a parameterized SQLite query under PRAGMA query_only = ON.
func (s *SQLiteDB) QueryReadOnlyContextWithArgs(ctx context.Context, query string, args []any) ([]map[string]interface{}, []string, error) {
	if s == nil {
		return querySQLiteReadOnlyContextWithArgs(ctx, nil, query, args)
	}
	return querySQLiteReadOnlyContextWithArgs(ctx, s.conn, query, args)
}
