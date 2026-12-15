package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"GoNavi-Wails/internal/db"
	syncbackend "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/syncjob"
)

type appDataSyncJobExecutor struct {
	app *App
}

type dataSyncMappingCursor struct {
	NextMapping int `json:"nextMapping"`
}

const dataSyncWatermarkStateVersion = 1

// errDataSyncWatermarkCheckpointStale marks a checkpoint written for another plan revision.
// It is not an execution failure: the window simply restarts from the beginning.
var errDataSyncWatermarkCheckpointStale = errors.New("watermark checkpoint plan hash does not match the current task")

type dataSyncWatermarkState struct {
	Version  int                                    `json:"version"`
	Mappings map[string]syncbackend.WatermarkCursor `json:"mappings"`
}

func (executor appDataSyncJobExecutor) executeWatermarkJob(
	ctx context.Context,
	request syncjob.ExecutionRequest,
	definition syncjob.JobDefinition,
	mappings []syncjob.TableMapping,
	source resolvedDataSyncJobEndpoint,
	target resolvedDataSyncJobEndpoint,
	reporter syncjob.RunReporter,
) (syncjob.ExecutionOutcome, error) {
	definitionHash, err := dataSyncJobDefinitionHash(definition)
	if err != nil {
		return syncjob.ExecutionOutcome{}, err
	}
	state, sequence, err := decodeDataSyncWatermarkState(request.Checkpoint, definition, definitionHash)
	if err != nil {
		// A checkpoint written for a different plan revision can never be replayed, and resume is
		// rejected by the lineage check as well. Treat it as stale: start a fresh window instead of
		// failing every future run until someone pauses the task and clears the checkpoint by hand.
		if errors.Is(err, errDataSyncWatermarkCheckpointStale) {
			_ = reporter.Emit(syncjob.RunEventLog, "watermark checkpoint was written for a different task plan; starting a fresh window", mustJSON(map[string]interface{}{"level": "warn"}))
			state = dataSyncWatermarkState{Version: dataSyncWatermarkStateVersion, Mappings: make(map[string]syncbackend.WatermarkCursor)}
			sequence = 0
		} else {
			return syncjob.ExecutionOutcome{Resumable: true}, err
		}
	}
	outcome := syncjob.ExecutionOutcome{Resumable: true}
	for index, mapping := range mappings {
		if err := ctx.Err(); err != nil {
			return outcome, err
		}
		if mapping.Watermark == nil {
			return outcome, fmt.Errorf("mapping %s has no watermark definition", dataSyncJobMappingLabel(mapping))
		}
		config, err := buildDataSyncJobEngineConfig(definition, request.Run.ID, source, target, mapping)
		if err != nil {
			return outcome, err
		}
		if err := ensureDataSyncTargetProtection(config); err != nil {
			return outcome, err
		}
		mappingID := dataSyncJobMappingLabel(mapping)
		tieBreakers := mapping.Watermark.TieBreakerColumns
		if len(tieBreakers) == 0 {
			tieBreakers = mapping.KeyColumns
		}
		var cursor *syncbackend.WatermarkCursor
		if persisted, exists := state.Mappings[mappingID]; exists {
			copy := persisted
			cursor = &copy
		}
		if err := reporter.ReportProgress(syncjob.RunProgress{
			Current: index,
			Total:   len(mappings),
			Table:   mappingID,
			Stage:   "watermark",
			Message: fmt.Sprintf("running watermark mapping %d/%d", index+1, len(mappings)),
		}); err != nil {
			return outcome, err
		}

		mappingOutcome, runErr := executor.executeWatermarkMappingWithRetry(ctx, definition, config, mapping, cursor, tieBreakers, definitionHash, &state, &sequence, reporter)
		outcome.RowsInserted += mappingOutcome.RowsInserted
		outcome.RowsUpdated += mappingOutcome.RowsUpdated
		outcome.RowsFailed += mappingOutcome.RowsFailed
		if runErr != nil {
			if db.IsWriteOutcomeUnknown(runErr) {
				outcome.Resumable = false
			}
			return outcome, runErr
		}
		if err := reporter.ReportProgress(syncjob.RunProgress{
			Current: index + 1,
			Total:   len(mappings),
			Table:   mappingID,
			Stage:   "completed",
		}); err != nil {
			return outcome, err
		}
	}
	outcome.Message = "watermark data sync job completed"
	outcome.Resumable = false
	return outcome, nil
}

