package app

import (
	"encoding/json"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
	syncbackend "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/syncjob"
)

func TestBuildEngineObjectMappingPreservesNumericDefaultPrecision(t *testing.T) {
	mapping, err := buildEngineObjectMapping(syncjob.TableMapping{
		SourceTable: "source_events",
		TargetTable: "target_events",
		Columns: []syncjob.ColumnMapping{{
			Target:       "event_id",
			DefaultValue: json.RawMessage(`9007199254740993`),
		}},
	})
	if err != nil {
		t.Fatalf("buildEngineObjectMapping returned error: %v", err)
	}
	if got := mapping.Columns[0].Default.Value; got != "9007199254740993" {
		t.Fatalf("numeric default = %q, want exact integer", got)
	}
}

func TestBuildEngineObjectMappingCarriesStableKeysWithoutColumnRemap(t *testing.T) {
	input := syncjob.TableMapping{
		SourceTable: "events",
		TargetTable: "events",
		KeyColumns:  []string{"tenant_id", "event_id"},
	}
	if !dataSyncJobMappingNeedsExplicitProjection(syncjob.JobDefinition{Kind: syncjob.JobKindReconcile}, input) {
		t.Fatal("stable keys must force an explicit engine mapping")
	}
	mapping, err := buildEngineObjectMapping(input)
	if err != nil {
		t.Fatalf("buildEngineObjectMapping returned error: %v", err)
	}
	if got := strings.Join(mapping.KeyColumns, ","); got != "tenant_id,event_id" {
		t.Fatalf("engine key columns = %q", got)
	}
}

func boolPtr(value bool) *bool { return &value }

// 旧存储记录里 autoAddColumns 因 omitempty 缺失；运行路径必须按
// migration+both 兜底为开启，而不是要求用户先重新保存（issue #1014）。
func TestBuildDataSyncJobEngineConfigDefaultsLegacyMigrationAutoAddColumns(t *testing.T) {
	raw := []byte(`{
		"id": "sync-job-legacy",
		"name": "一次性迁移",
		"kind": "migration",
		"lifecycle": "ready",
		"sourceMode": "tables",
		"source": {"connectionId": "src"},
		"target": {"connectionId": "dst"},
		"mappings": [{"enabled": true, "sourceTable": "test", "targetTable": "test"}],
		"options": {"content": "both", "syncMode": "insert_update", "targetTableStrategy": "smart"}
	}`)
	var definition syncjob.JobDefinition
	if err := json.Unmarshal(raw, &definition); err != nil {
		t.Fatalf("unmarshal legacy definition: %v", err)
	}
	if definition.Options.AutoAddColumns != nil {
		t.Fatal("legacy definition must retain a missing autoAddColumns field")
	}

	config, err := buildDataSyncJobEngineConfig(definition, "run-legacy",
		resolvedDataSyncJobEndpoint{Database: "ecom_test_0705"},
		resolvedDataSyncJobEndpoint{Database: "ecom_dev_0705"},
		definition.Mappings[0])
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig returned error: %v", err)
	}
	if !config.AutoAddColumns {
		t.Fatalf("legacy migration must run with AutoAddColumns enabled without a re-save")
	}
	if len(config.Mappings) != 0 {
		t.Fatalf("structure migration with detected key columns must stay implicit, got %#v", config.Mappings)
	}
}

