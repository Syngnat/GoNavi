package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sort"
	"strings"

	"GoNavi-Wails/internal/connection"
	syncbackend "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/syncjob"
)

func isTDengineSyncConfig(config connection.ConnectionConfig) bool {
	return strings.EqualFold(strings.TrimSpace(resolveDDLDBType(config)), "tdengine")
}

// tdengineJobParentTargets builds a lowercase source-table -> target-object lookup
// across all enabled mappings in the job definition so single-mapping child-table
// execution resolves renamed parent super tables accurately.
func tdengineJobParentTargets(definition syncjob.JobDefinition) map[string]syncbackend.SyncObjectRef {
	if len(definition.Mappings) == 0 {
		return nil
	}
	targets := make(map[string]syncbackend.SyncObjectRef, len(definition.Mappings))
	for _, item := range definition.Mappings {
		if !item.Enabled {
			continue
		}
		src := strings.TrimSpace(item.SourceTable)
		if src == "" {
			continue
		}
		targetName := strings.TrimSpace(item.TargetTable)
		if targetName == "" {
			targetName = src
		}
		targets[strings.ToLower(src)] = syncbackend.SyncObjectRef{
			Schema: strings.TrimSpace(item.TargetSchema),
			Name:   targetName,
		}
	}
	if len(targets) == 0 {
		return nil
	}
	return targets
}

// orderTDengineSyncJobMappings orders TDengine->TDengine mappings so super tables
// execute before normal and child tables, keeping relative order within each kind.
// It returns an error if TDengine metadata cannot be classified so resume checkpoints
// never advance against an unpredictably ordered slice.
func orderTDengineSyncJobMappings(
	ctx context.Context,
	app *App,
	source resolvedDataSyncJobEndpoint,
	target resolvedDataSyncJobEndpoint,
	mappings []syncjob.TableMapping,
) ([]syncjob.TableMapping, error) {
	if app == nil || len(mappings) <= 1 || !isTDengineSyncConfig(source.Config) || !isTDengineSyncConfig(target.Config) {
		return mappings, nil
	}
	database, err := app.getDatabaseWithContext(ctx, normalizeMetadataRunConfig(source.Config, source.Database), false)
	if err != nil {
		return nil, fmt.Errorf("connect tdengine source to order tables: %w", err)
	}
	if database == nil {
		return mappings, nil
	}
	classified, classifyErr := syncbackend.ClassifyTDengineDatabaseTablesContext(ctx, database, source.Database)
	if classifyErr != nil && ctx.Err() != nil {
		return nil, ctx.Err()
	}

	type rankedMapping struct {
		mapping syncjob.TableMapping
		rank    int
	}
	ranked := make([]rankedMapping, len(mappings))
	for i, mapping := range mappings {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		table := strings.TrimSpace(mapping.SourceTable)
		meta, ok := classified[strings.ToLower(table)]
		if !ok || meta.Kind == syncbackend.TDengineTableKindUnknown {
			schema := firstNonEmptySyncJob(mapping.SourceSchema, source.Schema, source.Database)
			meta = syncbackend.InspectTDengineTableMetadataContext(ctx, database, schema, table, nil)
		}
		ranked[i] = rankedMapping{
			mapping: mapping,
			rank:    syncbackend.TDengineTableKindSortRank(meta.Kind),
		}
	}
	if classifyErr != nil {
		hasKnown := false
		for _, item := range ranked {
			if item.rank != syncbackend.TDengineTableKindSortRank(syncbackend.TDengineTableKindUnknown) {
				hasKnown = true
				break
			}
		}
		if !hasKnown {
			return nil, fmt.Errorf("classify tdengine tables for ordering: %w", classifyErr)
		}
	}

	sort.SliceStable(ranked, func(i, j int) bool {
		return ranked[i].rank < ranked[j].rank
	})
	ordered := make([]syncjob.TableMapping, len(ranked))
	for i, item := range ranked {
		ordered[i] = item.mapping
	}
	return ordered, nil
}

