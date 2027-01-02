//go:build gonavi_full_drivers || gonavi_kingbase_driver

package db

import (
	"fmt"
	"strings"
)

// KingbaseES 没有可依赖的建表语句函数：sys_get_tabledef 只在部分发行版/兼容模式里注册，
// V9R3 的 MySQL 兼容版直接没有该函数，V9R1 上各参数取值又都返回空。
// 因此这里用 pg_catalog 自行拼装 CREATE TABLE —— 这些系统表在 V8/V9、各兼容模式下都稳定存在，
// 与 GetColumns/GetIndexes 用的是同一批关系，避免再引入一处版本差异。

const kingbaseDdlRelationQuery = `
SELECT
	n.nspname AS schema_name,
	c.relname AS table_name,
	obj_description(c.oid, 'pg_class') AS table_comment
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p')
  AND %s
  AND c.relname = '%s'
ORDER BY c.oid
LIMIT 1`

const kingbaseDdlColumnsQuery = `
SELECT
	a.attname AS column_name,
	pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
	CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
	pg_get_expr(ad.adbin, ad.adrelid) AS column_default,
	col_description(a.attrelid, a.attnum) AS comment
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid
LEFT JOIN pg_attrdef ad ON ad.adrelid = c.oid AND ad.adnum = a.attnum
WHERE c.relkind IN ('r', 'p')
  AND %s
  AND c.relname = '%s'
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY a.attnum`

const kingbaseDdlConstraintsQuery = `
SELECT
	c.conname AS constraint_name,
	c.contype AS constraint_type,
	pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
JOIN pg_class t ON t.oid = c.conrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE t.relkind IN ('r', 'p')
  AND %s
  AND t.relname = '%s'
  AND c.contype IN ('p', 'u', 'c', 'x', 'f')
ORDER BY c.contype, c.conname`

const kingbaseDdlIndexesQuery = `
SELECT
	i.relname AS index_name,
	pg_get_indexdef(ix.indexrelid) AS definition
FROM pg_class t
JOIN pg_namespace n ON n.oid = t.relnamespace
JOIN pg_index ix ON t.oid = ix.indrelid
JOIN pg_class i ON i.oid = ix.indexrelid
WHERE t.relkind IN ('r', 'p')
  AND %s
  AND t.relname = '%s'
  AND ix.indisvalid
  AND NOT ix.indisprimary
  AND NOT EXISTS (
	SELECT 1 FROM pg_constraint c WHERE c.conindid = ix.indexrelid AND c.contype IN ('p', 'u', 'x')
  )
ORDER BY i.relname`

type kingbaseDdlConstraint struct {
	name       string
	kind       string
	definition string
}

// buildKingbaseCreateTableStatement 拼装一个可直接执行的建表脚本：
// CREATE TABLE（列 + 主键/唯一/检查约束）、注释、普通索引、外键。
func (k *KingbaseDB) buildKingbaseCreateTableStatement(dbName, tableName string) (string, error) {
	ddl, _, err := k.buildKingbaseCreateTableStatementSplit(dbName, tableName, false)
	return ddl, err
}

