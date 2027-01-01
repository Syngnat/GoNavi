package provider

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/plugin"
)

func TestPluginConfigAcceptsOpenAIFormatsAndLargeContextWindows(t *testing.T) {
	for _, format := range []string{"", "openai", "openai-responses", "anthropic", "gemini"} {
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

	// Declared model with host-compat-only formats and no BaseURL/DefaultBaseURL must fail fast at bind time.
	for _, format := range []string{"openai-responses", "anthropic", "gemini"} {
		missingURL := pluginTestConfig()
		missingURL.APIFormat = format
		if err := bindPluginModel(&missingURL, decl); err != ErrPluginProviderConfig {
			t.Fatalf("expected ErrPluginProviderConfig when %s has no base URL, got %v", format, err)
		}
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

func TestPluginCompatTransportSurfacesSanitizedUpstreamErrorsWithoutAutoReplay(t *testing.T) {
	statusCode := atomic.Int32{}
	statusCode.Store(http.StatusForbidden)
	bodyText := atomic.Value{}
	bodyText.Store(`{"error":{"message":"今天还没有打卡，免费令牌暂不可用。泄露测试 sk-secret-token-12345678","code":"free_token_checkin_required"}}`)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(int(statusCode.Load()))
		_, _ = fmt.Fprint(w, bodyText.Load().(string))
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
	cfg.APIKey = "sk-secret-token-12345678"
	cfg.Headers = map[string]string{"X-Custom-Auth": "top-secret-header-val"}
	cfg.APIFormat = "openai-responses"

	instance, err := factory.New(ctx, cfg)
	if err != nil {
		t.Fatalf("factory.New failed: %v", err)
	}

	_, err = instance.Chat(ctx, pluginStreamRequest())
	if err == nil {
		t.Fatal("expected HTTP 403 error from compat transport")
	}
	if !errors.Is(err, ErrPluginProviderOperation) {
		t.Fatalf("expected error to wrap ErrPluginProviderOperation, got %v", err)
	}
	msg := err.Error()
	if !strings.Contains(msg, "HTTP 403") || !strings.Contains(msg, "今天还没有打卡") {
		t.Fatalf("expected readable upstream HTTP 403 detail, got %q", msg)
	}
	if strings.Contains(msg, "sk-secret-token-12345678") {
		t.Fatalf("API key leaked in compat error message: %q", msg)
	}
	var noReplay interface{ NoAutoReplay() bool }
	if !errors.As(err, &noReplay) || !noReplay.NoAutoReplay() {
		t.Fatalf("plugin compat error must implement NoAutoReplay() == true: %v", err)
	}

	// Even HTTP 429 / rate limit text must stay non-retryable and redact custom headers.
	statusCode.Store(http.StatusTooManyRequests)
	bodyText.Store(`{"error":{"message":"Rate limit exceeded for header top-secret-header-val"}}`)
	_, rateErr := instance.Chat(ctx, pluginStreamRequest())
	if rateErr == nil {
		t.Fatal("expected HTTP 429 error from compat transport")
	}
	if !errors.Is(rateErr, ErrPluginProviderOperation) {
		t.Fatalf("expected HTTP 429 error to wrap ErrPluginProviderOperation, got %v", rateErr)
	}
	if strings.Contains(rateErr.Error(), "top-secret-header-val") {
		t.Fatalf("custom header value leaked in compat error message: %q", rateErr.Error())
	}
	noReplay = nil
	if !errors.As(rateErr, &noReplay) || !noReplay.NoAutoReplay() {
		t.Fatalf("HTTP 429 plugin compat error must implement NoAutoReplay() == true: %v", rateErr)
	}
}

func TestPluginFactorySupportsAnthropicAndGeminiCompatFormats(t *testing.T) {
	var anthropicCalls atomic.Int32
	var geminiCalls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/messages":
			anthropicCalls.Add(1)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = fmt.Fprint(w,
				"event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":5}}}\n\n"+
					"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"from-anthropic\"}}\n\n"+
					"event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":3}}\n\n"+
					"event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
			)
			w.(http.Flusher).Flush()
		case "/v1beta/models/gemini-2.5-pro:streamGenerateContent":
			geminiCalls.Add(1)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = fmt.Fprint(w,
				"data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"from-gemini\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":4,\"candidatesTokenCount\":2,\"totalTokenCount\":6}}\n\n",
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

	anthropicCfg := pluginTestConfig()
	anthropicCfg.Model = "claude-sonnet-4-5"
	anthropicCfg.CustomModels = []string{"claude-sonnet-4-5"}
	anthropicCfg.BaseURL = upstream.URL + "/v1"
	anthropicCfg.APIKey = "sk-test-anthropic"
	anthropicCfg.APIFormat = "anthropic"

	anthropicProvider, err := factory.New(ctx, anthropicCfg)
	if err != nil {
		t.Fatalf("factory.New(anthropic) failed: %v", err)
	}
	anthropicRes, err := anthropicProvider.Chat(ctx, pluginStreamRequest())
	if err != nil || anthropicRes.Content != "from-anthropic" {
		t.Fatalf("anthropic chat = (%+v, %v), want content=from-anthropic", anthropicRes, err)
	}
	if anthropicCalls.Load() != 1 {
		t.Fatalf("expected 1 /v1/messages call, got %d", anthropicCalls.Load())
	}

	// BaseURL ending with /v1 must normalize cleanly to /v1beta/models/{model}:streamGenerateContent.
	geminiCfg := anthropicCfg
	geminiCfg.Model = "gemini-2.5-pro"
	geminiCfg.CustomModels = []string{"gemini-2.5-pro"}
	geminiCfg.APIFormat = "gemini"
	geminiProvider, err := factory.New(ctx, geminiCfg)
	if err != nil {
		t.Fatalf("factory.New(gemini) failed: %v", err)
	}
	geminiRes, err := geminiProvider.Chat(ctx, pluginStreamRequest())
	if err != nil || geminiRes.Content != "from-gemini" {
		t.Fatalf("gemini chat = (%+v, %v), want content=from-gemini", geminiRes, err)
	}
	if geminiCalls.Load() != 1 {
		t.Fatalf("expected 1 /v1beta/models/gemini-2.5-pro:streamGenerateContent call, got %d", geminiCalls.Load())
	}

	// Disabling the plugin immediately revokes Anthropic and Gemini bound instances too.
	if _, err := manager.SetEnabled(ctx, "test.models", false); err != nil {
		t.Fatal(err)
	}
	if _, err := anthropicProvider.Chat(ctx, pluginStreamRequest()); err == nil {
		t.Fatal("disabled plugin Anthropic provider was still allowed to chat")
	}
	if _, err := geminiProvider.Chat(ctx, pluginStreamRequest()); err == nil {
		t.Fatal("disabled plugin Gemini provider was still allowed to chat")
	}
	if anthropicCalls.Load() != 1 || geminiCalls.Load() != 1 {
		t.Fatalf("disabled plugin contacted upstream: anthropic=%d gemini=%d", anthropicCalls.Load(), geminiCalls.Load())
	}
}

