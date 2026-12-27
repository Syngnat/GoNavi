package aiservice

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"
	"GoNavi-Wails/internal/ai/schemarecall"
	"GoNavi-Wails/internal/ai/semantics"
)

func TestPhase5PrivacyFenceBlocksDisabledAndCloudProvidersOnLocalOnly(t *testing.T) {
	service, _ := newInitializedAgentHarnessService(t)

	service.mu.Lock()
	service.providers = []ai.ProviderConfig{
		{
			ID: "cloud-openai", Type: "openai", APIFormat: "openai",
			BaseURL: "https://api.openai.com/v1", APIKey: "sk-test", Model: "gpt-4o",
		},
		{
			ID: "local-ollama", Type: "ollama", APIFormat: "openai",
			BaseURL: "http://127.0.0.1:11434/v1", Model: "qwen2.5-coder:7b",
		},
	}
	service.activeProvider = "cloud-openai"
	service.mu.Unlock()

	if err := service.AISaveFenceSettings(ai.AIFenceSettings{
		ProductionAutoFence: true,
		Rules: []ai.ConnectionAIFenceRule{
			{ConnectionID: "conn-disabled", Mode: ai.FenceModeDisabled},
			{ConnectionID: "conn-local", Mode: ai.FenceModeLocalOnly},
		},
	}); err != nil {
		t.Fatalf("AISaveFenceSettings: %v", err)
	}

	_, err := service.AIUpdateWorkspaceSnapshot(runharness.WorkspaceSnapshot{
		SourceKind:       runharness.WorkspaceDesktop,
		SourceID:         "desktop",
		SourceInstanceID: "tab-1",
		Revision:         1,
		CapturedAt:       time.Now(),
		ActiveContext: map[string]any{
			"connectionId":    "conn-disabled",
			"environmentType": "production",
		},
	})
	if err != nil {
		t.Fatalf("AIUpdateWorkspaceSnapshot: %v", err)
	}

	if _, err := service.AISubmitAgentInput(runharness.AgentInputRequest{
		RequestID: "req-disabled",
		Content:   "select 1",
	}); err == nil {
		t.Fatal("expected disabled connection fence to reject AISubmitAgentInput")
	}

	_, _ = service.AIUpdateWorkspaceSnapshot(runharness.WorkspaceSnapshot{
		SourceKind:       runharness.WorkspaceDesktop,
		SourceID:         "desktop",
		SourceInstanceID: "tab-1",
		Revision:         2,
		CapturedAt:       time.Now(),
		ActiveContext: map[string]any{
			"connectionId": "conn-local",
		},
	})
	if _, err := service.AISubmitAgentInput(runharness.AgentInputRequest{
		RequestID: "req-cloud-blocked",
		Provider:  "cloud-openai",
		Content:   "explain schema",
	}); err == nil {
		t.Fatal("expected local_only connection fence to reject cloud provider")
	}

	// Verify loopback Ollama passes privacy fence check (up to actual model execution).
	if err := service.enforceSubmitInputPrivacyFence(runharness.AgentInputRequest{
		RequestID: "req-local-allowed",
		Provider:  "local-ollama",
		Content:   "explain schema",
	}); err != nil {
		t.Fatalf("expected local loopback provider to pass local_only fence, got %v", err)
	}
}

