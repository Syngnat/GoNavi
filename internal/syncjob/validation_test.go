package syncjob

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// 用户实际存储的迁移任务 JSON 形状：autoAddColumns 被旧版 omitempty 抹掉。
const legacyMigrationJobJSON = `{
  "id": "sync-job-3755986b",
  "name": "一次性迁移",
  "kind": "migration",
  "lifecycle": "ready",
  "sourceMode": "tables",
  "source": {"connectionId": "src"},
  "target": {"connectionId": "dst"},
  "mappings": [{
    "enabled": true,
    "sourceTable": "test",
    "targetTable": "test",
    "targetTableStrategy": "smart"
  }],
  "options": {
    "batchSize": 1000,
    "content": "both",
    "errorPolicy": "stop",
    "maxRetries": 3,
    "retryBackoffMillis": 500,
    "syncMode": "insert_update",
    "targetTableStrategy": "smart"
  }
}`

func TestAutoAddColumnsEnabledDefaultsLegacyMigrationJobsOn(t *testing.T) {
	var definition JobDefinition
	if err := json.Unmarshal([]byte(legacyMigrationJobJSON), &definition); err != nil {
		t.Fatalf("unmarshal legacy job: %v", err)
	}

	// GetJob 不做归一化：读取路径必须直接兜底为开启。
	if !definition.AutoAddColumnsEnabled() {
		t.Fatal("legacy migration job without autoAddColumns must default to enabled")
	}

	// 归一化后显式落盘 true，存储自描述。
	normalized := NormalizeDefinition(definition)
	if normalized.Options.AutoAddColumns == nil || !*normalized.Options.AutoAddColumns {
		t.Fatalf("normalization should materialize the default, got %+v", normalized.Options.AutoAddColumns)
	}
}

func TestAutoAddColumnsEnabledRespectsExplicitOffAndOtherKinds(t *testing.T) {
	explicitOff := false
	migration := JobDefinition{Kind: JobKindMigration, Options: ExecutionOptions{Content: "both", AutoAddColumns: &explicitOff}}
	if migration.AutoAddColumnsEnabled() {
		t.Fatal("explicitly disabled auto-add-columns must stay off")
	}

	reconcile := JobDefinition{Kind: JobKindReconcile, Options: ExecutionOptions{Content: "data"}}
	if reconcile.AutoAddColumnsEnabled() {
		t.Fatal("non-migration kinds must default to off when the field is absent")
	}

	dataOnlyMigration := JobDefinition{Kind: JobKindMigration, Options: ExecutionOptions{Content: "data"}}
	if dataOnlyMigration.AutoAddColumnsEnabled() {
		t.Fatal("data-only migration must default to off when the field is absent")
	}
}

func validValidationTestDefinition() JobDefinition {
	return JobDefinition{
		Name:            "orders sync",
		Lifecycle:       JobLifecycleReady,
		Kind:            JobKindReconcile,
		IncrementalMode: IncrementalSnapshot,
		Source:          EndpointRef{ConnectionID: "source"},
		Target:          EndpointRef{ConnectionID: "target"},
		Mappings: []TableMapping{{
			SourceTable: "orders",
			TargetTable: "orders_archive",
			Enabled:     true,
		}},
	}
}

func TestValidateDefinitionRejectsUnsupportedPerMappingTargetStrategy(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.Mappings[0].TargetTableStrategy = "drop_and_replace"
	err := ValidateDefinition(definition)
	if err == nil || !strings.Contains(err.Error(), "targetTableStrategy") {
		t.Fatalf("ValidateDefinition error = %v, want targetTableStrategy error", err)
	}
}

func TestNormalizeDefinitionPreservesDisabledMapping(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.Mappings[0].Enabled = false
	normalized := NormalizeDefinition(definition)
	if normalized.Mappings[0].Enabled {
		t.Fatal("normalization must not re-enable an explicitly disabled mapping")
	}
}

func TestValidateDefinitionIgnoresIncompleteDisabledMapping(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.Mappings = append(definition.Mappings, TableMapping{Enabled: false})

	if err := ValidateDefinition(definition); err != nil {
		t.Fatalf("disabled draft mapping was rejected: %v", err)
	}
}

func TestValidateDefinitionAllowsQuerySinkWithoutSyntheticSourceTable(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.Kind = JobKindQuerySink
	definition.SourceQuery = "SELECT id, total FROM orders WHERE exported = false"
	definition.Mappings[0].SourceTable = ""
	if err := ValidateDefinition(definition); err != nil {
		t.Fatalf("query sink definition was rejected: %v", err)
	}
}

func TestValidateDefinitionRejectsIncrementalCompare(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.Kind = JobKindCompare
	definition.IncrementalMode = IncrementalWatermark
	definition.Mappings[0].Watermark = &WatermarkSpec{Column: "updated_at", TieBreakerColumns: []string{"id"}}
	err := ValidateDefinition(definition)
	if err == nil || !strings.Contains(err.Error(), "only support snapshot") {
		t.Fatalf("ValidateDefinition error = %v, want compare snapshot-only error", err)
	}
}

func TestValidateDefinitionAllowsWholeDatabaseCompareWithoutMappings(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.Kind = JobKindCompare
	definition.Mappings = nil

	if err := ValidateDefinition(definition); err != nil {
		t.Fatalf("whole-database compare without mappings was rejected: %v", err)
	}
}

func TestValidatePersistableDefinitionAllowsWholeDatabaseCompareWithoutMappings(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.Kind = JobKindCompare
	definition.Mappings = nil

	if err := ValidatePersistableDefinition(definition); err != nil {
		t.Fatalf("whole-database compare could not be saved without mappings: %v", err)
	}
}

