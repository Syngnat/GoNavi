//go:build gonavi_full_drivers || gonavi_kingbase_driver

package db

import "GoNavi-Wails/internal/connection"

var _ TableColumnsBatcher = (*KingbaseDB)(nil)

// GetColumnsBatch 一次查询 Kingbase 当前库下指定表的列定义与主键标记。
func (k *KingbaseDB) GetColumnsBatch(dbName string, tableNames []string) (map[string][]connection.ColumnDefinition, error) {
	return queryPGLikeColumnsBatch(k.Query, dbName, tableNames)
}
