package app

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	syncbackend "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/synccdc"
	"GoNavi-Wails/internal/syncjob"
)

// 同步任务的目标对象补建。
//
// 数据同步与一次性迁移共用同一套建表规划器：同步任务在写数据之前，先对缺失的目标表
// 跑一遍「仅结构」的引擎调用把表建出来，随后的数据阶段仍按原有的仅数据路径执行，
// 因此主键比对、行级错误隔离与显式字段映射的语义都不受影响。

// dataSyncJobCreatesTargets 报告任务能否在运行时补建目标库与目标表。
//
// 关系型 CDC（MySQL/PostgreSQL/SQL Server）可在建立位点前按源表结构补建缺失目标表；
// 无模式文档源（MongoDB）的 CDC 与查询写入/对比仍要求目标对象事先存在。
func dataSyncJobCreatesTargets(definition syncjob.JobDefinition) bool {
	switch definition.Kind {
	case syncjob.JobKindMigration:
		return true
	case syncjob.JobKindReconcile:
		if definition.IncrementalMode != syncjob.IncrementalCDC {
			return true
		}
		return synccdc.IsRelationalSource(definition.Source.ConnectionType)
	default:
		return false
	}
}

// dataSyncTargetTableDroppable 报告目标数据源类型是否支持通过 App.DropTable 删除表。
func dataSyncTargetTableDroppable(config connection.ConnectionConfig) bool {
	if _, ok := registryObjectStatement(config.Type, "dropTable", map[string]string{"table": "t"}); ok {
		return true
	}
	switch resolveDDLDBType(config) {
	case "mysql", "mariadb", "oceanbase", "diros", "starrocks", "sphinx",
		"postgres", "kingbase", "sqlite", "duckdb", "oracle", "dameng",
		"highgo", "vastbase", "opengauss", "gaussdb", "sqlserver",
		"tdengine", "clickhouse", "hive":
		return true
	default:
		return false
	}
}

// dataSyncJobMappingCanDropAndRecreate 报告任务开启「同步前删除目标表」时，该映射是否允许安全执行删表重建。
func dataSyncJobMappingCanDropAndRecreate(definition syncjob.JobDefinition, mapping syncjob.TableMapping, capability syncbackend.MigrationCapability, target resolvedDataSyncJobEndpoint) error {
	if !definition.Options.DropTargetBeforeSync {
		return nil
	}
	if definition.Kind != syncjob.JobKindMigration && definition.Kind != syncjob.JobKindReconcile {
		return fmt.Errorf("dropTargetBeforeSync is not supported for %s jobs", definition.Kind)
	}
	if definition.IncrementalMode != syncjob.IncrementalSnapshot {
		return errors.New("dropTargetBeforeSync only supports snapshot sync")
	}
	if definition.Kind == syncjob.JobKindMigration && !dataSyncJobMigrationAllowsSchemaChanges(definition) {
		return errors.New("dropTargetBeforeSync requires schema or schema+data content for migration jobs")
	}
	if sameDataSyncJobObject(definition, mapping) {
		return errors.New("source and target resolve to the same physical object; refusing to drop target table")
	}
	if len(mapping.Columns) > 0 || strings.TrimSpace(mapping.Filter) != "" {
		return errors.New("dropTargetBeforeSync cannot be used with explicit column projections or row filters")
	}
	if !resultSupportsAutoCreate(capability) {
		return fmt.Errorf("migration route %s -> %s does not support auto-creating recreated target tables", capability.SourceType, capability.TargetType)
	}
	if !dataSyncTargetTableDroppable(target.Config) {
		return fmt.Errorf("target data source %s does not support dropping tables before sync", resolveDDLDBType(target.Config))
	}
	return ensureConnectionAllowsStructureEdit(target.Config, "connection.backend.action.drop_table")
}

