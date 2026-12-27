package aiservice

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/routing"
	"GoNavi-Wails/internal/ai/runharness"
)

type stubPhase6Catalog struct{}

func (stubPhase6Catalog) List(context.Context) ([]runharness.ToolDescriptor, error) { return nil, nil }

func (stubPhase6Catalog) Resolve(_ context.Context, name string) (runharness.ToolDescriptor, runharness.ToolExecutor, error) {
	return runharness.ToolDescriptor{Name: name, Effect: runharness.ToolEffectReadOnly}, stubPhase6Executor{name: name}, nil
}

type stubPhase6Executor struct{ name string }

func (e stubPhase6Executor) Execute(_ context.Context, _ runharness.ToolExecutionRequest) (runharness.ToolExecutionResult, error) {
	switch e.name {
	case "execute_sql":
		return runharness.ToolExecutionResult{
			Status: "completed",
			Value: map[string]any{
				"results": []map[string]any{
					{"rows": []map[string]any{{"gmv": 12800}, {"gmv": 9400}}},
				},
			},
		}, nil
	case "get_connections":
		return runharness.ToolExecutionResult{
			Status: "completed",
			Value: map[string]any{
				"connections": []map[string]any{
					{"id": "conn-prod", "name": "Orders Prod", "type": "mysql"},
				},
			},
		}, nil
	case "get_tables":
		return runharness.ToolExecutionResult{
			Status: "completed",
			Value:  map[string]any{"tables": []string{"t_orders", "t_refunds"}},
		}, nil
	case "inspect_sessions":
		return runharness.ToolExecutionResult{
			Status: "completed",
			Value: map[string]any{
				"activeSessions": 4,
				"slowSessions":   1,
				"rootBlockers":   []string{"sess-101"},
			},
		}, nil
	default:
		return runharness.ToolExecutionResult{Status: "completed", Value: map[string]any{}}, nil
	}
}