func (executor appDataSyncJobExecutor) executeWatermarkMappingWithRetry(
	ctx context.Context,
	definition syncjob.JobDefinition,
	config syncbackend.SyncConfig,
	mapping syncjob.TableMapping,
	cursor *syncbackend.WatermarkCursor,
	tieBreakers []string,
	definitionHash string,
	state *dataSyncWatermarkState,
	sequence *int64,
	reporter syncjob.RunReporter,
) (syncjob.ExecutionOutcome, error) {
	maxAttempts := definition.Options.MaxRetries + 1
	if maxAttempts < 1 {
		maxAttempts = 1
	}
	backoff := time.Duration(definition.Options.RetryBackoffMillis) * time.Millisecond
	mappingID := dataSyncJobMappingLabel(mapping)
	outcome := syncjob.ExecutionOutcome{Resumable: true}
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		if persisted, exists := state.Mappings[mappingID]; exists {
			copy := persisted
			cursor = &copy
		}
		engine := syncbackend.NewSyncEngine(syncbackend.Reporter{
			OnLog: func(event syncbackend.SyncLogEvent) {
				_ = reporter.Emit(syncjob.RunEventLog, event.Message, mustJSON(map[string]interface{}{"level": event.Level, "ts": event.Ts}))
			},
			OnProgress: func(event syncbackend.SyncProgressEvent) {
				_ = reporter.Emit(syncjob.RunEventProgress, event.Stage, mustJSON(event))
			},
		})
		result := engine.RunWatermarkSync(ctx, syncbackend.WatermarkSyncRequest{
			Sync:              config,
			Table:             strings.TrimSpace(mapping.SourceTable),
			WatermarkColumn:   mapping.Watermark.Column,
			TieBreakerColumns: tieBreakers,
			Cursor:            cursor,
			BatchSize:         definition.Options.BatchSize,
		}, func(checkpointCtx context.Context, event syncbackend.WatermarkCheckpoint) error {
			nextState := cloneDataSyncWatermarkState(*state)
			nextState.Mappings[mappingID] = event.Cursor
			payload, err := json.Marshal(nextState)
			if err != nil {
				return err
			}
			watermark, err := json.Marshal(event.Cursor)
			if err != nil {
				return err
			}
			nextSequence := *sequence + 1
			if err := reporter.SaveCheckpoint(syncjob.Checkpoint{
				Version:       1,
				Kind:          "watermark",
				Table:         mappingID,
				Phase:         "batch_committed",
				CursorType:    "watermark_map",
				Cursor:        payload,
				Watermark:     watermark,
				BatchSequence: nextSequence,
				SchemaHash:    definitionHash,
			}); err != nil {
				return err
			}
			*state = nextState
			*sequence = nextSequence
			outcome.RowsInserted += int64(event.RowsInserted)
			outcome.RowsUpdated += int64(event.RowsUpdated)
			return reporter.ReportProgress(syncjob.RunProgress{
				Table:   mappingID,
				Stage:   "checkpoint",
				Message: fmt.Sprintf("watermark batch %d committed", event.Batch),
			})
		})
		if result.Success {
			outcome.Resumable = false
			return outcome, nil
		}
		if result.OutcomeUnknown {
			// Keep the batches this run already confirmed so the failed record does not under-report
			// writes; only resumability is dropped, because replaying an unknown outcome is unsafe.
			outcome.Resumable = false
			return outcome, db.MarkWriteOutcomeUnknown(errors.New(result.Message))
		}
		// A deterministic failure (missing table, unknown column, unsupported dialect) cannot
		// improve by replaying the same window; stop immediately instead of burning the retry
		// budget and the backoff schedule.
		runErr := dataSyncExecutionError(result.Message)
		if dataSyncJobMappingErrorIsPermanent(runErr) {
			return outcome, runErr
		}
		if result.Cancelled || ctx.Err() != nil || attempt == maxAttempts {
			if ctx.Err() != nil {
				return outcome, ctx.Err()
			}
			return outcome, runErr
		}
		_ = reporter.Emit(syncjob.RunEventLog, fmt.Sprintf("watermark attempt %d failed; retrying", attempt), mustJSON(map[string]interface{}{
			"level":   "warn",
			"attempt": attempt,
			"error":   result.Message,
		}))
		if err := waitDataSyncRetry(ctx, backoff); err != nil {
			return outcome, err
		}
		if backoff > 0 && backoff < 30*time.Second {
			backoff *= 2
			if backoff > 30*time.Second {
				backoff = 30 * time.Second
			}
		}
	}
	return outcome, errors.New("watermark retry loop exhausted")
}