// dataSyncJobEffectiveDefinitionHash preserves the standard definition hash whenever
// mapping execution order matches definition order, and mixes the effective ordered
// sequence in whenever TDengine table-kind sorting changed execution order.
func dataSyncJobEffectiveDefinitionHash(
	definition syncjob.JobDefinition,
	orderedMappings []syncjob.TableMapping,
) (string, error) {
	baseHash, err := dataSyncJobDefinitionHash(definition)
	if err != nil {
		return "", err
	}
	original := enabledDataSyncTableMappings(definition)
	if len(original) != len(orderedMappings) {
		return hashOrderedMappings(baseHash, orderedMappings), nil
	}
	for i := range original {
		if !strings.EqualFold(dataSyncJobMappingLabel(original[i]), dataSyncJobMappingLabel(orderedMappings[i])) {
			return hashOrderedMappings(baseHash, orderedMappings), nil
		}
	}
	return baseHash, nil
}

func hashOrderedMappings(baseHash string, orderedMappings []syncjob.TableMapping) string {
	sum := sha256.New()
	_, _ = sum.Write([]byte(baseHash))
	for _, mapping := range orderedMappings {
		_, _ = sum.Write([]byte{'\n'})
		_, _ = sum.Write([]byte(strings.ToLower(dataSyncJobMappingLabel(mapping))))
	}
	return hex.EncodeToString(sum.Sum(nil))
}

// enrichTDengineDataSyncObjectList attaches TDengine tableKind (stable/normal/child)
// and parentStable metadata onto DataSync object catalog rows without breaking DBGetTables.
func (a *App) enrichTDengineDataSyncObjectList(
	ctx context.Context,
	endpoint resolvedDataSyncJobEndpoint,
	result connection.QueryResult,
) connection.QueryResult {
	if !result.Success || !isTDengineSyncConfig(endpoint.Config) {
		return result
	}
	database, err := a.getDatabaseWithContext(ctx, normalizeMetadataRunConfig(endpoint.Config, endpoint.Database), false)
	if err != nil || database == nil {
		return result
	}
	classified, classifyErr := syncbackend.ClassifyTDengineDatabaseTablesContext(ctx, database, endpoint.Database)
	if classifyErr != nil || len(classified) == 0 {
		return result
	}

	switch rows := result.Data.(type) {
	case []map[string]string:
		enriched := make([]map[string]string, len(rows))
		for i, row := range rows {
			copied := make(map[string]string, len(row)+2)
			for k, v := range row {
				copied[k] = v
			}
			tableName := strings.TrimSpace(row["Table"])
			if tableName == "" {
				tableName = strings.TrimSpace(row["table"])
			}
			if meta, ok := classified[strings.ToLower(tableName)]; ok && meta.Kind != syncbackend.TDengineTableKindUnknown {
				copied["tableKind"] = string(meta.Kind)
				if meta.ParentStableName != "" {
					copied["parentStable"] = meta.ParentStableName
				}
			}
			enriched[i] = copied
		}
		result.Data = enriched
	case []map[string]interface{}:
		enriched := make([]map[string]interface{}, len(rows))
		for i, row := range rows {
			copied := make(map[string]interface{}, len(row)+2)
			for k, v := range row {
				copied[k] = v
			}
			tableName := ""
			if raw, ok := row["Table"].(string); ok {
				tableName = strings.TrimSpace(raw)
			} else if raw, ok := row["table"].(string); ok {
				tableName = strings.TrimSpace(raw)
			}
			if meta, ok := classified[strings.ToLower(tableName)]; ok && meta.Kind != syncbackend.TDengineTableKindUnknown {
				copied["tableKind"] = string(meta.Kind)
				if meta.ParentStableName != "" {
					copied["parentStable"] = meta.ParentStableName
				}
			}
			enriched[i] = copied
		}
		result.Data = enriched
	}
	return result
}

