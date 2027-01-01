package sync

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

type PreviewRow struct {
	PK  string                 `json:"pk"`
	Row map[string]interface{} `json:"row"`
}

type PreviewUpdateRow struct {
	PK             string                 `json:"pk"`
	ChangedColumns []string               `json:"changedColumns"`
	Source         map[string]interface{} `json:"source"`
	Target         map[string]interface{} `json:"target"`
}

type TableDiffPreview struct {
	Table     string   `json:"table"`
	PKColumn  string   `json:"pkColumn"`
	PKColumns []string `json:"pkColumns,omitempty"`
	// RowSelectionSupported is false when this preview has no stable key. The
	// rows remain useful as an import sample, but must not be presented as
	// individually selectable changes.
	RowSelectionSupported bool               `json:"rowSelectionSupported"`
	ColumnTypes           map[string]string  `json:"columnTypes,omitempty"`
	SchemaSummary         string             `json:"schemaSummary,omitempty"`
	SchemaWarnings        []string           `json:"schemaWarnings,omitempty"`
	SchemaStatements      []string           `json:"schemaStatements,omitempty"`
	UnmigratedIndexes     []UnmigratedIndex  `json:"unmigratedIndexes,omitempty"`
	TotalInserts          int                `json:"totalInserts"`
	TotalUpdates          int                `json:"totalUpdates"`
	TotalDeletes          int                `json:"totalDeletes"`
	Inserts               []PreviewRow       `json:"inserts"`
	Updates               []PreviewUpdateRow `json:"updates"`
	Deletes               []PreviewRow       `json:"deletes"`
}

func (s *SyncEngine) Preview(config SyncConfig, tableName string, limit int) (TableDiffPreview, error) {
	runner := &SyncEngine{reporter: s.reporter, ctx: context.Background()}
	return runner.preview(config, tableName, limit)
}

func (s *SyncEngine) PreviewContext(ctx context.Context, config SyncConfig, tableName string, limit int) (TableDiffPreview, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	runner := &SyncEngine{reporter: s.reporter, ctx: markSyncDriverContext(ctx)}
	return runner.preview(config, tableName, limit)
}

