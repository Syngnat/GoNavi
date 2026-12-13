package connection

import "strings"

// 达梦回收站对象名前缀。
//
// DROP TABLE 之后，达梦把表及其索引/约束搬进回收站并改名成 BIN$<id>$<n>，名字在
// 字典视图里仍然存在，但引擎禁止对它执行 DDL/DML（Error -9806：无法对回收站中的
// 对象执行DDL/DML）。这类对象只能用 PURGE TABLE / PURGE RECYCLEBIN 清除。
//
// 放在 connection 包而不是 db 包：db 的驱动实现带构建标签，app 层与前端共享的
// 判定不该跟着驱动标签走。
const DamengRecycleBinObjectPrefix = "BIN$"

// DamengRecycleBinSchema 是回收站的内部 schema。
const DamengRecycleBinSchema = "__RECYCLE_USER__"

// IsDamengRecycleBinObjectName 判断对象名是否属于达梦回收站。
//
// 只看前缀：后半段是内部编号，格式随版本变化（也出现过 BIN$xxx==$0 这类填充
// 形态）。大小写不敏感，并容忍调用方传入已加双引号的标识符。
func IsDamengRecycleBinObjectName(name string) bool {
	trimmed := strings.Trim(strings.TrimSpace(name), `"`)
	return len(trimmed) >= len(DamengRecycleBinObjectPrefix) &&
		strings.EqualFold(trimmed[:len(DamengRecycleBinObjectPrefix)], DamengRecycleBinObjectPrefix)
}

// IsDamengRecycleBinSchema 判断 schema 是否为达梦回收站。
func IsDamengRecycleBinSchema(schema string) bool {
	return strings.EqualFold(strings.Trim(strings.TrimSpace(schema), `"`), DamengRecycleBinSchema)
}
