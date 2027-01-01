package app

import (
	"testing"

	"GoNavi-Wails/internal/connection"
	syncbackend "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/syncjob"
)

func TestPreflightDataSyncProgrammableObjectIssues(t *testing.T) {
	mysqlToPgCap := syncbackend.ResolveMigrationCapability(
		connection.ConnectionConfig{Type: "mysql"},
		connection.ConnectionConfig{Type: "postgres"},
	)

	def := syncjob.JobDefinition{
		Kind:            syncjob.JobKindMigration,
		IncrementalMode: syncjob.IncrementalSnapshot,
		Options: syncjob.ExecutionOptions{
			Content: "schema",
			ProgrammableObjects: &syncjob.ProgrammableObjectOptions{
				IncludeViews:     true,
				IncludeFunctions: true,
				IncludeTriggers:  true,
			},
		},
	}
	target := resolvedDataSyncJobEndpoint{
		Config: connection.ConnectionConfig{Type: "postgres"},
	}

	issues := preflightDataSyncProgrammableObjectIssues(def, mysqlToPgCap, target)
	codes := make(map[string]DataSyncJobPreflightSeverity, len(issues))
	for _, issue := range issues {
		codes[issue.Code] = issue.Severity
	}
	if codes["programmable_views_cross_dialect"] != DataSyncJobPreflightWarning {
		t.Fatalf("expected cross-dialect view warning, got %+v", codes)
	}
	if codes["programmable_functions_unsupported"] != DataSyncJobPreflightWarning {
		t.Fatalf("expected functions unsupported warning, got %+v", codes)
	}
	if codes["programmable_triggers_unsupported"] != DataSyncJobPreflightWarning {
		t.Fatalf("expected triggers unsupported warning, got %+v", codes)
	}
	if _, blocked := codes["programmable_objects_route_unsupported"]; blocked {
		t.Fatalf("views are supported on mysql->pg, should not emit route blocker: %+v", codes)
	}

	// Only unsupported procedural kinds with 0 table mappings must block.
	procOnly := def
	procOnly.Options.ProgrammableObjects = &syncjob.ProgrammableObjectOptions{IncludeProcedures: true}
	procIssues := preflightDataSyncProgrammableObjectIssues(procOnly, mysqlToPgCap, target)
	foundBlocker := false
	for _, issue := range procIssues {
		if issue.Code == "programmable_objects_route_unsupported" && issue.Severity == DataSyncJobPreflightBlocker {
			foundBlocker = true
		}
	}
	if !foundBlocker {
		t.Fatalf("expected programmable_objects_route_unsupported blocker, got %+v", procIssues)
	}

	// Read-only target blocks programmable object sync.
	roTarget := resolvedDataSyncJobEndpoint{
		Config: connection.ConnectionConfig{Type: "postgres", ReadOnly: true},
	}
	roIssues := preflightDataSyncProgrammableObjectIssues(def, mysqlToPgCap, roTarget)
	foundProtection := false
	for _, issue := range roIssues {
		if issue.Code == "target_protection_blocked" && issue.Severity == DataSyncJobPreflightBlocker {
			foundProtection = true
		}
	}
	if !foundProtection {
		t.Fatalf("expected target_protection_blocked on read-only target, got %+v", roIssues)
	}

	// Read-only engine target (Presto) emits route blocker for programmable-only task.
	prestoCap := syncbackend.ResolveMigrationCapability(
		connection.ConnectionConfig{Type: "trino"},
		connection.ConnectionConfig{Type: "presto"},
	)
	prestoIssues := preflightDataSyncProgrammableObjectIssues(def, prestoCap, resolvedDataSyncJobEndpoint{
		Config: connection.ConnectionConfig{Type: "presto"},
	})
	prestoBlocked := false
	for _, issue := range prestoIssues {
		if issue.Code == "programmable_objects_route_unsupported" && issue.Severity == DataSyncJobPreflightBlocker {
			prestoBlocked = true
		}
	}
	if !prestoBlocked {
		t.Fatalf("expected presto read-only route blocker, got %+v", prestoIssues)
	}

	// Source unsupported (Redis -> Postgres) and target unsupported (Postgres -> TDengine).
	redisCap := syncbackend.ResolveMigrationCapability(
		connection.ConnectionConfig{Type: "redis"},
		connection.ConnectionConfig{Type: "postgres"},
	)
	if dataSyncJobHasAnySupportedProgrammableKind(def, redisCap) {
		t.Fatal("redis->postgres must not report any supported programmable kind")
	}
	tdCap := syncbackend.ResolveMigrationCapability(
		connection.ConnectionConfig{Type: "postgres"},
		connection.ConnectionConfig{Type: "tdengine"},
	)
	if dataSyncJobHasAnySupportedProgrammableKind(def, tdCap) {
		t.Fatal("postgres->tdengine must not report any supported programmable kind")
	}
}

