//go:build gonavi_full_drivers || gonavi_oceanbase_driver

package db

import (
	"context"
	"errors"
)

var (
	_ ReadOnlyQueryContexter     = (*OceanBaseDB)(nil)
	_ ReadOnlyQueryArgsContexter = (*OceanBaseDB)(nil)
)

// QueryReadOnlyContext delegates to the active protocol database so Oracle-mode
// OceanBase connections fail closed instead of touching an unopened MySQL pool.
func (o *OceanBaseDB) QueryReadOnlyContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
	if target, ok := o.activeDatabase().(ReadOnlyQueryContexter); ok {
		return target.QueryReadOnlyContext(ctx, query)
	}
	return nil, nil, errors.New("driver does not support enforced read-only queries")
}

// QueryReadOnlyContextWithArgs delegates parameterized read-only queries to the
// active protocol database.
func (o *OceanBaseDB) QueryReadOnlyContextWithArgs(ctx context.Context, query string, args []any) ([]map[string]interface{}, []string, error) {
	if target, ok := o.activeDatabase().(ReadOnlyQueryArgsContexter); ok {
		return target.QueryReadOnlyContextWithArgs(ctx, query, args)
	}
	return nil, nil, errors.New("driver does not support enforced parameterized read-only queries")
}
