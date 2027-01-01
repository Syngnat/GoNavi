package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/logger"
	"GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/synccdc"
	"GoNavi-Wails/internal/syncjob"
)

const dataSyncCDCProbeTimeout = 15 * time.Second

func (a *App) dataSyncCDCAdapters() *synccdc.Registry {
	if a != nil && a.dataSyncCDCRegistry != nil {
		return a.dataSyncCDCRegistry
	}
	return synccdc.NewRegistry()
}

// resolveDataSyncCDCAdapter keeps adapter choice server-owned. The registry
// binds each executable adapter to its source family, so a task cannot select
// an unrelated implementation merely because it happens to be installed.
func (a *App) resolveDataSyncCDCAdapter(config connection.ConnectionConfig) (synccdc.Adapter, error) {
	adapter, err := a.dataSyncCDCAdapters().ResolveSource(config.Type)
	if err != nil {
		return nil, fmt.Errorf("no CDC adapter is available for source type %q: %w", strings.TrimSpace(config.Type), err)
	}
	return adapter, nil
}

func (a *App) probeDataSyncCDC(config connection.ConnectionConfig, _ string) (synccdc.Capability, error) {
	adapter, err := a.resolveDataSyncCDCAdapter(config)
	if err != nil {
		return synccdc.Capability{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), dataSyncCDCProbeTimeout)
	defer cancel()
	return adapter.Probe(ctx, config)
}

// dataSyncCDCProbeConfig keeps interactive probes and task preflight on the
// exact same database selected for the source endpoint. Custom connection
// types otherwise retain their saved default database during normalization.
func dataSyncCDCProbeConfig(endpoint resolvedDataSyncJobEndpoint) connection.ConnectionConfig {
	config := normalizeMetadataRunConfig(endpoint.Config, endpoint.Database)
	config.Database = endpoint.Database
	return config
}

func (a *App) DataSyncCDCAdapterList() connection.QueryResult {
	return connection.QueryResult{Success: true, Data: a.dataSyncCDCAdapters().Names()}
}

func (a *App) DataSyncCDCProbe(connectionID, database, schema, _ string) connection.QueryResult {
	endpoint, err := a.resolveDataSyncSavedEndpoint(connectionID, database, schema)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	probeConfig := dataSyncCDCProbeConfig(endpoint)
	capability, err := a.probeDataSyncCDC(probeConfig, "")
	return a.dataSyncCDCProbeResult(probeConfig, capability, err)
}

func (a *App) dataSyncCDCProbeResult(config connection.ConnectionConfig, capability synccdc.Capability, err error) connection.QueryResult {
	if err == nil {
		return connection.QueryResult{Success: true, Data: capability}
	}
	if errors.Is(err, synccdc.ErrAdapterNotRegistered) {
		return connection.QueryResult{
			Success: true,
			Data: synccdc.Capability{
				Adapter:    "",
				SourceType: strings.TrimSpace(config.Type),
				Supported:  false,
				Ready:      false,
				Reason:     a.unsupportedDataSyncCDCReason(config.Type),
			},
		}
	}
	return connection.QueryResult{Success: false, Message: err.Error()}
}

func (a *App) unsupportedDataSyncCDCReason(sourceType string) string {
	trimmed := strings.TrimSpace(sourceType)
	if trimmed == "" {
		trimmed = "unknown"
	}
	supported := formatSupportedCDCSourceFamilies(a.dataSyncCDCAdapters().SupportedSources())
	return a.appText("data_sync.cdc.adapter_unavailable", map[string]any{
		"sourceType": trimmed,
		"supported":  supported,
	})
}

func formatSupportedCDCSourceFamilies(families []string) string {
	labels := make([]string, 0, len(families))
	for _, family := range families {
		switch strings.ToLower(strings.TrimSpace(family)) {
		case "":
			continue
		case "mysql":
			labels = append(labels, "MySQL / MariaDB")
		case "mongodb":
			labels = append(labels, "MongoDB")
		case "postgres":
			labels = append(labels, "PostgreSQL")
		case "sqlserver":
			labels = append(labels, "SQL Server")
		default:
			labels = append(labels, strings.TrimSpace(family))
		}
	}
	if len(labels) == 0 {
		return "MySQL / MariaDB / PostgreSQL / SQL Server / MongoDB"
	}
	return strings.Join(labels, " / ")
}

