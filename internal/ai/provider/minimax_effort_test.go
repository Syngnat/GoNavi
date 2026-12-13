package provider

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
)

func TestMiniMaxM4EffortRequests(t *testing.T) {
	for _, host := range []string{"api.minimax.io", "api.minimaxi.com"} {
		for _, format := range []string{"anthropic", "openai"} {
			for _, effort := range []string{"low", "medium", "high", "xhigh", "max", "off", "none", "minimal", ""} {
				t.Run(host+"/"+format+"/"+effort, func(t *testing.T) {
					config := ai.ProviderConfig{Type: format, Model: "MiniMax-M4", APIKey: "test", ThinkingIntensity: effort}
					transport := providerErrorRoundTripper(func(r *http.Request) (*http.Response, error) {
						var payload struct {
							Thinking json.RawMessage        `json:"thinking"`
							Effort   string                 `json:"reasoning_effort"`
							Output   *anthropicOutputConfig `json:"output_config"`
						}
						if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
							t.Fatal(err)
						}
						want := effort
						switch effort {
						case "off", "none", "minimal":
							want = ""
						}
						got := payload.Effort
						body := `{"choices":[{"message":{"role":"assistant","content":"ok"}}]}`
						if format == "anthropic" {
							body = `{"content":[{"type":"text","text":"ok"}]}`
							if payload.Output != nil {
								got = payload.Output.Effort
							}
						}
						if len(payload.Thinking) != 0 || got != want {
							t.Errorf("request sent thinking %s, effort %q; want only effort %q", payload.Thinking, got, want)
						}
						return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
					})
					var p Provider
					var err error
					if format == "anthropic" {
						config.BaseURL = "https://" + host + "/anthropic"
						p, err = NewAnthropicProvider(config)
						if err != nil {
							t.Fatal(err)
						}
						p.(*AnthropicProvider).client = &http.Client{Transport: transport}
					} else {
						config.BaseURL = "https://" + host + "/v1"
						p, err = NewOpenAIProvider(config)
						if err != nil {
							t.Fatal(err)
						}
						p.(*OpenAIProvider).client = &http.Client{Transport: transport}
					}
					if _, err := p.Chat(context.Background(), ai.ChatRequest{Messages: []ai.Message{{Role: "user", Content: "Hello"}}}); err != nil {
						t.Fatal(err)
					}
				})
			}
		}
	}
}

func TestMiniMaxM4EffortProfileIsolation(t *testing.T) {
	cases := []struct {
		baseURL, format, model string
		expected               ThinkingProfile
	}{
		{"https://api.minimax.io.example/v1", "openai", "MiniMax-M4", ThinkingProfileOpenAI},
		{"https://api.minimax.io/other/v1", "openai", "MiniMax-M4", ThinkingProfileOpenAI},
		{"https://api.minimax.io/v1", "openai-responses", "MiniMax-M4", ThinkingProfileOpenAI},
		{"https://api.minimaxi.com/anthropic", "anthropic", "MiniMax-M3", ThinkingProfileAnthropic},
		{"https://api.minimaxi.com/anthropic", "openai", "MiniMax-M4", ThinkingProfileOpenAI},
		{"https://api.minimaxi.com:8443/anthropic", "anthropic", "MiniMax-M4", ThinkingProfileAnthropic},
	}
	for _, tc := range cases {
		if got := ResolveThinkingProfile("custom", tc.format, tc.baseURL, tc.model); got != tc.expected {
			t.Errorf("profile for %s %s %s: got %q, want %q", tc.baseURL, tc.format, tc.model, got, tc.expected)
		}
	}
}
