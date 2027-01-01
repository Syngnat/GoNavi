package sync

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

// ProgrammableObjectSyncOutcome aggregates the outcome of syncing programmable objects.
type ProgrammableObjectSyncOutcome struct {
	Synced   int
	Skipped  int
	Failed   int
	Items    []ProgrammableObjectSyncItem
	Warnings []string
}

// ProgrammableSyncRequest holds parameters for SyncProgrammableObjectsContext / AnalyzeProgrammableObjectsContext.
type ProgrammableSyncRequest struct {
	SourceConfig   connection.ConnectionConfig
	TargetConfig   connection.ConnectionConfig
	SourceDatabase string
	TargetDatabase string
	SourceSchema   string
	TargetSchema   string
	Options        *ProgrammableObjectOptions
	TableRenames   map[string]string
	JobID          string
}

func buildProgrammableSyncRequestFromConfig(config SyncConfig) ProgrammableSyncRequest {
	renames := make(map[string]string)
	for _, mapping := range config.Mappings {
		src := strings.TrimSpace(mapping.Source.Name)
		tgt := strings.TrimSpace(mapping.Target.Name)
		if src != "" && tgt != "" && !strings.EqualFold(src, tgt) {
			renames[strings.ToLower(src)] = tgt
		}
	}
	sourceSchema := strings.TrimSpace(config.SourceSchema)
	if sourceSchema == "" && len(config.Mappings) > 0 {
		sourceSchema = strings.TrimSpace(config.Mappings[0].Source.Schema)
	}
	return ProgrammableSyncRequest{
		SourceConfig:   config.SourceConfig,
		TargetConfig:   config.TargetConfig,
		SourceDatabase: config.SourceDatabase,
		TargetDatabase: config.TargetDatabase,
		SourceSchema:   sourceSchema,
		TargetSchema:   config.TargetSchema,
		Options:        config.ProgrammableObjects,
		TableRenames:   renames,
		JobID:          config.JobID,
	}
}

// resolveProgrammableEndpointSchema returns the effective schema/database scope for programmable object queries.
func resolveProgrammableEndpointSchema(config connection.ConnectionConfig, dbName, schema string) (string, string) {
	effectiveDB := strings.TrimSpace(dbName)
	if effectiveDB == "" {
		effectiveDB = strings.TrimSpace(config.Database)
	}
	effectiveSchema := strings.TrimSpace(schema)
	dialect := resolveProgrammableDialect(config)
	switch dialect {
	case "mysql", "mariadb", "tidb", "oceanbase", "goldendb", "gbase8a", "diros", "starrocks", "greptimedb", "clickhouse", "hive", "gbase8s":
		if effectiveSchema == "" {
			effectiveSchema = effectiveDB
		}
	case "oracle", "oceanbase_oracle", "yashandb", "dameng":
		if effectiveSchema == "" {
			effectiveSchema = effectiveDB
		}
	}
	return effectiveDB, effectiveSchema
}

// orderProgrammableObjectsByDependency orders objects within a phase so referenced
// views/routines are created before their dependents. Cycles fall back deterministically
// to alphabetical order and are resolved by multi-pass retries.
func orderProgrammableObjectsByDependency(objects []ProgrammableObjectMeta, dialect string) []ProgrammableObjectMeta {
	if len(objects) <= 1 {
		return append([]ProgrammableObjectMeta(nil), objects...)
	}
	byLowerName := make(map[string][]int, len(objects))
	for i, obj := range objects {
		key := strings.ToLower(strings.TrimSpace(obj.Name))
		byLowerName[key] = append(byLowerName[key], i)
	}
	deps := make([][]int, len(objects))
	for i, obj := range objects {
		if strings.TrimSpace(obj.Definition) == "" {
			continue
		}
		refs := extractReferencedObjectNames(obj.Definition, obj.Name, dialect, obj.Kind)
		seenDep := make(map[int]struct{})
		for refName := range refs {
			for _, depIdx := range byLowerName[refName] {
				if depIdx == i {
					continue
				}
				if _, ok := seenDep[depIdx]; ok {
					continue
				}
				seenDep[depIdx] = struct{}{}
				deps[i] = append(deps[i], depIdx)
			}
		}
		sort.Ints(deps[i])
	}

	state := make([]byte, len(objects)) // 0=unvisited, 1=visiting, 2=visited
	ordered := make([]ProgrammableObjectMeta, 0, len(objects))
	var visit func(idx int)
	visit = func(idx int) {
		if state[idx] != 0 {
			return
		}
		state[idx] = 1
		for _, depIdx := range deps[idx] {
			if state[depIdx] == 0 {
				visit(depIdx)
			}
		}
		state[idx] = 2
		ordered = append(ordered, objects[idx])
	}
	for i := range objects {
		visit(i)
	}
	return ordered
}