// dataSyncJobMappingCanCreateTarget 报告缺失的目标表能否由任务自动创建。
func dataSyncJobMappingCanCreateTarget(definition syncjob.JobDefinition, mapping syncjob.TableMapping, capability syncbackend.MigrationCapability) bool {
	if !dataSyncJobCreatesTargets(definition) || !resultSupportsAutoCreate(capability) {
		return false
	}
	if definition.Kind == syncjob.JobKindReconcile {
		// 建表按源表结构原样生成，显式字段映射或过滤条件下的目标列无法从源表推出。
		if len(mapping.Columns) > 0 || strings.TrimSpace(mapping.Filter) != "" {
			return false
		}
		if definition.Options.DropTargetBeforeSync {
			return true
		}
		strategy := firstNonEmptySyncJob(mapping.TargetTableStrategy, definition.Options.TargetTableStrategy)
		return strategy != "" && strategy != "existing_only"
	}
	if definition.Options.DropTargetBeforeSync && !dataSyncJobMappingNeedsExplicitProjection(definition, mapping) {
		return true
	}
	return !dataSyncJobMappingNeedsExplicitProjection(definition, mapping) &&
		dataSyncJobEffectiveTargetTableStrategy(definition, mapping) != "existing_only"
}

// buildDataSyncJobTargetCreateConfig 生成补建一张目标表用的仅结构引擎配置。
func buildDataSyncJobTargetCreateConfig(definition syncjob.JobDefinition, runID string, source, target resolvedDataSyncJobEndpoint, mapping syncjob.TableMapping) (syncbackend.SyncConfig, error) {
	createDefinition := definition
	createDefinition.Kind = syncjob.JobKindMigration
	createDefinition.IncrementalMode = syncjob.IncrementalSnapshot
	createDefinition.Options.Content = "schema"
	createDefinition.Options.TargetTableStrategy = "smart"
	// 新建的表按源表结构原样生成，索引是结构的一部分，一并建出。
	createDefinition.Options.CreateIndexes = true
	autoAddColumns := false
	createDefinition.Options.AutoAddColumns = &autoAddColumns

	identity := mapping
	identity.Columns = nil
	identity.KeyColumns = nil
	identity.Watermark = nil
	identity.TargetTableStrategy = "smart"
	identity.TargetTableStrategyExplicit = false
	return buildDataSyncJobEngineConfig(createDefinition, runID, source, target, identity)
}

// dataSyncTargetTableExists 检查映射的目标表是否已经存在。
func (a *App) dataSyncTargetTableExists(target resolvedDataSyncJobEndpoint, mapping syncjob.TableMapping) (bool, error) {
	targetSchema := firstNonEmptySyncJob(mapping.TargetSchema, target.Schema)
	result := a.DBTableExists(target.Config, target.Database, qualifyDataSyncJobObject(targetSchema, mapping.TargetTable))
	if !result.Success {
		return false, fmt.Errorf("check target table %s: %s", dataSyncJobMappingLabel(mapping), result.Message)
	}
	payload, _ := result.Data.(map[string]bool)
	return payload["exists"], nil
}

// prepareDataSyncTargetTables 在同步任务写数据之前补建缺失的目标表。
//
// 已存在的表一律跳过：对已有表跑结构阶段会触发结构差异校验，而同步任务对已有表
// 只写数据，不应因为类型差异被拦下。续跑时表已建好，这里自然成为空操作。
// 开启 DropTargetBeforeSync 时，删表重建下沉到单表执行前（prepareDataSyncDropRecreateMapping），
// 避免前表失败误删后表，也能在断点续跑时跳过已完成的表。
func (executor appDataSyncJobExecutor) prepareDataSyncTargetTables(ctx context.Context, request syncjob.ExecutionRequest, definition syncjob.JobDefinition, mappings []syncjob.TableMapping, source, target resolvedDataSyncJobEndpoint, reporter syncjob.RunReporter) error {
	if definition.Options.DropTargetBeforeSync {
		return nil
	}
	if definition.Kind != syncjob.JobKindReconcile || !dataSyncJobCreatesTargets(definition) {
		return nil
	}
	capability := syncbackend.ResolveMigrationCapability(source.Config, target.Config)
	for _, mapping := range mappings {
		if err := ctx.Err(); err != nil {
			return err
		}
		if !dataSyncJobMappingCanCreateTarget(definition, mapping, capability) {
			continue
		}
		exists, err := executor.app.dataSyncTargetTableExists(target, mapping)
		if err != nil {
			return err
		}
		if exists {
			continue
		}
		config, err := buildDataSyncJobTargetCreateConfig(definition, request.Run.ID, source, target, mapping)
		if err != nil {
			return err
		}
		if err := ensureDataSyncTargetProtection(config); err != nil {
			return err
		}
		if _, err := executor.executeOneMapping(ctx, request.Run.ID, definition.Kind, config, reporter); err != nil {
			return fmt.Errorf("create target table %s: %w", dataSyncJobMappingLabel(mapping), err)
		}
	}
	return nil
}

