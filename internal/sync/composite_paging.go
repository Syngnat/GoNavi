package sync

import (
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
)

func buildPagedSourceTableQueryForOrderCols(
	dbType string,
	queryTable string,
	cols []connection.ColumnDefinition,
	orderCols []string,
	limit int,
	offset int,
) string {
	selectList := buildSourceColumnSelectList(dbType, cols)
	if strings.TrimSpace(selectList) == "" {
		return ""
	}
	pageSelectList := selectList
	if normalizeMigrationDBType(dbType) == "sqlserver" {
		pageSelectList = buildSQLServerPageSelectList(cols)
	}
	baseSQL := fmt.Sprintf("SELECT %s FROM %s", selectList, quoteQualifiedIdentByType(dbType, queryTable))
	orderBy := buildSyncOrderByClause(dbType, orderCols)
	return buildPaginatedSelectSQLForSync(dbType, baseSQL, pageSelectList, orderBy, limit, offset)
}

func buildKeysetPagedTableQueryForCols(
	dbType string,
	queryTable string,
	cols []connection.ColumnDefinition,
	orderCols []string,
	lastValues []interface{},
	hasLastValues bool,
	limit int,
) string {
	orderCols = uniqueTrimmedColumnNames(orderCols)
	if len(orderCols) == 0 {
		return ""
	}
	selectList := buildColumnSelectListForSync(dbType, cols)
	if strings.TrimSpace(selectList) == "" {
		selectList = "*"
	}
	safeLimit := limit
	if safeLimit <= 0 {
		safeLimit = defaultSyncReadPageSize
	}
	where := ""
	if hasLastValues {
		if len(lastValues) != len(orderCols) {
			return ""
		}
		where = buildCompositeKeysetWhereClause(dbType, orderCols, lastValues)
		if where == "" {
			return ""
		}
	}
	orderBy := buildSyncOrderByClause(dbType, orderCols)
	if normalizeMigrationDBType(dbType) == "sqlserver" {
		return fmt.Sprintf("SELECT TOP (%d) %s FROM %s%s%s",
			safeLimit,
			selectList,
			quoteQualifiedIdentByType(dbType, queryTable),
			where,
			orderBy,
		)
	}
	return fmt.Sprintf("SELECT %s FROM %s%s%s LIMIT %d",
		selectList,
		quoteQualifiedIdentByType(dbType, queryTable),
		where,
		orderBy,
		safeLimit,
	)
}

func buildCompositeKeysetWhereClause(dbType string, orderCols []string, lastValues []interface{}) string {
	clauses := make([]string, 0, len(orderCols))
	for i := range orderCols {
		andParts := make([]string, 0, i+1)
		for j := 0; j < i; j++ {
			literal, ok := formatSyncSQLLiteral(dbType, lastValues[j])
			if !ok {
				return ""
			}
			andParts = append(andParts, fmt.Sprintf("%s = %s", quoteIdentByType(dbType, orderCols[j]), literal))
		}
		literal, ok := formatSyncSQLLiteral(dbType, lastValues[i])
		if !ok {
			return ""
		}
		andParts = append(andParts, fmt.Sprintf("%s > %s", quoteIdentByType(dbType, orderCols[i]), literal))
		clauses = append(clauses, "("+strings.Join(andParts, " AND ")+")")
	}
	if len(clauses) == 0 {
		return ""
	}
	return " WHERE " + strings.Join(clauses, " OR ")
}

func buildSyncOrderByClause(dbType string, orderCols []string) string {
	orderCols = uniqueTrimmedColumnNames(orderCols)
	if len(orderCols) == 0 {
		return ""
	}
	parts := make([]string, 0, len(orderCols))
	for _, col := range orderCols {
		parts = append(parts, quoteIdentByType(dbType, col)+" ASC")
	}
	return " ORDER BY " + strings.Join(parts, ", ")
}

func uniqueTrimmedColumnNames(cols []string) []string {
	if len(cols) == 0 {
		return nil
	}
	out := make([]string, 0, len(cols))
	seen := make(map[string]struct{}, len(cols))
	for _, col := range cols {
		name := strings.TrimSpace(col)
		if name == "" {
			continue
		}
		key := strings.ToLower(name)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, name)
	}
	return out
}

func lastValidPKValues(rows []map[string]interface{}, pkCols []string) ([]interface{}, bool) {
	if len(pkCols) == 0 {
		return nil, false
	}
	for i := len(rows) - 1; i >= 0; i-- {
		values := make([]interface{}, len(pkCols))
		valid := true
		for j, col := range pkCols {
			value := rows[i][col]
			if _, ok := pkValueKey(value); !ok {
				valid = false
				break
			}
			values[j] = value
		}
		if valid {
			return values, true
		}
	}
	return nil, false
}