func TestDataSyncJobMappingProjectionRespectsTaskKindAndContent(t *testing.T) {
	tests := []struct {
		name       string
		definition syncjob.JobDefinition
		mapping    syncjob.TableMapping
		want       bool
	}{
		{
			name: "identity across schemas uses migration planner",
			definition: syncjob.JobDefinition{
				Kind:    syncjob.JobKindMigration,
				Options: syncjob.ExecutionOptions{Content: "schema"},
			},
			mapping: syncjob.TableMapping{
				SourceSchema: "source_schema",
				SourceTable:  "orders",
				TargetSchema: "target_schema",
				TargetTable:  "orders",
			},
			want: false,
		},
		{
			name:       "ordinary reconcile across schemas remains explicit",
			definition: syncjob.JobDefinition{Kind: syncjob.JobKindReconcile},
			mapping: syncjob.TableMapping{
				SourceSchema: "source_schema",
				SourceTable:  "orders",
				TargetSchema: "target_schema",
				TargetTable:  "orders",
			},
			want: true,
		},
		{
			name: "data-only migration across schemas remains explicit",
			definition: syncjob.JobDefinition{
				Kind:    syncjob.JobKindMigration,
				Options: syncjob.ExecutionOptions{Content: "data"},
			},
			mapping: syncjob.TableMapping{
				SourceSchema: "source_schema",
				SourceTable:  "orders",
				TargetSchema: "target_schema",
				TargetTable:  "orders",
			},
			want: true,
		},
		{
			name: "both-content migration uses migration planner",
			definition: syncjob.JobDefinition{
				Kind:    syncjob.JobKindMigration,
				Options: syncjob.ExecutionOptions{Content: "both"},
			},
			mapping: syncjob.TableMapping{
				SourceSchema: "source_schema",
				SourceTable:  "orders",
				TargetSchema: "target_schema",
				TargetTable:  "orders",
			},
			want: false,
		},
		{
			name:       "renamed structure migration keeps the field projection implicit",
			definition: syncjob.JobDefinition{Kind: syncjob.JobKindMigration, Options: syncjob.ExecutionOptions{Content: "schema"}},
			mapping: syncjob.TableMapping{
				SourceTable: "orders",
				TargetTable: "orders_archive",
			},
			want: false,
		},
		{
			// issue #1014：UI 会把检测到的物理主键自动写入识别列；
			// 结构型迁移的隐式路径同样按物理主键匹配，识别列不再触发降级。
			name: "auto-detected key columns keep structure migration implicit",
			definition: syncjob.JobDefinition{
				Kind:    syncjob.JobKindMigration,
				Options: syncjob.ExecutionOptions{Content: "both"},
			},
			mapping: syncjob.TableMapping{
				SourceSchema: "source_schema",
				SourceTable:  "orders",
				TargetSchema: "target_schema",
				TargetTable:  "orders",
				KeyColumns:   []string{"id"},
			},
			want: false,
		},
		{
			name: "keys remain explicit for non-migration kinds",
			definition: syncjob.JobDefinition{
				Kind:    syncjob.JobKindReconcile,
				Options: syncjob.ExecutionOptions{Content: "data"},
			},
			mapping: syncjob.TableMapping{
				SourceTable: "orders",
				TargetTable: "orders",
				KeyColumns:  []string{"id"},
			},
			want: true,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := dataSyncJobMappingNeedsExplicitProjection(test.definition, test.mapping); got != test.want {
				t.Fatalf("explicit projection = %v, want %v", got, test.want)
			}
		})
	}
}

func TestBuildDataSyncJobEngineConfigKeepsAutoCreateForIdentityObjectRename(t *testing.T) {
	definition := syncjob.JobDefinition{
		Kind: syncjob.JobKindMigration,
		Options: syncjob.ExecutionOptions{
			Content:             "both",
			TargetTableStrategy: "smart",
			AutoAddColumns:      boolPtr(true),
		},
	}
	config, err := buildDataSyncJobEngineConfig(
		definition,
		"run-test-to-test1",
		resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "mysql"}, Database: "source_db"},
		resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "dameng"}, Database: "target_db"},
		syncjob.TableMapping{SourceTable: "test", TargetTable: "test1", KeyColumns: []string{"id"}},
	)
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig returned error: %v", err)
	}
	if config.TargetTableStrategy != "smart" || !config.AutoAddColumns {
		t.Fatalf("identity rename lost migration options: %+v", config)
	}
	if len(config.Mappings) != 1 || config.Mappings[0].Target.Name != "test1" || len(config.Mappings[0].Columns) != 0 {
		t.Fatalf("identity rename must retain only its target object: %+v", config.Mappings)
	}
}

func TestBuildDataSyncJobEngineConfigKeepsQualifiedIdentityMappingForTargetPlanner(t *testing.T) {
	definition := syncjob.JobDefinition{
		Kind: syncjob.JobKindMigration,
		Options: syncjob.ExecutionOptions{
			Content:             "both",
			TargetTableStrategy: "smart",
			AutoAddColumns:      boolPtr(true),
		},
	}
	config, err := buildDataSyncJobEngineConfig(
		definition,
		"run-cross-schema-rename",
		resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "mysql"}, Database: "source_db"},
		resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "kingbase"}, Database: "target_db", Schema: "sysmac"},
		syncjob.TableMapping{
			SourceSchema: "WLJY_WJDP",
			SourceTable:  "test1",
			TargetSchema: "sysmac",
			TargetTable:  "test",
			KeyColumns:   []string{"id"},
		},
	)
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig returned error: %v", err)
	}
	if got := strings.Join(config.Tables, ","); got != "WLJY_WJDP.test1" {
		t.Fatalf("source tables = %q, want WLJY_WJDP.test1", got)
	}
	if config.TargetSchema != "sysmac" {
		t.Fatalf("target schema = %q, want sysmac", config.TargetSchema)
	}
	if len(config.Mappings) != 1 {
		t.Fatalf("identity object mapping count = %d, want 1", len(config.Mappings))
	}
	mapping := config.Mappings[0]
	if mapping.Source.Schema != "WLJY_WJDP" || mapping.Source.Name != "test1" ||
		mapping.Target.Schema != "sysmac" || mapping.Target.Name != "test" {
		t.Fatalf("identity object mapping = %+v", mapping)
	}
}

