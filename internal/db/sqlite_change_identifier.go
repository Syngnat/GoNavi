package db

import "strings"

// UpdateRow carries raw column names, not SQL fragments. Even outer spaces and
// quotes belong to the name and must survive execution, preview and rollback.
func quoteSQLiteChangeColumn(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}
