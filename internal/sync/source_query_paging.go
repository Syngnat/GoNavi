package sync

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

func (s *SyncEngine) tryApplySourceQueryInPages(config SyncConfig, res *SyncResult, tableName string, sourceDB db.Database, targetDB db.Database, ctx sourceQuerySyncContext, opts TableOptions, tableMode string, applyTableName string) (bool, pagedDiffCounts, error) {
	if tableMode == "full_overwrite" && hiveTargetHasRequiredColumns(ctx.TargetCols) {
		return false, pagedDiffCounts{}, nil
	}
	if resolveMigrationDBType(config.SourceConfig) == "hive" {
		return s.tryApplyHiveQueryStream(config, res, tableName, sourceDB, targetDB, ctx, opts, tableMode, applyTableName)
	}
	if hasExplicitSyncMappings(config) {
		return false, pagedDiffCounts{}, nil
	}
	// Paging uses OFFSET and must have exactly one stable ordering key. A
	// missing key used to produce LIMIT/OFFSET without ORDER BY for direct
	// imports, which can duplicate or skip query-result rows.
	pageKey := strings.TrimSpace(ctx.PKColumn)
	if len(ctx.PKColumns) > 1 || pageKey == "" || strings.Contains(pageKey, ",") {
		return false, pagedDiffCounts{}, nil
	}
	sourceType := resolveMigrationDBType(config.SourceConfig)
	if !supportsPagedSourceQuery(sourceType) || !supportsPagedDiffPKLookup(ctx.TargetType) {
		return false, pagedDiffCounts{}, nil
	}
	// 源是任意 SQL，无法可靠判断它是否引用了目标表。同一物理服务上边分页读取边写入
	// 可能让 OFFSET 结果集发生收缩/扩张；full_overwrite 还会在首批后清空源查询所依赖的表。
	// 因此统一退回先完整读取、再写入的非分页路径。
	if isSamePhysicalSyncServer(config, sourceType, ctx.TargetType) {
		return false, pagedDiffCounts{}, nil
	}
	pageSize, err := normalizedSyncBatchSize(config.BatchSize)
	if err != nil {
		return true, pagedDiffCounts{}, err
	}
	if strings.TrimSpace(buildSourceQueryPageSQL(sourceType, config.SourceQuery, ctx.PKColumn, pageSize, 0)) == "" {
		return false, pagedDiffCounts{}, nil
	}

	applier, ok := targetDB.(db.BatchApplier)
	if !ok {
		return true, pagedDiffCounts{}, fmt.Errorf("目标驱动不支持应用数据变更 (ApplyChanges)")
	}
	writableColSet := buildWritableTargetColumnSet(ctx.TargetCols)
	counts := pagedDiffCounts{}

	if tableMode == "insert_update" {
		return s.applySourceQueryDiffPages(config, res, tableName, applyTableName, sourceDB, targetDB, ctx, opts, sourceType, applier, writableColSet, pageSize)
	}

	clearTarget := func() error {
		if err := clearSyncTargetContext(s.context(), targetDB, ctx.TargetType, ctx.TargetQueryTable); err != nil {
			return fmt.Errorf("清空目标表失败: %w", err)
		}
		return nil
	}

	if !opts.Insert {
		// 不插入任何数据时无需预读，按既有语义仅清空目标表。
		if tableMode == "full_overwrite" {
			if err := clearTarget(); err != nil {
				return true, counts, err
			}
		}
		return true, counts, nil
	}

	// 先读首页、成功后才清空目标（与 tryApplyDirectImportInPages 一致）。
	// 原先的顺序是先 TRUNCATE 再首读，一旦源查询报错就留下一张被清空且无法恢复的目标表，
	// 而函数还会把「读到 0 行」当成同步成功返回。
	firstQuery := buildSourceQueryPageSQL(sourceType, config.SourceQuery, ctx.PKColumn, pageSize, 0)
	firstRows, _, err := querySyncDatabaseContext(s.context(), sourceDB, firstQuery)
	if err != nil {
		return true, counts, fmt.Errorf("分页读取源查询失败(offset=%d): %w", 0, err)
	}

	if ctx.TargetType == "hive" {
		if err := validateHiveInsertRows(ctx.TargetCols, firstRows); err != nil {
			return true, counts, err
		}
	}
	if tableMode == "full_overwrite" {
		if err := clearTarget(); err != nil {
			return true, counts, err
		}
	}

	applyPage := func(rows []map[string]interface{}, sourceOffset int) error {
		insertRows := filterRowsByPKSelection(ctx.PKColumn, rows, opts.Insert, opts.SelectedInsertPKs)
		insertRows = filterInsertRows(insertRows, writableColSet)
		if len(insertRows) == 0 {
			return nil
		}
		committed, err := s.applySnapshotChanges(config, res, tableName, applyTableName, applier, connection.ChangeSet{Inserts: insertRows}, sourceOffset)
		counts.Inserts += committed.Inserts
		return err
	}

	if len(firstRows) == 0 {
		return true, counts, nil
	}
	if err := applyPage(firstRows, 0); err != nil {
		return true, counts, err
	}
	if len(firstRows) < pageSize {
		return true, counts, nil
	}

	if err := s.applyRemainingSourceQueryPages(sourceType, config.SourceQuery, ctx.PKColumn, pageSize, sourceDB, applyPage); err != nil {
		return true, counts, err
	}
	return true, counts, nil
}

