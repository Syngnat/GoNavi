package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/plugin"
)

func TestPluginConfigAcceptsOpenAIFormatsAndLargeContextWindows(t *testing.T) {
	for _, format := range []string{"", "openai", "openai-responses"} {
		for _, window := range []int{0, 128000, 500000, 1048576, 8_000_000} {
			c := pluginTestConfig()
			c.APIFormat = format
			c.ContextWindow = window
			if err := ValidatePluginConfig(c); err != nil {
				t.Fatalf("ValidatePluginConfig(format=%q, window=%d) failed: %v", format, window, err)
			}
		}
	}
}

func TestPluginFactoryResponsesAndScannedCustomModelStayPinnedToLifecycle(t *testing.T) {
	var responsesCalls atomic.Int32
	var chatCalls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/responses":
			responsesCalls.Add(1)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = fmt.Fprint(w,
				"event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"from-responses\"}\n\n"+
					"event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"usage\":{\"input_tokens\":4,\"output_tokens\":2,\"total_tokens\":6}}}\n\n",
			)
			w.(http.Flusher).Flush()
		case "/v1/chat/completions":
			chatCalls.Add(1)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = fmt.Fprint(w,
				"data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"from-chat\"}}]}\n\n"+
					"data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n",
			)
			w.(http.Flusher).Flush()
		default:
			http.Error(w, "unexpected path "+r.URL.Path, http.StatusNotFound)
		}
	}))
	defer upstream.Close()

	manager, factory, _ := pluginFixtureManager(t)
	ctx := context.Background()
	if _, err := manager.SetEnabled(ctx, "test.models", true); err != nil {
		t.Fatal(err)
	}
	if err := manager.Start(ctx); err != nil {
		t.Fatal(err)
	}

	// 1. OpenAI Responses API with scanned custom model + 500K context window.
	responsesCfg := pluginTestConfig()
	responsesCfg.Model = "gpt-6.2-sol"
	responsesCfg.CustomModels = []string{"gpt-6.2-sol"}
	responsesCfg.BaseURL = upstream.URL + "/v1"
	responsesCfg.APIKey = "sk-test-responses"
	responsesCfg.APIFormat = "openai-responses"
	responsesCfg.ContextWindow = 500000

	responsesProvider, err := factory.New(ctx, responsesCfg)
	if err != nil {
		t.Fatalf("factory.New(responses) failed: %v", err)
	}
	res, err := responsesProvider.Chat(ctx, pluginStreamRequest())
	if err != nil || res.Content != "from-responses" {
		t.Fatalf("responses chat = (%+v, %v), want content=from-responses", res, err)
	}
	if responsesCalls.Load() != 1 {
		t.Fatalf("expected 1 /v1/responses call, got %d", responsesCalls.Load())
	}

	// 2. Chat Completions with scanned custom model + 1M context window.
	chatCfg := responsesCfg
	chatCfg.APIFormat = "openai"
	chatCfg.ContextWindow = 1048576
	chatProvider, err := factory.New(ctx, chatCfg)
	if err != nil {
		t.Fatalf("factory.New(chat custom model) failed: %v", err)
	}
	chatRes, err := chatProvider.Chat(ctx, pluginStreamRequest())
	if err != nil || chatRes.Content != "from-chat" {
		t.Fatalf("chat completions = (%+v, %v), want content=from-chat", chatRes, err)
	}
	if chatCalls.Load() != 1 {
		t.Fatalf("expected 1 /v1/chat/completions call, got %d", chatCalls.Load())
	}

	// 3. Disabling the plugin immediately revokes the bound Responses provider.
	if _, err := manager.SetEnabled(ctx, "test.models", false); err != nil {
		t.Fatal(err)
	}
	if _, err := responsesProvider.Chat(ctx, pluginStreamRequest()); err == nil {
		t.Fatal("disabled plugin Responses provider was still allowed to chat")
	}
	if responsesCalls.Load() != 1 {
		t.Fatalf("disabled plugin contacted upstream /v1/responses: calls=%d", responsesCalls.Load())
	}
}