type programmableRunContext struct {
	req           ProgrammableSyncRequest
	capability    ProgrammableObjectCapability
	sourceDialect string
	targetDialect string
	sourceDBName  string
	sourceSchema  string
	targetDBName  string
	targetSchema  string
	policy        string
	stripDefiner  bool
}

func newProgrammableRunContext(req ProgrammableSyncRequest) programmableRunContext {
	sourceDBName, sourceSchema := resolveProgrammableEndpointSchema(req.SourceConfig, req.SourceDatabase, req.SourceSchema)
	targetDBName, targetSchema := resolveProgrammableEndpointSchema(req.TargetConfig, req.TargetDatabase, req.TargetSchema)
	return programmableRunContext{
		req:           req,
		capability:    ResolveProgrammableObjectCapability(req.SourceConfig, req.TargetConfig),
		sourceDialect: resolveProgrammableDialect(req.SourceConfig),
		targetDialect: resolveProgrammableDialect(req.TargetConfig),
		sourceDBName:  sourceDBName,
		sourceSchema:  sourceSchema,
		targetDBName:  targetDBName,
		targetSchema:  targetSchema,
		policy:        req.Options.EffectiveConflictPolicy(),
		stripDefiner:  req.Options.EffectiveStripDefiner(),
	}
}

// AnalyzeProgrammableObjectsContext compares source and target programmable objects
// without modifying the target database.
func AnalyzeProgrammableObjectsContext(
	ctx context.Context,
	sourceDB db.Database,
	targetDB db.Database,
	req ProgrammableSyncRequest,
) ([]ProgrammableObjectDiffSummary, error) {
	if req.Options == nil || !req.Options.HasAnyEnabled() {
		return nil, nil
	}
	if err := ValidateProgrammableOptions(req.Options); err != nil {
		return nil, err
	}
	if ctx == nil {
		ctx = context.Background()
	}
	rc := newProgrammableRunContext(req)
	diffs := make([]ProgrammableObjectDiffSummary, 0)
	for _, kind := range req.Options.EnabledKinds() {
		if err := ctx.Err(); err != nil {
			return diffs, err
		}
		kindDiffs, err := analyzeProgrammableKindContext(ctx, sourceDB, targetDB, rc, kind)
		diffs = append(diffs, kindDiffs...)
		if err != nil {
			return diffs, err
		}
	}
	return diffs, nil
}

func analyzeProgrammableKindContext(
	ctx context.Context,
	sourceDB db.Database,
	targetDB db.Database,
	rc programmableRunContext,
	kind ProgrammableObjectKind,
) ([]ProgrammableObjectDiffSummary, error) {
	if !rc.capability.SupportsKind(kind) {
		if kind == ProgrammableKindMaterializedView {
			return nil, nil
		}
		return []ProgrammableObjectDiffSummary{{
			Kind:    kind,
			Name:    string(kind),
			Status:  "unsupported",
			CanSync: false,
			Message: programmableUnsupportedReason(kind, rc.capability, rc.sourceDialect, rc.targetDialect),
		}}, nil
	}

	sourceObjects, err := listProgrammableObjectsContext(ctx, sourceDB, rc.req.SourceConfig, rc.sourceDBName, rc.sourceSchema, kind)
	if err != nil {
		return []ProgrammableObjectDiffSummary{{
			Kind:    kind,
			Name:    string(kind),
			Status:  "error",
			CanSync: false,
			Message: fmt.Sprintf("list source %s failed: %v", kind, err),
		}}, nil
	}
	sourceObjects = filterProgrammableObjectsBySelection(sourceObjects, kind, rc.req.Options)
	if len(sourceObjects) == 0 {
		return nil, nil
	}

	targetByKey := make(map[string]ProgrammableObjectMeta)
	targetObjects, targetErr := listProgrammableObjectsContext(ctx, targetDB, rc.req.TargetConfig, rc.targetDBName, rc.targetSchema, kind)
	if targetErr != nil {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		return []ProgrammableObjectDiffSummary{{
			Kind:    kind,
			Name:    string(kind),
			Status:  "error",
			CanSync: false,
			Message: fmt.Sprintf("list target %s failed: %v", kind, targetErr),
		}}, nil
	}
	for _, obj := range targetObjects {
		targetByKey[obj.CanonicalKey()] = obj
	}

	for i := range sourceObjects {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if strings.TrimSpace(sourceObjects[i].Definition) == "" {
			if ddl, ddlErr := loadProgrammableObjectDDLContext(ctx, sourceDB, rc.req.SourceConfig, rc.sourceDBName, sourceObjects[i]); ddlErr == nil {
				sourceObjects[i].Definition = ddl
			}
		}
	}

	ordered := orderProgrammableObjectsByDependency(sourceObjects, rc.sourceDialect)
	diffs := make([]ProgrammableObjectDiffSummary, 0, len(ordered))
	for _, obj := range ordered {
		if err := ctx.Err(); err != nil {
			return diffs, err
		}
		targetMeta, targetExists := targetByKey[obj.CanonicalKeyForTarget(rc.req.TableRenames)]
		diffs = append(diffs, buildProgrammableDiffItem(ctx, sourceDB, targetDB, rc, obj, targetMeta, targetExists))
	}
	return diffs, nil
}