func TestBuildDataSyncJobEngineConfigKeepsSchemaMigrationPlannerForCrossSchemaIdentity(t *testing.T) {
	config, err := buildDataSyncJobEngineConfig(syncjob.JobDefinition{
		Kind: syncjob.JobKindMigration,
		Options: syncjob.ExecutionOptions{
			Content:        "schema",
			SyncMode:       "insert_update",
			AutoAddColumns: boolPtr(true),
		},
	}, "run-schema", resolvedDataSyncJobEndpoint{Database: "source_db"}, resolvedDataSyncJobEndpoint{Database: "target_db", Schema: "target_schema"}, syncjob.TableMapping{
		SourceSchema: "source_schema",
		SourceTable:  "orders",
		TargetSchema: "target_schema",
		TargetTable:  "orders",
	})
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig returned error: %v", err)
	}
	if len(config.Mappings) != 0 {
		t.Fatalf("identity schema migration unexpectedly compiled an explicit mapping: %#v", config.Mappings)
	}
	if config.Content != "schema" || !config.AutoAddColumns {
		t.Fatalf("schema migration config lost content/options: content=%q autoAddColumns=%v", config.Content, config.AutoAddColumns)
	}
}

func TestDecodeDataSyncJobJSONRejectsTrailingValue(t *testing.T) {
	var decoded interface{}
	if err := decodeDataSyncJobJSON(json.RawMessage(`{"ok":true} false`), &decoded); err == nil {
		t.Fatal("expected trailing JSON value to be rejected")
	}
}

func TestBuildDataSyncJobEngineConfigRejectsIgnoredFilter(t *testing.T) {
	_, err := buildDataSyncJobEngineConfig(syncjob.JobDefinition{}, "run-1", resolvedDataSyncJobEndpoint{}, resolvedDataSyncJobEndpoint{}, syncjob.TableMapping{
		SourceTable: "events",
		TargetTable: "events_archive",
		Filter:      "tenant_id = 7",
	})
	if err == nil {
		t.Fatal("table filter must be rejected until it has an executable plan")
	}
}

func TestBuildDataSyncJobEngineConfigPropagatesDeletePolicy(t *testing.T) {
	config, err := buildDataSyncJobEngineConfig(syncjob.JobDefinition{
		Options: syncjob.ExecutionOptions{
			SyncMode:         "insert_update",
			PropagateDeletes: true,
			BatchSize:        321,
		},
	}, "run-1", resolvedDataSyncJobEndpoint{}, resolvedDataSyncJobEndpoint{}, syncjob.TableMapping{
		SourceTable: "events",
		TargetTable: "events",
	})
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig returned error: %v", err)
	}
	if !config.TableOptions["events"].Delete {
		t.Fatal("delete propagation was lost while compiling the engine config")
	}
	if config.BatchSize != 321 {
		t.Fatalf("engine batch size = %d, want 321", config.BatchSize)
	}
}

func TestBuildDataSyncJobEngineConfigDefaultsEmptySyncModeToInsertUpdate(t *testing.T) {
	tests := []struct {
		name       string
		definition syncjob.JobDefinition
		mapping    syncjob.TableMapping
		optionKey  string
	}{
		{
			name: "table mapping",
			mapping: syncjob.TableMapping{
				SourceTable: "events",
				TargetTable: "events_archive",
			},
			optionKey: "events",
		},
		{
			name: "query sink mapping",
			definition: syncjob.JobDefinition{
				Kind:        syncjob.JobKindQuerySink,
				SourceQuery: "SELECT id FROM events",
			},
			mapping: syncjob.TableMapping{
				SourceTable: "__query_result__",
				TargetTable: "events_archive",
			},
			optionKey: "__query_result__",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			config, err := buildDataSyncJobEngineConfig(test.definition, "run-empty-mode", resolvedDataSyncJobEndpoint{}, resolvedDataSyncJobEndpoint{}, test.mapping)
			if err != nil {
				t.Fatalf("buildDataSyncJobEngineConfig returned error: %v", err)
			}
			if config.Mode != "insert_update" {
				t.Fatalf("mode = %q, want insert_update", config.Mode)
			}
			if !config.TableOptions[test.optionKey].Update {
				t.Fatalf("table option %q must enable updates for the default mode", test.optionKey)
			}
		})
	}
}

