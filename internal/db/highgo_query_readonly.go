//go:build gonavi_full_drivers || gonavi_highgo_driver

package db

import "context"

var (
	_ ReadOnlyQueryContexter     = (*HighGoDB)(nil)
	_ ReadOnlyQueryArgsContexter = (*HighGoDB)(nil)
)

// QueryReadOnlyContext executes HighGo queries in a server-enforced read-only transaction.
func (h *HighGoDB) QueryReadOnlyContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
	return querySQLReadOnlyContext(ctx, h.conn, query)
}

// QueryReadOnlyContextWithArgs executes parameterized HighGo queries in a read-only transaction.
func (h *HighGoDB) QueryReadOnlyContextWithArgs(ctx context.Context, query string, args []any) ([]map[string]interface{}, []string, error) {
	return querySQLReadOnlyContextWithArgs(ctx, h.conn, "", query, args)
}
