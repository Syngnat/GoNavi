//go:build gonavi_full_drivers || gonavi_vastbase_driver

package db

import "GoNavi-Wails/internal/connection"

var (
	_ DatabaseForeignKeyProvider = (*VastbaseDB)(nil)
	_ TableColumnsBatcher        = (*VastbaseDB)(nil)
)

// GetDatabaseForeignKeys 一次查询当前 Vastbase 数据库所有用户 schema 的外键定义。
func (v *VastbaseDB) GetDatabaseForeignKeys(_ string) (map[string][]connection.ForeignKeyDefinition, error) {
	return queryPGLikeDatabaseForeignKeys(v.Query)
}

// GetColumnsBatch 一次查询 Vastbase 当前库下指定表的列定义与主键标记。
func (v *VastbaseDB) GetColumnsBatch(dbName string, tableNames []string) (map[string][]connection.ColumnDefinition, error) {
	return queryPGLikeColumnsBatch(v.Query, dbName, tableNames)
}