func TestValidateDefinitionRejectsCompareWithAllMappingsDisabled(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.Kind = JobKindCompare
	definition.Mappings = []TableMapping{{Enabled: false}}

	err := ValidateDefinition(definition)
	if err == nil || !strings.Contains(err.Error(), "at least one table mapping must be enabled") {
		t.Fatalf("ValidateDefinition error = %v, want enabled mapping error", err)
	}
}

func TestValidateDefinitionStillRequiresMappingsForWritableJobs(t *testing.T) {
	for _, kind := range []JobKind{JobKindMigration, JobKindReconcile} {
		t.Run(string(kind), func(t *testing.T) {
			definition := validValidationTestDefinition()
			definition.Kind = kind
			definition.Mappings = nil

			err := ValidateDefinition(definition)
			if err == nil || !strings.Contains(err.Error(), "at least one table mapping is required") {
				t.Fatalf("ValidateDefinition error = %v, want required mapping error", err)
			}
		})
	}
}

func TestValidateDefinitionDropTargetBeforeSyncRules(t *testing.T) {
	// Snapshot reconcile and schema/both migration allow DropTargetBeforeSync.
	reconcile := validValidationTestDefinition()
	reconcile.Kind = JobKindReconcile
	reconcile.IncrementalMode = IncrementalSnapshot
	reconcile.Options.DropTargetBeforeSync = true
	if err := ValidateDefinition(reconcile); err != nil {
		t.Fatalf("snapshot reconcile with DropTargetBeforeSync rejected: %v", err)
	}

	migration := validValidationTestDefinition()
	migration.Kind = JobKindMigration
	migration.Options.Content = "both"
	migration.Options.DropTargetBeforeSync = true
	if err := ValidateDefinition(migration); err != nil {
		t.Fatalf("migration(both) with DropTargetBeforeSync rejected: %v", err)
	}

	// Migration data-only, watermark, CDC, query_sink, compare, and skip_row must be rejected.
	dataOnlyMigration := migration
	dataOnlyMigration.Options.Content = "data"
	if err := ValidateDefinition(dataOnlyMigration); err == nil {
		t.Fatal("expected data-only migration with DropTargetBeforeSync to be rejected")
	}

	watermark := reconcile
	watermark.IncrementalMode = IncrementalWatermark
	watermark.Mappings = []TableMapping{{
		SourceTable: "orders",
		TargetTable: "orders",
		Watermark:   &WatermarkSpec{Column: "updated_at", TieBreakerColumns: []string{"id"}},
		Enabled:     true,
	}}
	if err := ValidateDefinition(watermark); err == nil {
		t.Fatal("expected watermark sync with DropTargetBeforeSync to be rejected")
	}

	skipRow := reconcile
	skipRow.Options.ErrorPolicy = ErrorPolicySkipRow
	if err := ValidateDefinition(skipRow); err == nil {
		t.Fatal("expected skip_row with DropTargetBeforeSync to be rejected")
	}

	compare := validValidationTestDefinition()
	compare.Kind = JobKindCompare
	compare.Options.DropTargetBeforeSync = true
	if err := ValidateDefinition(compare); err == nil {
		t.Fatal("expected compare with DropTargetBeforeSync to be rejected")
	}
}

func TestContinuousCDCJobsAreScheduledAndForbidOverlap(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.Lifecycle = JobLifecycleEnabled
	definition.IncrementalMode = IncrementalCDC
	definition.CDC = &CDCSpec{Adapter: "mongodb-change-stream", StartPosition: "checkpoint"}
	definition.Mappings[0].KeyColumns = []string{"id"}
	definition.Schedule = ScheduleSpec{Kind: ScheduleContinuous}
	definition.ConcurrencyPolicy = "forbid"

	if err := ValidateDefinition(definition); err != nil {
		t.Fatalf("continuous CDC definition was rejected: %v", err)
	}
	after := time.UnixMilli(1_700_000_000_000)
	if got, want := NextRunAt(definition, after), after.Add(continuousRunPoll).UnixMilli(); got != want {
		t.Fatalf("NextRunAt() = %d, want %d", got, want)
	}

	definition.ConcurrencyPolicy = "queue"
	err := ValidateDefinition(definition)
	if err == nil || !strings.Contains(err.Error(), "forbid concurrency") {
		t.Fatalf("ValidateDefinition error = %v, want continuous overlap error", err)
	}
}

func TestValidateDefinitionAllowsCDCAdapterToBeResolvedFromTheSource(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.Lifecycle = JobLifecycleEnabled
	definition.IncrementalMode = IncrementalCDC
	definition.CDC = &CDCSpec{StartPosition: "latest"}
	definition.Mappings[0].KeyColumns = []string{"id"}
	definition.Schedule = ScheduleSpec{Kind: ScheduleContinuous}
	definition.ConcurrencyPolicy = "forbid"

	if err := ValidateDefinition(definition); err != nil {
		t.Fatalf("CDC definition without a user-selected adapter was rejected: %v", err)
	}
}

func TestValidateDefinitionRejectsCDCWithoutStableKeys(t *testing.T) {
	definition := validValidationTestDefinition()
	definition.IncrementalMode = IncrementalCDC
	definition.CDC = &CDCSpec{Adapter: "mongodb-change-stream", StartPosition: "latest"}
	err := ValidateDefinition(definition)
	if err == nil || !strings.Contains(err.Error(), "stable keyColumns") {
		t.Fatalf("ValidateDefinition error = %v, want CDC key error", err)
	}
}
