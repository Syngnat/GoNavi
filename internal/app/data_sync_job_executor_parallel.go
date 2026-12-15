package app

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/db"
	syncbackend "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/syncjob"
)

// resolveDataSyncTableConcurrency chooses a safe worker count for multi-table
// snapshot sync. Client/server SQL engines use the configured table concurrency
// (default 4, max 16) while single-writer embedded engines stay serial.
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
	if !endpointSupportsParallelTableSync(source.Config.Type) || !endpointSupportsParallelTableSync(target.Config.Type) {
		return 1
	}
	limit := definition.Options.TableConcurrency
	if limit <= 0 {
		limit = syncjob.DefaultTableConcurrency
	}
	if limit > syncjob.MaxTableConcurrency {
		limit = syncjob.MaxTableConcurrency
	}
	if remaining < limit {
		return remaining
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
	runner := func(
		workCtx context.Context,
		index int,
		mapping syncjob.TableMapping,
		conns *dataSyncWorkerConns,
		onConcurrencyPressure dataSyncConcurrencyPressureHook,
	) (syncjob.ExecutionOutcome, error) {
		tableLabel := dataSyncJobMappingLabel(mapping)
		if err := reporter.ReportProgress(syncjob.RunProgress{
			Current: index,
			Total:   len(enabledMappings),
			Table:   tableLabel,
			Stage:   "running",
			Message: fmt.Sprintf("running mapping %d/%d", index+1, len(enabledMappings)),
		}); err != nil {
			return syncjob.ExecutionOutcome{}, err
		}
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
			out, err := executor.executeOneMapping(workCtx, request.Run.ID, definition.Kind, attemptCfg, reporter)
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
