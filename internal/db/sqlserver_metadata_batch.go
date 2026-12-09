//go:build gonavi_full_drivers || gonavi_sqlserver_driver

package db

import (
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
)

var (
	_ DatabaseForeignKeyProvider = (*SqlServerDB)(nil)
	_ TableColumnsBatcher        = (*SqlServerDB)(nil)
)

// GetDatabaseForeignKeys 一次查询当前 SQL Server 数据库的全部外键关系。
func (s *SqlServerDB) GetDatabaseForeignKeys(_ string) (map[string][]connection.ForeignKeyDefinition, error) {
	query := `
SELECT
    s.name AS table_schema,
    t.name AS table_name,
    fk.name AS constraint_name,
    c.name AS column_name,
    rs.name AS foreign_schema,
    rt.name AS foreign_table,
    rc.name AS foreign_column
FROM sys.foreign_keys fk
JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
JOIN sys.columns c ON fkc.parent_object_id = c.object_id AND fkc.parent_column_id = c.column_id
JOIN sys.tables t ON fk.parent_object_id = t.object_id
JOIN sys.schemas s ON t.schema_id = s.schema_id
JOIN sys.tables rt ON fk.referenced_object_id = rt.object_id
JOIN sys.schemas rs ON rt.schema_id = rs.schema_id
JOIN sys.columns rc ON fkc.referenced_object_id = rc.object_id AND fkc.referenced_column_id = rc.column_id
ORDER BY s.name, t.name, fk.name, fkc.constraint_column_id`

	rows, _, err := s.Query(query)
	if err != nil {
		return nil, err
	}

	result := make(map[string][]connection.ForeignKeyDefinition)
	for _, row := range rows {
		sourceSchema := mysqlBatchText(row, "table_schema")
		sourceTable := mysqlBatchText(row, "table_name")
		refSchema := mysqlBatchText(row, "foreign_schema")
		refTable := mysqlBatchText(row, "foreign_table")
		columnName := mysqlBatchText(row, "column_name")
		if sourceTable == "" || refTable == "" || columnName == "" {
			continue
		}
		sourceName := formatSQLServerTableMetadataName(sourceSchema, sourceTable)
		refName := formatSQLServerTableMetadataName(refSchema, refTable)
		constraintName := mysqlBatchText(row, "constraint_name")
		result[sourceName] = append(result[sourceName], connection.ForeignKeyDefinition{
			Name:           constraintName,
			ColumnName:     columnName,
			RefTableName:   refName,
			RefColumnName:  mysqlBatchText(row, "foreign_column"),
			ConstraintName: constraintName,
		})
	}
	return result, nil
}

// GetColumnsBatch 一次查询当前 SQL Server 数据库中指定表的列定义与主键标记。
func (s *SqlServerDB) GetColumnsBatch(_ string, tableNames []string) (map[string][]connection.ColumnDefinition, error) {
	query := `
SELECT
    s.name AS table_schema,
    t.name AS table_name,
    c.name AS column_name,
    ty.name AS data_type,
    c.max_length,
    c.precision,
    c.scale,
    CASE WHEN c.is_nullable = 1 THEN 'YES' ELSE 'NO' END AS is_nullable,
    CASE WHEN pk.column_id IS NOT NULL THEN 'PRI' ELSE '' END AS column_key,
    CAST(ep.value AS NVARCHAR(4000)) AS column_comment
FROM sys.columns c
JOIN sys.tables t ON c.object_id = t.object_id
JOIN sys.schemas s ON t.schema_id = s.schema_id
JOIN sys.types ty ON c.user_type_id = ty.user_type_id
LEFT JOIN (
    SELECT ic.object_id, ic.column_id
    FROM sys.indexes i
    JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
    WHERE i.is_primary_key = 1
) pk ON pk.object_id = c.object_id AND pk.column_id = c.column_id
LEFT JOIN sys.extended_properties ep
    ON ep.class = 1 AND ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.name = 'MS_Description'
ORDER BY s.name, t.name, c.column_id`

	rows, _, err := s.Query(query)
	if err != nil {
		return nil, err
	}
	wantedExact, wantedShort := buildSQLServerWantedTableIndex(tableNames)
	result := make(map[string][]connection.ColumnDefinition, len(tableNames))
	for _, row := range rows {
		schema := mysqlBatchText(row, "table_schema")
		table := mysqlBatchText(row, "table_name")
		if table == "" {
			continue
		}
		targetName, ok := resolveSQLServerBatchTargetName(schema, table, wantedExact, wantedShort, len(tableNames) == 0)
		if !ok {
			continue
		}
		result[targetName] = append(result[targetName], connection.ColumnDefinition{
			Name:     mysqlBatchText(row, "column_name"),
			Type:     formatSQLServerBatchColumnType(row),
			Nullable: mysqlBatchText(row, "is_nullable"),
			Key:      mysqlBatchText(row, "column_key"),
			Comment:  mysqlBatchText(row, "column_comment"),
		})
	}
	return result, nil
}

func formatSQLServerBatchColumnType(row map[string]interface{}) string {
	dataType := mysqlBatchText(row, "data_type")
	lower := strings.ToLower(dataType)
	maxLen := mysqlBatchInt(row, "max_length")
	precision := mysqlBatchInt(row, "precision")
	scale := mysqlBatchInt(row, "scale")
	switch lower {
	case "nvarchar", "nchar":
		if maxLen < 0 {
			return dataType + "(max)"
		}
		if maxLen > 0 {
			return fmt.Sprintf("%s(%d)", dataType, maxLen/2)
		}
	case "varchar", "char", "varbinary", "binary":
		if maxLen < 0 {
			return dataType + "(max)"
		}
		if maxLen > 0 {
			return fmt.Sprintf("%s(%d)", dataType, maxLen)
		}
	case "decimal", "numeric":
		if precision > 0 {
			return fmt.Sprintf("%s(%d,%d)", dataType, precision, scale)
		}
	}
	return dataType
}

func buildSQLServerWantedTableIndex(tableNames []string) (map[string]string, map[string][]string) {
	exact := make(map[string]string, len(tableNames))
	short := make(map[string][]string, len(tableNames))
	for _, raw := range tableNames {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		schema, table := splitSQLServerTableName(trimmed)
		if table == "" {
			continue
		}
		exact[strings.ToLower(formatSQLServerTableMetadataName(schema, table))] = trimmed
		exact[strings.ToLower(trimmed)] = trimmed
		shortKey := strings.ToLower(table)
		short[shortKey] = append(short[shortKey], trimmed)
	}
	return exact, short
}

func resolveSQLServerBatchTargetName(
	schema string,
	table string,
	wantedExact map[string]string,
	wantedShort map[string][]string,
	acceptAll bool,
) (string, bool) {
	formatted := formatSQLServerTableMetadataName(schema, table)
	if acceptAll {
		return formatted, true
	}
	if name, ok := wantedExact[strings.ToLower(formatted)]; ok {
		return name, true
	}
	if candidates := wantedShort[strings.ToLower(table)]; len(candidates) == 1 {
		return candidates[0], true
	}
	return "", false
}