func decodeDataSyncWatermarkState(checkpoint *syncjob.Checkpoint, definition syncjob.JobDefinition, definitionHash string) (dataSyncWatermarkState, int64, error) {
	state := dataSyncWatermarkState{Version: dataSyncWatermarkStateVersion, Mappings: make(map[string]syncbackend.WatermarkCursor)}
	if checkpoint == nil {
		return state, 0, nil
	}
	if checkpoint.Kind != "watermark" || checkpoint.CursorType != "watermark_map" {
		return state, 0, errors.New("checkpoint type is incompatible with watermark execution")
	}
	if !secureTextEqual(checkpoint.SchemaHash, definitionHash) {
		return state, 0, errDataSyncWatermarkCheckpointStale
	}
	if err := json.Unmarshal(checkpoint.Cursor, &state); err != nil {
		return state, 0, fmt.Errorf("decode watermark checkpoint: %w", err)
	}
	if state.Version != dataSyncWatermarkStateVersion || state.Mappings == nil {
		return state, 0, fmt.Errorf("unsupported watermark checkpoint state version %d", state.Version)
	}
	return state, checkpoint.BatchSequence, nil
}

func cloneDataSyncWatermarkState(input dataSyncWatermarkState) dataSyncWatermarkState {
	result := dataSyncWatermarkState{Version: input.Version, Mappings: make(map[string]syncbackend.WatermarkCursor, len(input.Mappings))}
	for key, cursor := range input.Mappings {
		copy := cursor
		copy.TieBreakerColumns = append([]string(nil), cursor.TieBreakerColumns...)
		copy.TieBreakers = append([]syncbackend.WatermarkCursorValue(nil), cursor.TieBreakers...)
		result.Mappings[key] = copy
	}
	return result
}

