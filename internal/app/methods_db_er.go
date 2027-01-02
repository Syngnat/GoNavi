package app

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/logger"
)

const erSnapshotFallbackConcurrency = 6

// DBGetDatabaseErSnapshot 一次拉取整库或指定多张表的 ER 图所需元数据（列、外键、唯一键）。
func (a *App) DBGetDatabaseErSnapshot(
	config connection.ConnectionConfig,
	dbName string,
	schemaName string,
	tableNames []string,
) connection.QueryResult {
	ctx := a.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	return a.DBGetDatabaseErSnapshotContext(ctx, config, dbName, schemaName, tableNames)
}

// DBGetDatabaseErSnapshotContext 支持调用方透传请求级 context 的整库 ER 快照查询。
func (a *App) DBGetDatabaseErSnapshotContext(
	ctx context.Context,
	config connection.ConnectionConfig,
	dbName string,
	schemaName string,
	tableNames []string,
) connection.QueryResult {
	if ctx == nil {
		ctx = context.Background()
	}
	trimmedDB := strings.TrimSpace(dbName)
	trimmedSchema := strings.TrimSpace(schemaName)
	runConfig := normalizeMetadataRunConfig(config, trimmedDB)

	dbInst, err := a.getMetadataDatabase(runConfig)
	if err != nil {
		logger.Error(err, "DBGetDatabaseErSnapshot 获取连接失败：%s 库=%s", formatConnSummary(runConfig), trimmedDB)
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	if ctx.Err() != nil {
		return connection.QueryResult{Success: false, Message: ctx.Err().Error()}
	}
	if ctx != a.ctx {
		db.BindMetadataContext(dbInst, ctx)
		defer db.ClearMetadataContext(dbInst)
	}

	targetTables, err := resolveErSnapshotTables(dbInst, trimmedDB, trimmedSchema, tableNames)
	if err != nil {
		logger.Error(err, "DBGetDatabaseErSnapshot 获取表列表失败：%s 库=%s", formatConnSummary(runConfig), trimmedDB)
		return connection.QueryResult{Success: false, Message: err.Error()}
	}

	snapshot := buildErDatabaseSnapshot(ctx, dbInst, config, trimmedDB, trimmedSchema, targetTables)
	return connection.QueryResult{
		Success:  true,
		Data:     snapshot,
		Partial:  snapshot.Partial,
		Warnings: snapshot.Warnings,
	}
}

func resolveErSnapshotTables(
	dbInst db.Database,
	dbName string,
	schemaName string,
	requested []string,
) ([]string, error) {
	if len(requested) > 0 {
		return dedupeErTableNames(requested), nil
	}
	allTables, err := dbInst.GetTables(dbName)
	if err != nil {
		return nil, err
	}
	allTables = dedupeErTableNames(allTables)
	if schemaName == "" || !hasQualifiedErTableName(allTables) {
		return allTables, nil
	}
	filtered := make([]string, 0, len(allTables))
	for _, tableName := range allTables {
		if erTableMatchesSchema(tableName, schemaName) {
			filtered = append(filtered, tableName)
		}
	}
	return filtered, nil
}

func hasQualifiedErTableName(tables []string) bool {
	for _, tableName := range tables {
		if dot := strings.IndexByte(strings.TrimSpace(tableName), '.'); dot > 0 {
			return true
		}
	}
	return false
}

func dedupeErTableNames(names []string) []string {
	seen := make(map[string]struct{}, len(names))
	result := make([]string, 0, len(names))
	for _, raw := range names {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, trimmed)
	}
	return result
}

func erTableMatchesSchema(tableName string, schemaName string) bool {
	trimmedSchema := strings.TrimSpace(schemaName)
	if trimmedSchema == "" {
		return true
	}
	trimmedTable := strings.TrimSpace(tableName)
	dot := strings.IndexByte(trimmedTable, '.')
	if dot <= 0 {
		return false
	}
	tableSchema := strings.Trim(trimmedTable[:dot], "`\"[] ")
	return strings.EqualFold(tableSchema, trimmedSchema)
}

