package sync

import (
	"fmt"
	"strings"
)

// 目标端索引名撞名检测。
//
// IndexNamePrefix 解决了「源库各表都叫 idx_create_time」的批量撞名，但它本身
// 不能保证前缀化之后仍然互不相同：`A_idx` + `idx_name` 与 `A_idx_idx` + `name`
// 会拼出同一个名字；超长压缩时的哈希后缀也只保证 4 字节碰撞概率极低，不是
// 绝对不撞。Oracle 系与 PostgreSQL 的索引名是 schema 级命名空间，撞名会让
// 第二张表起整条 CREATE INDEX 失败。
//
// 这里在分析阶段就按 schema 收集已用索引名并告警，用户能在执行前改前缀，
// 而不是等执行到一半看到一条 SQL 报错。

// indexNameUsage 记录 schema → 索引名 → 首次使用它的表。
type indexNameUsage map[string]map[string]string

func newIndexNameUsage() indexNameUsage {
	return indexNameUsage{}
}

// add 登记一条建索引语句。返回空字符串表示没有撞名，否则返回撞名描述。
func (u indexNameUsage) add(schema, table, statement string) string {
	name := parseCreateIndexName(statement)
	if name == "" {
		return ""
	}
	schemaKey := strings.ToLower(strings.TrimSpace(schema))
	lookupKey := strings.ToLower(name)
	bucket, ok := u[schemaKey]
	if !ok {
		bucket = map[string]string{}
		u[schemaKey] = bucket
	}
	if owner, exists := bucket[lookupKey]; exists && owner != table {
		return fmt.Sprintf("索引名 %s 在 schema %s 中同时被表 %s 与表 %s 使用，目标端会因重名失败",
			name, displaySchema(schema), owner, table)
	}
	bucket[lookupKey] = table
	return ""
}

func displaySchema(schema string) string {
	if strings.TrimSpace(schema) == "" {
		return "(默认)"
	}
	return schema
}

// parseCreateIndexName 从 CREATE [UNIQUE] INDEX 语句里取出索引名。
//
// 只处理本仓库 planner 生成的形态（`CREATE INDEX <ident> ON ...`），
// 取不到就返回空：宁可漏报也不要误报一个不存在的名字。
func parseCreateIndexName(statement string) string {
	fields := strings.Fields(strings.TrimSpace(statement))
	if len(fields) < 3 {
		return ""
	}
	if !strings.EqualFold(fields[0], "create") {
		return ""
	}
	index := 1
	if strings.EqualFold(fields[index], "unique") {
		index++
	}
	if index >= len(fields) || !strings.EqualFold(fields[index], "index") {
		return ""
	}
	index++
	// 部分方言支持 CONCURRENTLY / IF NOT EXISTS，跳过它们但保持语句形态判断。
	for index < len(fields) {
		switch strings.ToUpper(fields[index]) {
		case "CONCURRENTLY", "IF", "NOT", "EXISTS":
			index++
			continue
		}
		break
	}
	if index >= len(fields) {
		return ""
	}
	return strings.Trim(fields[index], "`\"[]")
}

// collectIndexNameWarnings 在同一次分析的多张表之间检测索引名撞名。
//
// 只在配置了 IndexNamePrefix 时启用：没有前缀时用户本来就知道多表同名会撞，
// 而且报出来的会是「源库设计如此」的噪声，不是本次改动引入的问题。
func (u indexNameUsage) warningsFor(plan SchemaMigrationPlan, table string) []string {
	var warnings []string
	for _, statement := range plan.PostDataSQL {
		if warning := u.add(plan.TargetSchema, table, statement); warning != "" {
			warnings = append(warnings, warning)
		}
	}
	return warnings
}
