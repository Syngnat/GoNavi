package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/url"
	"strings"

	"GoNavi-Wails/internal/ai"
)

// MiniMax M4 expects the original Messages content, including signatures and block order,
// when a tool result is sent. Keep it in the existing per-session provider state.
type miniMaxHistoryState struct {
	Endpoint   string                       `json:"endpoint"`
	ProviderID string                       `json:"providerId,omitempty"`
	Model      string                       `json:"model"`
	Turns      map[string][]json.RawMessage `json:"turns"`
}

type miniMaxHistory struct {
	next     miniMaxHistoryState
	previous map[string][]json.RawMessage
	blocks   []map[string]json.RawMessage
	pending  map[int]map[string]*strings.Builder
	invalid  bool
	complete bool
}

// miniMaxHistory 只在官方两个区域的 Messages 入口上启用；端点白名单复用
// nativeMiniMaxM4Endpoint，避免与 effort 判定各写一份字符串比较而漂移。
func (p *AnthropicProvider) miniMaxHistory(state json.RawMessage) *miniMaxHistory {
	endpoint, err := url.Parse(normalizeAnthropicMessagesURL(p.baseURL))
	if err != nil || !nativeMiniMaxM4Endpoint(p.config.Model, "anthropic", p.baseURL) {
		return nil
	}
	host := strings.ToLower(endpoint.Hostname())
	next := miniMaxHistoryState{Endpoint: host, ProviderID: p.config.ID, Model: p.config.Model, Turns: map[string][]json.RawMessage{}}
	var old miniMaxHistoryState
	if json.Unmarshal(state, &old) != nil || old.Endpoint != next.Endpoint || old.ProviderID != next.ProviderID || old.Model != next.Model {
		old.Turns = nil
	}
	return &miniMaxHistory{next: next, previous: old.Turns, pending: map[int]map[string]*strings.Builder{}}
}

func (p AnthropicProvider) ChatWithState(ctx context.Context, state json.RawMessage, req ai.ChatRequest) (*ai.ChatResponse, json.RawMessage, error) {
	p.history = p.miniMaxHistory(state)
	response, err := p.Chat(ctx, req)
	if err != nil {
		return nil, state, err
	}
	return response, p.history.snapshot(), nil
}

func (p AnthropicProvider) ChatStreamWithState(ctx context.Context, state json.RawMessage, req ai.ChatRequest, callback func(ai.StreamChunk)) (json.RawMessage, error) {
	p.history = p.miniMaxHistory(state)
	if p.history != nil {
		// The run harness consumes a snapshot of completed calls on every tool update.
		sink := callback
		var calls []ai.ToolCall
		callback = func(chunk ai.StreamChunk) {
			if len(chunk.ToolCalls) > 0 {
				calls = append(calls, chunk.ToolCalls...)
				chunk.ToolCalls = append([]ai.ToolCall(nil), calls...)
			}
			sink(chunk)
		}
	}
	if err := p.ChatStream(ctx, req, callback); err != nil {
		return state, err
	}
	return p.history.snapshot(), nil
}

func (h *miniMaxHistory) snapshot() json.RawMessage {
	if h == nil {
		return nil
	}
	if h.complete && len(h.blocks) > 0 {
		blocks := make([]json.RawMessage, 0, len(h.blocks))
		for _, b := range h.blocks {
			data, err := json.Marshal(b)
			if err != nil {
				blocks = nil
				break
			}
			blocks = append(blocks, data)
		}
		h.save(blocks)
	}
	if len(h.next.Turns) == 0 {
		return nil
	}
	out, _ := json.Marshal(h.next)
	return out
}

func (h *miniMaxHistory) save(blocks []json.RawMessage) {
	for _, raw := range blocks {
		var block anthropicContentBlock
		if json.Unmarshal(raw, &block) == nil && block.Type == "tool_use" && block.ID != "" {
			h.next.Turns[block.ID] = blocks
			return
		}
	}
}