func buildProgrammableDiffItem(
	ctx context.Context,
	sourceDB db.Database,
	targetDB db.Database,
	rc programmableRunContext,
	obj ProgrammableObjectMeta,
	targetMeta ProgrammableObjectMeta,
	targetExists bool,
) ProgrammableObjectDiffSummary {
	effectiveTargetSchema := rc.targetSchema
	if effectiveTargetSchema == "" {
		effectiveTargetSchema = obj.Schema
	}
	targetObjName := obj.Name
	if effectiveTargetSchema != "" {
		targetObjName = effectiveTargetSchema + "." + obj.Name
	}

	sourceDDL := strings.TrimSpace(obj.Definition)
	if sourceDDL == "" {
		loaded, loadErr := loadProgrammableObjectDDLContext(ctx, sourceDB, rc.req.SourceConfig, rc.sourceDBName, obj)
		if loadErr != nil {
			return ProgrammableObjectDiffSummary{
				Kind:         obj.Kind,
				Name:         obj.DisplayName(),
				SourceObject: obj.QualifiedName(),
				TargetObject: targetObjName,
				TableName:    obj.TableName,
				Status:       "error",
				CanSync:      false,
				TargetExists: targetExists,
				Message:      loadErr.Error(),
			}
		}
		sourceDDL = loaded
	}

	stmts, warnings, rewriteErr := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         obj,
		RawDDL:         sourceDDL,
		SourceDialect:  rc.sourceDialect,
		TargetDialect:  rc.targetDialect,
		SourceSchema:   rc.sourceSchema,
		TargetSchema:   effectiveTargetSchema,
		ConflictPolicy: rc.policy,
		StripDefiner:   rc.stripDefiner,
		TargetExists:   targetExists,
		TableRenames:   rc.req.TableRenames,
	})
	if rewriteErr != nil {
		return ProgrammableObjectDiffSummary{
			Kind:         obj.Kind,
			Name:         obj.DisplayName(),
			SourceObject: obj.QualifiedName(),
			TargetObject: targetObjName,
			TableName:    obj.TableName,
			Status:       "error",
			CanSync:      false,
			TargetExists: targetExists,
			SourceDDL:    sourceDDL,
			Message:      rewriteErr.Error(),
		}
	}

	targetDDL := ""
	if targetExists {
		targetDDL = strings.TrimSpace(targetMeta.Definition)
		if targetDDL == "" {
			if loadedTarget, err := loadProgrammableObjectDDLContext(ctx, targetDB, rc.req.TargetConfig, rc.targetDBName, targetMeta); err == nil {
				targetDDL = strings.TrimSpace(loadedTarget)
			}
		}
	}

	status := "missing_in_target"
	if targetExists {
		rewrittenCreate := stmts[len(stmts)-1]
		if targetDDL != "" &&
			normalizeProgrammableDDLForCompare(rewrittenCreate, rc.stripDefiner) == normalizeProgrammableDDLForCompare(targetDDL, rc.stripDefiner) {
			status = "identical"
		} else {
			status = "changed"
		}
	}

	return ProgrammableObjectDiffSummary{
		Kind:         obj.Kind,
		Name:         obj.DisplayName(),
		SourceObject: obj.QualifiedName(),
		TargetObject: targetObjName,
		TableName:    obj.TableName,
		Status:       status,
		CanSync:      true,
		TargetExists: targetExists,
		Statements:   stmts,
		SourceDDL:    sourceDDL,
		TargetDDL:    targetDDL,
		Warnings:     warnings,
	}
}