func buildErDatabaseSnapshot(
	ctx context.Context,
	dbInst db.Database,
	config connection.ConnectionConfig,
	dbName string,
	schemaName string,
	tables []string,
) connection.ErDiagramDatabaseSnapshot {
	snapshot := connection.ErDiagramDatabaseSnapshot{
		Database:        dbName,
		Schema:          schemaName,
		Tables:          make([]connection.ErDiagramTableSnapshot, 0, len(tables)),
		TotalTableCount: len(tables),
	}
	if len(tables) == 0 {
		return snapshot
	}

	var warnings []string
	var warnMu sync.Mutex
	addWarning := func(msg string) {
		trimmed := strings.TrimSpace(msg)
		if trimmed == "" {
			return
		}
		warnMu.Lock()
		warnings = append(warnings, trimmed)
		warnMu.Unlock()
	}

	columnsByTable := loadErColumns(ctx, dbInst, config, dbName, tables, addWarning)
	foreignKeysByTable := loadErForeignKeys(ctx, dbInst, config, dbName, tables, addWarning)
	uniqueKeysByTable := loadErUniqueKeyGroups(ctx, dbInst, config, dbName, tables, columnsByTable, addWarning)

	for _, tableName := range tables {
		key := normalizeErLookupKey(tableName)
		cols := columnsByTable[key]
		if cols == nil {
			cols = []connection.ColumnDefinition{}
		}
		fks := foreignKeysByTable[key]
		if fks == nil {
			fks = []connection.ForeignKeyDefinition{}
		}
		item := connection.ErDiagramTableSnapshot{
			TableName:       tableName,
			Columns:         cols,
			ForeignKeys:     fks,
			UniqueKeyGroups: uniqueKeysByTable[key],
		}
		snapshot.Tables = append(snapshot.Tables, item)
	}

	if len(warnings) > 0 {
		snapshot.Partial = true
		snapshot.Warnings = warnings
	}
	return snapshot
}

func loadErColumns(
	ctx context.Context,
	dbInst db.Database,
	config connection.ConnectionConfig,
	dbName string,
	tables []string,
	addWarning func(string),
) map[string][]connection.ColumnDefinition {
	result := make(map[string][]connection.ColumnDefinition, len(tables))
	missing := tables

	if batcher, ok := dbInst.(db.TableColumnsBatcher); ok {
		batched, err := batcher.GetColumnsBatch(dbName, tables)
		if err == nil && batched != nil {
			missing = make([]string, 0)
			lookup := newErMapLookup(batched)
			for _, tableName := range tables {
				cols, found := lookup.get(tableName)
				if found {
					result[normalizeErLookupKey(tableName)] = cols
				} else {
					missing = append(missing, tableName)
				}
			}
		} else if err != nil {
			addWarning(fmt.Sprintf("batch columns fallback: %v", err))
		}
	}

	if len(missing) == 0 {
		return result
	}

	var mu sync.Mutex
	runErBoundedTasks(ctx, missing, erSnapshotFallbackConcurrency, func(tableName string) {
		schema, pureTable := normalizeMetadataSchemaAndTable(config, dbName, tableName)
		cols, err := dbInst.GetColumns(schema, pureTable)
		if err != nil {
			addWarning(fmt.Sprintf("columns(%s): %v", tableName, err))
			return
		}
		mu.Lock()
		result[normalizeErLookupKey(tableName)] = cols
		mu.Unlock()
	})
	return result
}

