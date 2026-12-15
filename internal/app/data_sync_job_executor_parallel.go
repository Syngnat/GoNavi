package app

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	"GoNavi-Wails/internal/db"
	syncbackend "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/syncjob"
)

const defaultDataSyncTableConcurrency = 4

// resolveDataSyncTableConcurrency chooses a safe worker count for multi-table
// snapshot sync. Client/server SQL engines run up to 4 tables in parallel while
// single-writer embedded engines (SQLite/DuckDB) and special bridges stay serial.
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
	if remaining < defaultDataSyncTableConcurrency {
		return remaining
	}
	return defaultDataSyncTableConcurrency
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
		mappingOutcome, runErr := executeDataSyncMappingWithRetry(workCtx, definition, reporter, func() (syncjob.ExecutionOutcome, error) {
			attemptCfg := config
			if conns != nil && (conns.sourceDB == nil || conns.targetDB == nil) {
				if err := conns.ensure(workCtx, source, target); err == nil {
					attemptCfg.ReusableSourceDB = conns.sourceDB
					attemptCfg.ReusableTargetDB = conns.targetDB
				}
			}
			out, err := executor.executeOneMapping(workCtx, request.Run.ID, definition.Kind, attemptCfg, reporter)
			if err != nil && conns != nil {
				// Drop potentially broken connections before any retry attempt.
				conns.close()
			}
			return out, err
		})
		return mappingOutcome, runErr
	}

	remaining := len(enabledMappings) - startIndex
	workerCount := resolveDataSyncTableConcurrency(definition, source, target, remaining)
	return runSnapshotMappingsPool(
		ctx, request, definition, enabledMappings, startIndex, definitionHash, workerCount, reporter, runner,
	)
}

func runSnapshotMappingsPool(
	ctx context.Context,
	request syncjob.ExecutionRequest,
	definition syncjob.JobDefinition,
	enabledMappings []syncjob.TableMapping,
	startIndex int,
	definitionHash string,
	workerCount int,
	reporter syncjob.RunReporter,
	runner snapshotMappingRunner,
) (syncjob.ExecutionOutcome, error) {
	if workerCount < 1 {
		workerCount = 1
	}
	remaining := len(enabledMappings) - startIndex
	if remaining <= 0 {
		return syncjob.ExecutionOutcome{Message: "data sync job completed"}, nil
	}
	if workerCount > remaining {
		workerCount = remaining
	}

	workCtx, cancelWork := context.WithCancel(ctx)
	defer cancelWork()

	jobs := make(chan int, remaining)
	for index := startIndex; index < len(enabledMappings); index++ {
		jobs <- index
	}
	close(jobs)

	var (
		mu                  sync.Mutex
		checkpointMu        sync.Mutex
		outcome             syncjob.ExecutionOutcome
		completed           = make([]bool, len(enabledMappings))
		nextContiguous      = startIndex
		persistedContiguous = startIndex
		completedCount      = startIndex
		firstErr            error
		checkpointError     error
	)

	var wg sync.WaitGroup
	for w := 0; w < workerCount; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			conns := &dataSyncWorkerConns{}
			defer conns.close()

			for index := range jobs {
				if err := workCtx.Err(); err != nil {
					mu.Lock()
					if firstErr == nil {
						firstErr = err
					}
					mu.Unlock()
					return
				}
				mapping := enabledMappings[index]
				tableLabel := dataSyncJobMappingLabel(mapping)
				mappingOutcome, runErr := runner(workCtx, index, mapping, conns)

				mu.Lock()
				outcome.RowsInserted += mappingOutcome.RowsInserted
				outcome.RowsUpdated += mappingOutcome.RowsUpdated
				outcome.RowsDeleted += mappingOutcome.RowsDeleted
				outcome.RowsFailed += mappingOutcome.RowsFailed
				if runErr != nil {
					if firstErr == nil {
						firstErr = runErr
						cancelWork()
					}
					mu.Unlock()
					return
				}
				completed[index] = true
				completedCount++
				prevContiguous := nextContiguous
				for nextContiguous < len(enabledMappings) && completed[nextContiguous] {
					nextContiguous++
				}
				saveNext := nextContiguous
				advanced := nextContiguous > prevContiguous
				doneNow := completedCount
				mu.Unlock()

				if advanced {
					checkpointMu.Lock()
					var saveErr error
					if saveNext > persistedContiguous {
						cursor, _ := json.Marshal(dataSyncMappingCursor{NextMapping: saveNext})
						saveErr = reporter.SaveCheckpoint(syncjob.Checkpoint{
							Version:       1,
							Kind:          "resume",
							Table:         tableLabel,
							Phase:         "mapping_completed",
							CursorType:    "mapping_index",
							Cursor:        cursor,
							BatchSequence: int64(saveNext),
							SchemaHash:    definitionHash,
						})
						if saveErr == nil {
							persistedContiguous = saveNext
						}
					}
					checkpointMu.Unlock()
					if saveErr != nil {
						mu.Lock()
						if checkpointError == nil {
							checkpointError = fmt.Errorf("persist mapping checkpoint: %w", saveErr)
							cancelWork()
						}
						mu.Unlock()
						return
					}
				}
				if err := reporter.ReportProgress(syncjob.RunProgress{
					Current: doneNow,
					Total:   len(enabledMappings),
					Table:   tableLabel,
					Stage:   "completed",
				}); err != nil {
					mu.Lock()
					if firstErr == nil {
						firstErr = err
						cancelWork()
					}
					mu.Unlock()
					return
				}
			}
		}()
	}

	wg.Wait()

	hasResumeCheckpoint := nextContiguous > 0 || request.Checkpoint != nil
	if checkpointError != nil {
		outcome.Resumable = true
		return outcome, checkpointError
	}
	if firstErr != nil {
		outcome.Resumable = hasResumeCheckpoint &&
			dataSyncJobMappingRetrySafe(definition) &&
			!db.IsWriteOutcomeUnknown(firstErr)
		return outcome, firstErr
	}
	outcome.Message = "data sync job completed"
	return outcome, nil
}