func (a *App) resolvePreflightCDCAdapter(source resolvedDataSyncJobEndpoint, definition *syncjob.JobDefinition) *DataSyncJobPreflightIssue {
	if definition == nil || definition.IncrementalMode != syncjob.IncrementalCDC || definition.CDC == nil {
		return nil
	}
	adapter, err := a.resolveDataSyncCDCAdapter(source.Config)
	if err != nil {
		message := err.Error()
		if errors.Is(err, synccdc.ErrAdapterNotRegistered) {
			message = a.unsupportedDataSyncCDCReason(source.Config.Type)
		}
		issue := preflightIssue("cdc_adapter_unavailable", DataSyncJobPreflightBlocker, "trigger", message, "")
		return &issue
	}
	definition.CDC.Adapter = adapter.Name()
	return nil
}

func (a *App) preflightDataSyncCDC(
	ctx context.Context,
	definition syncjob.JobDefinition,
	source resolvedDataSyncJobEndpoint,
	result *DataSyncJobPreflightResult,
	stopIfCancelled func(string) bool,
) bool {
	relationalSource := synccdc.IsRelationalSource(source.Config.Type)
	if definition.CDC != nil && strings.TrimSpace(definition.CDC.Adapter) != "" {
		cdcCapability, probeErr := a.probeDataSyncCDCContext(ctx, dataSyncCDCProbeConfig(source), "")
		if stopIfCancelled("trigger") {
			return true
		}
		if probeErr != nil {
			result.Issues = append(result.Issues, preflightIssue("cdc_probe_failed", DataSyncJobPreflightBlocker, "trigger", probeErr.Error(), ""))
		} else {
			result.CDCCapability = &cdcCapability
			if !cdcCapability.Supported || !cdcCapability.Ready {
				message := strings.TrimSpace(cdcCapability.Reason)
				if message == "" {
					message = "the automatically selected CDC adapter is not ready for this source"
				}
				result.Issues = append(result.Issues, preflightIssue("cdc_adapter_not_ready", DataSyncJobPreflightBlocker, "trigger", message, ""))
			} else if enabledMappings := enabledDataSyncTableMappings(definition); len(enabledMappings) > 0 {
				if adapter, resolveErr := a.resolveDataSyncCDCAdapter(source.Config); resolveErr == nil {
					if validator, ok := adapter.(synccdc.PreflightValidator); ok {
						if valErr := validator.ValidateObjects(ctx, buildDataSyncCDCRequest(source, definition, enabledMappings)); valErr != nil {
							if stopIfCancelled("trigger") {
								return true
							}
							result.Issues = append(result.Issues, preflightIssue("cdc_adapter_not_ready", DataSyncJobPreflightBlocker, "trigger", valErr.Error(), ""))
						}
					}
				}
			}
		}
	}
	allowAutoCreate := relationalSource && resultSupportsAutoCreate(result.Capability) && !definition.Options.DropTargetBeforeSync
	if definition.Options.TargetTableStrategy != "existing_only" && !allowAutoCreate {
		result.Issues = append(result.Issues, preflightIssue("cdc_existing_target_required", DataSyncJobPreflightBlocker, "delivery", "CDC tasks currently require existing target tables", ""))
	}
	if !strings.EqualFold(definition.Options.SyncMode, "insert_update") {
		result.Issues = append(result.Issues, preflightIssue("cdc_upsert_required", DataSyncJobPreflightBlocker, "delivery", "CDC currently requires insert_update delivery; append mode would not be replay-safe", ""))
	}
	if !sync.SupportsAtomicChangeEventTarget(result.Capability.TargetType) {
		result.Issues = append(result.Issues, preflightIssue("cdc_target_non_atomic", DataSyncJobPreflightBlocker, "delivery", "CDC row isolation and checkpoint ordering require an atomic relational target", ""))
	}
	if !relationalSource {
		for _, mapping := range definition.Mappings {
			if mapping.Enabled && len(mapping.Columns) == 0 {
				result.Issues = append(result.Issues, preflightIssue("cdc_authoritative_columns_required", DataSyncJobPreflightBlocker, "mappings", "CDC requires explicit source-to-target columns so removed document fields are cleared instead of leaving stale target values", dataSyncJobMappingKey(mapping)))
			}
		}
	}
	if definition.CDC != nil && definition.CDC.InitialSnapshot {
		result.Issues = append(result.Issues, preflightIssue(
			"cdc_initial_snapshot_handoff_unsupported",
			DataSyncJobPreflightBlocker,
			"trigger",
			"the current snapshot reader cannot enforce the CDC barrier across every read; disable initial snapshot to avoid claiming a gap-free handoff",
			"",
		))
	}
	if definition.CDC == nil {
		return false
	}
	switch definition.CDC.StartPosition {
	case "earliest":
		result.Issues = append(result.Issues, preflightIssue("cdc_earliest_unsupported", DataSyncJobPreflightBlocker, "trigger", "the selected CDC adapter cannot start from an unbounded earliest position", ""))
	case "checkpoint":
		manager, managerErr := a.ensureDataSyncJobManager()
		if managerErr != nil {
			result.Issues = append(result.Issues, preflightIssue("cdc_checkpoint_unavailable", DataSyncJobPreflightBlocker, "trigger", managerErr.Error(), ""))
			return false
		}
		checkpoint, checkpointErr := manager.GetCheckpoint(ctx, definition.ID)
		if stopIfCancelled("trigger") {
			return true
		}
		if checkpointErr != nil {
			result.Issues = append(result.Issues, preflightIssue("cdc_checkpoint_required", DataSyncJobPreflightBlocker, "trigger", "start position checkpoint requires a durable checkpoint from this task", ""))
		} else if planHash, hashErr := dataSyncJobDefinitionHash(definition); checkpoint.Kind != "cdc" || hashErr != nil || !secureTextEqual(checkpoint.SchemaHash, planHash) {
			result.Issues = append(result.Issues, preflightIssue("cdc_checkpoint_incompatible", DataSyncJobPreflightBlocker, "trigger", "the durable checkpoint belongs to a different task revision or incremental mode; reset it explicitly", ""))
		}
	}
	return false
}

