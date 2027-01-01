package provider

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
)

func TestMarshalRequestBodyWithExtra(t *testing.T) {
	type sampleReq struct {
		Model            string         `json:"model"`
		Stream           bool           `json:"stream"`
		MaxTokens        int            `json:"max_tokens,omitempty"`
		GenerationConfig map[string]any `json:"generationConfig,omitempty"`
	}

	cases := []struct {
		name      string
		body      sampleReq
		extra     map[string]any
		wantCheck func(t *testing.T, decoded map[string]any)
	}{
		{
			name:  "empty extra body preserves original serialization",
			body:  sampleReq{Model: "gpt-6.3-astra", Stream: true, MaxTokens: 4096},
			extra: nil,
			wantCheck: func(t *testing.T, decoded map[string]any) {
				if decoded["model"] != "gpt-6.3-astra" || decoded["stream"] != true {
					t.Fatalf("unexpected payload: %#v", decoded)
				}
			},
		},
		{
			name: "adds top-level booleans, numbers, arrays, and nested objects",
			body: sampleReq{
				Model:     "qwen3-max",
				Stream:    true,
				MaxTokens: 8192,
				GenerationConfig: map[string]any{
					"temperature": 0.7,
				},
			},
			extra: map[string]any{
				"enable_thinking": false,
				"top_p":           0.9,
				"stop":            []any{"END"},
				"chat_template_kwargs": map[string]any{
					"enable_thinking": false,
				},
				"generationConfig": map[string]any{
					"topP": 0.95,
				},
			},
			wantCheck: func(t *testing.T, decoded map[string]any) {
				if decoded["enable_thinking"] != false {
					t.Fatalf("expected enable_thinking=false, got %#v", decoded["enable_thinking"])
				}
				if decoded["top_p"] != 0.9 {
					t.Fatalf("expected top_p=0.9, got %#v", decoded["top_p"])
				}
				kwargs, ok := decoded["chat_template_kwargs"].(map[string]any)
				if !ok || kwargs["enable_thinking"] != false {
					t.Fatalf("expected nested chat_template_kwargs, got %#v", decoded["chat_template_kwargs"])
				}
				genCfg, ok := decoded["generationConfig"].(map[string]any)
				if !ok || genCfg["temperature"] != 0.7 || genCfg["topP"] != 0.95 {
					t.Fatalf("expected deep-merged generationConfig, got %#v", decoded["generationConfig"])
				}
			},
		},
		{
			name: "preserves structural stream flag against accidental override",
			body: sampleReq{Model: "deepseek-chat", Stream: true},
			extra: map[string]any{
				"stream": false,
				"user":   "sql-team",
			},
			wantCheck: func(t *testing.T, decoded map[string]any) {
				if decoded["stream"] != true {
					t.Fatalf("expected stream=true to be preserved, got %#v", decoded["stream"])
				}
				if decoded["user"] != "sql-team" {
					t.Fatalf("expected user=sql-team, got %#v", decoded["user"])
				}
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw, _, err := MarshalRequestBodyWithExtra(tc.body, tc.extra)
			if err != nil {
				t.Fatalf("MarshalRequestBodyWithExtra returned error: %v", err)
			}
			var decoded map[string]any
			if err := json.Unmarshal(raw, &decoded); err != nil {
				t.Fatalf("unmarshal merged body failed: %v", err)
			}
			tc.wantCheck(t, decoded)
		})
	}
}

