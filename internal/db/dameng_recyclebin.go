//go:build gonavi_full_drivers || gonavi_dameng_driver

package db

import "GoNavi-Wails/internal/connection"

// 达梦回收站对象：DROP TABLE 之后，表及其索引/约束会被搬进回收站并改名成
// BIN$<id>$<n>，在字典视图里仍然占着一个真实对象。达梦禁止对这类对象执行
// DDL/DML（Error -9806：无法对回收站中的对象执行DDL/DML），所以在对象树里
// 列出来只会诱导用户去点「删除」，然后必然失败。
//
// 这些对象只能通过 PURGE TABLE / PURGE RECYCLEBIN 清除，不能 DROP，因此驱动
// 默认不把它们当成可管理对象返回。判定逻辑放在 connection 包，app 层与驱动
// 共享同一份，避免两边理解分歧。

func isDamengRecycleBinObject(name string) bool {
	return connection.IsDamengRecycleBinObjectName(name)
}

func isDamengRecycleBinSchema(schema string) bool {
	return connection.IsDamengRecycleBinSchema(schema)
}