func TestBuildDataSyncJobEngineConfigKeepsSchemaOnlyAutoAddForExplicitMapping(t *testing.T) {
	config, err := buildDataSyncJobEngineConfig(
		syncjob.JobDefinition{
			Options: syncjob.ExecutionOptions{
				Content:             "schema",
				AutoAddColumns:      boolPtr(true),
				TargetTableStrategy: "existing_only",
				SyncMode:            "insert_update",
			},
		},
		"run-1",
		resolvedDataSyncJobEndpoint{
			Config:   connection.ConnectionConfig{Type: "mysql"},
			Database: "local",
		},
		resolvedDataSyncJobEndpoint{
			Config:   connection.ConnectionConfig{Type: "mysql"},
			Database: "online",
		},
		syncjob.TableMapping{
			SourceSchema: "local",
			SourceTable:  "orders",
			TargetSchema: "online",
			TargetTable:  "orders_archive",
		},
	)
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig returned error: %v", err)
	}
	if !config.AutoAddColumns {
		t.Fatal("schema-only explicit mapping lost autoAddColumns")
	}
	if len(config.Mappings) != 1 || config.TargetTableStrategy != "existing_only" {
		t.Fatalf("unexpected explicit schema mapping config: %+v", config)
	}
}

func TestDataSyncJobMappingRetrySafetyRejectsInsertOnly(t *testing.T) {
	if dataSyncJobMappingRetrySafe(syncjob.JobDefinition{Options: syncjob.ExecutionOptions{SyncMode: "insert_only"}}) {
		t.Fatal("insert-only mapping retries can duplicate partially committed batches")
	}
	if !dataSyncJobMappingRetrySafe(syncjob.JobDefinition{Options: syncjob.ExecutionOptions{SyncMode: "insert_update"}}) {
		t.Fatal("idempotent insert-update mappings should remain retryable")
	}
}

func TestDecodeDataSyncWatermarkStateRejectsStaleRevision(t *testing.T) {
	definition := syncjob.JobDefinition{Revision: 4}
	state, _, err := decodeDataSyncWatermarkState(&syncjob.Checkpoint{
		DefinitionRevision: 3,
		Kind:               "watermark",
		CursorType:         "watermark_map",
		Cursor:             json.RawMessage(`{"version":1,"mappings":{}}`),
		SchemaHash:         "hash",
	}, definition, "hash")
	if err != nil || state.Version != dataSyncWatermarkStateVersion {
		t.Fatalf("metadata-only revision should preserve checkpoint, state=%#v err=%v", state, err)
	}
}

func TestDecodeDataSyncWatermarkStatePreservesTypedCursor(t *testing.T) {
	definition := syncjob.JobDefinition{Revision: 2}
	wantCursor := syncbackend.WatermarkCursor{
		Version:           syncbackend.WatermarkCursorVersion,
		SourceTable:       "orders",
		WatermarkColumn:   "updated_at",
		TieBreakerColumns: []string{"id"},
		Watermark:         syncbackend.WatermarkCursorValue{Type: "timestamp", Value: "2026-08-08T00:00:00Z"},
		TieBreakers:       []syncbackend.WatermarkCursorValue{{Type: "int64", Value: "9007199254740993"}},
	}
	payload, err := json.Marshal(dataSyncWatermarkState{
		Version:  dataSyncWatermarkStateVersion,
		Mappings: map[string]syncbackend.WatermarkCursor{"orders -> archive": wantCursor},
	})
	if err != nil {
		t.Fatalf("marshal state: %v", err)
	}
	state, sequence, err := decodeDataSyncWatermarkState(&syncjob.Checkpoint{
		DefinitionRevision: definition.Revision,
		Kind:               "watermark",
		CursorType:         "watermark_map",
		Cursor:             payload,
		BatchSequence:      17,
		SchemaHash:         "plan-hash",
	}, definition, "plan-hash")
	if err != nil {
		t.Fatalf("decode state: %v", err)
	}
	got := state.Mappings["orders -> archive"]
	if sequence != 17 || got.TieBreakers[0].Value != "9007199254740993" || got.Watermark != wantCursor.Watermark {
		t.Fatalf("decoded state = %#v, sequence=%d", got, sequence)
	}
}