// preflightTDengineTargetIssuesContext validates TDengine super/normal/child compatibility
// and cascade-drop risk on an existing target table before execution starts.
func (a *App) preflightTDengineTargetIssuesContext(
	ctx context.Context,
	session *metadataSession,
	definition syncjob.JobDefinition,
	source resolvedDataSyncJobEndpoint,
	target resolvedDataSyncJobEndpoint,
	mapping syncjob.TableMapping,
	sourceCols []connection.ColumnDefinition,
	targetCols []connection.ColumnDefinition,
	mappingID string,
) []DataSyncJobPreflightIssue {
	if session == nil || !isTDengineSyncConfig(source.Config) || !isTDengineSyncConfig(target.Config) {
		return nil
	}
	if ctx.Err() != nil {
		return nil
	}
	targetDB, targetErr := session.app.getDatabase(normalizeMetadataRunConfig(target.Config, target.Database))
	if targetErr != nil || targetDB == nil {
		return nil
	}
	targetSchema := firstNonEmptySyncJob(mapping.TargetSchema, target.Schema, target.Database)
	targetMeta := syncbackend.InspectTDengineTableMetadataContext(ctx, targetDB, targetSchema, mapping.TargetTable, targetCols)

	if definition.Options.DropTargetBeforeSync {
		if targetMeta.Kind == syncbackend.TDengineTableKindStable {
			return []DataSyncJobPreflightIssue{
				preflightIssue(
					"target_tdengine_stable_cascade_drop",
					DataSyncJobPreflightWarning,
					"mappings",
					fmt.Sprintf("target %s is a TDengine super table; DROP STABLE before sync will cascade-delete all of its child tables", mapping.TargetTable),
					mappingID,
				),
			}
		}
		return nil
	}
	if definition.Kind == syncjob.JobKindCompare {
		return nil
	}
	sourceDB, sourceErr := session.app.getDatabase(normalizeMetadataRunConfig(source.Config, source.Database))
	if sourceErr != nil || sourceDB == nil {
		return nil
	}
	sourceSchema := firstNonEmptySyncJob(mapping.SourceSchema, source.Schema, source.Database)
	sourceMeta := syncbackend.InspectTDengineTableMetadataContext(ctx, sourceDB, sourceSchema, mapping.SourceTable, sourceCols)
	if sourceMeta.Kind == syncbackend.TDengineTableKindUnknown || targetMeta.Kind == syncbackend.TDengineTableKindUnknown {
		return nil
	}
	if sourceMeta.Kind != targetMeta.Kind {
		return []DataSyncJobPreflightIssue{
			preflightIssue(
				"target_tdengine_table_kind_mismatch",
				DataSyncJobPreflightBlocker,
				"mappings",
				fmt.Sprintf(
					"TDengine table kind mismatch: source %s is %s while existing target %s is %s",
					mapping.SourceTable,
					sourceMeta.Kind,
					mapping.TargetTable,
					targetMeta.Kind,
				),
				mappingID,
			),
		}
	}
	if sourceMeta.Kind == syncbackend.TDengineTableKindChild && targetMeta.Kind == syncbackend.TDengineTableKindChild {
		expectedParent := sourceMeta.ParentStableName
		if targets := tdengineJobParentTargets(definition); targets != nil {
			if mapped, ok := targets[strings.ToLower(strings.TrimSpace(sourceMeta.ParentStableName))]; ok && mapped.Name != "" {
				expectedParent = mapped.Name
			}
		}
		if expectedParent != "" && targetMeta.ParentStableName != "" && !strings.EqualFold(expectedParent, targetMeta.ParentStableName) {
			return []DataSyncJobPreflightIssue{
				preflightIssue(
					"target_tdengine_table_kind_mismatch",
					DataSyncJobPreflightBlocker,
					"mappings",
					fmt.Sprintf(
						"TDengine child table %s belongs to super table %s on target, expected %s",
						mapping.TargetTable,
						targetMeta.ParentStableName,
						expectedParent,
					),
					mappingID,
				),
			}
		}
	}
	return nil
}