// prepareDataSyncDropRecreateMapping 在单表同步开始前执行「删除已有同名目标表 + 按源表重建」：
//   - 先校验同表保护、结构修改权限、目标建表能力与源表可读性，再执行 DROP TABLE，避免源端不可用时误删目标表；
//   - reconcile 任务在删除后立即按源表结构（含索引）建出空表，随后数据阶段把全部源行写入；
//   - migration 任务在删除后交由后续引擎按 smart 策略建表、写入数据并构建索引。
func (executor appDataSyncJobExecutor) prepareDataSyncDropRecreateMapping(ctx context.Context, request syncjob.ExecutionRequest, definition syncjob.JobDefinition, mapping syncjob.TableMapping, source, target resolvedDataSyncJobEndpoint, reporter syncjob.RunReporter) error {
	return executor.prepareDataSyncDropRecreateMappingWithConns(ctx, request, definition, mapping, source, target, reporter, nil, nil)
}

func (executor appDataSyncJobExecutor) prepareDataSyncDropRecreateMappingWithConns(ctx context.Context, request syncjob.ExecutionRequest, definition syncjob.JobDefinition, mapping syncjob.TableMapping, source, target resolvedDataSyncJobEndpoint, reporter syncjob.RunReporter, reusableSourceDB, reusableTargetDB db.Database) error {
	if !definition.Options.DropTargetBeforeSync {
		return nil
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	capability := syncbackend.ResolveMigrationCapability(source.Config, target.Config)
	if err := dataSyncJobMappingCanDropAndRecreate(definition, mapping, capability, target); err != nil {
		return err
	}
	createConfig, err := buildDataSyncJobTargetCreateConfig(definition, request.Run.ID, source, target, mapping)
	if err != nil {
		return err
	}
	createConfig.ReusableSourceDB = reusableSourceDB
	createConfig.ReusableTargetDB = reusableTargetDB
	if err := ensureDataSyncTargetProtection(createConfig); err != nil {
		return err
	}
	if err := syncbackend.ValidateMigrationCapability(createConfig); err != nil {
		return err
	}
	sourceSchema := firstNonEmptySyncJob(mapping.SourceSchema, source.Schema)
	sourceColsRes := executor.app.DBGetColumns(source.Config, source.Database, qualifyDataSyncJobObject(sourceSchema, mapping.SourceTable))
	if !sourceColsRes.Success {
		return fmt.Errorf("read source table %s before drop: %s", dataSyncJobMappingLabel(mapping), sourceColsRes.Message)
	}
	exists, err := executor.app.dataSyncTargetTableExists(target, mapping)
	if err != nil {
		return err
	}
	label := dataSyncJobMappingLabel(mapping)
	if exists {
		if reporter != nil {
			_ = reporter.ReportProgress(syncjob.RunProgress{
				Table:   label,
				Stage:   "dropping_target",
				Message: fmt.Sprintf("dropping existing target table %s before sync", label),
			})
		}
		targetSchema := firstNonEmptySyncJob(mapping.TargetSchema, target.Schema)
		targetObject := qualifyDataSyncJobObject(targetSchema, mapping.TargetTable)
		dropRes := executor.app.DropTable(target.Config, target.Database, targetObject)
		if !dropRes.Success {
			return fmt.Errorf("drop target table %s: %s", label, dropRes.Message)
		}
	}
	if definition.Kind == syncjob.JobKindReconcile {
		if _, err := executor.executeOneMapping(ctx, request.Run.ID, definition.Kind, createConfig, reporter); err != nil {
			return fmt.Errorf("recreate target table %s: %w", label, err)
		}
	}
	db.InvalidateSchemaCache(reusableTargetDB)
	return nil
}
