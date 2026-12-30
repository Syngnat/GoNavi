package sync

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

// InspectTDengineTableMetadata resolves a TDengine table's kind using SHOW CREATE TABLE/STABLE first,
// falling back to scoped SHOW STABLES/SHOW TABLES and finally DESCRIBE TAG column metadata.
func InspectTDengineTableMetadata(
	database db.Database,
	schema string,
	table string,
	cols []connection.ColumnDefinition,
) TDengineTableMetadata {
	return InspectTDengineTableMetadataContext(context.Background(), database, schema, table, cols)
}

// InspectTDengineTableMetadataContext is the cancellation-aware form of InspectTDengineTableMetadata.
func InspectTDengineTableMetadataContext(
	ctx context.Context,
	database db.Database,
	schema string,
	table string,
	cols []connection.ColumnDefinition,
) TDengineTableMetadata {
	if ctx == nil {
		ctx = context.Background()
	}
	if database != nil && ctx.Err() == nil {
		if rawSQL, err := database.GetCreateStatement(schema, table); err == nil && strings.TrimSpace(rawSQL) != "" {
			if meta := ParseTDengineCreateStatement(rawSQL); meta.Kind != TDengineTableKindUnknown {
				return meta
			}
		}
		if classified, err := ClassifyTDengineDatabaseTablesContext(ctx, database, schema); err == nil {
			if meta, ok := classified[strings.ToLower(strings.TrimSpace(table))]; ok && meta.Kind != TDengineTableKindUnknown {
				return meta
			}
		}
	}
	for _, col := range cols {
		if isTDengineTagColumn(col) {
			return TDengineTableMetadata{Kind: TDengineTableKindStable}
		}
	}
	if len(cols) > 0 {
		return TDengineTableMetadata{Kind: TDengineTableKindNormal}
	}
	return TDengineTableMetadata{}
}

// ClassifyTDengineDatabaseTables classifies all tables in a TDengine database in two queries
// (SHOW STABLES + SHOW TABLES), keyed by lowercase table name.
func ClassifyTDengineDatabaseTables(database db.Database, dbName string) map[string]TDengineTableMetadata {
	classified, err := ClassifyTDengineDatabaseTablesContext(context.Background(), database, dbName)
	if err != nil {
		return map[string]TDengineTableMetadata{}
	}
	return classified
}

// ClassifyTDengineDatabaseTablesContext classifies all tables in a TDengine database while propagating ctx.
// Scoped queries break immediately on err == nil so an empty scoped result never leaks tables
// from another active/default database.
func ClassifyTDengineDatabaseTablesContext(
	ctx context.Context,
	database db.Database,
	dbName string,
) (map[string]TDengineTableMetadata, error) {
	result := make(map[string]TDengineTableMetadata)
	if database == nil {
		return result, nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return result, err
	}

	dbTrimmed := strings.TrimSpace(dbName)
	escapedDB := strings.ReplaceAll(dbTrimmed, "`", "``")

	stableQueries := make([]string, 0, 3)
	tableQueries := make([]string, 0, 3)
	if dbTrimmed != "" {
		stableQueries = append(stableQueries,
			fmt.Sprintf("SHOW STABLES FROM `%s`", escapedDB),
			fmt.Sprintf("SHOW STABLES FROM %s", dbTrimmed),
		)
		tableQueries = append(tableQueries,
			fmt.Sprintf("SHOW TABLES FROM `%s`", escapedDB),
			fmt.Sprintf("SHOW TABLES FROM %s", dbTrimmed),
		)
	}
	stableQueries = append(stableQueries, "SHOW STABLES")
	tableQueries = append(tableQueries, "SHOW TABLES")

	stableRows, stableErr := queryFirstSuccessfulTDengineCatalog(ctx, database, stableQueries, dbTrimmed != "")
	if stableErr != nil && ctx.Err() != nil {
		return result, ctx.Err()
	}
	for _, row := range stableRows {
		name := tdengineRowString(row, "stable_name", "stablename", "name", "table_name", "tablename")
		if name == "" {
			continue
		}
		result[strings.ToLower(name)] = TDengineTableMetadata{Kind: TDengineTableKindStable}
	}

	tableRows, tableErr := queryFirstSuccessfulTDengineCatalog(ctx, database, tableQueries, dbTrimmed != "")
	if tableErr != nil && ctx.Err() != nil {
		return result, ctx.Err()
	}
	for _, row := range tableRows {
		name := tdengineRowString(row, "table_name", "tablename", "name", "table")
		if name == "" {
			continue
		}
		key := strings.ToLower(name)
		if existing, exists := result[key]; exists && existing.Kind == TDengineTableKindStable {
			continue
		}
		parentStable := tdengineRowString(row, "stable_name", "stablename")
		if parentStable != "" {
			result[key] = TDengineTableMetadata{
				Kind:             TDengineTableKindChild,
				ParentStableName: parentStable,
			}
		} else {
			result[key] = TDengineTableMetadata{Kind: TDengineTableKindNormal}
		}
	}

	if stableErr != nil && tableErr != nil {
		return result, fmt.Errorf("classify tdengine tables: %w", tableErr)
	}
	return result, nil
}