// SyncProgrammableObjectsContext executes programmable object synchronization in strict
// dependency order: (1) Functions & Procedures (multi-pass), (2) Views & Materialized Views
// (topological + multi-pass), (3) Triggers (after tables & routines).
func SyncProgrammableObjectsContext(
	ctx context.Context,
	sourceDB db.Database,
	targetDB db.Database,
	req ProgrammableSyncRequest,
	logFn func(level, message string),
) (ProgrammableObjectSyncOutcome, error) {
	outcome := ProgrammableObjectSyncOutcome{}
	if req.Options == nil || !req.Options.HasAnyEnabled() {
		return outcome, nil
	}
	if err := ValidateProgrammableOptions(req.Options); err != nil {
		return outcome, err
	}
	if ctx == nil {
		ctx = context.Background()
	}
	emit := func(level, msg string) {
		if logFn != nil {
			logFn(level, msg)
		}
	}

	rc := newProgrammableRunContext(req)
	phases := [][]ProgrammableObjectKind{
		{ProgrammableKindFunction, ProgrammableKindProcedure},
		{ProgrammableKindView, ProgrammableKindMaterializedView},
		{ProgrammableKindTrigger},
	}

	enabledSet := make(map[ProgrammableObjectKind]bool, 5)
	for _, kind := range req.Options.EnabledKinds() {
		enabledSet[kind] = true
	}

	var failures []string
	for _, phaseKinds := range phases {
		if err := ctx.Err(); err != nil {
			return outcome, err
		}
		phaseObjects, targetExisting, phaseFailures, err := collectPhaseProgrammableObjects(ctx, sourceDB, targetDB, rc, phaseKinds, enabledSet, &outcome, emit)
		failures = append(failures, phaseFailures...)
		if err != nil {
			return outcome, err
		}
		if len(phaseObjects) == 0 {
			continue
		}
		passFailures, err := runProgrammableMultiPass(ctx, targetDB, rc, phaseObjects, targetExisting, &outcome, emit)
		failures = append(failures, passFailures...)
		if err != nil {
			return outcome, err
		}
	}

	if len(failures) > 0 {
		return outcome, fmt.Errorf("programmable objects sync finished with %d failure(s): %s", len(failures), strings.Join(failures, "; "))
	}
	return outcome, nil
}

