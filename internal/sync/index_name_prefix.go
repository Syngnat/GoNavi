package sync

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"

	"GoNavi-Wails/internal/connection"
)

// 目标端索引名冲突：Oracle 系（达梦/Oracle）与 PostgreSQL 的索引名是 schema 级
// 全局命名空间，不像 MySQL 那样按表隔离。把 N 张表的索引原样搬到同一个 schema
// 时，源库里各表都叫 idx_create_time 的索引会立刻撞名，第二张表起全部失败。
//
// IndexNamePrefix 让调用方给目标索引统一加前缀（例如 LS_IDX_ 或表名前缀），
// 这是「一次配置、批量同步 N 张表」的做法，比每次手工改名可靠。

// oracleLikeIndexNameMaxLength 是 Oracle/达梦标识符上限（Oracle 12.2 起 128）。
const oracleLikeIndexNameMaxLength = 128

// syncIndexName 给索引名加前缀并做长度收敛。
//
// 前缀为空时原样返回（保留既有行为）。加前缀后超过目标方言上限时不截断前缀，
// 而是把名字主体压缩并追加一段名字哈希：截断会让不同表的同名索引重新撞回一起，
// 反而不如哈希稳定。
func syncIndexName(prefix string, name string) string {
	base := strings.TrimSpace(name)
	if base == "" {
		return base
	}
	trimmedPrefix := strings.TrimSpace(prefix)
	if trimmedPrefix == "" {
		return base
	}
	combined := trimmedPrefix + base
	if len([]rune(combined)) <= oracleLikeIndexNameMaxLength {
		return combined
	}

	digest := sha256.Sum256([]byte(combined))
	suffix := "_" + hex.EncodeToString(digest[:4])
	budget := oracleLikeIndexNameMaxLength - len([]rune(suffix))
	prefixRunes := []rune(trimmedPrefix)
	bodyRunes := []rune(base)

	// 前缀本身过长时只保留它的一段，保证哈希后缀一定能放下。
	if len(prefixRunes) >= budget {
		return string(prefixRunes[:budget-1]) + suffix
	}
	remaining := budget - len(prefixRunes)
	if len(bodyRunes) > remaining {
		bodyRunes = bodyRunes[:remaining]
	}
	return string(prefixRunes) + string(bodyRunes) + suffix
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

// applyIndexNamePrefix 把前缀套到源索引名上，返回新的切片（不修改入参，源索引
// 可能被对比/回显路径复用）。前缀为空时原样返回。
func applyIndexNamePrefix(indexes []connection.IndexDefinition, prefix string) []connection.IndexDefinition {
	if len(indexes) == 0 || strings.TrimSpace(prefix) == "" {
		return indexes
	}
	prefixed := make([]connection.IndexDefinition, len(indexes))
	copy(prefixed, indexes)
	for i := range prefixed {
		prefixed[i].Name = syncIndexName(prefix, prefixed[i].Name)
	}
	return prefixed
}
