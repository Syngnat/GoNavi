//go:build gonavi_full_drivers || gonavi_dameng_driver

package db

import (
	"strings"

	"GoNavi-Wails/internal/connection"
)

var _ DatabaseForeignKeyProvider = (*DamengDB)(nil)

// GetDatabaseForeignKeys 一次查询达梦指定 schema（或当前用户）下全部外键定义。
func (d *DamengDB) GetDatabaseForeignKeys(dbName string) (map[string][]connection.ForeignKeyDefinition, error) {
	owner := strings.TrimSpace(dbName)
	data, _, err := d.Query(buildOracleDatabaseForeignKeysQuery(owner))
	if err != nil {
		return nil, err
	}
	return parseOracleDatabaseForeignKeys(data), nil
}