func collectPhaseProgrammableObjects(
	ctx context.Context,
	sourceDB db.Database,
	targetDB db.Database,
	rc programmableRunContext,
	phaseKinds []ProgrammableObjectKind,
	enabledSet map[ProgrammableObjectKind]bool,
	outcome *ProgrammableObjectSyncOutcome,
	emit func(level, msg string),
) ([]ProgrammableObjectMeta, map[string]bool, []string, error) {
	var phaseObjects []ProgrammableObjectMeta
	var failures []string
	targetExisting := make(map[string]bool)

	for _, kind := range phaseKinds {
		if !enabledSet[kind] {
			continue
		}
		if !rc.capability.SupportsKind(kind) {
			if kind == ProgrammableKindMaterializedView {
				continue
			}
			reason := programmableUnsupportedReason(kind, rc.capability, rc.sourceDialect, rc.targetDialect)
			emit("warn", reason)
			outcome.Warnings = append(outcome.Warnings, reason)
			outcome.Skipped++
			outcome.Items = append(outcome.Items, ProgrammableObjectSyncItem{
				Kind:    kind,
				Name:    string(kind),
				Status:  "unsupported",
				Message: reason,
			})
			continue
		}

		listed, err := listProgrammableObjectsContext(ctx, sourceDB, rc.req.SourceConfig, rc.sourceDBName, rc.sourceSchema, kind)
		if err != nil {
			msg := fmt.Sprintf("list source %s failed: %v", kind, err)
			emit("error", msg)
			failures = append(failures, msg)
			outcome.Failed++
			continue
		}
		listed = filterProgrammableObjectsBySelection(listed, kind, rc.req.Options)
		if len(listed) == 0 {
			continue
		}
		targetObjects, targetErr := listProgrammableObjectsContext(ctx, targetDB, rc.req.TargetConfig, rc.targetDBName, rc.targetSchema, kind)
		if targetErr != nil {
			if err := ctx.Err(); err != nil {
				return phaseObjects, targetExisting, failures, err
			}
			if rc.policy == ProgrammableConflictSkipExisting {
				msg := fmt.Sprintf("list target %s failed (required for skip_existing): %v", kind, targetErr)
				emit("error", msg)
				failures = append(failures, msg)
				outcome.Failed++
				continue
			}
			warnMsg := fmt.Sprintf("list target %s failed (continuing with %s): %v", kind, rc.policy, targetErr)
			emit("warn", warnMsg)
			outcome.Warnings = append(outcome.Warnings, warnMsg)
		} else {
			for _, targetObj := range targetObjects {
				targetExisting[targetObj.CanonicalKey()] = true
			}
		}
		for i := range listed {
			if err := ctx.Err(); err != nil {
				return phaseObjects, targetExisting, failures, err
			}
			if strings.TrimSpace(listed[i].Definition) == "" {
				ddl, ddlErr := loadProgrammableObjectDDLContext(ctx, sourceDB, rc.req.SourceConfig, rc.sourceDBName, listed[i])
				if ddlErr != nil {
					msg := fmt.Sprintf("%s %s: %v", kind, listed[i].DisplayName(), ddlErr)
					emit("error", msg)
					failures = append(failures, msg)
					outcome.Failed++
					outcome.Items = append(outcome.Items, ProgrammableObjectSyncItem{
						Kind:    kind,
						Name:    listed[i].DisplayName(),
						Status:  "failed",
						Message: ddlErr.Error(),
					})
					continue
				}
				listed[i].Definition = ddl
			}
			phaseObjects = append(phaseObjects, listed[i])
		}
	}
	return phaseObjects, targetExisting, failures, nil
}

func runProgrammableMultiPass(
	ctx context.Context,
	targetDB db.Database,
	rc programmableRunContext,
	phaseObjects []ProgrammableObjectMeta,
	targetExisting map[string]bool,
	outcome *ProgrammableObjectSyncOutcome,
	emit func(level, msg string),
) ([]string, error) {
	ordered := orderProgrammableObjectsByDependency(phaseObjects, rc.sourceDialect)
	pending := make([]ProgrammableObjectMeta, 0, len(ordered))
	for _, obj := range ordered {
		targetKey := obj.CanonicalKeyForTarget(rc.req.TableRenames)
		if rc.policy == ProgrammableConflictSkipExisting && targetExisting[targetKey] {
			outcome.Skipped++
			outcome.Items = append(outcome.Items, ProgrammableObjectSyncItem{
				Kind:    obj.Kind,
				Name:    obj.DisplayName(),
				Status:  "skipped",
				Message: "target object already exists (skip_existing)",
			})
			emit("info", fmt.Sprintf("  -> skipped existing %s: %s", obj.Kind, obj.DisplayName()))
			continue
		}
		pending = append(pending, obj)
	}

	maxPasses := 1
	if len(pending) > 1 {
		maxPasses = 5
	}
	lastErrors := make(map[string]error)
	for pass := 0; pass < maxPasses && len(pending) > 0; pass++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		var nextPending []ProgrammableObjectMeta
		progressed := 0
		for _, obj := range pending {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			effectiveTargetSchema := rc.targetSchema
			if effectiveTargetSchema == "" {
				effectiveTargetSchema = obj.Schema
			}
			stmts, warnings, rewriteErr := buildProgrammableApplyStatements(programmableRewriteInput{
				Object:         obj,
				RawDDL:         obj.Definition,
				SourceDialect:  rc.sourceDialect,
				TargetDialect:  rc.targetDialect,
				SourceSchema:   rc.sourceSchema,
				TargetSchema:   effectiveTargetSchema,
				ConflictPolicy: rc.policy,
				StripDefiner:   rc.stripDefiner,
				TargetExists:   targetExisting[obj.CanonicalKeyForTarget(rc.req.TableRenames)],
				TableRenames:   rc.req.TableRenames,
			})
			if rewriteErr != nil {
				lastErrors[obj.CanonicalKey()] = rewriteErr
				nextPending = append(nextPending, obj)
				continue
			}
			if pass == 0 {
				for _, w := range warnings {
					emit("warn", "  -> "+w)
					outcome.Warnings = append(outcome.Warnings, w)
				}
			}
			if execErr := executeProgrammableStatementsContext(ctx, targetDB, stmts, rc.targetDialect); execErr != nil {
				lastErrors[obj.CanonicalKey()] = execErr
				nextPending = append(nextPending, obj)
				continue
			}
			progressed++
			outcome.Synced++
			targetRef := obj.Name
			if effectiveTargetSchema != "" {
				targetRef = effectiveTargetSchema + "." + obj.Name
			}
			outcome.Items = append(outcome.Items, ProgrammableObjectSyncItem{
				Kind:         obj.Kind,
				Name:         obj.DisplayName(),
				TargetObject: targetRef,
				Status:       "synced",
			})
			emit("info", fmt.Sprintf("  -> synced %s: %s", obj.Kind, obj.DisplayName()))
		}
		pending = nextPending
		if progressed == 0 {
			break
		}
	}

	var failures []string
	for _, failedObj := range pending {
		err := lastErrors[failedObj.CanonicalKey()]
		msg := fmt.Sprintf("%s %s: %v", failedObj.Kind, failedObj.DisplayName(), err)
		emit("error", "  -> "+msg)
		failures = append(failures, msg)
		outcome.Failed++
		outcome.Items = append(outcome.Items, ProgrammableObjectSyncItem{
			Kind:    failedObj.Kind,
			Name:    failedObj.DisplayName(),
			Status:  "failed",
			Message: fmt.Sprint(err),
		})
	}
	return failures, nil
}

