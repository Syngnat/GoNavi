package db

import (
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
)

var (
	_ DatabaseForeignKeyProvider = (*PostgresDB)(nil)
	_ TableColumnsBatcher        = (*PostgresDB)(nil)
)

// GetDatabaseForeignKeys 一次查询当前 PostgreSQL 数据库所有用户 schema 的外键定义。
func (p *PostgresDB) GetDatabaseForeignKeys(_ string) (map[string][]connection.ForeignKeyDefinition, error) {
	return queryPGLikeDatabaseForeignKeys(p.Query)
}

// GetColumnsBatch 一次查询 PostgreSQL 当前库下指定表的列定义与主键标记。
func (p *PostgresDB) GetColumnsBatch(dbName string, tableNames []string) (map[string][]connection.ColumnDefinition, error) {
	return queryPGLikeColumnsBatch(p.Query, dbName, tableNames)
}

func buildPGLikeDatabaseForeignKeysQuery() string {
	return `
		SELECT
			source_ns.nspname AS table_schema,
			source_table.relname AS table_name,
			con.conname AS constraint_name,
			source_column.attname AS column_name,
			target_ns.nspname AS foreign_table_schema,
			target_table.relname AS foreign_table_name,
			target_column.attname AS foreign_column_name
		FROM pg_catalog.pg_constraint AS con
		JOIN pg_catalog.pg_class AS source_table
		  ON source_table.oid = con.conrelid
		JOIN pg_catalog.pg_namespace AS source_ns
		  ON source_ns.oid = source_table.relnamespace
		JOIN pg_catalog.pg_class AS target_table
		  ON target_table.oid = con.confrelid
		JOIN pg_catalog.pg_namespace AS target_ns
		  ON target_ns.oid = target_table.relnamespace
		JOIN LATERAL pg_catalog.generate_subscripts(con.conkey, 1) AS key_position(position)
		  ON TRUE
		JOIN pg_catalog.pg_attribute AS source_column
		  ON source_column.attrelid = source_table.oid
		  AND source_column.attnum = con.conkey[key_position.position]
		JOIN pg_catalog.pg_attribute AS target_column
		  ON target_column.attrelid = target_table.oid
		  AND target_column.attnum = con.confkey[key_position.position]
		WHERE con.contype = 'f'
		  AND source_ns.nspname NOT IN ('pg_catalog', 'information_schema')
		  AND source_ns.nspname NOT LIKE 'pg|_%' ESCAPE '|'
		ORDER BY source_ns.nspname, source_table.relname, con.conname, key_position.position`
}

func parsePGLikeDatabaseForeignKeys(
	data []map[string]interface{},
) map[string][]connection.ForeignKeyDefinition {
	foreignKeysByTable := make(map[string][]connection.ForeignKeyDefinition)
	for _, row := range data {
		sourceSchema := mysqlBatchText(row, "table_schema")
		sourceTable := mysqlBatchText(row, "table_name")
		targetSchema := mysqlBatchText(row, "foreign_table_schema")
		targetTable := mysqlBatchText(row, "foreign_table_name")
		if sourceTable == "" || targetTable == "" {
			continue
		}

		sourceTableName := sourceTable
		if sourceSchema != "" {
			sourceTableName = sourceSchema + "." + sourceTable
		}
		targetTableName := targetTable
		if targetSchema != "" {
			targetTableName = targetSchema + "." + targetTable
		}
		constraintName := mysqlBatchText(row, "constraint_name")
		foreignKeysByTable[sourceTableName] = append(
			foreignKeysByTable[sourceTableName],
			connection.ForeignKeyDefinition{
				Name:           constraintName,
				ColumnName:     mysqlBatchText(row, "column_name"),
				RefTableName:   targetTableName,
				RefColumnName:  mysqlBatchText(row, "foreign_column_name"),
				ConstraintName: constraintName,
			},
		)
	}
	return foreignKeysByTable
}

func queryPGLikeDatabaseForeignKeys(
	queryFn mysqlFamilyQueryFunc,
) (map[string][]connection.ForeignKeyDefinition, error) {
	data, _, err := queryFn(buildPGLikeDatabaseForeignKeysQuery())
	if err != nil {
		return nil, err
	}
	return parsePGLikeDatabaseForeignKeys(data), nil
}

