package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
)

const miniMaxTestBlocks = `[{"type":"thinking","thinking":"sample","signature":"opaque"},{"type":"text","text":"Checking."},{"type":"tool_use","id":"call-1","name":"lookup","input":{"n":1}},{"type":"text","text":" Back soon."},{"type":"tool_use","id":"call-2","name":"clock","input":{}}]`

func miniMaxTestStream() string {
	events := []string{
		`{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"sample"}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"opaque"}}`,
		`{"type":"content_block_stop","index":0}`,
		`{"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}`,
		`{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Checking."}}`,
		`{"type":"content_block_stop","index":1}`,
		`{"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"call-1","name":"lookup","input":{}}}`,
		`{"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\u0022n\u0022:1}"}}`,
		`{"type":"content_block_stop","index":2}`,
		`{"type":"content_block_start","index":3,"content_block":{"type":"text","text":""}}`,
		`{"type":"content_block_delta","index":3,"delta":{"type":"text_delta","text":" Back soon."}}`,
		`{"type":"content_block_stop","index":3}`,
		`{"type":"content_block_start","index":4,"content_block":{"type":"tool_use","id":"call-2","name":"clock","input":{}}}`,
		`{"type":"content_block_stop","index":4}`,
		`{"type":"message_stop"}`,
	}
	return "data: " + strings.Join(events, "\n\ndata: ") + "\n\n"
}

func testMiniMaxTurn(t *testing.T, p Provider, state json.RawMessage, messages []ai.Message, stream bool) (*ai.ChatResponse, json.RawMessage) {
	t.Helper()
	req := ai.ChatRequest{Messages: messages}
	ctx := context.Background()
	if stream {
		out := &ai.ChatResponse{}
		sink := func(c ai.StreamChunk) {
			out.Content += c.Content
			out.ReasoningContent += c.ReasoningContent
			if len(c.ToolCalls) > 0 {
				out.ToolCalls = c.ToolCalls
			}
		}
		var err error
		if scoped, ok := p.(SessionStreamProvider); ok {
			state, err = scoped.ChatStreamWithState(ctx, state, req, sink)
		} else {
			err = p.ChatStream(ctx, req, sink)
		}
		if err != nil {
			t.Fatal(err)
		}
		return out, state
	}
	if scoped, ok := p.(SessionChatProvider); ok {
		out, next, err := scoped.ChatWithState(ctx, state, req)
		if err != nil {
			t.Fatal(err)
		}
		return out, next
	}
	out, err := p.Chat(ctx, req)
	if err != nil {
		t.Fatal(err)
	}
	return out, nil
}

func TestMiniMaxM4ToolHistory(t *testing.T) {
	for _, host := range []string{"api.minimax.io", "api.minimaxi.com"} {
		for _, stream := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/stream=%v", host, stream), func(t *testing.T) {
				config := ai.ProviderConfig{Type: "anthropic", Model: "MiniMax-M4", APIKey: "test-key", BaseURL: "https://" + host + "/anthropic"}
				p, err := NewAnthropicProvider(config)
				if err != nil {
					t.Fatal(err)
				}
				var sent []anthropicMessage
				client := &http.Client{Transport: providerErrorRoundTripper(func(r *http.Request) (*http.Response, error) {
					var req struct {
						Messages []anthropicMessage `json:"messages"`
						Stream   bool               `json:"stream"`
					}
					if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
						t.Fatal(err)
					}
					sent = req.Messages
					body := "{\"content\":" + miniMaxTestBlocks + "}"
					if req.Stream {
						body = miniMaxTestStream()
					}
					return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
				})}
				p.(*AnthropicProvider).client = client
				history := []ai.Message{{Role: "user", Content: "look up a value"}}
				res, state := testMiniMaxTurn(t, p, nil, history, stream)
				if len(res.ToolCalls) != 2 || res.ReasoningContent != "sample" {
					t.Fatalf("initial turn: %#v", res)
				}
				history = append(history, ai.Message{Role: "assistant", Content: res.Content, ReasoningContent: res.ReasoningContent, ToolCalls: res.ToolCalls}, ai.Message{Role: "tool", ToolCallID: "call-1", Content: "42"}, ai.Message{Role: "tool", ToolCallID: "call-2", Content: "noon"})
				testMiniMaxTurn(t, p, state, history, !stream)
				var want any
				if err = json.Unmarshal([]byte(miniMaxTestBlocks), &want); err != nil {
					t.Fatal(err)
				}
				if len(sent) != 4 || !reflect.DeepEqual(sent[1].Content, want) {
					t.Fatalf("tool follow-up lost response blocks: %#v", sent)
				}
				assertNoSignature := func() {
					t.Helper()
					encoded, err := json.Marshal(sent)
					if err != nil || strings.Contains(string(encoded), "opaque") {
						t.Fatal("sent stale or foreign MiniMax blocks", err)
					}
				}
				otherRegion := "api.minimaxi.com"
				if host == otherRegion {
					otherRegion = "api.minimax.io"
				}
				for _, base := range []string{"https://" + otherRegion + "/anthropic", "https://outside.example/anthropic", "https://api.minimax.io.example/anthropic", "https://" + host + "/other", "https://" + host + ":8443/anthropic"} {
					otherConfig := config
					otherConfig.BaseURL = base
					other, err := NewAnthropicProvider(otherConfig)
					if err != nil {
						t.Fatal(err)
					}
					other.(*AnthropicProvider).client = client
					testMiniMaxTurn(t, other, state, history, false)
					assertNoSignature()
				}
				for _, change := range []func(*ai.ProviderConfig){
					func(c *ai.ProviderConfig) { c.ID = "another-account" },
					func(c *ai.ProviderConfig) { c.Model = "MiniMax-M3" },
				} {
					otherConfig := config
					change(&otherConfig)
					other, err := NewAnthropicProvider(otherConfig)
					if err != nil {
						t.Fatal(err)
					}
					other.(*AnthropicProvider).client = client
					testMiniMaxTurn(t, other, state, history, false)
					assertNoSignature()
				}
				for _, edit := range []func(*ai.Message){
					func(m *ai.Message) { m.Content = "edited" },
					func(m *ai.Message) { m.ReasoningContent = "edited" },
					func(m *ai.Message) { m.ToolCalls[0].Function.Arguments = `{"n":2}` },
				} {
					changed := append([]ai.Message(nil), history...)
					changed[1].ToolCalls = append([]ai.ToolCall(nil), history[1].ToolCalls...)
					edit(&changed[1])
					testMiniMaxTurn(t, p, state, changed, false)
					assertNoSignature()
				}
			})
		}
	}
}