func TestDataSyncProgrammableHelpers(t *testing.T) {
	renames := dataSyncJobTableRenameMap([]syncjob.TableMapping{
		{Enabled: true, SourceTable: "Orders", TargetTable: "orders_v2"},
		{Enabled: true, SourceTable: "Users", TargetTable: "users"},
		{Enabled: false, SourceTable: "Logs", TargetTable: "logs_v2"},
	})
	if len(renames) != 1 || renames["orders"] != "orders_v2" {
		t.Fatalf("unexpected rename map: %+v", renames)
	}

	if got := toSyncProgrammableOptions(nil); got != nil {
		t.Fatalf("expected nil for nil options, got %+v", got)
	}
	if got := toSyncProgrammableOptions(&syncjob.ProgrammableObjectOptions{}); got != nil {
		t.Fatalf("expected nil for all-disabled options, got %+v", got)
	}
	falseVal := false
	srcOpts := &syncjob.ProgrammableObjectOptions{
		IncludeViews:   true,
		ConflictPolicy: syncjob.ProgrammableConflictDropRecreate,
		StripDefiner:   &falseVal,
		SelectedViews:  []string{"v_orders"},
	}
	converted := toSyncProgrammableOptions(srcOpts)
	if converted == nil || !converted.IncludeViews || converted.ConflictPolicy != syncbackend.ProgrammableConflictDropRecreate {
		t.Fatalf("unexpected converted options: %+v", converted)
	}
	if converted.StripDefiner == nil || *converted.StripDefiner != false {
		t.Fatalf("expected StripDefiner=false preserved: %+v", converted.StripDefiner)
	}
	srcOpts.SelectedViews[0] = "mutated"
	if converted.SelectedViews[0] != "v_orders" {
		t.Fatalf("expected SelectedViews defensive copy, got %+v", converted.SelectedViews)
	}
}

func TestBuildDataSyncCompareEngineConfig_ZeroTableProgrammablePropagatesSourceSchema(t *testing.T) {
	def := syncjob.JobDefinition{
		Version:         syncjob.CurrentDefinitionVersion,
		Name:            "Compare Views Only",
		Lifecycle:       syncjob.JobLifecycleReady,
		Kind:            syncjob.JobKindCompare,
		IncrementalMode: syncjob.IncrementalSnapshot,
		Source:          syncjob.EndpointRef{ConnectionID: "src", Database: "app_src", Schema: "sales"},
		Target:          syncjob.EndpointRef{ConnectionID: "tgt", Database: "app_tgt", Schema: "sales_tgt"},
		Options: syncjob.ExecutionOptions{
			Content: "schema",
			ProgrammableObjects: &syncjob.ProgrammableObjectOptions{
				IncludeViews:     true,
				IncludeFunctions: true,
			},
		},
		Schedule: syncjob.ScheduleSpec{Kind: syncjob.ScheduleManual},
	}
	source := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "postgres"},
		Database: "app_src",
		Schema:   "sales",
	}
	target := resolvedDataSyncJobEndpoint{
		Config:   connection.ConnectionConfig{Type: "postgres"},
		Database: "app_tgt",
		Schema:   "sales_tgt",
	}

	cfg, err := buildDataSyncCompareEngineConfig(def, "run-1", source, target, nil)
	if err != nil {
		t.Fatalf("expected 0-table programmable compare engine config to succeed: %v", err)
	}
	if cfg.SourceSchema != "sales" || cfg.TargetSchema != "sales_tgt" {
		t.Fatalf("expected SourceSchema=sales TargetSchema=sales_tgt, got src=%q tgt=%q", cfg.SourceSchema, cfg.TargetSchema)
	}
	if cfg.ProgrammableObjects == nil || !cfg.ProgrammableObjects.IncludeViews || !cfg.ProgrammableObjects.IncludeFunctions {
		t.Fatalf("expected ProgrammableObjects populated, got %+v", cfg.ProgrammableObjects)
	}
}