func buildPGLikeColumnsBatchQuery() string {
	return `
		SELECT
			ns.nspname AS table_schema,
			cls.relname AS table_name,
			att.attname AS column_name,
			pg_catalog.format_type(att.atttypid, att.atttypmod) AS column_type,
			CASE WHEN att.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
			pg_catalog.pg_get_expr(def.adbin, def.adrelid) AS column_default,
			CASE WHEN pk.conrelid IS NOT NULL THEN 'PRI' ELSE '' END AS column_key,
			COALESCE(dsc.description, '') AS column_comment
		FROM pg_catalog.pg_attribute AS att
		JOIN pg_catalog.pg_class AS cls
		  ON cls.oid = att.attrelid
		JOIN pg_catalog.pg_namespace AS ns
		  ON ns.oid = cls.relnamespace
		LEFT JOIN pg_catalog.pg_attrdef AS def
		  ON def.adrelid = att.attrelid
		  AND def.adnum = att.attnum
		LEFT JOIN pg_catalog.pg_constraint AS pk
		  ON pk.conrelid = cls.oid
		  AND pk.contype = 'p'
		  AND att.attnum = ANY(pk.conkey)
		LEFT JOIN pg_catalog.pg_description AS dsc
		  ON dsc.objoid = cls.oid
		  AND dsc.classoid = 'pg_catalog.pg_class'::regclass
		  AND dsc.objsubid = att.attnum
		WHERE att.attnum > 0
		  AND NOT att.attisdropped
		  AND cls.relkind IN ('r', 'p', 'f', 'v', 'm')
		  AND ns.nspname NOT IN ('pg_catalog', 'information_schema')
		  AND ns.nspname NOT LIKE 'pg|_%' ESCAPE '|'
		ORDER BY ns.nspname, cls.relname, att.attnum`
}

func queryPGLikeColumnsBatch(
	queryFn mysqlFamilyQueryFunc,
	dbName string,
	tableNames []string,
) (map[string][]connection.ColumnDefinition, error) {
	rows, _, err := queryFn(buildPGLikeColumnsBatchQuery())
	if err != nil {
		return nil, err
	}
	wantedExact, wantedShort := buildPGLikeWantedTableIndex(dbName, tableNames)
	result := make(map[string][]connection.ColumnDefinition, len(tableNames))
	for _, row := range rows {
		schema := mysqlBatchText(row, "table_schema")
		table := mysqlBatchText(row, "table_name")
		if table == "" {
			continue
		}
		targetName, ok := resolvePGLikeBatchTargetTableName(schema, table, wantedExact, wantedShort, len(tableNames) == 0)
		if !ok {
			continue
		}
		col := connection.ColumnDefinition{
			Name:     mysqlBatchText(row, "column_name"),
			Type:     mysqlBatchText(row, "column_type"),
			Nullable: mysqlBatchText(row, "is_nullable"),
			Key:      mysqlBatchText(row, "column_key"),
			Comment:  mysqlBatchText(row, "column_comment"),
		}
		if rawDefault, exists := row["column_default"]; exists && rawDefault != nil {
			defaultText := fmt.Sprintf("%v", rawDefault)
			col.Default = &defaultText
			col.HasDefault = true
		}
		result[targetName] = append(result[targetName], col)
	}
	return result, nil
}

func buildPGLikeWantedTableIndex(dbName string, tableNames []string) (map[string]string, map[string][]string) {
	exact := make(map[string]string, len(tableNames))
	short := make(map[string][]string, len(tableNames))
	for _, raw := range tableNames {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		schema, table := normalizePGLikeMetadataTable(dbName, trimmed)
		if table == "" {
			continue
		}
		if schema != "" {
			exact[strings.ToLower(schema+"."+table)] = trimmed
		}
		exact[strings.ToLower(trimmed)] = trimmed
		shortKey := strings.ToLower(table)
		short[shortKey] = append(short[shortKey], trimmed)
	}
	return exact, short
}

func resolvePGLikeBatchTargetTableName(
	schema string,
	table string,
	wantedExact map[string]string,
	wantedShort map[string][]string,
	acceptAll bool,
) (string, bool) {
	qualified := table
	if schema != "" {
		qualified = schema + "." + table
	}
	if acceptAll {
		return qualified, true
	}
	if name, ok := wantedExact[strings.ToLower(qualified)]; ok {
		return name, true
	}
	if candidates := wantedShort[strings.ToLower(table)]; len(candidates) == 1 {
		return candidates[0], true
	}
	return "", false
}