func TestProvidersSendExtraBodyOnWire(t *testing.T) {
	ctx := context.Background()
	sampleMessages := []ai.Message{{Role: "user", Content: "ping"}}

	t.Run("openai chat completions", func(t *testing.T) {
		var captured map[string]any
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &captured)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"pong"}}]}`))
		}))
		defer srv.Close()

		p, err := NewOpenAIProvider(ai.ProviderConfig{
			Type:    "openai",
			APIKey:  "sk-test-openai",
			BaseURL: srv.URL,
			Model:   "gpt-test",
			ExtraBody: map[string]any{
				"stream":          true,
				"enable_thinking": false,
				"chat_template_kwargs": map[string]any{
					"enable_thinking": false,
				},
			},
		})
		if err != nil {
			t.Fatalf("NewOpenAIProvider failed: %v", err)
		}
		if _, err := p.Chat(ctx, ai.ChatRequest{Messages: sampleMessages, MaxTokens: 16}); err != nil {
			t.Fatalf("OpenAI Chat failed: %v", err)
		}
		if captured["enable_thinking"] != false {
			t.Fatalf("expected enable_thinking=false on wire, got %#v", captured)
		}
		if captured["stream"] == true {
			t.Fatalf("expected non-streaming request to ignore ExtraBody stream=true, got %#v", captured["stream"])
		}
		kwargs, ok := captured["chat_template_kwargs"].(map[string]any)
		if !ok || kwargs["enable_thinking"] != false {
			t.Fatalf("expected nested chat_template_kwargs on wire, got %#v", captured["chat_template_kwargs"])
		}
	})

	t.Run("openai responses api", func(t *testing.T) {
		var captured map[string]any
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &captured)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"id":"resp_1","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"pong"}]}]}`))
		}))
		defer srv.Close()

		p, err := NewOpenAIResponsesProvider(ai.ProviderConfig{
			Type:      "openai",
			APIFormat: "openai-responses",
			APIKey:    "sk-test-responses",
			BaseURL:   srv.URL,
			Model:     "gpt-5-codex",
			ExtraBody: map[string]any{
				"stream":     true,
				"extra_tag":  "responses-ok",
				"service_id": "sql-lab",
			},
		})
		if err != nil {
			t.Fatalf("NewOpenAIResponsesProvider failed: %v", err)
		}
		if _, err := p.Chat(ctx, ai.ChatRequest{Messages: sampleMessages, MaxTokens: 16}); err != nil {
			t.Fatalf("OpenAIResponses Chat failed: %v", err)
		}
		if captured["extra_tag"] != "responses-ok" || captured["service_id"] != "sql-lab" {
			t.Fatalf("expected extra body fields on responses wire, got %#v", captured)
		}
		if captured["stream"] != false {
			t.Fatalf("expected responses stream=false preserved, got %#v", captured["stream"])
		}
	})

	t.Run("anthropic messages", func(t *testing.T) {
		var captured map[string]any
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &captured)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"id":"msg_1","type":"message","role":"assistant","content":[{"type":"text","text":"pong"}]}`))
		}))
		defer srv.Close()

		p, err := NewAnthropicProvider(ai.ProviderConfig{
			Type:    "anthropic",
			APIKey:  "sk-ant-test",
			BaseURL: srv.URL,
			Model:   "claude-sonnet-4-6",
			ExtraBody: map[string]any{
				"stream": true,
				"metadata": map[string]any{
					"user_id": "gonavi-wire",
				},
			},
		})
		if err != nil {
			t.Fatalf("NewAnthropicProvider failed: %v", err)
		}
		if _, err := p.Chat(ctx, ai.ChatRequest{Messages: sampleMessages, MaxTokens: 16}); err != nil {
			t.Fatalf("Anthropic Chat failed: %v", err)
		}
		meta, ok := captured["metadata"].(map[string]any)
		if !ok || meta["user_id"] != "gonavi-wire" {
			t.Fatalf("expected extra metadata on Anthropic wire, got %#v", captured)
		}
		if captured["stream"] == true {
			t.Fatalf("expected non-streaming Anthropic request to ignore ExtraBody stream=true, got %#v", captured["stream"])
		}
	})

	t.Run("gemini generateContent", func(t *testing.T) {
		var captured map[string]any
		var capturedHeader string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			capturedHeader = r.Header.Get("X-Gemini-Gateway")
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &captured)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"candidates":[{"content":{"role":"model","parts":[{"text":"pong"}]}}]}`))
		}))
		defer srv.Close()

		p, err := NewGeminiProvider(ai.ProviderConfig{
			Type:    "gemini",
			APIKey:  "gm-test-key",
			BaseURL: srv.URL,
			Model:   "gemini-2.5-pro",
			Headers: map[string]string{
				"X-Gemini-Gateway": "gw-gm",
			},
			ExtraBody: map[string]any{
				"generationConfig": map[string]any{
					"topP": 0.9,
				},
				"custom_gemini_flag": true,
			},
		})
		if err != nil {
			t.Fatalf("NewGeminiProvider failed: %v", err)
		}
		if _, err := p.Chat(ctx, ai.ChatRequest{Messages: sampleMessages, MaxTokens: 16}); err != nil {
			t.Fatalf("Gemini Chat failed: %v", err)
		}
		if capturedHeader != "gw-gm" {
			t.Fatalf("expected Gemini custom header X-Gemini-Gateway=gw-gm, got %q", capturedHeader)
		}
		genCfg, ok := captured["generationConfig"].(map[string]any)
		if !ok || genCfg["topP"] != 0.9 {
			t.Fatalf("expected deep-merged generationConfig.topP=0.9 on wire, got %#v", captured["generationConfig"])
		}
		if captured["custom_gemini_flag"] != true {
			t.Fatalf("expected custom_gemini_flag=true on wire, got %#v", captured)
		}

		// Transport failure on Gemini must redact ?key= from returned error while preserving context.Canceled.
		canceledCtx, cancel := context.WithCancel(ctx)
		cancel()
		_, cancelErr := p.Chat(canceledCtx, ai.ChatRequest{Messages: sampleMessages, MaxTokens: 16})
		if cancelErr == nil {
			t.Fatal("expected canceled Gemini Chat to fail")
		}
		if strings.Contains(cancelErr.Error(), "gm-test-key") {
			t.Fatalf("Gemini Chat transport error leaked API key: %v", cancelErr)
		}
		if !errors.Is(cancelErr, context.Canceled) {
			t.Fatalf("expected sanitized Gemini transport error to preserve context.Canceled, got %v", cancelErr)
		}
	})

	t.Run("cursor agent json request", func(t *testing.T) {
		var captured map[string]any
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &captured)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		}))
		defer srv.Close()

		rawProvider, err := NewCursorAgentProvider(ai.ProviderConfig{
			Type:      "custom",
			APIFormat: "cursor-agent",
			APIKey:    "cur-test-key",
			BaseURL:   srv.URL,
			Model:     "default",
			ExtraBody: map[string]any{
				"cursor_extra": "ok",
				"routing": map[string]any{
					"tier": "fast",
				},
			},
		})
		if err != nil {
			t.Fatalf("NewCursorAgentProvider failed: %v", err)
		}
		cursorProvider := rawProvider.(*CursorAgentProvider)
		var out map[string]any
		if err := cursorProvider.doJSONRequest(ctx, http.MethodPost, srv.URL+"/agents/a1/runs", map[string]any{"prompt": "hi"}, &out, "application/json"); err != nil {
			t.Fatalf("CursorAgent doJSONRequest failed: %v", err)
		}
		if captured["cursor_extra"] != "ok" || captured["prompt"] != "hi" {
			t.Fatalf("expected Cursor extra body merged on wire, got %#v", captured)
		}
		routing, ok := captured["routing"].(map[string]any)
		if !ok || routing["tier"] != "fast" {
			t.Fatalf("expected nested Cursor routing object on wire, got %#v", captured["routing"])
		}
	})
}

