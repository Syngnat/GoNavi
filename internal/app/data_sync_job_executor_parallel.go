package app

import (
	"context"
	"fmt"
	"runtime"
	"strings"

	"GoNavi-Wails/internal/db"
	syncbackend "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/syncjob"
)

const (
	dataSyncConcurrencyPerCPU      = 8
	dataSyncMinAdaptiveConcurrency = 8
)

// resolveDataSyncTableConcurrency chooses the maximum adaptive worker count
// for multi-table snapshot sync. CPU cores provide a local guardrail; configured
// manual values and remaining tables can only lower that ceiling. Single-writer
// embedded engines stay serial.
func resolveDataSyncTableConcurrency(
	definition syncjob.JobDefinition,
	source, target resolvedDataSyncJobEndpoint,
	remaining int,
) int {
	if remaining <= 1 {
		return 1
	}
	if definition.Kind == syncjob.JobKindCompare || definition.Kind == syncjob.JobKindBackup {
		return 1
	}
	// TDengine super tables must be dropped/created before child tables that reference them.
	if isTDengineSyncConfig(target.Config) &&
		(definition.Options.DropTargetBeforeSync || (isTDengineSyncConfig(source.Config) && dataSyncJobStructureSyncEnabled(definition))) {
		return 1
	}
	if !endpointSupportsParallelTableSync(source.Config.Type) || !endpointSupportsParallelTableSync(target.Config.Type) {
		return 1
	}
	return resolveDataSyncTableConcurrencyForCPU(definition, source, target, remaining, runtime.GOMAXPROCS(0))
}

func resolveDataSyncTableConcurrencyForCPU(
	definition syncjob.JobDefinition,
	source, target resolvedDataSyncJobEndpoint,
	remaining int,
	cpuCores int,
) int {
	if remaining <= 1 {
		return 1
	}
	if definition.Kind == syncjob.JobKindCompare || definition.Kind == syncjob.JobKindBackup {
		return 1
	}
	// TDengine super tables must be dropped/created before child tables that reference them.
	if isTDengineSyncConfig(target.Config) &&
		(definition.Options.DropTargetBeforeSync || (isTDengineSyncConfig(source.Config) && dataSyncJobStructureSyncEnabled(definition))) {
		return 1
	}
	if !endpointSupportsParallelTableSync(source.Config.Type) || !endpointSupportsParallelTableSync(target.Config.Type) {
		return 1
	}
	limit := dataSyncCPUCeiling(cpuCores)
	configured := definition.Options.TableConcurrency
	if configured > 0 && configured < limit {
		limit = configured
	}
	if remaining < limit {
		return remaining
	}
	return limit
}

func dataSyncCPUCeiling(cpuCores int) int {
	if cpuCores < 1 {
		cpuCores = 1
	}
	limit := cpuCores * dataSyncConcurrencyPerCPU
	if limit < dataSyncMinAdaptiveConcurrency {
		limit = dataSyncMinAdaptiveConcurrency
	}
	if limit > syncjob.MaxTableConcurrency {
		limit = syncjob.MaxTableConcurrency
	}
	return limit
}

func endpointSupportsParallelTableSync(dbType string) bool {
	switch strings.ToLower(strings.TrimSpace(dbType)) {
	case "dameng", "dm", "dm8",
		"mysql", "mariadb", "oceanbase", "tidb", "starrocks", "doris", "diros", "goldendb",
		"postgres", "postgresql", "pg", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb",
		"oracle", "sqlserver", "mssql", "clickhouse", "hive", "tdengine":
		return true
	default:
		return false
	}
}

type dataSyncWorkerConns struct {
	sourceDB db.Database
	targetDB db.Database
}

func (w *dataSyncWorkerConns) close() {
	if w.sourceDB != nil {
		_ = w.sourceDB.Close()
		w.sourceDB = nil
	}
	if w.targetDB != nil {
		_ = w.targetDB.Close()
		w.targetDB = nil
	}
}

