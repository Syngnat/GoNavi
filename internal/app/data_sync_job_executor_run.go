package app

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/syncjob"
)

func (executor appDataSyncJobExecutor) Execute(ctx context.Context, request syncjob.ExecutionRequest, reporter syncjob.RunReporter) (syncjob.ExecutionOutcome, error) {
	if executor.app == nil {
		return syncjob.ExecutionOutcome{}, errors.New("application is unavailable")
	}
	definition := request.Definition
	if definition.Kind == syncjob.JobKindBackup {
		return executor.app.executeBackupJob(ctx, request, reporter)
	}
	source, err := executor.app.resolveDataSyncJobEndpoint(definition.Source.ConnectionID, definition.Source.Database, definition.Source.Schema)
	if err != nil {
		return syncjob.ExecutionOutcome{}, fmt.Errorf("resolve source connection: %w", err)
	}
	target, err := executor.app.resolveDataSyncJobEndpoint(definition.Target.ConnectionID, definition.Target.Database, definition.Target.Schema)
	if err != nil {
		return syncjob.ExecutionOutcome{}, fmt.Errorf("resolve target connection: %w", err)
	}
	if err := validateDataSyncJobEndpointDrift(definition, source, target); err != nil {
		return syncjob.ExecutionOutcome{}, err
	}
	if dataSyncJobRequiresExecutionApproval(definition, target) {
		if err := executor.app.validateStoredDataSyncJobApproval(definition, target.Fingerprint); err != nil {
			return syncjob.ExecutionOutcome{}, err
		}
	}
	prepareDef := definition
	if strings.TrimSpace(prepareDef.Source.ConnectionType) == "" {
		prepareDef.Source.ConnectionType = source.Config.Type
	}
	// 建库必须先于回滚快照：快照要连到目标库，库不存在时会直接失败。
	if err := executor.app.ensureDataSyncTargetDatabase(ctx, prepareDef, target); err != nil {
		return syncjob.ExecutionOutcome{}, err
	}
	enabledMappings := enabledDataSyncTableMappings(definition)
	enabledMappings, err = orderTDengineSyncJobMappings(ctx, executor.app, source, target, enabledMappings)
	if err != nil {
		return syncjob.ExecutionOutcome{}, err
	}
	// 只读对比：不写目标、不建表、不留回滚快照，全部表合并成一次分析。
	if definition.Kind == syncjob.JobKindCompare {
		return executor.executeCompareJob(ctx, request, definition, source, target, reporter)
	}
	if err := executor.app.captureDataSyncRollbackWithReporter(ctx, request, target, enabledMappings, reporter); err != nil {
		return syncjob.ExecutionOutcome{}, err
	}
	if err := executor.prepareDataSyncTargetTables(ctx, request, prepareDef, enabledMappings, source, target, reporter); err != nil {
		// "Resumable" is only honest when a resume checkpoint actually exists; otherwise the UI
		// offers a Resume entry that manager_runs.go rejects with ErrRunNotResumable.
		return syncjob.ExecutionOutcome{Resumable: request.Checkpoint != nil}, err
	}
	if definition.IncrementalMode == syncjob.IncrementalCDC {
		return executor.executeCDCJob(ctx, request, definition, enabledMappings, source, target, reporter)
	}
	if definition.IncrementalMode == syncjob.IncrementalWatermark {
		return executor.executeWatermarkJob(ctx, request, definition, enabledMappings, source, target, reporter)
	}
	definitionHash, err := dataSyncJobEffectiveDefinitionHash(definition, enabledMappings)
	if err != nil {
		return syncjob.ExecutionOutcome{}, err
	}
	startIndex, err := dataSyncJobResumeIndexWithHash(request, enabledMappings, definitionHash)
	if err != nil {
		return syncjob.ExecutionOutcome{}, err
	}
	outcome, err := executor.executeSnapshotMappings(
		ctx,
		request,
		definition,
		enabledMappings,
		startIndex,
		definitionHash,
		source,
		target,
		reporter,
	)
	if err != nil {
		return outcome, err
	}
	if definition.HasProgrammableObjectSync() {
		progOutcome, progErr := executor.executeDataSyncProgrammableObjects(
			ctx,
			request,
			definition,
			enabledMappings,
			source,
			target,
			reporter,
		)
		if progErr != nil {
			return outcome, progErr
		}
		if progOutcome.Synced > 0 || progOutcome.Skipped > 0 {
			outcome.Message = fmt.Sprintf(
				"data sync job completed (programmable objects synced=%d, skipped=%d)",
				progOutcome.Synced,
				progOutcome.Skipped,
			)
		}
	}
	return outcome, nil
}
