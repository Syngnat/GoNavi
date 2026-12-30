package syncjob

import "testing"

func TestNormalizeProgrammableObjectOptions_PreservesPlanHashWhenDisabled(t *testing.T) {
	base := JobDefinition{
		Version:         CurrentDefinitionVersion,
		Name:            "migrate",
		Lifecycle:       JobLifecycleReady,
		Kind:            JobKindMigration,
		IncrementalMode: IncrementalSnapshot,
		Source:          EndpointRef{ConnectionID: "src", Database: "app"},
		Target:          EndpointRef{ConnectionID: "tgt", Database: "app"},
		Mappings:        []TableMapping{{Enabled: true, SourceTable: "users", TargetTable: "users"}},
		Options:         ExecutionOptions{Content: "both", SyncMode: "insert_update"},
		Schedule:        ScheduleSpec{Kind: ScheduleManual},
	}
	withDisabled := base
	withDisabled.Options.ProgrammableObjects = &ProgrammableObjectOptions{
		IncludeViews:      false,
		IncludeFunctions:  false,
		IncludeProcedures: false,
		IncludeTriggers:   false,
		ConflictPolicy:    ProgrammableConflictReplace,
	}

	baseHash, err := ExecutionPlanHash(base)
	if err != nil {
		t.Fatalf("base hash failed: %v", err)
	}
	disabledHash, err := ExecutionPlanHash(withDisabled)
	if err != nil {
		t.Fatalf("disabled hash failed: %v", err)
	}
	if baseHash != disabledHash {
		t.Fatalf("expected empty programmable options to collapse to nil and keep identical hash: %s != %s", baseHash, disabledHash)
	}

	withViews := base
	withViews.Options.ProgrammableObjects = &ProgrammableObjectOptions{IncludeViews: true}
	viewsHash, err := ExecutionPlanHash(withViews)
	if err != nil {
		t.Fatalf("views hash failed: %v", err)
	}
	if viewsHash == baseHash {
		t.Fatalf("enabling programmable objects must change ExecutionPlanHash")
	}

	// StripDefiner: nil and &true must produce identical plan hashes, while &false must differ.
	trueVal := true
	falseVal := false
	withExplicitTrue := base
	withExplicitTrue.Options.ProgrammableObjects = &ProgrammableObjectOptions{
		IncludeViews: true,
		StripDefiner: &trueVal,
	}
	explicitTrueHash, err := ExecutionPlanHash(withExplicitTrue)
	if err != nil {
		t.Fatalf("explicit true hash failed: %v", err)
	}
	if explicitTrueHash != viewsHash {
		t.Fatalf("StripDefiner nil vs &true must produce identical hash: %s != %s", explicitTrueHash, viewsHash)
	}

	withFalse := base
	withFalse.Options.ProgrammableObjects = &ProgrammableObjectOptions{
		IncludeViews: true,
		StripDefiner: &falseVal,
	}
	falseHash, err := ExecutionPlanHash(withFalse)
	if err != nil {
		t.Fatalf("explicit false hash failed: %v", err)
	}
	if falseHash == viewsHash {
		t.Fatalf("StripDefiner &false must differ from default true hash")
	}
}