func (s *SyncEngine) preview(config SyncConfig, tableName string, limit int) (TableDiffPreview, error) {
	config = normalizeSyncConnectionDatabases(config)
	config = normalizeMappedSyncTables(config)
	if err := s.contextError(); err != nil {
		return TableDiffPreview{}, err
	}
	if limit <= 0 {
		limit = 200
	}
	if limit > 500 {
		limit = 500
	}
	if err := validateSyncMappings(config); err != nil {
		return TableDiffPreview{}, err
	}
	if isRedisToMongoKeyspacePair(config) {
		return s.previewRedisToMongo(config, tableName, limit)
	}
	if isMongoToRedisKeyspacePair(config) {
		return s.previewMongoToRedis(config, tableName, limit)
	}
	if hasSourceQuery(config) {
		return s.previewProtectedSourceQuery(config, limit)
	}
	if err := ValidateMigrationCapability(config); err != nil {
		return TableDiffPreview{}, err
	}

	sourceDB, err := newSyncDatabase(config.SourceConfig.Type)
	if err != nil {
		return TableDiffPreview{}, syncWrapDetailError("data_sync.backend.error.init_source_driver_failed", err)
	}
	targetDB, err := newSyncDatabase(config.TargetConfig.Type)
	if err != nil {
		return TableDiffPreview{}, syncWrapDetailError("data_sync.backend.error.init_target_driver_failed", err)
	}

	if err := sourceDB.Connect(config.SourceConfig); err != nil {
		return TableDiffPreview{}, syncWrapDetailError("data_sync.backend.error.connect_source_failed", err)
	}
	if err := s.contextError(); err != nil {
		_ = sourceDB.Close()
		return TableDiffPreview{}, err
	}
	defer sourceDB.Close()
	db.BindMetadataContext(sourceDB, s.context())
	defer db.ClearMetadataContext(sourceDB)

	if err := targetDB.Connect(config.TargetConfig); err != nil {
		return TableDiffPreview{}, syncWrapDetailError("data_sync.backend.error.connect_target_failed", err)
	}
	if err := s.contextError(); err != nil {
		_ = targetDB.Close()
		return TableDiffPreview{}, err
	}
	defer targetDB.Close()
	db.BindMetadataContext(targetDB, s.context())
	defer db.ClearMetadataContext(targetDB)

	plan, cols, targetCols, err := s.buildPreflightMigrationPlan(config, tableName, sourceDB, targetDB)
	if err != nil {
		return TableDiffPreview{}, err
	}
	if !plan.TargetTableExists && !plan.AutoCreate {
		return TableDiffPreview{}, syncTextError("data_sync.plan.target_missing_preview_unavailable", nil)
	}
	projection, err := projectionForSyncTable(config, tableName)
	if err != nil {
		return TableDiffPreview{}, err
	}
	schemaStatements := make([]string, 0, len(plan.PreDataSQL)+len(plan.PostDataSQL)+1)
	schemaStatements = append(schemaStatements, plan.PreDataSQL...)
	if createSQL := strings.TrimSpace(plan.CreateTableSQL); createSQL != "" {
		schemaStatements = append(schemaStatements, createSQL)
	}
	schemaStatements = dedupeStrings(append(schemaStatements, plan.PostDataSQL...))

	contentRaw := strings.ToLower(strings.TrimSpace(config.Content))
	if contentRaw == "schema" || plan.SkipDataSync {
		return TableDiffPreview{
			Table:             tableName,
			SchemaSummary:     firstNonEmpty(plan.PlannedAction, plan.SkipDataReason, "仅同步结构"),
			SchemaWarnings:    append([]string(nil), plan.Warnings...),
			SchemaStatements:  append([]string(nil), schemaStatements...),
			UnmigratedIndexes: append([]UnmigratedIndex(nil), plan.UnmigratedIndexes...),
		}, nil
	}

	tableMode := normalizeSyncMode(config.Mode)
	needsComparisonKey := tableMode == "insert_update" && plan.TargetTableExists
	pkCols, err := syncKeyColumnsForTable(config, tableName, cols)
	if err != nil {
		return TableDiffPreview{}, err
	}
	if needsComparisonKey && len(pkCols) == 0 {
		return TableDiffPreview{}, syncTextError("data_sync.backend.error.preview_pk_required", nil)
	}

	if !needsComparisonKey {
		previewKeyCols := append([]string(nil), pkCols...)
		if len(previewKeyCols) > 0 && hasExplicitSyncMappings(config) {
			for index, sourceKey := range pkCols {
				mappedKey, ok := projection.TargetColumn(sourceKey)
				if !ok || strings.TrimSpace(mappedKey) == "" {
					return TableDiffPreview{}, fmt.Errorf("表 %s 的稳定 key 字段 %s 未映射到目标字段，无法生成预览", tableName, sourceKey)
				}
				previewKeyCols[index] = mappedKey
			}
		}
		return s.previewInsertOnlyTable(config, tableName, limit, sourceDB, plan, cols, targetCols, projection, schemaStatements, previewKeyCols)
	}

	sourcePKCol := pkCols[0]
	pkColsForCompare := append([]string(nil), pkCols...)
	if hasExplicitSyncMappings(config) {
		for index, sourceKey := range pkCols {
			mappedPK, ok := projection.TargetColumn(sourceKey)
			if !ok || strings.TrimSpace(mappedPK) == "" {
				return TableDiffPreview{}, fmt.Errorf("表 %s 的主键字段 %s 未映射到目标字段，无法生成差异预览", tableName, sourceKey)
			}
			pkColsForCompare[index] = mappedPK
		}
	}
	pkCol := pkColsForCompare[0]

	sourceType := resolveMigrationDBType(config.SourceConfig)
	targetType := resolveMigrationDBType(config.TargetConfig)
	out := TableDiffPreview{
		Table:                 tableName,
		PKColumn:              strings.Join(pkColsForCompare, ","),
		PKColumns:             append([]string(nil), pkColsForCompare...),
		RowSelectionSupported: true,
		ColumnTypes:           make(map[string]string, len(cols)),
		SchemaSummary:         firstNonEmpty(plan.PlannedAction, "结构预览"),
		SchemaWarnings:        append([]string(nil), plan.Warnings...),
		SchemaStatements:      append([]string(nil), schemaStatements...),
		UnmigratedIndexes:     append([]UnmigratedIndex(nil), plan.UnmigratedIndexes...),
		TotalInserts:          0,
		TotalUpdates:          0,
		TotalDeletes:          0,
		Inserts:               make([]PreviewRow, 0),
		Updates:               make([]PreviewUpdateRow, 0),
		Deletes:               make([]PreviewRow, 0),
	}
	columnTypes := cols
	if hasExplicitSyncMappings(config) {
		columnTypes = targetCols
	}
	for _, col := range columnTypes {
		name := strings.ToLower(strings.TrimSpace(col.Name))
		typ := strings.TrimSpace(col.Type)
		if name == "" || typ == "" {
			continue
		}
		out.ColumnTypes[name] = typ
	}

	targetColSet := map[string]struct{}{}
	resolvedTargetCols := targetCols
	if plan.TargetTableExists {
		if len(resolvedTargetCols) == 0 {
			resolvedTargetCols, err = targetDB.GetColumns(plan.TargetSchema, plan.TargetTable)
		}
		if err == nil {
			targetColSet = buildTargetColumnSet(resolvedTargetCols)
		}
	}

	handled := false
	if !hasExplicitSyncMappings(config) && len(pkCols) == 1 {
		handled, _, err = scanTableDiffInPagesContext(s.context(), sourceDB, targetDB, sourceType, targetType, plan, cols, resolvedTargetCols, sourcePKCol, targetColSet, true, func(page pagedDiffPage) error {
			out.TotalInserts += len(page.Inserts)
			out.TotalUpdates += len(page.Updates)
			out.TotalDeletes += len(page.Deletes)

			for _, row := range page.Inserts {
				if len(out.Inserts) >= limit {
					break
				}
				pkVal := strings.TrimSpace(fmt.Sprintf("%v", row[pkCol]))
				if pkVal == "" || pkVal == "<nil>" {
					continue
				}
				out.Inserts = append(out.Inserts, PreviewRow{PK: pkVal, Row: row})
			}
			for _, update := range page.Updates {
				if len(out.Updates) >= limit {
					break
				}
				pkVal := strings.TrimSpace(fmt.Sprintf("%v", update.UpdateRow.Keys[pkCol]))
				if pkVal == "" || pkVal == "<nil>" {
					continue
				}
				out.Updates = append(out.Updates, PreviewUpdateRow{
					PK:             pkVal,
					ChangedColumns: append([]string(nil), update.ChangedColumns...),
					Source:         update.Source,
					Target:         update.Target,
				})
			}
			for _, row := range page.Deletes {
				if len(out.Deletes) >= limit {
					break
				}
				pkVal := strings.TrimSpace(fmt.Sprintf("%v", row[pkCol]))
				if pkVal == "" || pkVal == "<nil>" {
					continue
				}
				out.Deletes = append(out.Deletes, PreviewRow{PK: pkVal, Row: row})
			}
			return nil
		})
	}
	if handled {
		if err != nil {
			return TableDiffPreview{}, err
		}
		return out, nil
	}

	sourceRows, _, err := querySyncSourceTableSnapshotContext(s.context(), config, sourceDB, sourceType, plan.SourceQueryTable, cols)
	if err != nil {
		return TableDiffPreview{}, fmt.Errorf("读取源表失败: %w", err)
	}
	if hasExplicitSyncMappings(config) {
		sourceRows, err = projectSyncRows(projection, sourceRows)
		if err != nil {
			return TableDiffPreview{}, err
		}
	}

	targetRows := make([]map[string]interface{}, 0)
	if plan.TargetTableExists {
		targetRows, _, err = querySyncTableSnapshotContext(s.context(), targetDB, targetType, plan.TargetQueryTable, targetCols)
		if err != nil {
			return TableDiffPreview{}, fmt.Errorf("读取目标表失败: %w", err)
		}
	}

	inserts, updates, deletes, _, err := diffSyncRowsByKeys(config, targetCols, pkColsForCompare, sourceRows, targetRows)
	if err != nil {
		return TableDiffPreview{}, err
	}
	out.TotalInserts, out.TotalUpdates, out.TotalDeletes = len(inserts), len(updates), len(deletes)
	for _, row := range inserts {
		if len(out.Inserts) < limit {
			key, _ := selectionRowKey(row, pkColsForCompare)
			out.Inserts = append(out.Inserts, PreviewRow{PK: key, Row: row})
		}
	}
	targetRowsByKey := make(map[string]map[string]interface{}, len(targetRows))
	for _, row := range targetRows {
		if key, ok := syncRowKey(row, pkColsForCompare); ok {
			targetRowsByKey[key] = row
		}
	}
	sourceRowsByKey := make(map[string]map[string]interface{}, len(sourceRows))
	for _, row := range sourceRows {
		if key, ok := syncRowKey(row, pkColsForCompare); ok {
			sourceRowsByKey[key] = row
		}
	}
	for _, update := range updates {
		if len(out.Updates) < limit {
			identityKey, _ := syncRowKey(update.Keys, pkColsForCompare)
			displayKey, _ := selectionRowKey(update.Keys, pkColsForCompare)
			changed := make([]string, 0, len(update.Values))
			for column := range update.Values {
				changed = append(changed, column)
			}
			out.Updates = append(out.Updates, PreviewUpdateRow{
				PK:             displayKey,
				ChangedColumns: changed,
				Source:         sourceRowsByKey[identityKey],
				Target:         targetRowsByKey[identityKey],
			})
		}
	}
	for _, row := range deletes {
		if len(out.Deletes) < limit {
			key, _ := selectionRowKey(row, pkColsForCompare)
			out.Deletes = append(out.Deletes, PreviewRow{PK: key, Row: row})
		}
	}

	return out, nil
}