func waitDataSyncRetry(ctx context.Context, delay time.Duration) error {
	if delay <= 0 {
		return ctx.Err()
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func validateDataSyncJobEndpointDrift(definition syncjob.JobDefinition, source, target resolvedDataSyncJobEndpoint) error {
	if expected := strings.TrimSpace(definition.Source.Fingerprint); expected == "" {
		return errors.New("source endpoint has not passed persisted preflight")
	} else if !secureTextEqual(expected, source.Fingerprint) {
		return errors.New("source connection changed after preflight; run preflight again")
	}
	if expected := strings.TrimSpace(definition.Target.Fingerprint); expected == "" {
		return errors.New("target endpoint has not passed persisted preflight")
	} else if !secureTextEqual(expected, target.Fingerprint) {
		return errors.New("target connection changed after preflight; run preflight again")
	}
	return nil
}

func dataSyncJobResumeIndex(request syncjob.ExecutionRequest, mappings []syncjob.TableMapping) (int, error) {
	checkpoint := request.Checkpoint
	if checkpoint == nil {
		return 0, nil
	}
	useCheckpoint := request.Run.Trigger == syncjob.RunTriggerResume ||
		(request.Run.Trigger == syncjob.RunTriggerSchedule && request.Definition.ResumePolicy == "auto")
	if !useCheckpoint {
		return 0, nil
	}
	if checkpoint.Kind != "resume" || checkpoint.CursorType != "mapping_index" {
		return 0, errors.New("checkpoint type is incompatible with snapshot execution")
	}
	var cursor dataSyncMappingCursor
	if err := json.Unmarshal(checkpoint.Cursor, &cursor); err != nil {
		return 0, fmt.Errorf("decode mapping checkpoint: %w", err)
	}
	if cursor.NextMapping < 0 || cursor.NextMapping > len(mappings) {
		return 0, errors.New("checkpoint mapping index is outside the current task")
	}
	definitionHash, err := dataSyncJobDefinitionHash(request.Definition)
	if err != nil {
		return 0, err
	}
	if !secureTextEqual(checkpoint.SchemaHash, definitionHash) {
		return 0, errors.New("checkpoint plan hash does not match the current task")
	}
	return cursor.NextMapping, nil
}

func (executor appDataSyncJobExecutor) executeMappingWithRetry(ctx context.Context, runID string, definition syncjob.JobDefinition, config syncbackend.SyncConfig, reporter syncjob.RunReporter) (syncjob.ExecutionOutcome, error) {
	return executeDataSyncMappingWithRetry(ctx, definition, reporter, func() (syncjob.ExecutionOutcome, error) {
		return executor.executeOneMapping(ctx, runID, definition.Kind, config, reporter)
	})
}

func executeDataSyncMappingWithRetry(ctx context.Context, definition syncjob.JobDefinition, reporter syncjob.RunReporter, operation func() (syncjob.ExecutionOutcome, error)) (syncjob.ExecutionOutcome, error) {
	maxAttempts := definition.Options.MaxRetries + 1
	if maxAttempts < 1 {
		maxAttempts = 1
	}
	if !dataSyncJobMappingRetrySafe(definition) {
		// An append/insert-only retry can duplicate a batch that reached a
		// non-transactional target before the driver reported its error.
		maxAttempts = 1
	}
	backoff := time.Duration(definition.Options.RetryBackoffMillis) * time.Millisecond
	// A retry re-executes the whole mapping; batches the previous attempt already committed are
	// skipped by the diff on replay and would never be counted again, so their rows are carried
	// forward instead of being replaced by the last attempt's numbers.
	committed := syncjob.ExecutionOutcome{}
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		if err := ctx.Err(); err != nil {
			return syncjob.ExecutionOutcome{Resumable: true}, err
		}
		result, err := operation()
		result.RowsInserted += committed.RowsInserted
		result.RowsUpdated += committed.RowsUpdated
		result.RowsDeleted += committed.RowsDeleted
		result.RowsFailed += committed.RowsFailed
		if err == nil {
			return result, nil
		}
		if db.IsWriteOutcomeUnknown(err) {
			result.Resumable = false
			return result, err
		}
		if dataSyncJobMappingErrorIsPermanent(err) {
			return result, err
		}
		if attempt == maxAttempts || ctx.Err() != nil {
			return result, err
		}
		committed = result
		_ = reporter.Emit(syncjob.RunEventLog, fmt.Sprintf("mapping attempt %d failed; retrying", attempt), mustJSON(map[string]interface{}{
			"level":   "warn",
			"attempt": attempt,
			"error":   err.Error(),
		}))
		if backoff > 0 {
			timer := time.NewTimer(backoff)
			select {
			case <-ctx.Done():
				timer.Stop()
				return result, ctx.Err()
			case <-timer.C:
			}
			if backoff < 30*time.Second {
				backoff *= 2
				if backoff > 30*time.Second {
					backoff = 30 * time.Second
				}
			}
		}
	}
	return syncjob.ExecutionOutcome{}, errors.New("data sync retry loop exhausted")
}

func dataSyncJobMappingRetrySafe(definition syncjob.JobDefinition) bool {
	return !strings.EqualFold(strings.TrimSpace(definition.Options.SyncMode), "insert_only")
}

// errDataSyncExecutionFailed gives a failed run a stable identity. The sync engine reports
// failures as text, so the original error object no longer exists here; wrapping the message
// with a sentinel keeps errors.Is usable, and a message that matches the permanent-failure
// patterns is marked permanent so the manager can pause the task instead of replaying a
// definition that can never succeed.
var errDataSyncExecutionFailed = errors.New("data sync execution failed")

func dataSyncExecutionError(message string) error {
	err := fmt.Errorf("%s: %w", message, errDataSyncExecutionFailed)
	if dataSyncJobMappingErrorIsPermanent(errors.New(message)) {
		return syncjob.MarkPermanentExecutionError(err)
	}
	return err
}

// dataSyncJobMappingErrorIsPermanent recognizes errors that can never improve
// by replaying a mapping. In particular, retrying malformed target DDL merely
// repeats a database parser failure and obscures the actionable error.
func dataSyncJobMappingErrorIsPermanent(err error) bool {
	if err == nil {
		return false
	}
	message := strings.ToLower(err.Error())
	return strings.Contains(message, "syntax") ||
		strings.Contains(message, "语法") ||
		strings.Contains(message, "error -2007")
}

func (executor appDataSyncJobExecutor) executeOneMapping(ctx context.Context, runID string, kind syncjob.JobKind, config syncbackend.SyncConfig, reporter syncjob.RunReporter) (syncjob.ExecutionOutcome, error) {
	reporterAdapter := syncbackend.Reporter{
		OnLog: func(event syncbackend.SyncLogEvent) {
			_ = reporter.Emit(syncjob.RunEventLog, event.Message, mustJSON(map[string]interface{}{
				"level": event.Level,
				"ts":    event.Ts,
			}))
		},
		OnProgress: func(event syncbackend.SyncProgressEvent) {
			_ = reporter.Emit(syncjob.RunEventProgress, event.Stage, mustJSON(event))
		},
	}
	engine := syncbackend.NewSyncEngine(reporterAdapter)
	if kind == syncjob.JobKindCompare {
		if err := ctx.Err(); err != nil {
			return syncjob.ExecutionOutcome{Resumable: true}, err
		}
		analysis := engine.Analyze(config)
		if !analysis.Success {
			return syncjob.ExecutionOutcome{}, errors.New(analysis.Message)
		}
		if err := ctx.Err(); err != nil {
			return syncjob.ExecutionOutcome{Resumable: true}, err
		}
		_ = reporter.Emit(syncjob.RunEventLog, analysis.Message, mustJSON(analysis))
		return syncjob.ExecutionOutcome{Message: analysis.Message}, nil
	}
	result := engine.RunSyncContext(ctx, config)
	// RowsSkipped counts rows the run deliberately isolated under errorPolicy=skip_row. They are
	// already recorded one by one in data_sync_error_rows, so folding them into RowsFailed would
	// misreport a policy-driven skip as a failure: it marks the run partial and, for incremental
	// snapshots, keeps the resume checkpoint that the next scheduled run would then consume from
	// its end index. Genuine failures abort the mapping and surface through the error below.
	outcome := syncjob.ExecutionOutcome{
		RowsInserted: int64(result.RowsInserted),
		RowsUpdated:  int64(result.RowsUpdated),
		RowsDeleted:  int64(result.RowsDeleted),
		Message:      result.Message,
		Resumable:    !result.Success && !result.OutcomeUnknown && !strings.EqualFold(strings.TrimSpace(config.Mode), "insert_only"),
	}
	if !result.Success {
		if result.OutcomeUnknown {
			return outcome, db.MarkWriteOutcomeUnknown(errors.New(result.Message))
		}
		if result.Cancelled && ctx.Err() != nil {
			return outcome, ctx.Err()
		}
		return outcome, dataSyncExecutionError(result.Message)
	}
	return outcome, nil
}

func buildDataSyncJobEngineConfig(definition syncjob.JobDefinition, runID string, source, target resolvedDataSyncJobEndpoint, mapping syncjob.TableMapping) (syncbackend.SyncConfig, error) {
	if strings.TrimSpace(mapping.Filter) != "" {
		return syncbackend.SyncConfig{}, errors.New("table filter execution is not available; remove the filter or use a query sink task")
	}
	sourceTable := strings.TrimSpace(mapping.SourceTable)
	if mapping.SourceSchema != "" {
		sourceTable = strings.TrimSpace(mapping.SourceSchema) + "." + sourceTable
	}
	effectiveSyncMode := dataSyncJobEffectiveSyncMode(definition)
	config := syncbackend.SyncConfig{
		SourceConfig:         source.Config,
		TargetConfig:         target.Config,
		SourceDatabase:       source.Database,
		TargetDatabase:       target.Database,
		TargetSchema:         firstNonEmptySyncJob(mapping.TargetSchema, target.Schema),
		Tables:               []string{sourceTable},
		Content:              definition.Options.Content,
		Mode:                 effectiveSyncMode,
		JobID:                runID,
		BatchSize:            definition.Options.BatchSize,
		RowErrorPolicy:       string(definition.Options.ErrorPolicy),
		AutoAddColumns:       definition.AutoAddColumnsEnabled(),
		TargetTableStrategy:  dataSyncJobEffectiveTargetTableStrategy(definition, mapping),
		CreateIndexes:        definition.Options.CreateIndexes,
		DropTargetBeforeSync: definition.Options.DropTargetBeforeSync,
		TableOptions: map[string]syncbackend.TableOptions{
			sourceTable: {
				Insert: true,
				Update: effectiveSyncMode == "insert_update",
				Delete: definition.Options.PropagateDeletes,
			},
		},
	}
	if definition.Kind == syncjob.JobKindQuerySink {
		config.SourceQuery = definition.SourceQuery
		engineMapping, err := buildEngineObjectMapping(mapping)
		if err != nil {
			return syncbackend.SyncConfig{}, err
		}
		engineMapping.Source = syncbackend.SyncObjectRef{Name: "__query_result__"}
		config.Mappings = []syncbackend.SyncObjectMapping{engineMapping}
		config.Tables = nil
		config.TargetSchema = firstNonEmptySyncJob(mapping.TargetSchema, target.Schema)
		config.AutoAddColumns = false
		config.CreateIndexes = false
		config.TargetTableStrategy = "existing_only"
		config.TableOptions = map[string]syncbackend.TableOptions{
			"__query_result__": {
				Insert: true,
				Update: effectiveSyncMode == "insert_update",
				Delete: false,
			},
		}
		return config, nil
	}
	if definition.Kind == syncjob.JobKindReconcile {
		if strings.EqualFold(strings.TrimSpace(definition.Options.Content), "schema") {
			config.Content = "schema"
		} else {
			// 缺失的目标表（或开启同步前删表重建的表）由写前步骤建好，数据阶段只写已有表。
			config.TargetTableStrategy = "existing_only"
			config.CreateIndexes = false
			if definition.Options.DropTargetBeforeSync {
				config.AutoAddColumns = false
			}
		}
	} else if definition.Kind == syncjob.JobKindMigration && definition.Options.DropTargetBeforeSync {
		// 同步前删表后，目标表必须按源表结构重建，避免旧映射上的 existing_only 阻止建表。
		config.TargetTableStrategy = "smart"
		config.AutoAddColumns = false
	}
	needsExplicitProjection := dataSyncJobMappingNeedsExplicitProjection(definition, mapping)
	hasExplicitColumnOrFilter := len(mapping.Columns) > 0 || strings.TrimSpace(mapping.Filter) != ""
	if !hasExplicitColumnOrFilter {
		if definition.Options.DropTargetBeforeSync {
			// 同步前已删除并重建目标表为空表：即使跨 Schema（如 XC_YTH -> YTH）或源表无物理主键，
			// 目标表也没有历史行可做行级比对，必须允许直接按追加写入灌入全部源数据。
			config.ExistingTargetInsertWithoutKey = true
		} else if definition.Kind == syncjob.JobKindReconcile {
			// 本可自动建表的映射遇到已存在的目标表时，用户预期仍是「把源数据灌进去」，
			// 而不是行级差异同步；无物理主键时差异无从谈起，允许引擎降级为追加写入。
			// 跨 Schema 映射（无显式字段投影或行过滤）同样适用该规则。
			capability := syncbackend.ResolveMigrationCapability(source.Config, target.Config)
			config.ExistingTargetInsertWithoutKey = dataSyncJobMappingCanCreateTarget(definition, mapping, capability)
		}
	}
	if definition.Kind == syncjob.JobKindReconcile &&
		definition.AutoAddColumnsEnabled() &&
		!needsExplicitProjection &&
		!definition.Options.DropTargetBeforeSync &&
		!strings.EqualFold(strings.TrimSpace(definition.Options.Content), "schema") {
		// 对账（差异同步）任务开启了「自动补字段」：引擎只有按结构同步内容运行才允许补齐目标缺失字段。
		// 目标表策略仍由任务/映射决定（默认 existing_only，不会建表）；显式字段映射仍保持仅数据，
		// 因为引擎对显式映射 + 结构内容是拒绝的；仅结构任务不得被放大成「结构+数据」。
		config.Content = "both"
	}
	if needsExplicitProjection || dataSyncJobMappingNeedsIdentityObjectRemap(mapping) {
		engineMapping, err := buildEngineObjectMapping(mapping)
		if err != nil {
			return syncbackend.SyncConfig{}, err
		}
		config.Mappings = []syncbackend.SyncObjectMapping{engineMapping}
		if needsExplicitProjection {
			config.AutoAddColumns = false
			config.CreateIndexes = false
			config.TargetTableStrategy = "existing_only"
		}
		// Schema-only mapped tasks still need the migration planner to see
		// missing source columns. Data mappings keep the historical fail-closed
		// behavior for explicit projections.
		if strings.EqualFold(strings.TrimSpace(definition.Options.Content), "schema") {
			config.AutoAddColumns = definition.AutoAddColumnsEnabled()
		}
	}
	if definition.Kind == syncjob.JobKindCompare {
		// 只读对比：目标缺表要按整表差异返回，不能沿用写任务的缺表早退。
		config.CompareOnly = true
	}
	return config, nil
}

func dataSyncJobEffectiveSyncMode(definition syncjob.JobDefinition) string {
	switch strings.ToLower(strings.TrimSpace(definition.Options.SyncMode)) {
	case "insert_only":
		return "insert_only"
	case "full_overwrite":
		return "full_overwrite"
	default:
		return "insert_update"
	}
}

func dataSyncJobMappingNeedsExplicitProjection(definition syncjob.JobDefinition, mapping syncjob.TableMapping) bool {
	// 结构型迁移任务（同名表 + schema/both 内容）允许走隐式路径：
	// 运行时引擎会按物理主键做行匹配与差异回填，UI 自动填充的识别列
	// 恰好就是源表主键元数据，二者等价；若因 KeyColumns 降级为显式投影，
	// 引擎会强制关闭 AutoAddColumns，导致目标缺列永远不被补齐（issue #1014）。
	structureMigration := dataSyncJobStructureSyncEnabled(definition)
	if len(mapping.Columns) > 0 ||
		(len(mapping.KeyColumns) > 0 && !structureMigration) ||
		(!strings.EqualFold(strings.TrimSpace(mapping.SourceTable), strings.TrimSpace(mapping.TargetTable)) && !structureMigration) {
		return true
	}

	if strings.TrimSpace(mapping.TargetSchema) == "" || strings.EqualFold(
		strings.TrimSpace(mapping.SourceSchema),
		strings.TrimSpace(mapping.TargetSchema),
	) {
		return false
	}

	// The legacy migration planner must see the source and target schemas so it
	// can inspect the target table and emit ALTER TABLE statements. Explicit
	// mappings are intentionally rejected by the sync engine for schema/both
	// content, so only structure-capable migration tasks may omit the mapping.
	return !dataSyncJobStructureSyncEnabled(definition)
}

// dataSyncJobMappingNeedsIdentityObjectRemap reports the one kind of object
// mapping that remains compatible with the migration planner: source and
// target have different names, but the columns are still copied verbatim.
// The planner needs this object mapping to create the requested target name;
// it is deliberately not an explicit field projection.
func dataSyncJobMappingNeedsIdentityObjectRemap(mapping syncjob.TableMapping) bool {
	return strings.TrimSpace(mapping.SourceTable) != strings.TrimSpace(mapping.TargetTable)
}

// dataSyncJobEffectiveTargetTableStrategy preserves the task-level strategy for
// implicit structure migrations. Older saved definitions may contain a mapping
// level existing_only value even though the task itself was configured for
// smart/auto_create; treating that stale value as authoritative blocks valid
// MySQL -> Dameng (and other cross-dialect) auto-create plans.
func dataSyncJobEffectiveTargetTableStrategy(definition syncjob.JobDefinition, mapping syncjob.TableMapping) string {
	mappingStrategy := firstNonEmptySyncJob(mapping.TargetTableStrategy)
	taskStrategy := firstNonEmptySyncJob(definition.Options.TargetTableStrategy)
	if mapping.TargetTableStrategyExplicit && mappingStrategy != "" {
		return mappingStrategy
	}
	if mappingStrategy == "existing_only" &&
		taskStrategy != "" && taskStrategy != "existing_only" &&
		!dataSyncJobMappingNeedsExplicitProjection(definition, mapping) {
		return taskStrategy
	}
	return firstNonEmptySyncJob(mappingStrategy, taskStrategy)
}

// dataSyncJobStructureSyncEnabled 判定任务是否会让引擎同步结构（至少补齐目标缺失字段）：
// 迁移任务看同步内容是否含结构；对账任务只在显式开启「自动补字段」时才会。
func dataSyncJobStructureSyncEnabled(definition syncjob.JobDefinition) bool {
	switch definition.Kind {
	case syncjob.JobKindMigration:
		return dataSyncJobMigrationAllowsSchemaChanges(definition)
	case syncjob.JobKindReconcile:
		return definition.AutoAddColumnsEnabled() || dataSyncJobMigrationAllowsSchemaChanges(definition)
	default:
		return false
	}
}

func dataSyncJobMigrationAllowsSchemaChanges(definition syncjob.JobDefinition) bool {
	switch strings.ToLower(strings.TrimSpace(definition.Options.Content)) {
	case "schema", "both":
		return true
	default:
		return false
	}
}

func buildEngineObjectMapping(mapping syncjob.TableMapping) (syncbackend.SyncObjectMapping, error) {
	result := syncbackend.SyncObjectMapping{
		ID:         dataSyncJobMappingLabel(mapping),
		Source:     syncbackend.SyncObjectRef{Schema: mapping.SourceSchema, Name: mapping.SourceTable},
		Target:     syncbackend.SyncObjectRef{Schema: mapping.TargetSchema, Name: mapping.TargetTable},
		KeyColumns: append([]string(nil), mapping.KeyColumns...),
	}
	for _, column := range mapping.Columns {
		converted := syncbackend.SyncColumnMapping{Source: column.Source, Target: column.Target}
		if len(column.DefaultValue) > 0 {
			var value interface{}
			if err := decodeDataSyncJobJSON(column.DefaultValue, &value); err != nil {
				return syncbackend.SyncObjectMapping{}, fmt.Errorf("decode default value for %s: %w", column.Target, err)
			}
			converted.Default = dataSyncJobEngineDefault(value)
		}
		kind := strings.ToLower(strings.TrimSpace(column.Transform.Kind))
		if kind != "" && kind != "identity" {
			args := make(map[string]string)
			if len(column.Transform.Argument) > 0 {
				var decoded map[string]interface{}
				if err := decodeDataSyncJobJSON(column.Transform.Argument, &decoded); err != nil {
					return syncbackend.SyncObjectMapping{}, fmt.Errorf("decode transform arguments for %s: %w", column.Target, err)
				}
				for key, value := range decoded {
					args[key] = fmt.Sprint(value)
				}
			}
			converted.Transforms = []syncbackend.SyncValueTransform{{Type: kind, Args: args}}
		}
		result.Columns = append(result.Columns, converted)
	}
	if _, err := syncbackend.CompileProjection(result); err != nil {
		return syncbackend.SyncObjectMapping{}, err
	}
	return result, nil
}

func dataSyncJobEngineDefault(value interface{}) *syncbackend.SyncDefaultValue {
	typeName := "string"
	text := fmt.Sprint(value)
	switch typed := value.(type) {
	case nil:
		typeName, text = "null", ""
	case bool:
		typeName, text = "bool", fmt.Sprint(typed)
	case float64:
		typeName, text = "decimal", fmt.Sprint(typed)
	case json.Number:
		typeName, text = "decimal", typed.String()
	case map[string]interface{}, []interface{}:
		typeName = "json"
		encoded, _ := json.Marshal(typed)
		text = string(encoded)
	}
	return &syncbackend.SyncDefaultValue{When: []string{"missing", "null"}, ValueType: typeName, Value: text}
}

func decodeDataSyncJobJSON(raw json.RawMessage, target interface{}) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	var trailing interface{}
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		if err == nil {
			return errors.New("JSON value contains trailing data")
		}
		return err
	}
	return nil
}

func dataSyncJobMappingLabel(mapping syncjob.TableMapping) string {
	source := strings.TrimSpace(mapping.SourceTable)
	if mapping.SourceSchema != "" {
		source = strings.TrimSpace(mapping.SourceSchema) + "." + source
	}
	target := strings.TrimSpace(mapping.TargetTable)
	if mapping.TargetSchema != "" {
		target = strings.TrimSpace(mapping.TargetSchema) + "." + target
	}
	return source + " -> " + target
}

func firstNonEmptySyncJob(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func mustJSON(value interface{}) json.RawMessage {
	encoded, _ := json.Marshal(value)
	return encoded
}