func loadErForeignKeys(
	ctx context.Context,
	dbInst db.Database,
	config connection.ConnectionConfig,
	dbName string,
	tables []string,
	addWarning func(string),
) map[string][]connection.ForeignKeyDefinition {
	result := make(map[string][]connection.ForeignKeyDefinition, len(tables))

	if provider, ok := dbInst.(db.DatabaseForeignKeyProvider); ok {
		batched, err := provider.GetDatabaseForeignKeys(dbName)
		if err == nil && batched != nil {
			mapped := make(map[string][]connection.ForeignKeyDefinition, len(tables))
			lookup := newErMapLookup(batched)
			for _, tableName := range tables {
				if fks, found := lookup.get(tableName); found {
					mapped[normalizeErLookupKey(tableName)] = fks
				}
			}
			return mapped
		}
		if err != nil {
			addWarning(fmt.Sprintf("batch foreign keys fallback: %v", err))
		}
	}

	var mu sync.Mutex
	runErBoundedTasks(ctx, tables, erSnapshotFallbackConcurrency, func(tableName string) {
		schema, pureTable := normalizeMetadataSchemaAndTable(config, dbName, tableName)
		fks, err := dbInst.GetForeignKeys(schema, pureTable)
		if err != nil {
			addWarning(fmt.Sprintf("foreignKeys(%s): %v", tableName, err))
			return
		}
		mu.Lock()
		result[normalizeErLookupKey(tableName)] = fks
		mu.Unlock()
	})
	return result
}

func loadErUniqueKeyGroups(
	ctx context.Context,
	dbInst db.Database,
	config connection.ConnectionConfig,
	dbName string,
	tables []string,
	columnsByTable map[string][]connection.ColumnDefinition,
	addWarning func(string),
) map[string][][]string {
	needIndexes := make([]string, 0)
	for _, tableName := range tables {
		if !erColumnsHavePrimaryKey(columnsByTable[normalizeErLookupKey(tableName)]) {
			needIndexes = append(needIndexes, tableName)
		}
	}
	if len(needIndexes) == 0 {
		return nil
	}

	result := make(map[string][][]string, len(needIndexes))
	if batcher, ok := dbInst.(db.TableIndexesBatcher); ok {
		batched, err := batcher.GetIndexesBatch(dbName, needIndexes)
		if err == nil && batched != nil {
			lookup := newErMapLookup(batched)
			for _, tableName := range needIndexes {
				if indexes, found := lookup.get(tableName); found {
					if groups := extractErUniqueKeyGroups(indexes); len(groups) > 0 {
						result[normalizeErLookupKey(tableName)] = groups
					}
				}
			}
			return result
		}
	}

	var mu sync.Mutex
	runErBoundedTasks(ctx, needIndexes, erSnapshotFallbackConcurrency, func(tableName string) {
		schema, pureTable := normalizeMetadataSchemaAndTable(config, dbName, tableName)
		indexes, err := dbInst.GetIndexes(schema, pureTable)
		if err != nil {
			addWarning(fmt.Sprintf("indexes(%s): %v", tableName, err))
			return
		}
		groups := extractErUniqueKeyGroups(indexes)
		if len(groups) == 0 {
			return
		}
		mu.Lock()
		result[normalizeErLookupKey(tableName)] = groups
		mu.Unlock()
	})
	return result
}

func erColumnsHavePrimaryKey(columns []connection.ColumnDefinition) bool {
	for _, col := range columns {
		if strings.EqualFold(strings.TrimSpace(col.Key), "PRI") {
			return true
		}
	}
	return false
}