// TestMigrationSmartStrategyNotBlockedByPreflightInputs 锁住一次性迁移
// mysql->dameng 的预检判定输入组合（用户曾报"目标表不存在，且当前任务不能
// 自动创建该表"）。预检在 target_table_missing blocker 处的条件为
// dataSyncJobMappingNeedsExplicitProjection || strategy == "existing_only" ||
// !capability.SupportsAutoCreate——前端工作台曾把映射错定为 existing_only；
// 这里钉住正确形态：隐式同名映射 + smart 策略 + 可建表能力，三个条件全为假。
func TestMigrationSmartStrategyNotBlockedByPreflightInputs(t *testing.T) {
	t.Parallel()

	definition := syncjob.JobDefinition{
		Kind:    syncjob.JobKindMigration,
		Options: syncjob.ExecutionOptions{Content: "both", TargetTableStrategy: "smart"},
	}
	mapping := syncjob.TableMapping{
		SourceTable: "orders",
		TargetTable: "orders",
		Enabled:     true,
	}

	if dataSyncJobMappingNeedsExplicitProjection(definition, mapping) {
		t.Fatal("same-name structure migration must stay on the implicit path")
	}
	if definition.Options.TargetTableStrategy == "existing_only" {
		t.Fatal("smart strategy must not degrade to existing_only")
	}
	for _, target := range []connection.ConnectionConfig{
		{Type: "dameng"},
		{Type: "custom", Driver: "dm"},
	} {
		capability := syncbackend.ResolveMigrationCapability(connection.ConnectionConfig{Type: "mysql"}, target)
		if !capability.SupportsAutoCreate || capability.RequiresExistingTarget {
			t.Fatalf("mysql->dameng capability must allow auto-create (target=%+v): %+v", target, capability)
		}
	}
}

func TestBuildDataSyncJobEngineConfigInheritsTaskStrategyForImplicitMigration(t *testing.T) {
	definition := syncjob.JobDefinition{
		Kind: syncjob.JobKindMigration,
		Options: syncjob.ExecutionOptions{
			Content:             "both",
			TargetTableStrategy: "smart",
		},
	}
	config, err := buildDataSyncJobEngineConfig(
		definition,
		"run-implicit-strategy",
		resolvedDataSyncJobEndpoint{},
		resolvedDataSyncJobEndpoint{},
		syncjob.TableMapping{
			SourceTable:         "orders",
			TargetTable:         "orders",
			TargetTableStrategy: "existing_only",
		},
	)
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig returned error: %v", err)
	}
	if config.TargetTableStrategy != "smart" {
		t.Fatalf("implicit migration strategy = %q, want smart", config.TargetTableStrategy)
	}
}

func TestBuildDataSyncJobEngineConfigPreservesExplicitMappingStrategy(t *testing.T) {
	definition := syncjob.JobDefinition{
		Kind: syncjob.JobKindMigration,
		Options: syncjob.ExecutionOptions{
			Content:             "both",
			TargetTableStrategy: "smart",
		},
	}
	config, err := buildDataSyncJobEngineConfig(
		definition,
		"run-explicit-strategy",
		resolvedDataSyncJobEndpoint{},
		resolvedDataSyncJobEndpoint{},
		syncjob.TableMapping{
			SourceTable:                 "orders",
			TargetTable:                 "orders",
			TargetTableStrategy:         "existing_only",
			TargetTableStrategyExplicit: true,
		},
	)
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig returned error: %v", err)
	}
	if config.TargetTableStrategy != "existing_only" {
		t.Fatalf("explicit mapping strategy = %q, want existing_only", config.TargetTableStrategy)
	}
}