func TestPluginCompatTransportStreamsPartialToolCallsAcrossProtocols(t *testing.T) {
	var mode atomic.Value
	mode.Store("responses-valid")
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		switch mode.Load().(string) {
		case "responses-valid":
			// Real OpenAI Responses streams output_item.added with empty arguments,
			// followed by partial JSON deltas, then output_item.done and response.completed.
			_, _ = fmt.Fprint(w,
				"event: response.reasoning_summary_text.delta\ndata: {\"type\":\"response.reasoning_summary_text.delta\",\"delta\":\"thinking...\"}\n\n"+
					"event: response.output_item.added\ndata: {\"type\":\"response.output_item.added\",\"output_index\":0,\"item\":{\"type\":\"function_call\",\"call_id\":\"call_resp_1\",\"name\":\"get_tables\",\"arguments\":\"\"}}\n\n"+
					"event: response.function_call_arguments.delta\ndata: {\"type\":\"response.function_call_arguments.delta\",\"output_index\":0,\"delta\":\"{\\\"connectionId\\\":\"}\n\n"+
					"event: response.function_call_arguments.delta\ndata: {\"type\":\"response.function_call_arguments.delta\",\"output_index\":0,\"delta\":\"\\\"conn-1\\\"}\"}\n\n"+
					"event: response.output_item.done\ndata: {\"type\":\"response.output_item.done\",\"output_index\":0,\"item\":{\"type\":\"function_call\",\"call_id\":\"call_resp_1\",\"name\":\"get_tables\",\"arguments\":\"{\\\"connectionId\\\":\\\"conn-1\\\"}\"}}\n\n"+
					"event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"output\":[{\"type\":\"function_call\",\"call_id\":\"call_resp_1\",\"name\":\"get_tables\",\"arguments\":\"{\\\"connectionId\\\":\\\"conn-1\\\"}\"}],\"usage\":{\"input_tokens\":10,\"output_tokens\":5,\"total_tokens\":15}}}\n\n",
			)
		case "openai-partial-and-zero-arg":
			// Real OpenAI Chat Completions streams empty arguments first, partial JSON deltas,
			// and may leave zero-arg tool arguments empty even at finish_reason=tool_calls.
			_, _ = fmt.Fprint(w,
				"data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_chat_1\",\"type\":\"function\",\"function\":{\"name\":\"get_tables\",\"arguments\":\"\"}}]}}]}\n\n"+
					"data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"{\\\"connectionId\\\":\"}}]}}]}\n\n"+
					"data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\\\"conn-1\\\"}\"}}]}}]}\n\n"+
					"data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":1,\"id\":\"call_chat_2\",\"type\":\"function\",\"function\":{\"name\":\"get_connections\",\"arguments\":\"\"}}]}}]}\n\n"+
					"data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\ndata: [DONE]\n\n",
			)
		case "anthropic-multi-tool":
			// Anthropic emits one completed tool_use per content_block_stop event.
			_, _ = fmt.Fprint(w,
				"event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":6}}}\n\n"+
					"event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_1\",\"name\":\"get_connections\"}}\n\n"+
					"event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n"+
					"event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_2\",\"name\":\"get_tables\"}}\n\n"+
					"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"connectionId\\\":\" }}\n\n"+
					"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"\\\"conn-1\\\"}\"}}\n\n"+
					"event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":1}\n\n"+
					"event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"tool_use\"},\"usage\":{\"output_tokens\":8}}\n\n"+
					"event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
			)
		case "openai-malformed-final-args":
			_, _ = fmt.Fprint(w,
				"data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_bad_1\",\"type\":\"function\",\"function\":{\"name\":\"get_tables\",\"arguments\":\"{\\\"unclosed\"}}]}}]}\n\n"+
					"data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\ndata: [DONE]\n\n",
			)
		case "responses-unauthorized":
			_, _ = fmt.Fprint(w,
				"event: response.output_item.added\ndata: {\"type\":\"response.output_item.added\",\"output_index\":0,\"item\":{\"type\":\"function_call\",\"call_id\":\"call_bad_2\",\"name\":\"drop_everything\",\"arguments\":\"{}\"}}\n\n"+
					"event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"output\":[{\"type\":\"function_call\",\"call_id\":\"call_bad_2\",\"name\":\"drop_everything\",\"arguments\":\"{}\"}]}}\n\n",
			)
		default:
			http.Error(w, "unknown mode", http.StatusInternalServerError)
		}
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

	req := pluginStreamRequest()
	req.MaxTokens = 0
	req.Tools = []ai.Tool{
		{
			Type: "function",
			Function: ai.ToolFunction{
				Name:        "get_tables",
				Description: "List tables",
				Parameters:  json.RawMessage(`{"type":"object"}`),
			},
		},
		{
			Type: "function",
			Function: ai.ToolFunction{
				Name:        "get_connections",
				Description: "List connections",
				Parameters:  json.RawMessage(`{"type":"object"}`),
			},
		},
	}

	makeInstance := func(format string) Provider {
		cfg := pluginTestConfig()
		cfg.Model = "gpt-6.2-sol"
		cfg.CustomModels = []string{"gpt-6.2-sol"}
		cfg.BaseURL = upstream.URL + "/v1"
		cfg.APIKey = "sk-test-stream-tools"
		cfg.APIFormat = format
		inst, err := factory.New(ctx, cfg)
		if err != nil {
			t.Fatalf("factory.New(%s) failed: %v", format, err)
		}
		return inst
	}

	// 1. OpenAI Responses incremental tool-call streaming.
	mode.Store("responses-valid")
	respInst := makeInstance("openai-responses")
	res, err := respInst.Chat(ctx, req)
	if err != nil {
		t.Fatalf("responses partial tool stream failed: %v", err)
	}
	if res.ReasoningContent != "thinking..." {
		t.Fatalf("expected reasoning delta preserved, got %q", res.ReasoningContent)
	}
	if len(res.ToolCalls) != 1 || res.ToolCalls[0].ID != "call_resp_1" || res.ToolCalls[0].Function.Name != "get_tables" || res.ToolCalls[0].Function.Arguments != `{"connectionId":"conn-1"}` {
		t.Fatalf("unexpected responses tool calls: %+v", res.ToolCalls)
	}

	// 2. OpenAI Chat Completions incremental + zero-arg empty arguments normalization.
	mode.Store("openai-partial-and-zero-arg")
	chatInst := makeInstance("openai")
	chatRes, err := chatInst.Chat(ctx, req)
	if err != nil {
		t.Fatalf("openai partial/zero-arg tool stream failed: %v", err)
	}
	if len(chatRes.ToolCalls) != 2 || chatRes.ToolCalls[0].Function.Arguments != `{"connectionId":"conn-1"}` || chatRes.ToolCalls[1].Function.Arguments != `{}` {
		t.Fatalf("unexpected openai tool calls: %+v", chatRes.ToolCalls)
	}

	// 3. Anthropic multi-tool preservation across separate content_block_stop chunks.
	mode.Store("anthropic-multi-tool")
	anthInst := makeInstance("anthropic")
	anthRes, err := anthInst.Chat(ctx, req)
	if err != nil {
		t.Fatalf("anthropic multi-tool stream failed: %v", err)
	}
	if len(anthRes.ToolCalls) != 2 || anthRes.ToolCalls[0].ID != "toolu_1" || anthRes.ToolCalls[0].Function.Arguments != `{}` || anthRes.ToolCalls[1].ID != "toolu_2" || anthRes.ToolCalls[1].Function.Arguments != `{"connectionId":"conn-1"}` {
		t.Fatalf("unexpected anthropic multi-tool calls: %+v", anthRes.ToolCalls)
	}

	// 4. Malformed final tool call JSON must still be rejected with ErrPluginProviderResponse.
	mode.Store("openai-malformed-final-args")
	if _, err := chatInst.Chat(ctx, req); err != ErrPluginProviderResponse {
		t.Fatalf("expected ErrPluginProviderResponse for malformed final tool args, got %v", err)
	}

	// 5. Unauthorized tool call in OpenAI Responses must still be rejected with ErrPluginProviderResponse.
	mode.Store("responses-unauthorized")
	if _, err := respInst.Chat(ctx, req); err != ErrPluginProviderResponse {
		t.Fatalf("expected ErrPluginProviderResponse for unauthorized responses tool call, got %v", err)
	}
}