func extractErUniqueKeyGroups(indexes []connection.IndexDefinition) [][]string {
	type indexedCol struct {
		seq  int
		name string
	}
	type uniqueBucket struct {
		disqualified bool
		cols         []indexedCol
	}
	byName := make(map[string]*uniqueBucket)
	for _, idx := range indexes {
		if idx.NonUnique != 0 {
			continue
		}
		indexName := strings.TrimSpace(idx.Name)
		colName := strings.TrimSpace(idx.ColumnName)
		if indexName == "" || colName == "" {
			continue
		}
		bucket, exists := byName[indexName]
		if !exists {
			bucket = &uniqueBucket{}
			byName[indexName] = bucket
		}
		if idx.IsExpression || strings.TrimSpace(idx.FilterPredicate) != "" {
			bucket.disqualified = true
			continue
		}
		bucket.cols = append(bucket.cols, indexedCol{seq: idx.SeqInIndex, name: colName})
	}
	if len(byName) == 0 {
		return nil
	}
	names := make([]string, 0, len(byName))
	for name, bucket := range byName {
		if !bucket.disqualified && len(bucket.cols) > 0 {
			names = append(names, name)
		}
	}
	if len(names) == 0 {
		return nil
	}
	sort.Strings(names)
	groups := make([][]string, 0, len(names))
	for _, name := range names {
		cols := byName[name].cols
		sort.SliceStable(cols, func(i, j int) bool { return cols[i].seq < cols[j].seq })
		group := make([]string, 0, len(cols))
		for _, col := range cols {
			group = append(group, col.name)
		}
		groups = append(groups, group)
	}
	return groups
}

func normalizeErLookupKey(tableName string) string {
	parts := strings.Split(strings.TrimSpace(tableName), ".")
	cleaned := make([]string, 0, len(parts))
	for _, part := range parts {
		token := strings.Trim(strings.TrimSpace(part), "`\"'[]")
		if token != "" {
			cleaned = append(cleaned, strings.ToLower(token))
		}
	}
	return strings.Join(cleaned, ".")
}

type erMapLookup[T any] struct {
	source         map[string]T
	byNormalized   map[string]T
	byShort        map[string]T
	ambiguousShort map[string]struct{}
}

func newErMapLookup[T any](source map[string]T) erMapLookup[T] {
	lookup := erMapLookup[T]{
		source:       source,
		byNormalized: make(map[string]T, len(source)),
		byShort:      make(map[string]T, len(source)),
	}
	for key, val := range source {
		norm := normalizeErLookupKey(key)
		if _, exists := lookup.byNormalized[norm]; !exists {
			lookup.byNormalized[norm] = val
		}
		short := erShortTableName(norm)
		if _, ambiguous := lookup.ambiguousShort[short]; ambiguous {
			continue
		}
		if _, exists := lookup.byShort[short]; exists {
			delete(lookup.byShort, short)
			if lookup.ambiguousShort == nil {
				lookup.ambiguousShort = make(map[string]struct{})
			}
			lookup.ambiguousShort[short] = struct{}{}
			continue
		}
		lookup.byShort[short] = val
	}
	return lookup
}

func (l erMapLookup[T]) get(targetTable string) (T, bool) {
	if direct, ok := l.source[targetTable]; ok {
		return direct, true
	}
	targetKey := normalizeErLookupKey(targetTable)
	if val, ok := l.byNormalized[targetKey]; ok {
		return val, true
	}
	// 后缀单义匹配（例如 source 键为 "orders" 而 targetTable 为 "public.orders"）。
	targetShort := erShortTableName(targetKey)
	if val, ok := l.byShort[targetShort]; ok {
		return val, true
	}
	var zero T
	return zero, false
}

func lookupErMapValue[T any](source map[string]T, targetTable string) (T, bool) {
	return newErMapLookup(source).get(targetTable)
}

func erShortTableName(normalized string) string {
	if dot := strings.LastIndexByte(normalized, '.'); dot >= 0 && dot+1 < len(normalized) {
		return normalized[dot+1:]
	}
	return normalized
}

func runErBoundedTasks(ctx context.Context, items []string, limit int, worker func(string)) {
	if len(items) == 0 {
		return
	}
	if limit <= 0 {
		limit = 1
	}
	if limit > len(items) {
		limit = len(items)
	}
	jobs := make(chan string)
	var wg sync.WaitGroup
	for i := 0; i < limit; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for item := range jobs {
				if ctx.Err() != nil {
					return
				}
				worker(item)
			}
		}()
	}
	for _, item := range items {
		select {
		case <-ctx.Done():
			close(jobs)
			wg.Wait()
			return
		case jobs <- item:
		}
	}
	close(jobs)
	wg.Wait()
}