// previewInsertOnlyTable previews paths that import every source row, including
// auto-creating a missing target. They do not compare against existing rows and
// therefore must not require or manufacture a stable key.
func (s *SyncEngine) previewInsertOnlyTable(config SyncConfig, tableName string, limit int, sourceDB db.Database, plan SchemaMigrationPlan, cols, targetCols []connection.ColumnDefinition, projection *CompiledProjection, schemaStatements, selectionKeyCols []string) (TableDiffPreview, error) {
	sourceType := resolveMigrationDBType(config.SourceConfig)
	sourceCount, counted, err := countTableRowsForSyncContext(s.context(), sourceDB, sourceType, plan.SourceQueryTable)
	if err != nil {
		return TableDiffPreview{}, fmt.Errorf("读取源表数量失败: %w", err)
	}
	query := buildPagedSourceTableQuery(sourceType, plan.SourceQueryTable, cols, "", limit, 0)
	if strings.TrimSpace(query) == "" {
		return TableDiffPreview{}, fmt.Errorf("当前数据源不支持分页预览")
	}
	sourceRows, _, err := querySyncSourceTableSnapshotContext(s.context(), config, sourceDB, sourceType, plan.SourceQueryTable, cols, query)
	if err != nil {
		return TableDiffPreview{}, fmt.Errorf("读取源表失败: %w", err)
	}
	if hasExplicitSyncMappings(config) {
		sourceRows, err = projectSyncRows(projection, sourceRows)
		if err != nil {
			return TableDiffPreview{}, err
		}
	}
	if !counted {
		sourceCount = len(sourceRows)
	}
	columnTypes := cols
	if hasExplicitSyncMappings(config) {
		columnTypes = targetCols
	}
	out := TableDiffPreview{
		Table:                 tableName,
		PKColumn:              strings.Join(selectionKeyCols, ","),
		PKColumns:             append([]string(nil), selectionKeyCols...),
		RowSelectionSupported: len(selectionKeyCols) > 0,
		ColumnTypes:           make(map[string]string, len(columnTypes)),
		SchemaSummary:         firstNonEmpty(plan.PlannedAction, "结构预览"),
		SchemaWarnings:        append([]string(nil), plan.Warnings...),
		SchemaStatements:      append([]string(nil), schemaStatements...),
		UnmigratedIndexes:     append([]UnmigratedIndex(nil), plan.UnmigratedIndexes...),
		TotalInserts:          sourceCount,
		Inserts:               make([]PreviewRow, 0, min(limit, len(sourceRows))),
		Updates:               make([]PreviewUpdateRow, 0),
		Deletes:               make([]PreviewRow, 0),
	}
	for _, col := range columnTypes {
		name := strings.ToLower(strings.TrimSpace(col.Name))
		typ := strings.TrimSpace(col.Type)
		if name != "" && typ != "" {
			out.ColumnTypes[name] = typ
		}
	}
	for _, row := range sourceRows {
		if len(out.Inserts) >= limit {
			break
		}
		key, _ := selectionRowKey(row, selectionKeyCols)
		out.Inserts = append(out.Inserts, PreviewRow{PK: key, Row: row})
	}
	return out, nil
}
