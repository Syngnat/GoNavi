//go:build gonavi_full_drivers || gonavi_oceanbase_driver

package db

import "GoNavi-Wails/internal/connection"

var (
	_ DatabaseForeignKeyProvider = (*OceanBaseDB)(nil)
	_ TableColumnsBatcher        = (*OceanBaseDB)(nil)
	_ TableIndexesBatcher        = (*OceanBaseDB)(nil)
)

// GetDatabaseForeignKeys 按 OceanBase 租户协议路由到 Oracle 或 MySQL 批量外键实现。
func (o *OceanBaseDB) GetDatabaseForeignKeys(dbName string) (map[string][]connection.ForeignKeyDefinition, error) {
	if oracle, ok := o.activeDatabase().(*OracleDB); ok {
		return oracle.GetDatabaseForeignKeys(dbName)
	}
	return o.MySQLDB.GetDatabaseForeignKeys(dbName)
}

// GetColumnsBatch 按 OceanBase 租户协议路由到 Oracle 或 MySQL 批量列实现。
func (o *OceanBaseDB) GetColumnsBatch(dbName string, tableNames []string) (map[string][]connection.ColumnDefinition, error) {
	if oracle, ok := o.activeDatabase().(*OracleDB); ok {
		return oracle.GetColumnsBatch(dbName, tableNames)
	}
	return o.MySQLDB.GetColumnsBatch(dbName, tableNames)
}

// GetIndexesBatch 按 OceanBase 租户协议路由到 MySQL 批量索引实现；Oracle 模式回退到逐表查询。
func (o *OceanBaseDB) GetIndexesBatch(dbName string, tableNames []string) (map[string][]connection.IndexDefinition, error) {
	if oracle, ok := o.activeDatabase().(*OracleDB); ok {
		result := make(map[string][]connection.IndexDefinition, len(tableNames))
		for _, tableName := range tableNames {
			indexes, err := oracle.GetIndexes(dbName, tableName)
			if err != nil {
				return nil, err
			}
			result[tableName] = indexes
		}
		return result, nil
	}
	return o.MySQLDB.GetIndexesBatch(dbName, tableNames)
}