func TestPluginBindAndPrepareRequestContracts(t *testing.T) {
	decl := plugin.AIProvider{
		ID:            "chat",
		Name:          "Test",
		Command:       "generate",
		Models:        []plugin.AIModel{{ID: "model-1", Name: "Model 1", ContextWindow: 32768, MaxOutputTokens: 4096}},
		SupportsTools: true,
	}

	// Declared model with openai-responses and no BaseURL/DefaultBaseURL must fail fast at bind time.
	missingURL := pluginTestConfig()
	missingURL.APIFormat = "openai-responses"
	if err := bindPluginModel(&missingURL, decl); err != ErrPluginProviderConfig {
		t.Fatalf("expected ErrPluginProviderConfig when openai-responses has no base URL, got %v", err)
	}

	// Custom model MaxTokens up to 65536 allowed by bindPluginModel must also pass prepareRequest.
	customCfg := pluginTestConfig()
	customCfg.Model = "gpt-6.2-sol"
	customCfg.CustomModels = []string{"gpt-6.2-sol"}
	customCfg.BaseURL = "https://gateway.example.invalid/v1"
	customCfg.ContextWindow = 500000
	customCfg.MaxTokens = 32768
	if err := bindPluginModel(&customCfg, decl); err != nil {
		t.Fatalf("bindPluginModel(custom 32768) failed: %v", err)
	}
	p := &pluginProvider{config: customCfg, declaration: decl}
	req := pluginStreamRequest()
	req.MaxTokens = 32768
	req.ImageFallbackPrompt = "fallback-prompt"
	req.ImageOmittedNotice = "omitted-notice"
	prepared, _, err := p.prepareRequest(req)
	if err != nil {
		t.Fatalf("prepareRequest(custom 32768) failed: %v", err)
	}
	if prepared.ImageFallbackPrompt != "fallback-prompt" || prepared.ImageOmittedNotice != "omitted-notice" {
		t.Fatalf("prepareRequest lost image fallback prompts: %+v", prepared)
	}

	// On the host OpenAI/Responses compat path, leaving both request and config MaxTokens at 0
	// must NOT backfill 65536 so gateways apply their native defaults and retain 400 cap retries.
	customNoCap := customCfg
	customNoCap.MaxTokens = 0
	pNoCap := &pluginProvider{config: customNoCap, declaration: decl}
	reqNoCap := pluginStreamRequest()
	reqNoCap.MaxTokens = 0
	preparedNoCap, _, err := pNoCap.prepareRequest(reqNoCap)
	if err != nil {
		t.Fatalf("prepareRequest(custom no cap) failed: %v", err)
	}
	if preparedNoCap.MaxTokens != 0 {
		t.Fatalf("expected compat custom model with MaxTokens=0 to stay 0, got %d", preparedNoCap.MaxTokens)
	}
}

func TestPluginCompatTransportEnforcesToolWhitelistAndPreservesChatToolCalls(t *testing.T) {
	var sendUnauthorized atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if _, hasMax := body["max_tokens"]; hasMax {
			http.Error(w, "unexpected max_tokens sent when unset", http.StatusBadRequest)
			return
		}
		toolName := "run_sql"
		if sendUnauthorized.Load() {
			toolName = "unauthorized_tool"
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = fmt.Fprintf(w,
			"data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"type\":\"function\",\"function\":{\"name\":%q,\"arguments\":\"{\\\"sql\\\":\\\"select 1\\\"}\"}}]}}]}\n\n"+
				"data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\ndata: [DONE]\n\n",
			toolName,
		)
		w.(http.Flusher).Flush()
	}))
	defer upstream.Close()

	manager, factory, _ := pluginFixtureManager(t)
	ctx := context.Background()
	if _, err := manager.SetEnabled(ctx, "test.models", true); err != nil {
		t.Fatal(err)
	}
	if err := manager.Start(ctx); err != nil {
		t.Fatal(err)
	}

	cfg := pluginTestConfig()
	cfg.Model = "gpt-6.2-sol"
	cfg.CustomModels = []string{"gpt-6.2-sol"}
	cfg.BaseURL = upstream.URL + "/v1"
	cfg.APIKey = "sk-test-tools"
	cfg.APIFormat = "openai"

	instance, err := factory.New(ctx, cfg)
	if err != nil {
		t.Fatalf("factory.New failed: %v", err)
	}

	req := pluginStreamRequest()
	req.MaxTokens = 0
	req.Tools = []ai.Tool{{
		Type: "function",
		Function: ai.ToolFunction{
			Name:        "run_sql",
			Description: "Run SQL",
			Parameters:  json.RawMessage(`{"type":"object"}`),
		},
	}}

	// Authorized tool call must survive non-streaming pluginProvider.Chat aggregation.
	res, err := instance.Chat(ctx, req)
	if err != nil {
		t.Fatalf("Chat(authorized tool) failed: %v", err)
	}
	if len(res.ToolCalls) != 1 || res.ToolCalls[0].Function.Name != "run_sql" {
		t.Fatalf("expected 1 preserved run_sql tool call, got %+v", res.ToolCalls)
	}

	// Unauthorized tool call outside offered whitelist must be rejected with ErrPluginProviderResponse.
	sendUnauthorized.Store(true)
	if _, err := instance.Chat(ctx, req); err != ErrPluginProviderResponse {
		t.Fatalf("expected ErrPluginProviderResponse for unauthorized tool call, got %v", err)
	}
}