func TestValidateDefinition_ProgrammableObjectsRules(t *testing.T) {
	makeJob := func(kind JobKind, incMode IncrementalMode, content string, mappings []TableMapping, prog *ProgrammableObjectOptions) JobDefinition {
		return JobDefinition{
			Version:         CurrentDefinitionVersion,
			Name:            "prog-sync",
			Lifecycle:       JobLifecycleReady,
			Kind:            kind,
			IncrementalMode: incMode,
			Source:          EndpointRef{ConnectionID: "src", Database: "db1"},
			Target:          EndpointRef{ConnectionID: "tgt", Database: "db2"},
			Mappings:        mappings,
			Options: ExecutionOptions{
				Content:             content,
				SyncMode:            "insert_update",
				ProgrammableObjects: prog,
			},
			Schedule: ScheduleSpec{Kind: ScheduleManual},
		}
	}

	// Programmable-only migration (0 table mappings) is valid in schema mode.
	if err := ValidateDefinition(makeJob(JobKindMigration, IncrementalSnapshot, "schema", nil, &ProgrammableObjectOptions{IncludeViews: true, IncludeTriggers: true})); err != nil {
		t.Fatalf("expected programmable-only schema migration to be valid: %v", err)
	}
	// Reconcile (schema+data) & Compare (schema) with skip_existing / drop_recreate are valid.
	if err := ValidateDefinition(makeJob(JobKindReconcile, IncrementalSnapshot, "both", []TableMapping{{Enabled: true, SourceTable: "t", TargetTable: "t"}}, &ProgrammableObjectOptions{IncludeViews: true, ConflictPolicy: ProgrammableConflictSkipExisting})); err != nil {
		t.Fatalf("expected reconcile both + skip_existing to be valid: %v", err)
	}
	if err := ValidateDefinition(makeJob(JobKindCompare, IncrementalSnapshot, "schema", nil, &ProgrammableObjectOptions{IncludeFunctions: true, ConflictPolicy: ProgrammableConflictDropRecreate})); err != nil {
		t.Fatalf("expected compare schema + drop_recreate to be valid: %v", err)
	}

	// Rejects data-only content when programmable objects are enabled (migration & compare).
	if err := ValidateDefinition(makeJob(JobKindMigration, IncrementalSnapshot, "data", []TableMapping{{Enabled: true, SourceTable: "t", TargetTable: "t"}}, &ProgrammableObjectOptions{IncludeFunctions: true})); err == nil {
		t.Fatal("expected error when programmable objects enabled with data-only content")
	}
	if err := ValidateDefinition(makeJob(JobKindCompare, IncrementalSnapshot, "data", nil, &ProgrammableObjectOptions{IncludeViews: true})); err == nil {
		t.Fatal("expected error when programmable objects enabled with data-only compare")
	}

	// Rejects non-snapshot incremental modes (watermark & CDC) and unsupported job kinds (query_sink, backup).
	if err := ValidateDefinition(makeJob(JobKindReconcile, IncrementalWatermark, "both", []TableMapping{{Enabled: true, SourceTable: "t", TargetTable: "t"}}, &ProgrammableObjectOptions{IncludeViews: true})); err == nil {
		t.Fatal("expected error for watermark mode with programmable objects")
	}
	if err := ValidateDefinition(makeJob(JobKindReconcile, IncrementalCDC, "both", []TableMapping{{Enabled: true, SourceTable: "t", TargetTable: "t"}}, &ProgrammableObjectOptions{IncludeViews: true})); err == nil {
		t.Fatal("expected error for CDC mode with programmable objects")
	}
	if err := ValidateDefinition(makeJob(JobKindQuerySink, IncrementalSnapshot, "both", []TableMapping{{Enabled: true, SourceTable: "t", TargetTable: "t"}}, &ProgrammableObjectOptions{IncludeViews: true})); err == nil {
		t.Fatal("expected error for query_sink job with programmable objects")
	}
	if err := ValidateDefinition(makeJob(JobKindBackup, IncrementalSnapshot, "both", []TableMapping{{Enabled: true, SourceTable: "t", TargetTable: "t"}}, &ProgrammableObjectOptions{IncludeViews: true})); err == nil {
		t.Fatal("expected error for backup job with programmable objects")
	}

	// Rejects invalid conflict policy.
	if err := ValidateDefinition(makeJob(JobKindMigration, IncrementalSnapshot, "both", nil, &ProgrammableObjectOptions{IncludeProcedures: true, ConflictPolicy: "invalid_mode"})); err == nil {
		t.Fatal("expected error for invalid conflict policy")
	}
}