func TestPhase5SemanticsCodeScanSchemaRecallAndStandingInstructions(t *testing.T) {
	service := NewServiceWithSecretStore(newAgentHarnessTestSecretStore())
	service.configDir = t.TempDir()
	service.agentContext = context.Background()

	repoDir := t.TempDir()
	goModel := `package model

// RefundOrder 售后退款主表
type RefundOrder struct {
	ID         int64  ` + "`gorm:\"column:id;primaryKey\"`" + `
	OrderID    int64  ` + "`gorm:\"column:order_id\"`" + ` // 关联主订单ID
	RefundAmt  int64  ` + "`gorm:\"column:refund_amt\"`" + ` // 退款实付分
}

func (RefundOrder) TableName() string { return "t_refund_orders" }
`
	if err := os.WriteFile(filepath.Join(repoDir, "refund.go"), []byte(goModel), 0o600); err != nil {
		t.Fatal(err)
	}

	scanned, err := service.AIScanCodebaseSemantics("conn-ecom", repoDir)
	if err != nil {
		t.Fatalf("AIScanCodebaseSemantics: %v", err)
	}
	if len(scanned.CodeEntities) != 1 || scanned.CodeEntities[0].TableName != "t_refund_orders" {
		t.Fatalf("unexpected scanned entities: %+v", scanned.CodeEntities)
	}

	distilled, err := service.AIDistillConnectionSemantics("conn-ecom", []semantics.QuerySample{
		{
			Title:  "每日退款GMV汇总",
			SQL:    "SELECT r.order_id, r.refund_amt FROM t_refund_orders r JOIN t_orders o ON r.order_id = o.id WHERE o.mobile = '13800138000'",
			Source: "saved_query",
		},
	})
	if err != nil {
		t.Fatalf("AIDistillConnectionSemantics: %v", err)
	}
	if distilled.AddedGoldenQueries != 1 || distilled.AddedImplicitJoins != 1 {
		t.Fatalf("unexpected distill result: %+v", distilled)
	}
	if strings.Contains(distilled.Catalog.GoldenQueries[0].SQL, "13800138000") {
		t.Fatalf("expected PII mobile scrubbed in golden SQL: %s", distilled.Catalog.GoldenQueries[0].SQL)
	}

	// Recall schema where DB comments are empty — Code-to-DB entity comments + distilled implicit join must bridge both!
	recalled, err := service.AIRecallDatabaseSchema(SchemaRecallRequest{
		ConnectionID: "conn-ecom",
		Query:        "统计售后退款实付分",
		TopK:         1,
		MaxNeighbors: 2,
		Tables: []schemarecall.TableDoc{
			{Name: "t_refund_orders", Columns: []schemarecall.ColumnDoc{{Name: "id", PrimaryKey: true}, {Name: "order_id"}, {Name: "refund_amt"}}},
			{Name: "t_orders", Columns: []schemarecall.ColumnDoc{{Name: "id", PrimaryKey: true}, {Name: "total_amt"}}},
			{Name: "t_audit_logs", Columns: []schemarecall.ColumnDoc{{Name: "id", PrimaryKey: true}}},
		},
	})
	if err != nil {
		t.Fatalf("AIRecallDatabaseSchema: %v", err)
	}
	if len(recalled.Tables) < 2 || recalled.Tables[0].Name != "t_refund_orders" || recalled.Tables[1].Name != "t_orders" {
		t.Fatalf("expected t_refund_orders + 1-hop neighbor t_orders via semantic implicit join, got %+v", recalled.Tables)
	}

	// Save pinned rules and verify agentInstructions injects both Semantic Layer and Pinned Context.
	if _, err := service.AISaveSessionPinnedContext("sess-42", []string{
		"所有金额字段单位均为分，展示需除以 100",
		"禁止查询已废弃的旧表",
	}); err != nil {
		t.Fatalf("AISaveSessionPinnedContext: %v", err)
	}

	instructions := service.agentInstructions(context.Background(), runharness.InstructionsRequest{
		Provider:  "openai",
		SessionID: "sess-42",
		Workspace: &runharness.WorkspaceSnapshot{
			ActiveContext: map[string]any{"connectionId": "conn-ecom"},
		},
	})
	if !strings.Contains(instructions, "## Database semantic layer & business dictionary") ||
		!strings.Contains(instructions, "t_refund_orders") ||
		!strings.Contains(instructions, "## Pinned context & hard constraints") ||
		!strings.Contains(instructions, "所有金额字段单位均为分") {
		t.Fatalf("standing instructions missing semantic layer or pinned context:\n%s", instructions)
	}
}