func TestPluginCompatSecretsAndSanitization(t *testing.T) {
	tests := []struct {
		name            string
		apiKey          string
		headers         map[string]string
		upstreamErr     string
		wantSecretCount int
		wantContains    []string
		wantNotContains []string
	}{
		{
			name:            "redacts raw and URL-encoded Gemini API key",
			apiKey:          "AIzaSy+test/key=123",
			upstreamErr:     "Gemini API returned error (HTTP 400): request failed for https://example.invalid/v1beta/models/gemini:streamGenerateContent?alt=sse&key=AIzaSy%2Btest%2Fkey%3D123 and raw AIzaSy+test/key=123",
			wantSecretCount: 2,
			wantContains:    []string{"HTTP 400", "key=[REDACTED]", "raw [REDACTED]"},
			wantNotContains: []string{"AIzaSy+test/key=123", "AIzaSy%2Btest%2Fkey%3D123"},
		},
		{
			name:            "redacts Authorization Bearer bare token",
			headers:         map[string]string{"Authorization": "Bearer custom-gateway-token-99"},
			upstreamErr:     `HTTP 401: {"error":{"message":"upstream rejected token custom-gateway-token-99 for tenant"}}`,
			wantSecretCount: 2,
			wantContains:    []string{"HTTP 401: upstream rejected token [REDACTED] for tenant"},
			wantNotContains: []string{"custom-gateway-token-99"},
		},
		{
			name: "redacts case-insensitive Basic and Token bare credentials",
			headers: map[string]string{
				"authorization": "basic dXNlcjpzZWNyZXQ=",
				"X-Auth-Token":  "TOKEN   my-bare-secret-42",
			},
			upstreamErr:     "auth failed for dXNlcjpzZWNyZXQ= and my-bare-secret-42",
			wantSecretCount: 4,
			wantContains:    []string{"auth failed for [REDACTED] and [REDACTED]"},
			wantNotContains: []string{"dXNlcjpzZWNyZXQ=", "my-bare-secret-42"},
		},
		{
			name:   "preserves benign header values without over-redacting",
			apiKey: "sk-real-secret-9999",
			headers: map[string]string{
				"Content-Type":      "application/json",
				"anthropic-version": "2023-06-01",
				"X-API-Key":         "gateway-key-xyz9",
			},
			upstreamErr:     `HTTP 400: {"error":{"message":"unsupported Content-Type application/json for anthropic-version 2023-06-01 with key gateway-key-xyz9"}}`,
			wantSecretCount: 2,
			wantContains:    []string{"HTTP 400", "application/json", "2023-06-01", "with key [REDACTED]"},
			wantNotContains: []string{"gateway-key-xyz9", "sk-real-secret-9999"},
		},
		{
			name:            "skips short bare credential under 4 chars after auth prefix",
			headers:         map[string]string{"Authorization": "Bearer abc"},
			upstreamErr:     "invalid abc parameter with Bearer abc",
			wantSecretCount: 1,
			wantContains:    []string{"invalid abc parameter", "[REDACTED]"},
			wantNotContains: []string{"Bearer abc"},
		},
		{
			name: "redacts all sensitive header key families",
			headers: map[string]string{
				"X-Api-Key":         "val-key-1111",
				"X-Session-Token":   "val-tok-2222",
				"X-Client-Secret":   "val-sec-3333",
				"Cookie":            "sid=val-cookie-4444",
				"X-User-Credential": "val-cred-5555",
				"X-Proxy-Password":  "val-pass-6666",
				"X-Custom-Auth":     "val-auth-7777",
			},
			upstreamErr:     "leak val-key-1111 val-tok-2222 val-sec-3333 sid=val-cookie-4444 val-cred-5555 val-pass-6666 val-auth-7777",
			wantSecretCount: 7,
			wantContains:    []string{"[REDACTED]"},
			wantNotContains: []string{"val-key-1111", "val-tok-2222", "val-sec-3333", "val-cookie-4444", "val-cred-5555", "val-pass-6666", "val-auth-7777"},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			p := &pluginProvider{config: ai.ProviderConfig{APIKey: tc.apiKey, Headers: tc.headers}}
			secrets := p.compatSecrets()
			if len(secrets) != tc.wantSecretCount {
				t.Errorf("compatSecrets() len = %d (%v), want %d", len(secrets), secrets, tc.wantSecretCount)
			}
			sanitized := sanitizePluginCompatError(errors.New(tc.upstreamErr), secrets...)
			if sanitized == nil {
				t.Fatal("expected non-nil sanitized error")
			}
			msg := sanitized.Error()
			for _, want := range tc.wantContains {
				if !strings.Contains(msg, want) {
					t.Errorf("sanitized error %q missing expected substring %q", msg, want)
				}
			}
			for _, forbidden := range tc.wantNotContains {
				if strings.Contains(msg, forbidden) {
					t.Errorf("sanitized error %q leaked secret %q", msg, forbidden)
				}
			}
		})
	}
}