func scanSourceQueryDiffInPages(sourceDB db.Database, targetDB db.Database, sourceType, targetType, sourceQuery, targetQueryTable string, targetCols []connection.ColumnDefinition, pkCol string, includeDeletes bool, consume func(page pagedDiffPage) error) (bool, pagedDiffCounts, error) {
	return scanSourceQueryDiffInPagesContext(context.Background(), sourceDB, targetDB, sourceType, targetType, sourceQuery, targetQueryTable, targetCols, pkCol, includeDeletes, consume)
}

func scanSourceQueryDiffInPagesContext(ctx context.Context, sourceDB db.Database, targetDB db.Database, sourceType, targetType, sourceQuery, targetQueryTable string, targetCols []connection.ColumnDefinition, pkCol string, includeDeletes bool, consume func(page pagedDiffPage) error) (bool, pagedDiffCounts, error) {
	return scanSourceQueryDiffInPagesContextWithBatchSize(ctx, sourceDB, targetDB, sourceType, targetType, sourceQuery, targetQueryTable, targetCols, pkCol, includeDeletes, defaultSyncReadPageSize, consume)
}

func scanSourceQueryDiffInPagesContextWithBatchSize(ctx context.Context, sourceDB db.Database, targetDB db.Database, sourceType, targetType, sourceQuery, targetQueryTable string, targetCols []connection.ColumnDefinition, pkCol string, includeDeletes bool, batchSize int, consume func(page pagedDiffPage) error) (bool, pagedDiffCounts, error) {
	pageSize, err := normalizedSyncBatchSize(batchSize)
	if err != nil {
		return false, pagedDiffCounts{}, err
	}
	if !supportsPagedSourceQuery(sourceType) || !supportsPagedDiffPKLookup(targetType) {
		return false, pagedDiffCounts{}, nil
	}
	if includeDeletes && (!supportsPagedDiffKeysetSelect(targetType) || !supportsPagedSourceQueryPKLookup(sourceType)) {
		return false, pagedDiffCounts{}, nil
	}

	sourcePageQuery := buildSourceQueryPageSQL(sourceType, sourceQuery, pkCol, pageSize, 0)
	if strings.TrimSpace(sourcePageQuery) == "" {
		return false, pagedDiffCounts{}, nil
	}
	targetLookupCols := diffLookupColumns(targetCols, targetCols, buildTargetColumnSet(targetCols), pkCol)
	if len(targetLookupCols) == 0 {
		targetLookupCols = []connection.ColumnDefinition{{Name: pkCol}}
	}

	pager := &sourceQueryDiffPager{
		ctx:              ctx,
		sourceDB:         sourceDB,
		targetDB:         targetDB,
		sourceType:       sourceType,
		targetType:       targetType,
		sourceQuery:      sourceQuery,
		targetQueryTable: targetQueryTable,
		targetCols:       targetCols,
		targetLookupCols: targetLookupCols,
		targetNames:      pagedColumnNames(targetCols),
		pkCol:            pkCol,
		pageSize:         pageSize,
		consume:          consume,
		seenTargetKeys:   make(map[string]struct{}),
	}
	if err := pager.scanSourcePages(); err != nil {
		return pager.handleError(err)
	}
	if includeDeletes {
		if err := pager.scanDeletes(); err != nil {
			return pager.handleError(err)
		}
	}
	return true, pager.totals, nil
}