func TestProvidersPreserveStreamTrueOnChatStreamWithExtraBody(t *testing.T) {
	ctx := context.Background()
	sampleMessages := []ai.Message{{Role: "user", Content: "ping"}}

	t.Run("openai chat stream", func(t *testing.T) {
		var captured map[string]any
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &captured)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\ndata: [DONE]\n\n"))
		}))
		defer srv.Close()

		p, err := NewOpenAIProvider(ai.ProviderConfig{
			Type:    "openai",
			APIKey:  "sk-stream",
			BaseURL: srv.URL,
			Model:   "gpt-stream",
			ExtraBody: map[string]any{
				"stream":             false,
				"custom_stream_flag": "ok",
			},
		})
		if err != nil {
			t.Fatalf("NewOpenAIProvider failed: %v", err)
		}
		if err := p.ChatStream(ctx, ai.ChatRequest{Messages: sampleMessages}, func(ai.StreamChunk) {}); err != nil {
			t.Fatalf("OpenAI ChatStream failed: %v", err)
		}
		if captured["stream"] != true || captured["custom_stream_flag"] != "ok" {
			t.Fatalf("expected stream=true and custom_stream_flag=ok on wire, got %#v", captured)
		}
	})

	t.Run("anthropic chat stream", func(t *testing.T) {
		var captured map[string]any
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &captured)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = w.Write([]byte("event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"hi\"}}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"))
		}))
		defer srv.Close()

		p, err := NewAnthropicProvider(ai.ProviderConfig{
			Type:    "anthropic",
			APIKey:  "sk-ant-stream",
			BaseURL: srv.URL,
			Model:   "claude-sonnet-4-6",
			ExtraBody: map[string]any{
				"stream":             false,
				"custom_stream_flag": "ok",
			},
		})
		if err != nil {
			t.Fatalf("NewAnthropicProvider failed: %v", err)
		}
		if err := p.ChatStream(ctx, ai.ChatRequest{Messages: sampleMessages}, func(ai.StreamChunk) {}); err != nil {
			t.Fatalf("Anthropic ChatStream failed: %v", err)
		}
		if captured["stream"] != true || captured["custom_stream_flag"] != "ok" {
			t.Fatalf("expected Anthropic stream=true and custom_stream_flag=ok on wire, got %#v", captured)
		}
	})
}