// cleanupDataSyncCDCResources releases GoNavi auto-managed server-side CDC
// resources (such as PostgreSQL gonavi_cdc_* slots / gonavi_pub_* publications)
// on task deletion or checkpoint reset. Cleanup is best-effort and never blocks
// local job deletion if the remote source database is temporarily unreachable.
func (a *App) cleanupDataSyncCDCResources(ctx context.Context, definition syncjob.JobDefinition, dropPublication bool) {
	if a == nil || definition.IncrementalMode != syncjob.IncrementalCDC || definition.CDC == nil {
		return
	}
	enabledMappings := enabledDataSyncTableMappings(definition)
	if len(enabledMappings) == 0 {
		return
	}
	source, err := a.resolveDataSyncJobEndpoint(definition.Source.ConnectionID, definition.Source.Database, definition.Source.Schema)
	if err != nil {
		return
	}
	adapter, err := a.resolveDataSyncCDCAdapter(source.Config)
	if err != nil {
		return
	}
	cleaner, ok := adapter.(synccdc.ResourceCleaner)
	if !ok {
		return
	}
	cleanupCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	if err := cleaner.Cleanup(cleanupCtx, buildDataSyncCDCRequest(source, definition, enabledMappings), dropPublication); err != nil {
		logger.Warnf("清理 CDC 任务 %s 的源端托管资源失败（已忽略，不影响本地操作）：%v", definition.ID, err)
	}
}