func (w *dataSyncWorkerConns) ensure(ctx context.Context, source, target resolvedDataSyncJobEndpoint) error {
	if w.sourceDB == nil {
		opened, err := syncbackend.OpenReusableDatabase(ctx, source.Config, source.Database)
		if err != nil {
			return fmt.Errorf("connect reusable source: %w", err)
		}
		w.sourceDB = opened
	}
	if w.targetDB == nil {
		opened, err := syncbackend.OpenReusableDatabase(ctx, target.Config, target.Database)
		if err != nil {
			w.close()
			return fmt.Errorf("connect reusable target: %w", err)
		}
		w.targetDB = opened
	}
	return nil
}

type snapshotMappingRunner func(
	ctx context.Context,
	index int,
	mapping syncjob.TableMapping,
	conns *dataSyncWorkerConns,
	onConcurrencyPressure dataSyncConcurrencyPressureHook,
) (syncjob.ExecutionOutcome, error)

func (executor appDataSyncJobExecutor) executeSnapshotMappings(
	ctx context.Context,
	request syncjob.ExecutionRequest,
	definition syncjob.JobDefinition,
	enabledMappings []syncjob.TableMapping,
	startIndex int,
	definitionHash string,
	source, target resolvedDataSyncJobEndpoint,
	reporter syncjob.RunReporter,
) (syncjob.ExecutionOutcome, error) {
	filteredReporter := newDataSyncThrottledReporter(reporter)

	runner := func(
		workCtx context.Context,
		index int,
		mapping syncjob.TableMapping,
		conns *dataSyncWorkerConns,
		onConcurrencyPressure dataSyncConcurrencyPressureHook,
	) (syncjob.ExecutionOutcome, error) {
		config, err := buildDataSyncJobEngineConfig(definition, request.Run.ID, source, target, mapping)
		if err != nil {
			return syncjob.ExecutionOutcome{}, err
		}
		if definition.Kind != syncjob.JobKindCompare {
			if err := ensureDataSyncTargetProtection(config); err != nil {
				return syncjob.ExecutionOutcome{}, err
			}
		}
		// Reuse per-worker connections when running multiple tables to avoid
		// opening/closing fresh source+target connections on every single table.
		if conns != nil {
			if err := conns.ensure(workCtx, source, target); err == nil {
				config.ReusableSourceDB = conns.sourceDB
				config.ReusableTargetDB = conns.targetDB
			} else {
				// Fall back cleanly to engine-managed connections so existing error semantics stay intact.
				conns.close()
			}
		}
		if definition.Options.DropTargetBeforeSync {
			if err := executor.prepareDataSyncDropRecreateMappingWithConns(
				workCtx, request, definition, mapping, source, target, reporter, config.ReusableSourceDB, config.ReusableTargetDB,
			); err != nil {
				if conns != nil {
					conns.close()
				}
				return syncjob.ExecutionOutcome{}, err
			}
		}
		configureDataSyncSnapshotErrorHandling(&config, definition, mapping, reporter)
		mappingOutcome, runErr := executeDataSyncMappingWithRetryWithHook(workCtx, definition, reporter, func() (syncjob.ExecutionOutcome, error) {
			attemptCfg := config
			if conns != nil {
				attemptCfg.ReusableSourceDB = nil
				attemptCfg.ReusableTargetDB = nil
				if conns.sourceDB != nil && conns.targetDB != nil {
					attemptCfg.ReusableSourceDB = conns.sourceDB
					attemptCfg.ReusableTargetDB = conns.targetDB
				} else if err := conns.ensure(workCtx, source, target); err == nil {
					attemptCfg.ReusableSourceDB = conns.sourceDB
					attemptCfg.ReusableTargetDB = conns.targetDB
				} else {
					conns.close()
				}
			}
			out, err := executor.executeOneMapping(workCtx, request.Run.ID, definition.Kind, attemptCfg, filteredReporter)
			if err != nil && conns != nil {
				// Drop potentially broken connections before any retry attempt.
				conns.close()
			}
			return out, err
		}, onConcurrencyPressure)
		return mappingOutcome, runErr
	}

	remaining := len(enabledMappings) - startIndex
	workerCount := resolveDataSyncTableConcurrency(definition, source, target, remaining)
	return runSnapshotMappingsPool(
		ctx, request, definition, enabledMappings, startIndex, definitionHash, workerCount, reporter, runner,
	)
}