func executeProgrammableStatementsContext(ctx context.Context, targetDB db.Database, stmts []string, targetDialect string) error {
	for i, stmt := range stmts {
		trimmed := strings.TrimSpace(stmt)
		if trimmed == "" {
			continue
		}
		if _, err := execSyncDatabaseContext(ctx, targetDB, trimmed); err != nil {
			// On Oracle / Dameng / Firebird where DROP lacks IF EXISTS, ignore "does not exist"
			// on a leading DROP statement so the subsequent CREATE proceeds cleanly.
			if i == 0 && len(stmts) > 1 && strings.HasPrefix(strings.ToUpper(trimmed), "DROP ") &&
				isIgnorableDropNotExistsError(targetDialect, err) {
				continue
			}
			return err
		}
	}
	return nil
}

func isIgnorableDropNotExistsError(dialect string, err error) bool {
	if err == nil {
		return false
	}
	lower := strings.ToLower(err.Error())
	switch dialect {
	case "oracle", "oceanbase_oracle", "yashandb", "dameng", "firebird", "gbase8s":
		return strings.Contains(lower, "ora-00942") ||
			strings.Contains(lower, "ora-04043") ||
			strings.Contains(lower, "ora-04080") ||
			strings.Contains(lower, "ora-12003") ||
			strings.Contains(lower, "does not exist") ||
			strings.Contains(lower, "not found") ||
			strings.Contains(lower, "not exist") ||
			strings.Contains(lower, "无效的表或视图名") ||
			strings.Contains(lower, "不存在")
	default:
		return strings.Contains(lower, "does not exist") || strings.Contains(lower, "unknown")
	}
}

func programmableUnsupportedReason(kind ProgrammableObjectKind, cap ProgrammableObjectCapability, sourceDialect, targetDialect string) string {
	var code string
	switch kind {
	case ProgrammableKindView:
		code = cap.ViewsReason
	case ProgrammableKindFunction:
		code = cap.FunctionsReason
	case ProgrammableKindProcedure:
		code = cap.ProceduresReason
	case ProgrammableKindTrigger:
		code = cap.TriggersReason
	}
	switch code {
	case "source_unsupported":
		return fmt.Sprintf("source database %s does not support %s sync", sourceDialect, kind)
	case "target_unsupported":
		return fmt.Sprintf("target database %s does not support %s sync", targetDialect, kind)
	case "target_read_only":
		return fmt.Sprintf("target database %s is read-only and does not support %s sync", targetDialect, kind)
	case "cross_dialect_unsupported":
		return fmt.Sprintf("cross-dialect %s sync from %s to %s is not supported due to incompatible procedural SQL dialects", kind, sourceDialect, targetDialect)
	default:
		return fmt.Sprintf("%s sync is not supported for %s -> %s", kind, sourceDialect, targetDialect)
	}
}