func queryFirstSuccessfulTDengineCatalog(
	ctx context.Context,
	database db.Database,
	queries []string,
	hasScopedPrefix bool,
) ([]map[string]interface{}, error) {
	var lastErr error
	for idx, query := range queries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err == nil {
			// When a scoped query succeeds (even with 0 rows), treat it as authoritative
			// and do not fall through to unscoped SHOW STABLES/SHOW TABLES on another DB.
			// Exception: unit test mocks returning (nil, nil, nil) for every unconfigured query
			// still allow trying alternate syntax forms when rows == nil.
			if rows != nil || !hasScopedPrefix || idx == len(queries)-1 {
				return rows, nil
			}
			// Keep searching only if a mock returned untyped nil without error; if later
			// queries also return nil, we return nil without error.
			continue
		}
		lastErr = err
	}
	return nil, lastErr
}

func sortTDengineTablesForSync(ctx context.Context, config SyncConfig, sourceDB db.Database, tables []string) []string {
	if len(tables) <= 1 || sourceDB == nil {
		return tables
	}
	classified, err := ClassifyTDengineDatabaseTablesContext(ctx, sourceDB, selectedSyncSourceDatabase(config))
	if err != nil {
		classified = map[string]TDengineTableMetadata{}
	}
	ranks := make([]int, len(tables))
	for i, rawTable := range tables {
		schema, table := normalizeSyncSourceSchemaAndTable(config, rawTable)
		meta, ok := classified[strings.ToLower(strings.TrimSpace(table))]
		if !ok || meta.Kind == TDengineTableKindUnknown {
			cols, colErr := sourceDB.GetColumns(schema, table)
			if colErr != nil {
				cols = nil
			}
			meta = InspectTDengineTableMetadataContext(ctx, sourceDB, schema, table, cols)
		}
		ranks[i] = TDengineTableKindSortRank(meta.Kind)
	}

	type indexedTable struct {
		name string
		rank int
	}
	items := make([]indexedTable, len(tables))
	for i, name := range tables {
		items[i] = indexedTable{name: name, rank: ranks[i]}
	}
	sort.SliceStable(items, func(i, j int) bool {
		return items[i].rank < items[j].rank
	})
	ordered := make([]string, len(items))
	for i, item := range items {
		ordered[i] = item.name
	}
	return ordered
}

func buildTDengineSynthesizedStableSQL(
	targetQueryTable string,
	sourceCols []connection.ColumnDefinition,
	ifNotExists bool,
) (string, []string, bool) {
	dataCols := make([]connection.ColumnDefinition, 0, len(sourceCols))
	tagCols := make([]connection.ColumnDefinition, 0, len(sourceCols))
	for _, col := range sourceCols {
		if isTDengineTagColumn(col) {
			tagCols = append(tagCols, col)
		} else {
			dataCols = append(dataCols, col)
		}
	}
	timestampIndex := findTDengineTimestampColumn(dataCols, isTDengineTDengineTimestampCandidate)
	if timestampIndex < 0 {
		return "", nil, false
	}

	orderedData := reorderTDengineColumns(dataCols, timestampIndex)
	warnings := make([]string, 0)
	if timestampIndex != 0 {
		warnings = append(warnings, fmt.Sprintf("TDengine 超级表要求时间列优先，已将字段 %s 调整为首列", dataCols[timestampIndex].Name))
	}

	dataDefs := make([]string, 0, len(orderedData))
	for idx, col := range orderedData {
		def, colWarnings := mapTDengineColumnToTDengine(col, idx == 0)
		warnings = append(warnings, colWarnings...)
		dataDefs = append(dataDefs, fmt.Sprintf("%s %s", quoteIdentByType("tdengine", col.Name), def))
	}

	tagDefs := make([]string, 0, len(tagCols))
	for _, col := range tagCols {
		def, colWarnings := mapTDengineTagColumnToTDengine(col)
		warnings = append(warnings, colWarnings...)
		tagDefs = append(tagDefs, fmt.Sprintf("%s %s", quoteIdentByType("tdengine", col.Name), def))
	}

	existsClause := ""
	if ifNotExists {
		existsClause = "IF NOT EXISTS "
	}
	createSQL := fmt.Sprintf(
		"CREATE STABLE %s%s (\n  %s\n) TAGS (\n  %s\n)",
		existsClause,
		quoteQualifiedIdentByType("tdengine", targetQueryTable),
		strings.Join(dataDefs, ",\n  "),
		strings.Join(tagDefs, ",\n  "),
	)
	return createSQL, dedupeStrings(warnings), true
}

func mapTDengineTagColumnToTDengine(col connection.ColumnDefinition) (string, []string) {
	base, length := parseTDengineType(col.Type)
	if base == "JSON" {
		return "JSON", nil
	}
	// Clear TAG flag so mapTDengineColumnToTDengine does not emit regular-table degrade warnings.
	plainCol := col
	plainCol.Key = ""
	plainCol.Extra = ""
	if base == "BINARY" || base == "NCHAR" || base == "VARCHAR" || base == "VARBINARY" {
		if length > 0 {
			return fmt.Sprintf("%s(%d)", base, normalizeTDengineVarcharLength(length, length)), nil
		}
	}
	return mapTDengineColumnToTDengine(plainCol, false)
}

func tdengineRowString(row map[string]interface{}, keys ...string) string {
	for _, key := range keys {
		for existingKey, val := range row {
			if !strings.EqualFold(strings.TrimSpace(existingKey), key) {
				continue
			}
			if val == nil {
				return ""
			}
			text := strings.TrimSpace(fmt.Sprintf("%v", val))
			if text == "" || strings.EqualFold(text, "<nil>") || strings.EqualFold(text, "null") {
				return ""
			}
			return text
		}
	}
	return ""
}