func TestMiniMaxM4HistoryEndpointUsesSharedWhitelist(t *testing.T) {
	cases := []struct {
		baseURL string
		enabled bool
	}{
		{"https://api.minimax.io/anthropic", true},
		{"https://api.minimax.io/anthropic/v1", true},
		{"https://api.minimax.io/anthropic/v1/messages", true},
		{"https://api.minimaxi.com/anthropic", true},
		{"https://api.minimax.io/v1/messages", false},
		{"https://api.minimax.io/anthropic/v2", false},
		{"https://api.minimax.io.example/anthropic", false},
		{"https://api.minimax.io:8443/anthropic", false},
		{"http://api.minimax.io/anthropic", false},
	}
	for _, tc := range cases {
		p := &AnthropicProvider{config: ai.ProviderConfig{Model: "MiniMax-M4"}, baseURL: tc.baseURL}
		if got := p.miniMaxHistory(nil) != nil; got != tc.enabled {
			t.Errorf("miniMaxHistory(%q) enabled=%v, want %v", tc.baseURL, got, tc.enabled)
		}
	}
	if (&AnthropicProvider{config: ai.ProviderConfig{Model: "MiniMax-M3"}, baseURL: "https://api.minimax.io/anthropic"}).miniMaxHistory(nil) != nil {
		t.Error("MiniMax-M3 must not use the M4 history contract")
	}
}

// apply 用下标对齐 source 与 messages；长度不一致时必须放弃回放，
// 而不是越界 panic 或把签名块写到错误的消息上。
func TestMiniMaxM4ApplySkipsMismatchedMessageCount(t *testing.T) {
	blocks := []json.RawMessage{json.RawMessage(`{"type":"tool_use","id":"call-1","name":"lookup","input":{"n":1}}`)}
	state, err := json.Marshal(miniMaxHistoryState{
		Endpoint: "api.minimax.io",
		Model:    "MiniMax-M4",
		Turns:    map[string][]json.RawMessage{"call-1": blocks},
	})
	if err != nil {
		t.Fatal(err)
	}
	p := &AnthropicProvider{config: ai.ProviderConfig{Model: "MiniMax-M4"}, baseURL: "https://api.minimax.io/anthropic"}
	h := p.miniMaxHistory(state)
	if h == nil {
		t.Fatal("expected MiniMax M4 history to be enabled")
	}
	if len(h.previous) != 1 {
		t.Fatalf("previous turns = %d, want 1", len(h.previous))
	}
	source := []ai.Message{{Role: "assistant", ToolCalls: []ai.ToolCall{{
		ID:   "call-1",
		Type: "function",
		Function: ai.ToolCallFunction{
			Name:      "lookup",
			Arguments: `{"n":1}`,
		},
	}}}}

	// 少一条：旧实现会在 messages[0] 越界 panic。
	h.apply(source, nil)
	if len(h.next.Turns) != 0 {
		t.Fatalf("mismatched apply recorded turns: %#v", h.next.Turns)
	}

	// 多一条：错位会把历史写到无关消息上。
	messages := []anthropicMessage{{Role: "user", Content: "x"}, {Role: "assistant", Content: "y"}}
	h.apply(source, messages)
	if messages[0].Content != "x" || messages[1].Content != "y" {
		t.Fatalf("mismatched apply rewrote messages: %#v", messages)
	}
	if len(h.next.Turns) != 0 {
		t.Fatalf("mismatched apply recorded turns: %#v", h.next.Turns)
	}
}

func TestMiniMaxM4IncompleteToolHistory(t *testing.T) {
	p := &AnthropicProvider{config: ai.ProviderConfig{Model: "MiniMax-M4"}, baseURL: "https://api.minimax.io/anthropic"}
	for _, end := range []string{"", "message_stop"} {
		h := p.miniMaxHistory(nil)
		h.next.Turns["earlier"] = []json.RawMessage{json.RawMessage(`{"type":"tool_use","id":"earlier","input":{}}`)}
		events := []string{`{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"new","name":"lookup","input":{}}}`}
		if end != "" {
			events = append(events, `{"type":"message_stop"}`)
		}
		for _, data := range events {
			var event anthropicStreamEvent
			if err := json.Unmarshal([]byte(data), &event); err != nil {
				t.Fatal(err)
			}
			h.observe(event, data)
		}
		var next miniMaxHistoryState
		if err := json.Unmarshal(h.snapshot(), &next); err != nil || len(next.Turns) != 1 || next.Turns["earlier"] == nil {
			t.Fatalf("incomplete response changed an earlier turn: %#v, %v", next, err)
		}
		if reset := p.miniMaxHistory(h.snapshot()).snapshot(); len(reset) != 0 {
			t.Fatal("removed tool turn persisted into an unrelated transcript")
		}
	}
}