func TestPhase6ModelRoutingAndSQLArenaAndNotebookAndPatrol(t *testing.T) {
	service := NewServiceWithSecretStore(newAgentHarnessTestSecretStore())
	service.configDir = t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	service.agentContext = ctx
	service.agentToolCatalog = stubPhase6Catalog{}
	t.Cleanup(func() {
		_ = service.shutdownAgentHarness()
	})

	service.mu.Lock()
	service.providers = []ai.ProviderConfig{
		{ID: "local-ollama", Name: "Local Ollama", Type: "ollama", APIFormat: "openai", BaseURL: "http://127.0.0.1:11434/v1", Model: "qwen2.5-coder:7b"},
		{ID: "cloud-flagship", Name: "Cloud Flagship", Type: "openai", APIFormat: "openai", BaseURL: "https://api.openai.com/v1", APIKey: "sk-test", Model: "gpt-5"},
	}
	service.activeProvider = "local-ollama"
	service.mu.Unlock()

	// 1. Save & verify Tiered Model Routing + local_only fence guard.
	savedRoute, err := service.AISaveModelRoutingSettings(routing.ModelRoutingSettings{
		Enabled:             true,
		AutoRouteOneShot:    true,
		AutoRouteChat:       true,
		FastProviderID:      "local-ollama",
		FastModel:           "qwen2.5-coder:7b",
		ReasoningProviderID: "cloud-flagship",
		ReasoningModel:      "gpt-5-pro",
	})
	if err != nil || !savedRoute.Enabled {
		t.Fatalf("AISaveModelRoutingSettings: err=%v cfg=%+v", err, savedRoute)
	}

	reqComplex := runharness.AgentInputRequest{
		RequestID: "req-complex",
		Provider:  "local-ollama",
		Model:     "qwen2.5-coder:7b",
		Content:   "请排查多表 JOIN 慢查询执行计划与死锁阻塞根因",
	}
	routed := service.maybeRouteAgentProvider(&reqComplex, service.providers[0])
	if routed.ID != "cloud-flagship" || reqComplex.Model != "gpt-5-pro" {
		t.Fatalf("expected desktop chat turn with default provider populated to still auto-route to cloud-flagship/gpt-5-pro, got (%+v, %+v)", routed, reqComplex)
	}

	// Verify empty override model clears stale request.Model so old provider's model never leaks.
	_, _ = service.AISaveModelRoutingSettings(routing.ModelRoutingSettings{
		Enabled:             true,
		AutoRouteChat:       true,
		ReasoningProviderID: "cloud-flagship",
		ReasoningModel:      "",
	})
	reqClearModel := runharness.AgentInputRequest{
		RequestID: "req-clear",
		Provider:  "local-ollama",
		Model:     "qwen2.5-coder:7b",
		Content:   "请排查多表 JOIN 慢查询执行计划与死锁阻塞根因",
	}
	routedDefaultModel := service.maybeRouteAgentProvider(&reqClearModel, service.providers[0])
	if routedDefaultModel.ID != "cloud-flagship" || reqClearModel.Model != "gpt-5" {
		t.Fatalf("expected routed provider default model gpt-5 without leaking qwen2.5-coder:7b, got (%+v, %+v)", routedDefaultModel, reqClearModel)
	}
	_, _ = service.AISaveModelRoutingSettings(savedRoute)

	// Enable local_only fence on conn-local -> cloud routing must be blocked!
	_ = service.AISaveFenceSettings(ai.AIFenceSettings{
		Rules: []ai.ConnectionAIFenceRule{{ConnectionID: "conn-local", Mode: ai.FenceModeLocalOnly}},
	})
	_, _ = service.AIUpdateWorkspaceSnapshot(runharness.WorkspaceSnapshot{
		SourceKind:       runharness.WorkspaceDesktop,
		SourceID:         "desktop",
		SourceInstanceID: "tab-1",
		Revision:         1,
		CapturedAt:       time.Now(),
		ActiveContext:    map[string]any{"connectionId": "conn-local"},
	})
	reqFenced := runharness.AgentInputRequest{
		RequestID: "req-fenced",
		Content:   "请排查多表 JOIN 慢查询执行计划与死锁阻塞根因",
	}
	routedFenced := service.maybeRouteAgentProvider(&reqFenced, service.providers[0])
	if routedFenced.ID != "local-ollama" {
		t.Fatalf("expected local_only workspace fence to prevent cloud routing, got %+v", routedFenced)
	}

	// 2. SQL Model Eval Arena: stub arenaChatCaller, verify cloud blocked on local_only while local wins & executes read-only verification.
	prevCaller := arenaChatCaller
	defer func() { arenaChatCaller = prevCaller }()
	arenaChatCaller = func(_ context.Context, cfg ai.ProviderConfig, _ ai.ChatRequest) (*ai.ChatResponse, error) {
		return &ai.ChatResponse{
			Content:    "```sql\nSELECT SUM(pay_amount) AS gmv FROM t_orders WHERE pay_status = 1\n```",
			TokensUsed: ai.TokenUsage{PromptTokens: 40, CompletionTokens: 18, TotalTokens: 58},
		}, nil
	}

	arenaRep, err := service.AIRunSQLModelArena(SQLArenaRequest{
		ConnectionID:    "conn-local",
		Dialect:         "mysql",
		Question:        "统计已支付订单总GMV",
		ExecuteReadOnly: true,
		Candidates: []SQLArenaCandidateInput{
			{ProviderID: "cloud-flagship", Model: "gpt-5"},
			{ProviderID: "local-ollama", Model: "qwen2.5-coder:7b"},
		},
	})
	if err != nil {
		t.Fatalf("AIRunSQLModelArena: %v", err)
	}
	if len(arenaRep.Results) != 2 || arenaRep.Results[0].Status != "blocked" || !arenaRep.Results[1].ExecutionSucceeded || arenaRep.Results[1].RowsReturned != 2 {
		t.Fatalf("unexpected arena results: %+v", arenaRep)
	}
	if arenaRep.RecommendedWinner != "local-ollama::qwen2.5-coder:7b" {
		t.Fatalf("expected local-ollama winner, got %q", arenaRep.RecommendedWinner)
	}

	// 3. Health Patrol: save settings, run manual patrol, verify critical lock blocker finding & clean watcher stop.
	_, err = service.AISaveHealthPatrolSettings(HealthPatrolSettings{
		Enabled:                true,
		IntervalMinutes:        30,
		SlowSessionThresholdMs: 2000,
	})
	if err != nil {
		t.Fatalf("AISaveHealthPatrolSettings: %v", err)
	}
	defer service.stopHealthPatrolWatcher()

	patrolReports, err := service.AIRunDatabaseHealthPatrol("")
	if err != nil || len(patrolReports) != 1 || patrolReports[0].Status != "critical" || patrolReports[0].ActiveBlockers != 1 {
		t.Fatalf("AIRunDatabaseHealthPatrol unexpected: err=%v reports=%+v", err, patrolReports)
	}
	persistedReports := service.AIGetHealthPatrolReports("conn-prod")
	if len(persistedReports) != 1 {
		t.Fatalf("expected 1 persisted patrol report, got %+v", persistedReports)
	}

	// 4. Data Notebook: populate a durable session and verify PII-scrubbed Markdown + SQL cell extraction.
	receipt, err := service.AISubmitAgentInput(runharness.AgentInputRequest{
		RequestID: "req-nb-1",
		Provider:  "local-ollama",
		Content:   "排查手机号 13812345678 的订单：\n```sql\nSELECT id FROM t_orders WHERE mobile = '13812345678';\n```",
	})
	if err != nil {
		t.Fatalf("AISubmitAgentInput for notebook: %v", err)
	}
	nb, err := service.AIBuildSessionNotebook(receipt.SessionID, "生产订单核查")
	if err != nil {
		t.Fatalf("AIBuildSessionNotebook: %v", err)
	}
	if strings.Contains(nb.Markdown, "13812345678") || !strings.Contains(nb.Markdown, "[PHONE_001]") {
		t.Fatalf("expected PII scrubbed in session notebook:\n%s", nb.Markdown)
	}
	rawJSON, _ := json.Marshal(nb)
	if len(rawJSON) == 0 {
		t.Fatal("expected serializable notebook")
	}

	// 5. Notebook export MUST be rejected when workspace connection enters FenceModeDisabled.
	_ = service.AISaveFenceSettings(ai.AIFenceSettings{
		Rules: []ai.ConnectionAIFenceRule{{ConnectionID: "conn-disabled", Mode: ai.FenceModeDisabled}},
	})
	_, _ = service.AIUpdateWorkspaceSnapshot(runharness.WorkspaceSnapshot{
		SourceKind:       runharness.WorkspaceDesktop,
		SourceID:         "desktop",
		SourceInstanceID: "tab-1",
		Revision:         2,
		CapturedAt:       time.Now(),
		ActiveContext:    map[string]any{"connectionId": "conn-disabled"},
	})
	if _, disabledErr := service.AIBuildSessionNotebook(receipt.SessionID, "禁止导出"); disabledErr == nil {
		t.Fatal("expected AIBuildSessionNotebook rejected under FenceModeDisabled")
	}
}
