//go:build gonavi_full_drivers || gonavi_highgo_driver

package db

import "GoNavi-Wails/internal/connection"

var (
	_ DatabaseForeignKeyProvider = (*HighGoDB)(nil)
	_ TableColumnsBatcher        = (*HighGoDB)(nil)
)

// GetDatabaseForeignKeys 一次查询当前 HighGo 数据库所有用户 schema 的外键定义。
func (h *HighGoDB) GetDatabaseForeignKeys(_ string) (map[string][]connection.ForeignKeyDefinition, error) {
	return queryPGLikeDatabaseForeignKeys(h.Query)
}

// GetColumnsBatch 一次查询 HighGo 当前库下指定表的列定义与主键标记。
func (h *HighGoDB) GetColumnsBatch(dbName string, tableNames []string) (map[string][]connection.ColumnDefinition, error) {
	return queryPGLikeColumnsBatch(h.Query, dbName, tableNames)
}
