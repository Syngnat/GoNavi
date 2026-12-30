package sync

import (
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

func buildTDengineToTDenginePlan(
	config SyncConfig,
	tableName string,
	sourceDB db.Database,
	targetDB db.Database,
) (SchemaMigrationPlan, []connection.ColumnDefinition, []connection.ColumnDefinition, error) {
	plan := SchemaMigrationPlan{}
	sourceType := resolveMigrationDBType(config.SourceConfig)
	targetType := resolveMigrationDBType(config.TargetConfig)
	plan.SourceSchema, plan.SourceTable = normalizeSyncSourceSchemaAndTable(config, tableName)
	plan.TargetSchema, plan.TargetTable = normalizeSyncTargetSchemaAndTable(config, tableName)
	plan.SourceQueryTable = qualifiedNameForQuery(sourceType, plan.SourceSchema, plan.SourceTable, tableName)
	plan.TargetQueryTable = qualifiedTargetNameForQuery(targetType, plan.TargetSchema, plan.TargetTable)

	sourceCols, sourceExists, err := inspectTableColumns(sourceDB, plan.SourceSchema, plan.SourceTable)
	if err != nil {
		return plan, nil, nil, syncWrapDetailError("data_sync.backend.error.source_table_columns_failed", err)
	}
	if !sourceExists {
		return plan, nil, nil, syncTextError("data_sync.backend.error.source_table_missing_or_no_columns", map[string]any{
			"table": tableName,
		})
	}

	sourceMeta := InspectTDengineTableMetadata(sourceDB, plan.SourceSchema, plan.SourceTable, sourceCols)
	if sourceMeta.Kind == TDengineTableKindUnknown {
		sourceMeta.Kind = TDengineTableKindNormal
	}
	plan.TDengineTableKind = sourceMeta.Kind

	var (
		sourceParentSchema string
		targetParentSchema string
		targetParentTable  string
		targetParentQuery  string
	)
	if sourceMeta.Kind == TDengineTableKindChild {
		sourceParentSchema, targetParentSchema, targetParentTable = resolveTDengineTargetParentStable(config, plan, sourceMeta)
		targetParentQuery = qualifySchemaTableName(targetParentSchema, targetParentTable)
		plan.TDengineParentStable = targetParentTable
	}

	if sourceMeta.Kind == TDengineTableKindStable {
		plan.SkipDataSync = true
		plan.SkipDataReason = "TDengine 超级表仅同步结构定义，数据将由各子表分别同步"
	} else {
		plan.Warnings = append(plan.Warnings, "TDengine 目标端当前仅支持 INSERT 写入；若存在差异 update/delete，执行期会被拒绝")
	}

	targetCols, targetExists, err := inspectTableColumns(targetDB, plan.TargetSchema, plan.TargetTable)
	if err != nil {
		return plan, sourceCols, nil, syncWrapDetailError("data_sync.backend.error.target_table_columns_failed", err)
	}
	plan.TargetTableExists = targetExists

	strategy := normalizeTargetTableStrategy(config.TargetTableStrategy)
	if targetExists {
		populateExistingTDengineTargetPlan(&plan, sourceMeta, sourceCols, targetDB, targetCols, targetParentTable, strategy)
		return dedupeSchemaMigrationPlan(plan), sourceCols, targetCols, nil
	}

	createSQL, preDataSQL, ddlWarnings, ddlUnsupported, canBuildDDL := buildTDengineNativeCreatePlan(
		sourceDB,
		targetDB,
		plan,
		sourceMeta,
		sourceCols,
		sourceParentSchema,
		targetParentSchema,
		targetParentTable,
		targetParentQuery,
	)

	if config.CompareOnly {
		plan.PlannedAction = tdengineMissingPlannedAction(sourceMeta.Kind, targetParentTable, false)
		if canBuildDDL {
			plan.PreDataSQL = append(plan.PreDataSQL, preDataSQL...)
			plan.CreateTableSQL = createSQL
		}
		plan.Warnings = append(plan.Warnings, ddlWarnings...)
		plan.UnsupportedObjects = append(plan.UnsupportedObjects, ddlUnsupported...)
		return dedupeSchemaMigrationPlan(plan), sourceCols, targetCols, nil
	}

	switch strategy {
	case "existing_only":
		plan.PlannedAction = tdengineMissingPlannedAction(sourceMeta.Kind, targetParentTable, false)
		plan.Warnings = append(plan.Warnings, "当前策略要求目标表已存在，执行时不会自动建表")
		return dedupeSchemaMigrationPlan(plan), sourceCols, targetCols, nil
	case "smart", "auto_create_if_missing":
		if !canBuildDDL {
			plan.PlannedAction = "源表未识别到可映射为 TDengine 首列的时间列，无法自动建表"
			plan.Warnings = append(plan.Warnings, tdengineTargetMissingTimeWarning())
			plan.UnsupportedObjects = append(plan.UnsupportedObjects, ddlUnsupported...)
			return dedupeSchemaMigrationPlan(plan), sourceCols, targetCols, nil
		}
		plan.AutoCreate = true
		plan.PlannedAction = tdengineMissingPlannedAction(sourceMeta.Kind, targetParentTable, true)
		plan.PreDataSQL = append(plan.PreDataSQL, preDataSQL...)
		plan.CreateTableSQL = createSQL
		plan.Warnings = append(plan.Warnings, ddlWarnings...)
		plan.UnsupportedObjects = append(plan.UnsupportedObjects, ddlUnsupported...)
		return dedupeSchemaMigrationPlan(plan), sourceCols, targetCols, nil
	default:
		return dedupeSchemaMigrationPlan(plan), sourceCols, targetCols, nil
	}
}

func populateExistingTDengineTargetPlan(
	plan *SchemaMigrationPlan,
	sourceMeta TDengineTableMetadata,
	sourceCols []connection.ColumnDefinition,
	targetDB db.Database,
	targetCols []connection.ColumnDefinition,
	expectedTargetParent string,
	strategy string,
) {
	targetMeta := InspectTDengineTableMetadata(targetDB, plan.TargetSchema, plan.TargetTable, targetCols)
	plan.TDengineTargetTableKind = targetMeta.Kind

	switch sourceMeta.Kind {
	case TDengineTableKindStable:
		plan.PlannedAction = "目标超级表已存在（超级表仅同步结构，不直接写入数据）"
	case TDengineTableKindChild:
		plan.PlannedAction = "使用已有目标子表导入"
	default:
		plan.PlannedAction = "使用已有目标普通表导入"
	}

	if targetMeta.Kind != TDengineTableKindUnknown && targetMeta.Kind != sourceMeta.Kind {
		mismatch := fmt.Sprintf(
			"表类型不一致：源对象为 TDengine %s，但目标已有同名对象为%s，无法自动转换；请先清理或重命名目标对象",
			TDengineTableKindLabel(sourceMeta.Kind),
			TDengineTableKindLabel(targetMeta.Kind),
		)
		plan.TDengineKindMismatchMessage = mismatch
		plan.PlannedAction = mismatch
		plan.Warnings = append(plan.Warnings, mismatch)
		plan.UnsupportedObjects = append(plan.UnsupportedObjects, mismatch)
	} else if sourceMeta.Kind == TDengineTableKindChild &&
		targetMeta.Kind == TDengineTableKindChild &&
		expectedTargetParent != "" &&
		targetMeta.ParentStableName != "" &&
		!strings.EqualFold(expectedTargetParent, targetMeta.ParentStableName) {
		mismatch := fmt.Sprintf(
			"子表归属超级表不一致：目标子表当前归属超级表 %s，与源子表目标超级表 %s 不一致",
			targetMeta.ParentStableName,
			expectedTargetParent,
		)
		plan.TDengineKindMismatchMessage = mismatch
		plan.PlannedAction = mismatch
		plan.Warnings = append(plan.Warnings, mismatch)
		plan.UnsupportedObjects = append(plan.UnsupportedObjects, mismatch)
	}

	missing := diffMissingColumnNames(sourceCols, targetCols)
	if len(missing) > 0 {
		plan.Warnings = append(plan.Warnings, fmt.Sprintf("目标表缺失字段 %d 个：%s", len(missing), strings.Join(missing, ", ")))
	}
	if strategy != "existing_only" && len(missing) > 0 {
		plan.Warnings = append(plan.Warnings, "TDengine 目标端当前不自动补齐已有目标表字段，请先确认目标表结构")
	}
}

func buildTDengineNativeCreatePlan(
	sourceDB db.Database,
	targetDB db.Database,
	plan SchemaMigrationPlan,
	sourceMeta TDengineTableMetadata,
	sourceCols []connection.ColumnDefinition,
	sourceParentSchema string,
	targetParentSchema string,
	targetParentTable string,
	targetParentQuery string,
) (string, []string, []string, []string, bool) {
	warnings := make([]string, 0)
	unsupported := make([]string, 0)
	preDataSQL := make([]string, 0)

	switch sourceMeta.Kind {
	case TDengineTableKindStable:
		if rewritten, _, ok := RewriteTDengineCreateStatement(sourceMeta.CreateSQL, plan.TargetQueryTable, "", true); ok {
			return rewritten, preDataSQL, warnings, unsupported, true
		}
		createSQL, synthWarnings, ok := buildTDengineSynthesizedStableSQL(plan.TargetQueryTable, sourceCols, true)
		if !ok {
			unsupported = append(unsupported, "TDengine 超级表首列必须为 TIMESTAMP，当前源表缺少可直接映射的时间列")
			return "", nil, warnings, unsupported, false
		}
		warnings = append(warnings, synthWarnings...)
		return createSQL, preDataSQL, warnings, unsupported, true

	case TDengineTableKindChild:
		if targetParentTable != "" {
			_, parentExists, err := inspectTableColumns(targetDB, targetParentSchema, targetParentTable)
			if err == nil && !parentExists {
				parentDDL := buildTDengineParentStablePreDataSQL(sourceDB, sourceParentSchema, sourceMeta.ParentStableName, targetParentQuery)
				if parentDDL != "" {
					preDataSQL = append(preDataSQL, parentDDL)
				} else {
					warnings = append(warnings, fmt.Sprintf("目标超级表 %s 不存在且未能读取源超级表建表语句，请先同步或手工创建超级表", targetParentQuery))
				}
			}
		}
		if rewritten, _, ok := RewriteTDengineCreateStatement(sourceMeta.CreateSQL, plan.TargetQueryTable, targetParentQuery, true); ok {
			return rewritten, preDataSQL, warnings, unsupported, true
		}
		unsupported = append(unsupported, "未能解析 TDengine 子表的 USING / TAGS 定义，无法自动重建子表")
		return "", preDataSQL, warnings, unsupported, false

	default:
		if rewritten, _, ok := RewriteTDengineCreateStatement(sourceMeta.CreateSQL, plan.TargetQueryTable, "", true); ok {
			return rewritten, preDataSQL, warnings, unsupported, true
		}
		timestampIndex := findTDengineTimestampColumn(sourceCols, isTDengineTDengineTimestampCandidate)
		if timestampIndex < 0 {
			unsupported = append(unsupported, "TDengine 普通表首列必须为 TIMESTAMP，当前源表缺少可直接映射的时间列")
			return "", nil, warnings, unsupported, false
		}
		createSQL, colWarnings := buildTDengineNormalTableSQL(plan.TargetQueryTable, sourceCols, timestampIndex, true)
		warnings = append(warnings, colWarnings...)
		return createSQL, preDataSQL, warnings, unsupported, true
	}
}

func buildTDengineParentStablePreDataSQL(
	sourceDB db.Database,
	sourceParentSchema string,
	sourceParentName string,
	targetParentQuery string,
) string {
	if sourceDB == nil || strings.TrimSpace(sourceParentName) == "" {
		return ""
	}
	if rawSQL, err := sourceDB.GetCreateStatement(sourceParentSchema, sourceParentName); err == nil && strings.TrimSpace(rawSQL) != "" {
		if rewritten, meta, ok := RewriteTDengineCreateStatement(rawSQL, targetParentQuery, "", true); ok && meta.Kind == TDengineTableKindStable {
			return rewritten
		}
	}
	parentCols, exists, err := inspectTableColumns(sourceDB, sourceParentSchema, sourceParentName)
	if err != nil || !exists {
		return ""
	}
	createSQL, _, ok := buildTDengineSynthesizedStableSQL(targetParentQuery, parentCols, true)
	if !ok {
		return ""
	}
	return createSQL
}

func buildTDengineNormalTableSQL(
	targetQueryTable string,
	sourceCols []connection.ColumnDefinition,
	timestampIndex int,
	ifNotExists bool,
) (string, []string) {
	ordered := reorderTDengineColumns(sourceCols, timestampIndex)
	columnDefs := make([]string, 0, len(ordered))
	warnings := make([]string, 0)
	if timestampIndex != 0 && timestampIndex >= 0 && timestampIndex < len(sourceCols) {
		warnings = append(warnings, fmt.Sprintf("TDengine 普通表要求时间列优先，已将字段 %s 调整为首列", sourceCols[timestampIndex].Name))
	}
	for idx, col := range ordered {
		def, colWarnings := mapTDengineColumnToTDengine(col, idx == 0)
		warnings = append(warnings, colWarnings...)
		columnDefs = append(columnDefs, fmt.Sprintf("%s %s", quoteIdentByType("tdengine", col.Name), def))
	}
	existsClause := ""
	if ifNotExists {
		existsClause = "IF NOT EXISTS "
	}
	createSQL := fmt.Sprintf(
		"CREATE TABLE %s%s (\n  %s\n)",
		existsClause,
		quoteQualifiedIdentByType("tdengine", targetQueryTable),
		strings.Join(columnDefs, ",\n  "),
	)
	return createSQL, dedupeStrings(warnings)
}

func resolveTDengineTargetParentStable(
	config SyncConfig,
	plan SchemaMigrationPlan,
	sourceMeta TDengineTableMetadata,
) (string, string, string) {
	sourceParentSchema := firstNonEmpty(strings.TrimSpace(sourceMeta.ParentStableSchema), plan.SourceSchema)
	parentName := strings.TrimSpace(sourceMeta.ParentStableName)
	targetParentSchema := plan.TargetSchema
	targetParentTable := parentName
	if parentName == "" {
		return sourceParentSchema, targetParentSchema, targetParentTable
	}

	if mapped, ok := config.TDengineParentTargets[strings.ToLower(parentName)]; ok {
		if strings.TrimSpace(mapped.Schema) != "" {
			targetParentSchema = strings.TrimSpace(mapped.Schema)
		}
		if strings.TrimSpace(mapped.Name) != "" {
			targetParentTable = lastSyncTableIdentifier(mapped.Name)
		}
		return sourceParentSchema, targetParentSchema, targetParentTable
	}

	for _, mapping := range config.Mappings {
		srcName := lastSyncTableIdentifier(syncObjectRefIdentifier(mapping.Source))
		if strings.EqualFold(srcName, parentName) {
			if strings.TrimSpace(mapping.Target.Schema) != "" {
				targetParentSchema = strings.TrimSpace(mapping.Target.Schema)
			}
			if strings.TrimSpace(mapping.Target.Name) != "" {
				targetParentTable = lastSyncTableIdentifier(mapping.Target.Name)
			}
			break
		}
	}
	return sourceParentSchema, targetParentSchema, targetParentTable
}

func tdengineMissingPlannedAction(kind TDengineTableKind, parentStable string, autoCreate bool) string {
	switch kind {
	case TDengineTableKindStable:
		if autoCreate {
			return "目标超级表不存在，将自动创建超级表（仅同步结构）"
		}
		return "目标超级表不存在，需先手工创建"
	case TDengineTableKindChild:
		if autoCreate {
			if strings.TrimSpace(parentStable) != "" {
				return fmt.Sprintf("目标子表不存在，将基于超级表 %s 自动创建子表后导入", parentStable)
			}
			return "目标子表不存在，将自动创建子表后导入"
		}
		return "目标子表不存在，需先手工创建"
	default:
		if autoCreate {
			return "目标普通表不存在，将自动创建普通表后导入"
		}
		return "目标普通表不存在，需先手工创建"
	}
}

func populateSummaryTDengineMetadata(summary *TableDiffSummary, plan SchemaMigrationPlan) {
	if summary == nil || plan.TDengineTableKind == TDengineTableKindUnknown {
		return
	}
	summary.TableKind = string(plan.TDengineTableKind)
	if plan.TDengineTargetTableKind != TDengineTableKindUnknown {
		summary.TargetTableKind = string(plan.TDengineTargetTableKind)
	}
	if strings.TrimSpace(plan.TDengineParentStable) != "" {
		summary.ParentStable = strings.TrimSpace(plan.TDengineParentStable)
	}
	if len(plan.PreDataSQL) > 0 {
		summary.PreDataSQL = append(summary.PreDataSQL, plan.PreDataSQL...)
	}
	if strings.TrimSpace(plan.CreateTableSQL) != "" {
		summary.CreateTableSQL = plan.CreateTableSQL
	}
}

// applyTDengineExplicitMappingGuards applies TDengine super/normal/child metadata and
// safety checks on the explicit column-mapping path where buildTDengineToTDenginePlan is bypassed.
func applyTDengineExplicitMappingGuards(
	config SyncConfig,
	plan *SchemaMigrationPlan,
	sourceDB db.Database,
	targetDB db.Database,
	sourceCols []connection.ColumnDefinition,
	targetCols []connection.ColumnDefinition,
) {
	if plan == nil {
		return
	}
	if resolveMigrationDBType(config.SourceConfig) != "tdengine" || resolveMigrationDBType(config.TargetConfig) != "tdengine" {
		return
	}
	sourceMeta := InspectTDengineTableMetadata(sourceDB, plan.SourceSchema, plan.SourceTable, sourceCols)
	if sourceMeta.Kind == TDengineTableKindUnknown {
		return
	}
	plan.TDengineTableKind = sourceMeta.Kind
	expectedParent := ""
	if sourceMeta.Kind == TDengineTableKindChild {
		_, _, expectedParent = resolveTDengineTargetParentStable(config, *plan, sourceMeta)
		plan.TDengineParentStable = expectedParent
	}
	if sourceMeta.Kind == TDengineTableKindStable {
		plan.SkipDataSync = true
		plan.SkipDataReason = "TDengine 超级表仅同步结构定义，数据将由各子表分别同步"
	}
	if !plan.TargetTableExists {
		return
	}
	targetMeta := InspectTDengineTableMetadata(targetDB, plan.TargetSchema, plan.TargetTable, targetCols)
	plan.TDengineTargetTableKind = targetMeta.Kind
	if targetMeta.Kind != TDengineTableKindUnknown && targetMeta.Kind != sourceMeta.Kind {
		mismatch := fmt.Sprintf(
			"表类型不一致：源对象为 TDengine %s，但目标已有同名对象为%s，无法自动转换；请先清理或重命名目标对象",
			TDengineTableKindLabel(sourceMeta.Kind),
			TDengineTableKindLabel(targetMeta.Kind),
		)
		plan.TDengineKindMismatchMessage = mismatch
		plan.PlannedAction = mismatch
		plan.Warnings = append(plan.Warnings, mismatch)
		plan.UnsupportedObjects = append(plan.UnsupportedObjects, mismatch)
	} else if sourceMeta.Kind == TDengineTableKindChild &&
		targetMeta.Kind == TDengineTableKindChild &&
		expectedParent != "" &&
		targetMeta.ParentStableName != "" &&
		!strings.EqualFold(expectedParent, targetMeta.ParentStableName) {
		mismatch := fmt.Sprintf(
			"子表归属超级表不一致：目标子表当前归属超级表 %s，与源子表目标超级表 %s 不一致",
			targetMeta.ParentStableName,
			expectedParent,
		)
		plan.TDengineKindMismatchMessage = mismatch
		plan.PlannedAction = mismatch
		plan.Warnings = append(plan.Warnings, mismatch)
		plan.UnsupportedObjects = append(plan.UnsupportedObjects, mismatch)
	}
}
