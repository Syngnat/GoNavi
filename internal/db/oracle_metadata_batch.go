package db

import (
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
)

var _ DatabaseForeignKeyProvider = (*OracleDB)(nil)

// GetDatabaseForeignKeys 一次查询 Oracle 指定 schema（或当前用户）下全部外键定义。
func (o *OracleDB) GetDatabaseForeignKeys(dbName string) (map[string][]connection.ForeignKeyDefinition, error) {
	owner := strings.TrimSpace(dbName)
	data, _, err := o.Query(buildOracleDatabaseForeignKeysQuery(owner))
	if err != nil {
		return nil, err
	}
	return parseOracleDatabaseForeignKeys(data), nil
}

func buildOracleDatabaseForeignKeysQuery(owner string) string {
	trimmed := strings.TrimSpace(owner)
	if trimmed == "" {
		return `SELECT a.table_name, a.constraint_name, a.column_name, c_pk.table_name r_table_name, b.column_name r_column_name
		FROM user_cons_columns a
		JOIN user_constraints c ON a.constraint_name = c.constraint_name
		JOIN user_constraints c_pk ON c.r_constraint_name = c_pk.constraint_name
		JOIN user_cons_columns b ON c_pk.constraint_name = b.constraint_name AND a.position = b.position
		WHERE c.constraint_type = 'R'
		ORDER BY a.table_name, a.constraint_name, a.position`
	}
	escapedOwner := escapeOracleMetadataLiteralExact(strings.ToUpper(trimmed))
	return fmt.Sprintf(`SELECT a.table_name, a.constraint_name, a.column_name, c_pk.table_name r_table_name, b.column_name r_column_name
		FROM all_cons_columns a
		JOIN all_constraints c ON a.owner = c.owner AND a.constraint_name = c.constraint_name
		JOIN all_constraints c_pk ON c.r_owner = c_pk.owner AND c.r_constraint_name = c_pk.constraint_name
		JOIN all_cons_columns b ON c_pk.owner = b.owner AND c_pk.constraint_name = b.constraint_name AND a.position = b.position
		WHERE c.constraint_type = 'R' AND c.owner = '%s'
		ORDER BY a.table_name, a.constraint_name, a.position`, escapedOwner)
}

func parseOracleDatabaseForeignKeys(data []map[string]interface{}) map[string][]connection.ForeignKeyDefinition {
	result := make(map[string][]connection.ForeignKeyDefinition)
	for _, row := range data {
		tableName := readCaseInsensitiveMetadataText(row, "TABLE_NAME")
		refTable := readCaseInsensitiveMetadataText(row, "R_TABLE_NAME")
		columnName := readCaseInsensitiveMetadataText(row, "COLUMN_NAME")
		if tableName == "" || refTable == "" || columnName == "" {
			continue
		}
		constraintName := readCaseInsensitiveMetadataText(row, "CONSTRAINT_NAME")
		result[tableName] = append(result[tableName], connection.ForeignKeyDefinition{
			Name:           constraintName,
			ColumnName:     columnName,
			RefTableName:   refTable,
			RefColumnName:  readCaseInsensitiveMetadataText(row, "R_COLUMN_NAME"),
			ConstraintName: constraintName,
		})
	}
	return result
}

func readCaseInsensitiveMetadataText(row map[string]interface{}, key string) string {
	value := metadataRowValue(row, key)
	if value == nil {
		return ""
	}
	return strings.TrimSpace(fmt.Sprint(value))
}
