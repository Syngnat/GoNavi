//go:build gonavi_full_drivers || gonavi_mariadb_driver

package db

import "GoNavi-Wails/internal/connection"

var (
	_ DatabaseForeignKeyProvider = (*MariaDB)(nil)
	_ TableColumnsBatcher        = (*MariaDB)(nil)
	_ TableIndexesBatcher        = (*MariaDB)(nil)
)

// GetColumnsBatch 一次取回 MariaDB 整库的列定义。
func (m *MariaDB) GetColumnsBatch(dbName string, tableNames []string) (map[string][]connection.ColumnDefinition, error) {
	return queryMySQLFamilyColumnsBatch(m.Query, dbName, tableNames)
}

// GetIndexesBatch 一次取回 MariaDB 整库的索引定义。
func (m *MariaDB) GetIndexesBatch(dbName string, tableNames []string) (map[string][]connection.IndexDefinition, error) {
	return queryMySQLFamilyIndexesBatch(m.Query, dbName, tableNames)
}

// GetDatabaseForeignKeys 一次取回 MariaDB 整库的外键定义。
func (m *MariaDB) GetDatabaseForeignKeys(dbName string) (map[string][]connection.ForeignKeyDefinition, error) {
	return queryMySQLFamilyDatabaseForeignKeys(m.Query, dbName)
}