// 对账（差异同步）任务可选开启「自动补字段」：引擎必须按结构同步内容运行才允许补齐目标缺失字段，
// 但仍不建表；显式字段映射继续保持仅数据（引擎拒绝显式映射 + 结构内容）。
func TestBuildDataSyncJobEngineConfigReconcileAutoAddColumns(t *testing.T) {
	build := func(autoAdd *bool, mapping syncjob.TableMapping) syncbackend.SyncConfig {
		t.Helper()
		config, err := buildDataSyncJobEngineConfig(
			syncjob.JobDefinition{
				Kind: syncjob.JobKindReconcile,
				Options: syncjob.ExecutionOptions{
					Content:        "data",
					AutoAddColumns: autoAdd,
					SyncMode:       "insert_update",
				},
			},
			"run-reconcile",
			resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "oracle"}, Database: "src"},
			resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "mysql"}, Database: "dst"},
			mapping,
		)
		if err != nil {
			t.Fatalf("buildDataSyncJobEngineConfig returned error: %v", err)
		}
		return config
	}
	implicit := syncjob.TableMapping{SourceTable: "orders", TargetTable: "orders", KeyColumns: []string{"id"}}

	on := build(boolPtr(true), implicit)
	if on.Content != "both" || !on.AutoAddColumns {
		t.Fatalf("opted-in reconcile must run with structure content and auto-add, got content=%q autoAdd=%v", on.Content, on.AutoAddColumns)
	}
	if on.TargetTableStrategy == "smart" || on.TargetTableStrategy == "auto_create_if_missing" {
		t.Fatalf("auto-adding columns must not enable table creation, got %q", on.TargetTableStrategy)
	}
	if len(on.Mappings) != 0 {
		t.Fatalf("opted-in reconcile with detected keys must stay implicit, got %#v", on.Mappings)
	}

	off := build(nil, implicit)
	if off.Content != "data" || off.AutoAddColumns {
		t.Fatalf("reconcile defaults must stay data-only without auto-add, got content=%q autoAdd=%v", off.Content, off.AutoAddColumns)
	}
	if len(off.Mappings) != 1 {
		t.Fatalf("default reconcile with key columns keeps the explicit projection route, got %#v", off.Mappings)
	}

	explicit := build(boolPtr(true), syncjob.TableMapping{
		SourceTable: "orders", TargetTable: "orders", KeyColumns: []string{"id"},
		Columns: []syncjob.ColumnMapping{{Source: "name", Target: "full_name"}},
	})
	if explicit.Content != "data" || explicit.AutoAddColumns {
		t.Fatalf("explicit field mappings must stay data-only, got content=%q autoAdd=%v", explicit.Content, explicit.AutoAddColumns)
	}

	schemaOnly, err := buildDataSyncJobEngineConfig(
		syncjob.JobDefinition{
			Kind:            syncjob.JobKindReconcile,
			IncrementalMode: syncjob.IncrementalSnapshot,
			Options: syncjob.ExecutionOptions{
				Content:        "schema",
				SyncMode:       "insert_update",
				AutoAddColumns: boolPtr(true),
			},
		},
		"run-reconcile-schema-only",
		resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "mysql"}, Database: "src"},
		resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "mysql"}, Database: "dst"},
		implicit,
	)
	if err != nil {
		t.Fatalf("buildDataSyncJobEngineConfig(schema-only reconcile) returned error: %v", err)
	}
	if schemaOnly.Content != "schema" {
		t.Fatalf("schema-only reconcile with AutoAddColumns=true must stay schema-only, got content=%q", schemaOnly.Content)
	}
}

func TestDataSyncJobStructureSyncEnabled(t *testing.T) {
	cases := []struct {
		name       string
		definition syncjob.JobDefinition
		want       bool
	}{
		{"migration both", syncjob.JobDefinition{Kind: syncjob.JobKindMigration, Options: syncjob.ExecutionOptions{Content: "both"}}, true},
		{"migration data", syncjob.JobDefinition{Kind: syncjob.JobKindMigration, Options: syncjob.ExecutionOptions{Content: "data"}}, false},
		{"reconcile default", syncjob.JobDefinition{Kind: syncjob.JobKindReconcile}, false},
		{"reconcile opted in", syncjob.JobDefinition{Kind: syncjob.JobKindReconcile, Options: syncjob.ExecutionOptions{AutoAddColumns: boolPtr(true)}}, true},
		{"compare ignores the flag", syncjob.JobDefinition{Kind: syncjob.JobKindCompare, Options: syncjob.ExecutionOptions{AutoAddColumns: boolPtr(true)}}, false},
	}
	for _, tc := range cases {
		if got := dataSyncJobStructureSyncEnabled(tc.definition); got != tc.want {
			t.Errorf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
}