func validatePagedUniqueKeys(rows []map[string]interface{}, keyColumn string, seen map[string]struct{}, side string) error {
	for _, row := range rows {
		key, ok := syncRowKey(row, []string{keyColumn})
		if !ok {
			return fmt.Errorf("%s contains a row without a complete stable key (%s)", side, keyColumn)
		}
		if _, exists := seen[key]; exists {
			return fmt.Errorf("%s contains duplicate stable key values (%s)", side, keyColumn)
		}
		seen[key] = struct{}{}
	}
	return nil
}

func buildSourceQueryPageSQL(dbType, sourceQuery, orderCol string, limit, offset int) string {
	subquery, ok := normalizeSourceQueryForPaging(sourceQuery)
	if !ok {
		return ""
	}
	baseSQL := fmt.Sprintf("SELECT * FROM (%s) AS __gonavi_source_query__", subquery)
	orderBy := ""
	if strings.TrimSpace(orderCol) != "" {
		orderBy = fmt.Sprintf(" ORDER BY %s ASC", quoteIdentByType(dbType, orderCol))
	}
	return buildPaginatedSelectSQLForSync(dbType, baseSQL, "*", orderBy, limit, offset)
}

func buildSourceQueryPKInSelectSQL(dbType, sourceQuery string, cols []connection.ColumnDefinition, pkCol string, pkValues []interface{}) string {
	subquery, ok := normalizeSourceQueryForPaging(sourceQuery)
	if !ok || len(pkValues) == 0 {
		return ""
	}
	selectList := buildColumnSelectListForSync(dbType, cols)
	if strings.TrimSpace(selectList) == "" {
		selectList = "*"
	}
	literals := make([]string, 0, len(pkValues))
	for _, value := range pkValues {
		literal, ok := formatSyncSQLLiteral(dbType, value)
		if ok {
			literals = append(literals, literal)
		}
	}
	if len(literals) == 0 {
		return ""
	}
	return fmt.Sprintf("SELECT %s FROM (%s) AS __gonavi_source_query__ WHERE %s IN (%s)",
		selectList,
		subquery,
		quoteIdentByType(dbType, pkCol),
		strings.Join(literals, ", "))
}

func countSourceQueryRowsForSync(database db.Database, dbType, sourceQuery string) (int, bool, error) {
	return countSourceQueryRowsForSyncContext(context.Background(), database, dbType, sourceQuery)
}

func countSourceQueryRowsForSyncContext(ctx context.Context, database db.Database, dbType, sourceQuery string) (int, bool, error) {
	subquery, ok := normalizeSourceQueryForPaging(sourceQuery)
	if !ok {
		return 0, false, nil
	}
	query := fmt.Sprintf("SELECT COUNT(*) AS __gonavi_count__ FROM (%s) AS __gonavi_source_query__", subquery)
	rows, _, err := querySyncDatabaseContext(ctx, database, query)
	if err != nil {
		return 0, true, err
	}
	if len(rows) == 0 {
		return 0, false, nil
	}
	for _, value := range rows[0] {
		count, ok := intFromSyncValue(value)
		if ok {
			return count, true, nil
		}
	}
	return 0, false, nil
}

func normalizeSourceQueryForPaging(query string) (string, bool) {
	trimmed := strings.TrimSpace(query)
	if trimmed == "" {
		return "", false
	}
	trimmed = strings.TrimSuffix(trimmed, ";")
	trimmed = strings.TrimSpace(trimmed)
	lower := strings.ToLower(trimmed)
	if !(strings.HasPrefix(lower, "select ") || strings.HasPrefix(lower, "with ")) {
		return "", false
	}
	if strings.Contains(trimmed, ";") {
		return "", false
	}
	return trimmed, true
}

func supportsPagedSourceQuery(dbType string) bool {
	return supportsDirectImportPagination(dbType)
}

func supportsPagedSourceQueryPKLookup(dbType string) bool {
	return supportsDirectImportPagination(dbType)
}