func (k *KingbaseDB) buildKingbaseCreateTableStatementSplit(dbName, tableName string, splitForeignKeys bool) (string, []string, error) {
	schema, table := normalizePGLikeMetadataTable(dbName, tableName)
	if table == "" {
		return "", nil, localizedDatabaseRuntimeError("db.backend.error.table_name_required", nil)
	}

	visible := buildPGLikeVisibleRelationPredicate("c", schema)
	resolvedSchema := schema
	resolvedTable := table
	tableComment := ""
	relRows, _, relErr := k.Query(fmt.Sprintf(kingbaseDdlRelationQuery, visible, escapePGLikeMetadataLiteral(table)))
	if relErr != nil {
		return "", nil, relErr
	}
	if len(relRows) == 0 {
		// 表不存在或目标是视图时退回空字符串，让上层继续尝试视图定义或报缺列错误。
		return "", nil, nil
	}
	if s := strings.TrimSpace(ddlText(relRows[0]["schema_name"])); s != "" {
		resolvedSchema = s
	}
	if t := strings.TrimSpace(ddlText(relRows[0]["table_name"])); t != "" {
		resolvedTable = t
	}
	tableComment = strings.TrimSpace(ddlText(relRows[0]["table_comment"]))

	qualified := quoteKingbaseIdentifier(resolvedTable)
	if resolvedSchema != "" {
		qualified = quoteKingbaseIdentifier(resolvedSchema) + "." + qualified
	}

	visibleResolvedC := buildPGLikeVisibleRelationPredicate("c", resolvedSchema)
	visibleResolvedT := buildPGLikeVisibleRelationPredicate("t", resolvedSchema)
	var (
		colRows     []map[string]interface{}
		constraints []kingbaseDdlConstraint
		indexes     []string
	)
	err := runWithEmptyPGLikeSearchPath(metadataContextFor(k), k.conn, k, func(scoped pgLikeMetadataQueryer) error {
		var qErr error
		colRows, _, qErr = scoped.Query(fmt.Sprintf(
			kingbaseDdlColumnsQuery,
			visibleResolvedC,
			escapePGLikeMetadataLiteral(resolvedTable),
		))
		if qErr != nil || len(colRows) == 0 {
			return qErr
		}
		constraints, qErr = loadKingbaseDdlConstraintsWithQueryer(scoped, visibleResolvedT, resolvedTable)
		if qErr != nil {
			return qErr
		}
		indexes, qErr = loadKingbaseDdlIndexesWithQueryer(scoped, visibleResolvedT, resolvedTable)
		return qErr
	})
	if err != nil {
		return "", nil, err
	}
	if len(colRows) == 0 {
		// 表不存在或目标是视图时退回空字符串，让上层继续尝试视图定义或报缺列错误。
		return "", nil, nil
	}

	lines, comments := formatKingbaseDdlColumnLines(qualified, colRows)
	deferredAlters := make([]string, 0, 2)
	splitFKs := make([]string, 0, 2)
	for _, constraint := range constraints {
		if constraint.name == "" || constraint.definition == "" {
			continue
		}
		alterStmt := fmt.Sprintf(
			"ALTER TABLE %s ADD CONSTRAINT %s %s;",
			qualified, quoteKingbaseIdentifier(constraint.name), constraint.definition,
		)
		if constraint.kind == "f" {
			if splitForeignKeys {
				splitFKs = append(splitFKs, alterStmt)
			} else {
				deferredAlters = append(deferredAlters, alterStmt)
			}
			continue
		}
		if hasPGLikeTrailingNotValidClause(constraint.definition) {
			deferredAlters = append(deferredAlters, alterStmt)
			continue
		}
		lines = append(lines, fmt.Sprintf(
			"    CONSTRAINT %s %s", quoteKingbaseIdentifier(constraint.name), constraint.definition,
		))
	}

	script := strings.Builder{}
	script.WriteString("CREATE TABLE ")
	script.WriteString(qualified)
	script.WriteString(" (\n")
	script.WriteString(strings.Join(lines, ",\n"))
	script.WriteString("\n);")

	if tableComment != "" {
		comments = append([]string{fmt.Sprintf("COMMENT ON TABLE %s IS %s;", qualified, quoteKingbaseLiteral(tableComment))}, comments...)
	}
	for _, comment := range comments {
		script.WriteString("\n")
		script.WriteString(comment)
	}
	for _, index := range indexes {
		if normalized := normalizePGLikeIndexDefinition(index, resolvedSchema, resolvedTable); normalized != "" {
			script.WriteString("\n")
			script.WriteString(normalized)
		}
	}
	for _, alterStmt := range deferredAlters {
		script.WriteString("\n")
		script.WriteString(alterStmt)
	}
	return script.String(), splitFKs, nil
}

func formatKingbaseDdlColumnLines(qualified string, rows []map[string]interface{}) ([]string, []string) {
	lines := make([]string, 0, len(rows)+4)
	comments := make([]string, 0, len(rows)+2)
	for _, row := range rows {
		name := strings.TrimSpace(ddlText(row["column_name"]))
		if name == "" {
			continue
		}
		columnType := strings.TrimSpace(ddlText(row["data_type"]))
		def := strings.TrimSpace(ddlText(row["column_default"]))
		nullable := strings.EqualFold(strings.TrimSpace(ddlText(row["is_nullable"])), "YES")

		parts := []string{quoteKingbaseIdentifier(name), columnType}
		if def != "" {
			parts = append(parts, "DEFAULT "+def)
		}
		if !nullable {
			parts = append(parts, "NOT NULL")
		}
		lines = append(lines, "    "+strings.Join(parts, " "))

		if comment := strings.TrimSpace(ddlText(row["comment"])); comment != "" {
			comments = append(comments, fmt.Sprintf(
				"COMMENT ON COLUMN %s.%s IS %s;",
				qualified, quoteKingbaseIdentifier(name), quoteKingbaseLiteral(comment),
			))
		}
	}
	return lines, comments
}

func loadKingbaseDdlConstraintsWithQueryer(queryer pgLikeMetadataQueryer, visiblePredicate, table string) ([]kingbaseDdlConstraint, error) {
	rows, _, err := queryer.Query(fmt.Sprintf(
		kingbaseDdlConstraintsQuery,
		visiblePredicate,
		escapePGLikeMetadataLiteral(table),
	))
	if err != nil {
		return nil, err
	}
	out := make([]kingbaseDdlConstraint, 0, len(rows))
	for _, row := range rows {
		out = append(out, kingbaseDdlConstraint{
			name:       strings.TrimSpace(ddlText(row["constraint_name"])),
			kind:       strings.TrimSpace(ddlText(row["constraint_type"])),
			definition: strings.TrimSpace(ddlText(row["definition"])),
		})
	}
	return out, nil
}

func loadKingbaseDdlIndexesWithQueryer(queryer pgLikeMetadataQueryer, visiblePredicate, table string) ([]string, error) {
	rows, _, err := queryer.Query(fmt.Sprintf(
		kingbaseDdlIndexesQuery,
		visiblePredicate,
		escapePGLikeMetadataLiteral(table),
	))
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(rows))
	for _, row := range rows {
		if definition := strings.TrimSpace(ddlText(row["definition"])); definition != "" {
			out = append(out, definition)
		}
	}
	return out, nil
}

func ddlText(value interface{}) string {
	if value == nil {
		return ""
	}
	return fmt.Sprintf("%v", value)
}

func quoteKingbaseIdentifier(name string) string {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return `""`
	}
	return `"` + strings.ReplaceAll(trimmed, `"`, `""`) + `"`
}

func quoteKingbaseLiteral(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "''") + "'"
}