func sameMiniMaxTurn(blocks []json.RawMessage, message ai.Message) bool {
	var text, thinking strings.Builder
	call := 0
	for _, raw := range blocks {
		var b anthropicContentBlock
		if json.Unmarshal(raw, &b) != nil {
			return false
		}
		switch b.Type {
		case "thinking":
			thinking.WriteString(b.Thinking)
		case "text":
			text.WriteString(b.Text)
		case "tool_use":
			if call >= len(message.ToolCalls) {
				return false
			}
			tc := message.ToolCalls[call]
			call++
			var stored, current bytes.Buffer
			if b.ID != tc.ID || b.Name != tc.Function.Name || json.Compact(&stored, b.Input) != nil ||
				json.Compact(&current, []byte(tc.Function.Arguments)) != nil || !bytes.Equal(stored.Bytes(), current.Bytes()) {
				return false
			}
		}
	}
	return call == len(message.ToolCalls) && text.String() == message.Content && thinking.String() == message.ReasoningContent
}

func (h *miniMaxHistory) apply(source []ai.Message, messages []anthropicMessage) {
	if h == nil {
		return
	}
	// apply 用下标把 source 与 messages 对齐，依赖「每条 source 恰好产出一条消息」。
	// 一旦未来有人在 buildAnthropicMessagesWithOptions 里加跳过/合并分支，这里会
	// 把历史写到错误的消息上（甚至越界）。长度不一致时直接放弃回放，退回现有序列化。
	if len(messages) != len(source) {
		return
	}
	for i, msg := range source {
		if msg.Role != "assistant" || len(msg.ToolCalls) == 0 {
			continue
		}
		key := msg.ToolCalls[0].ID
		if blocks := h.previous[key]; len(blocks) > 0 && sameMiniMaxTurn(blocks, msg) {
			messages[i].Content = blocks
			h.next.Turns[key] = blocks
		}
	}
}

func (h *miniMaxHistory) decode(body io.Reader, result *anthropicResponse) error {
	if h == nil {
		return json.NewDecoder(body).Decode(result)
	}
	var payload json.RawMessage
	if err := json.NewDecoder(body).Decode(&payload); err != nil {
		return err
	}
	if err := json.Unmarshal(payload, result); err != nil {
		return err
	}
	var raw struct {
		Content []json.RawMessage `json:"content"`
	}
	if err := json.Unmarshal(payload, &raw); err != nil {
		return err
	}
	h.save(raw.Content)
	return nil
}

func (h *miniMaxHistory) observe(event anthropicStreamEvent, data string) {
	if h == nil || h.invalid {
		return
	}
	i := event.Index
	switch event.Type {
	case "content_block_start":
		var start struct {
			Block map[string]json.RawMessage `json:"content_block"`
		}
		if i != len(h.blocks) || json.Unmarshal([]byte(data), &start) != nil || start.Block == nil {
			h.invalid = true
			return
		}
		h.blocks = append(h.blocks, start.Block)
		h.pending[i] = make(map[string]*strings.Builder)
	case "content_block_delta":
		if h.pending[i] == nil || event.Delta == nil {
			h.invalid = true
			return
		}
		switch d := event.Delta; d.Type {
		case "text_delta":
			h.appendField(i, "text", d.Text)
		case "thinking_delta":
			h.appendField(i, "thinking", d.Thinking)
		case "signature_delta":
			h.appendField(i, "signature", d.Signature)
		case "input_json_delta":
			h.appendField(i, "input", d.PartialJSON)
		default:
			h.invalid = true // An unknown delta cannot be replayed faithfully.
		}
	case "content_block_stop":
		fields := h.pending[i]
		if fields == nil {
			h.invalid = true
			return
		}
		for key, value := range fields {
			if key == "input" {
				raw := json.RawMessage(value.String())
				if !json.Valid(raw) {
					h.invalid = true
					return
				}
				h.blocks[i][key] = raw
			} else {
				h.blocks[i][key], _ = json.Marshal(value.String())
			}
		}
		delete(h.pending, i)
	case "message_stop":
		h.complete = len(h.pending) == 0
	}
}

func (h *miniMaxHistory) appendField(index int, key, fragment string) {
	fields := h.pending[index]
	if fields[key] == nil {
		fields[key] = new(strings.Builder)
		if key != "input" && h.blocks[index][key] != nil {
			var initial string
			if json.Unmarshal(h.blocks[index][key], &initial) != nil {
				h.invalid = true
				return
			}
			fields[key].WriteString(initial)
		}
	}
	fields[key].WriteString(fragment)
}
