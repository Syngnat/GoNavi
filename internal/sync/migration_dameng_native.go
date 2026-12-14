package sync

import (
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

// isDamengToDamengPair reports whether both sync endpoints are Dameng.
// Same-engine Dameng sync preserves native DM8 column types, lengths, identity,
// defaults, comments, and schema-qualified indexes instead of round-tripping
// through MySQL intermediate types.
func isDamengToDamengPair(sourceType, targetType string) bool {
	return normalizeMigrationDBType(sourceType) == "dameng" && normalizeMigrationDBType(targetType) == "dameng"
}

func sanitizeDamengNativeColumnType(raw string) string {
	tt := strings.TrimSpace(raw)
	if tt == "" || strings.ContainsAny(tt, "`;\n\r") {
		return "CLOB"
	}
	return tt
}

func isDamengIdentityColumn(col connection.ColumnDefinition) bool {
	extra := strings.ToLower(strings.TrimSpace(col.Extra))
	return strings.Contains(extra, "auto_increment") || strings.Contains(extra, "identity")
}

func buildDamengNativeColumnDefinition(col connection.ColumnDefinition, allowIdentity bool) string {
	typeText := sanitizeDamengNativeColumnType(col.Type)
	parts := []string{typeText}
	useIdentity := allowIdentity && isDamengIdentityColumn(col)
	if useIdentity {
		parts = append(parts, "IDENTITY(1,1)")
	}
	if !useIdentity && col.Default != nil {
		if defaultSQL := strings.TrimSpace(*col.Default); defaultSQL != "" && !strings.ContainsAny(defaultSQL, ";\n\r") {
			parts = append(parts, "DEFAULT "+defaultSQL)
		}
	}
	if strings.EqualFold(strings.TrimSpace(col.Nullable), "NO") {
		parts = append(parts, "NOT NULL")
	}
	return strings.Join(parts, " ")
}

func buildDamengToDamengCreateTablePlan(
	config SyncConfig,
	targetQueryTable string,
	sourceCols []connection.ColumnDefinition,
	sourceDB db.Database,
	sourceSchema, sourceTable string,
) (string, []string, []string, []string, []UnmigratedIndex, int, int, error) {
	if len(sourceCols) == 0 {
		return "", nil, nil, nil, nil, 0, 0, fmt.Errorf("源表 %s 无可用字段，无法生成达梦建表语句", sourceTable)
	}
	columnDefs := make([]string, 0, len(sourceCols)+1)
	pkCols := make([]string, 0, 2)
	finalColumnTypes := make(map[string]string, len(sourceCols))
	warnings := make([]string, 0)

	for _, col := range sourceCols {
		col, keyWarnings := applyKeyColumnTypeSafety("dameng", col)
		warnings = append(warnings, keyWarnings...)
		def := buildDamengNativeColumnDefinition(col, true)
		finalColumnTypes[strings.ToLower(strings.TrimSpace(col.Name))] = def
		columnDefs = append(columnDefs, fmt.Sprintf("%s %s", quoteIdentByType("dameng", col.Name), def))
		if strings.EqualFold(strings.TrimSpace(col.Key), "PRI") || strings.EqualFold(strings.TrimSpace(col.Key), "PK") {
			pkCols = append(pkCols, quoteIdentByType("dameng", col.Name))
		}
	}
	if len(pkCols) > 0 {
		columnDefs = append(columnDefs, fmt.Sprintf("PRIMARY KEY (%s)", strings.Join(pkCols, ", ")))
	}
	createSQL := fmt.Sprintf("CREATE TABLE %s (\n  %s\n)",
		quoteQualifiedIdentByType("dameng", targetQueryTable),
		strings.Join(columnDefs, ",\n  "),
	)

	commentSQL, commentWarnings := buildColumnCommentStatements("dameng", targetQueryTable, sourceCols)
	warnings = append(warnings, commentWarnings...)
	if !config.CreateIndexes {
		return createSQL, commentSQL, dedupeStrings(warnings), nil, nil, 0, 0, nil
	}
	indexes, err := sourceDB.GetIndexes(sourceSchema, sourceTable)
	if err != nil {
		warnings = append(warnings, fmt.Sprintf("读取源表索引失败，已跳过索引迁移：%v", err))
		return createSQL, commentSQL, dedupeStrings(warnings), nil, nil, 0, 0, nil
	}
	indexes = applyIndexNamePrefix(indexes, config.IndexNamePrefix)
	postSQL, unsupported, unmigrated, created, skipped := buildMySQLSourceIndexPlan(
		"dameng",
		targetQueryTable,
		stripPrimaryKeyImplicitIndexes(indexes, sourceCols),
		finalColumnTypes,
	)
	return createSQL, append(commentSQL, postSQL...), dedupeStrings(warnings), dedupeStrings(unsupported), unmigrated, created, skipped, nil
}

func buildDamengToDamengAddColumnSQL(targetQueryTable string, sourceCol connection.ColumnDefinition) (string, []string) {
	warnings := make([]string, 0)
	if isDamengIdentityColumn(sourceCol) {
		warnings = append(warnings, fmt.Sprintf("字段 %s 为自增列，补齐到已有目标表时不会自动补建 IDENTITY，新列需手工提供取值", sourceCol.Name))
	}
	colType := sanitizeDamengNativeColumnType(sourceCol.Type)
	parts := []string{colType}
	if sourceCol.Default != nil {
		if defaultSQL := strings.TrimSpace(*sourceCol.Default); defaultSQL != "" && !strings.ContainsAny(defaultSQL, ";\n\r") {
			parts = append(parts, "DEFAULT "+defaultSQL)
		}
	}
	parts = append(parts, "NULL")
	sqlText := fmt.Sprintf("ALTER TABLE %s ADD (%s %s)",
		quoteQualifiedIdentByType("dameng", targetQueryTable),
		quoteIdentByType("dameng", sourceCol.Name),
		strings.Join(parts, " "),
	)
	return sqlText, warnings
}
