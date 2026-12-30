package app

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/db"
	syncbackend "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/syncjob"
)

func toSyncProgrammableOptions(input *syncjob.ProgrammableObjectOptions) *syncbackend.ProgrammableObjectOptions {
	if input == nil || !input.HasAnyEnabled() {
		return nil
	}
	out := &syncbackend.ProgrammableObjectOptions{
		IncludeViews:       input.IncludeViews,
		IncludeFunctions:   input.IncludeFunctions,
		IncludeProcedures:  input.IncludeProcedures,
		IncludeTriggers:    input.IncludeTriggers,
		ConflictPolicy:     input.EffectiveConflictPolicy(),
		SelectedViews:      append([]string(nil), input.SelectedViews...),
		SelectedFunctions:  append([]string(nil), input.SelectedFunctions...),
		SelectedProcedures: append([]string(nil), input.SelectedProcedures...),
		SelectedTriggers:   append([]string(nil), input.SelectedTriggers...),
	}
	if input.StripDefiner != nil {
		value := *input.StripDefiner
		out.StripDefiner = &value
	}
	return out
}

func dataSyncJobTableRenameMap(mappings []syncjob.TableMapping) map[string]string {
	renames := make(map[string]string)
	for _, mapping := range mappings {
		if !mapping.Enabled {
			continue
		}
		src := strings.TrimSpace(mapping.SourceTable)
		tgt := strings.TrimSpace(mapping.TargetTable)
		if src != "" && tgt != "" && !strings.EqualFold(src, tgt) {
			renames[strings.ToLower(src)] = tgt
		}
	}
	return renames
}

func dataSyncJobHasAnySupportedProgrammableKind(definition syncjob.JobDefinition, capability syncbackend.MigrationCapability) bool {
	if !definition.HasProgrammableObjectSync() {
		return false
	}
	opts := definition.Options.ProgrammableObjects
	progCap := capability.ProgrammableObjects
	return (opts.IncludeViews && progCap.Views) ||
		(opts.IncludeFunctions && progCap.Functions) ||
		(opts.IncludeProcedures && progCap.Procedures) ||
		(opts.IncludeTriggers && progCap.Triggers)
}

func preflightDataSyncProgrammableObjectIssues(
	definition syncjob.JobDefinition,
	capability syncbackend.MigrationCapability,
	target resolvedDataSyncJobEndpoint,
) []DataSyncJobPreflightIssue {
	if !definition.HasProgrammableObjectSync() {
		return nil
	}
	opts := definition.Options.ProgrammableObjects
	issues := make([]DataSyncJobPreflightIssue, 0, 4)

	if definition.Kind != syncjob.JobKindCompare {
		if err := ensureConnectionAllowsStructureEdit(target.Config, "connection.backend.action.data_sync_structure"); err != nil {
			issues = append(issues, preflightIssue(
				"target_protection_blocked",
				DataSyncJobPreflightBlocker,
				"delivery",
				err.Error(),
				"",
			))
		}
	}

	progCap := capability.ProgrammableObjects

	type kindCheck struct {
		enabled   bool
		supported bool
		reason    string
		label     string
		code      string
	}
	checks := []kindCheck{
		{opts.IncludeViews, progCap.Views, progCap.ViewsReason, "views", "programmable_views_unsupported"},
		{opts.IncludeFunctions, progCap.Functions, progCap.FunctionsReason, "functions", "programmable_functions_unsupported"},
		{opts.IncludeProcedures, progCap.Procedures, progCap.ProceduresReason, "procedures", "programmable_procedures_unsupported"},
		{opts.IncludeTriggers, progCap.Triggers, progCap.TriggersReason, "triggers", "programmable_triggers_unsupported"},
	}

	enabledCount := 0
	supportedCount := 0
	for _, check := range checks {
		if !check.enabled {
			continue
		}
		enabledCount++
		if check.supported {
			supportedCount++
			if check.reason == "cross_dialect_best_effort" {
				issues = append(issues, preflightIssue(
					"programmable_views_cross_dialect",
					DataSyncJobPreflightWarning,
					"delivery",
					fmt.Sprintf("cross-dialect view sync (%s -> %s) translates identifier quotes and schemas; verify dialect-specific SQL functions inside view definitions", capability.SourceType, capability.TargetType),
					"",
				))
			}
			continue
		}
		issues = append(issues, preflightIssue(
			check.code,
			DataSyncJobPreflightWarning,
			"delivery",
			fmt.Sprintf("%s sync is not supported on route %s -> %s (%s) and will be skipped", check.label, capability.SourceType, capability.TargetType, check.reason),
			"",
		))
	}

	if enabledCount > 0 && supportedCount == 0 && countEnabledDataSyncMappings(definition) == 0 {
		issues = append(issues, preflightIssue(
			"programmable_objects_route_unsupported",
			DataSyncJobPreflightBlocker,
			"delivery",
			fmt.Sprintf("none of the selected programmable object categories are supported on route %s -> %s", capability.SourceType, capability.TargetType),
			"",
		))
	}
	return issues
}