func TestPhase5ManualSessionCompactionPersistsCheckpointAndPins(t *testing.T) {
	service, _ := newInitializedAgentHarnessService(t)

	// Draft pins before a session exists should merge into subsequent sessions.
	draftView, err := service.AISaveSessionPinnedContext("", []string{"默认查询时间东八区 UTC+8"})
	if err != nil {
		t.Fatalf("AISaveSessionPinnedContext draft: %v", err)
	}
	if len(draftView.PinnedItems) != 1 {
		t.Fatalf("unexpected draft pins: %+v", draftView)
	}

	// Compacting a not-yet-created session returns clean empty checkpoint + pins.
	emptyCompact, err := service.AICompactAgentSession("nonexistent-session")
	if err != nil {
		t.Fatalf("AICompactAgentSession nonexistent: %v", err)
	}
	if emptyCompact.CompactedThroughSequence != 0 {
		t.Fatalf("expected 0 sequence for nonexistent session, got %+v", emptyCompact)
	}

	state := service.resolveHarnessSessionMemory(context.Background(), "sess-new")
	if len(state.PinnedItems) != 1 || state.PinnedItems[0] != "默认查询时间东八区 UTC+8" {
		t.Fatalf("expected draft pin inherited by new session, got %+v", state)
	}

	// Submit a real durable user message to create a populated session, then compact it.
	service.mu.Lock()
	service.providers = []ai.ProviderConfig{{
		ID:        "local-loopback",
		Type:      "openai",
		APIFormat: "openai",
		APIKey:    "test-key",
		BaseURL:   "http://127.0.0.1:1/v1",
		Model:     "qwen2.5-coder",
	}}
	service.activeProvider = "local-loopback"
	service.mu.Unlock()

	receipt, err := service.AISubmitAgentInput(runharness.AgentInputRequest{
		RequestID: "req-populate-compact",
		Content:   "请排查 t_orders 表的 pay_status = 1 支付GMV口径",
	})
	if err != nil {
		t.Fatalf("AISubmitAgentInput: %v", err)
	}
	compacted, err := service.AICompactAgentSession(receipt.SessionID)
	if err != nil {
		t.Fatalf("AICompactAgentSession populated: %v", err)
	}
	if compacted.CompactedThroughSequence < 1 || compacted.CompactedMessageCount < 1 || strings.TrimSpace(compacted.LastDigestPreview) == "" {
		t.Fatalf("expected populated session compaction to record sequence >= 1 and non-empty digest, got %+v", compacted)
	}
}

func TestPhase5SemanticPromptRespectsDisabledAndLocalOnlyFences(t *testing.T) {
	service, _ := newInitializedAgentHarnessService(t)
	service.mu.Lock()
	service.providers = []ai.ProviderConfig{
		{ID: "cloud-openai", Type: "openai", APIFormat: "openai", BaseURL: "https://api.openai.com/v1", APIKey: "sk-1", Model: "gpt-4o"},
		{ID: "local-ollama", Type: "ollama", APIFormat: "openai", BaseURL: "http://127.0.0.1:11434/v1", Model: "qwen2.5"},
	}
	service.activeProvider = "cloud-openai"
	service.mu.Unlock()

	if err := service.AISaveFenceSettings(ai.AIFenceSettings{
		Rules: []ai.ConnectionAIFenceRule{
			{ConnectionID: "conn-disabled", Mode: ai.FenceModeDisabled},
			{ConnectionID: "conn-local", Mode: ai.FenceModeLocalOnly},
		},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.AISaveConnectionSemantics("conn-disabled", semantics.SemanticCatalog{
		BusinessDomain: "绝密薪酬域",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.AISaveConnectionSemantics("conn-local", semantics.SemanticCatalog{
		BusinessDomain: "内网合规域",
	}); err != nil {
		t.Fatal(err)
	}

	disabledPrompt := service.agentInstructions(context.Background(), runharness.InstructionsRequest{
		Provider: "local-ollama",
		Workspace: &runharness.WorkspaceSnapshot{
			ActiveContext: map[string]any{"connectionId": "conn-disabled"},
		},
	})
	if strings.Contains(disabledPrompt, "绝密薪酬域") {
		t.Fatalf("disabled connection semantics leaked into instructions:\n%s", disabledPrompt)
	}

	cloudLocalPrompt := service.agentInstructions(context.Background(), runharness.InstructionsRequest{
		Provider: "cloud-openai",
		Workspace: &runharness.WorkspaceSnapshot{
			ActiveContext: map[string]any{"connectionId": "conn-local"},
		},
	})
	if strings.Contains(cloudLocalPrompt, "内网合规域") {
		t.Fatalf("local_only connection semantics leaked to cloud provider:\n%s", cloudLocalPrompt)
	}

	loopbackLocalPrompt := service.agentInstructions(context.Background(), runharness.InstructionsRequest{
		Provider: "local-ollama",
		Workspace: &runharness.WorkspaceSnapshot{
			ActiveContext: map[string]any{"connectionId": "conn-local"},
		},
	})
	if !strings.Contains(loopbackLocalPrompt, "内网合规域") {
		t.Fatalf("expected local loopback provider to receive local_only semantics:\n%s", loopbackLocalPrompt)
	}
}