func (executor appDataSyncJobExecutor) executeDataSyncProgrammableObjects(
	ctx context.Context,
	request syncjob.ExecutionRequest,
	definition syncjob.JobDefinition,
	enabledMappings []syncjob.TableMapping,
	source, target resolvedDataSyncJobEndpoint,
	reporter syncjob.RunReporter,
) (syncbackend.ProgrammableObjectSyncOutcome, error) {
	if !definition.HasProgrammableObjectSync() {
		return syncbackend.ProgrammableObjectSyncOutcome{}, nil
	}
	if err := ensureConnectionAllowsStructureEdit(target.Config, "connection.backend.action.data_sync_structure"); err != nil {
		return syncbackend.ProgrammableObjectSyncOutcome{}, err
	}
	if err := ctx.Err(); err != nil {
		return syncbackend.ProgrammableObjectSyncOutcome{}, err
	}
	if reporter != nil {
		_ = reporter.ReportProgress(syncjob.RunProgress{
			Current: len(enabledMappings),
			Total:   len(enabledMappings),
			Stage:   "programmable_objects",
			Message: "syncing views, functions, procedures, and triggers",
		})
	}

	sourceDB, err := syncbackend.OpenReusableDatabase(ctx, source.Config, source.Database)
	if err != nil {
		return syncbackend.ProgrammableObjectSyncOutcome{}, fmt.Errorf("connect source for programmable objects: %w", err)
	}
	defer func() {
		_ = sourceDB.Close()
	}()
	db.BindMetadataContext(sourceDB, ctx)
	defer db.ClearMetadataContext(sourceDB)

	targetDB, err := syncbackend.OpenReusableDatabase(ctx, target.Config, target.Database)
	if err != nil {
		return syncbackend.ProgrammableObjectSyncOutcome{}, fmt.Errorf("connect target for programmable objects: %w", err)
	}
	defer func() {
		_ = targetDB.Close()
	}()
	db.BindMetadataContext(targetDB, ctx)
	defer db.ClearMetadataContext(targetDB)

	req := syncbackend.ProgrammableSyncRequest{
		SourceConfig:   source.Config,
		TargetConfig:   target.Config,
		SourceDatabase: source.Database,
		TargetDatabase: target.Database,
		SourceSchema:   firstNonEmptySyncJob(source.Schema, definition.Source.Schema),
		TargetSchema:   firstNonEmptySyncJob(target.Schema, definition.Target.Schema),
		Options:        toSyncProgrammableOptions(definition.Options.ProgrammableObjects),
		TableRenames:   dataSyncJobTableRenameMap(enabledMappings),
		JobID:          request.Run.ID,
	}

	outcome, syncErr := syncbackend.SyncProgrammableObjectsContext(ctx, sourceDB, targetDB, req, func(level, msg string) {
		if reporter != nil {
			_ = reporter.Emit(syncjob.RunEventLog, msg, mustJSON(map[string]interface{}{
				"level": level,
				"stage": "programmable_objects",
			}))
		}
	})
	if reporter != nil {
		_ = reporter.Emit(syncjob.RunEventLog, fmt.Sprintf(
			"programmable objects sync finished: synced=%d skipped=%d failed=%d",
			outcome.Synced, outcome.Skipped, outcome.Failed,
		), mustJSON(map[string]interface{}{
			"level":   "info",
			"stage":   "programmable_objects",
			"synced":  outcome.Synced,
			"skipped": outcome.Skipped,
			"failed":  outcome.Failed,
			"items":   outcome.Items,
		}))
	}
	return outcome, syncErr
}
