package provider

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai"
)

const (
	defaultOpenAIBaseURL     = "https://api.openai.com/v1"
	defaultOpenAITemperature = 0.7
	openAIHTTPTimeout        = 120 * time.Second
)

// OpenAIProvider 实现 OpenAI / OpenAI 兼容 API 的 Provider
type OpenAIProvider struct {
	config  ai.ProviderConfig
	baseURL string
	client  *http.Client
}

var openAIHTTPTransport = func() http.RoundTripper {
	transport, ok := http.DefaultTransport.(*http.Transport)
	if !ok {
		return http.DefaultTransport
	}
	transport = transport.Clone()
	// Streaming requests must not use Client.Timeout for the whole SSE body,
	// but connecting and waiting for the response headers remains bounded.
	transport.ResponseHeaderTimeout = openAIHTTPTimeout
	return transport
}()

// openAIHeaderTimeout 返回该 provider 等待响应头的上限。托管的内置模型走网关，
// 网关在模型槽位排队和节点冷启动时可能长时间没有字节返回；沿用通用的 120s 会让
// 客户端先于网关放弃，请求被记成"客户端离开"，而模型其实还在生成。配置里显式给出
// 覆盖值时用它，否则用默认值。
func openAIHeaderTimeout(config ai.ProviderConfig) time.Duration {
	if config.HeaderTimeoutSeconds > 0 {
		return time.Duration(config.HeaderTimeoutSeconds) * time.Second
	}
	return openAIHTTPTimeout
}

// openAIHTTPTransportFor 对需要更长等待的 provider 复制一份 transport。
// 包级 openAIHTTPTransport 是所有实例共享的，改它会影响用户自建的 provider，
// 因此覆盖值只能落在实例自己的副本上。
func openAIHTTPTransportFor(timeout time.Duration) http.RoundTripper {
	if timeout == openAIHTTPTimeout {
		return openAIHTTPTransport
	}
	transport, ok := openAIHTTPTransport.(*http.Transport)
	if !ok {
		return openAIHTTPTransport
	}
	clone := transport.Clone()
	clone.ResponseHeaderTimeout = timeout
	return clone
}

// NewOpenAIProvider 创建 OpenAI Provider 实例
func NewOpenAIProvider(config ai.ProviderConfig) (Provider, error) {
	baseURL := NormalizeOpenAICompatibleBaseURL(config.BaseURL)
	model := strings.TrimSpace(config.Model)
	if model == "" {
		return nil, fmt.Errorf("model ID is required; select or enter a model in Settings")
	}
	temperature := config.Temperature
	if temperature <= 0 {
		temperature = defaultOpenAITemperature
	}

	normalized := config
	normalized.BaseURL = baseURL
	normalized.Model = model
	normalized.Temperature = temperature
	profile := ResolveThinkingProfile(config.Type, config.APIFormat, baseURL, model)
	normalized.ThinkingIntensity = string(clampThinkingIntensityToProfile(config.ThinkingIntensity, profile))

	return &OpenAIProvider{
		config:  normalized,
		baseURL: baseURL,
		client:  newOpenAIHTTPClient(openAIHeaderTimeout(normalized)),
	}, nil
}

func newOpenAIHTTPClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout:   timeout,
		Transport: openAIHTTPTransportFor(timeout),
	}
}

func openAIHTTPClientForRequest(client *http.Client, stream bool) *http.Client {
	if !stream || client == nil || client.Timeout == 0 {
		return client
	}

	// http.Client.Timeout includes reading the response body. Make a shallow
	// copy for SSE so the request context, not the full-body timeout, owns its
	// lifecycle while preserving the configured transport and redirect policy.
	streamClient := *client
	streamClient.Timeout = 0
	return &streamClient
}

func openAIErrorBodyReadTimeout(client *http.Client) time.Duration {
	if client != nil && client.Timeout > 0 {
		return client.Timeout
	}
	return openAIHTTPTimeout
}

// readOpenAIStreamingErrorBody gives streamed requests an independently
// bounded error-body read. The stream client intentionally has no whole-body
// timeout, so a proxy that sends an error status then never finishes its body
// must not leave the run stuck forever.
func readOpenAIStreamingErrorBody(body io.ReadCloser, contentLength int64, timeout time.Duration) string {
	if timeout <= 0 {
		return readProviderErrorBody(body, contentLength)
	}

	timedOut := make(chan struct{})
	timer := time.AfterFunc(timeout, func() {
		_ = body.Close()
		close(timedOut)
	})
	detail := readProviderErrorBody(body, contentLength)
	if timer.Stop() {
		return detail
	}

	<-timedOut
	return fmt.Sprintf("[error response body read timed out after %s]", timeout)
}

func (p *OpenAIProvider) applyThinkingToRequest(body *openAIChatRequest) {
	if body == nil {
		return
	}
	intensity := NormalizeThinkingIntensity(p.config.ThinkingIntensity)
	if intensity == "" {
		return
	}
	// DeepSeek OpenAI 兼容：thinking type 开关（effort 通过 Anthropic 格式更完整）
	if shouldReplayReasoningContent(p.config.Model, p.baseURL) {
		if intensity == ai.ThinkingIntensityOff || intensity == ai.ThinkingIntensity("none") {
			body.Thinking = map[string]string{"type": "disabled"}
			return
		}
		body.Thinking = map[string]string{"type": "enabled"}
		return
	}
	// OpenAI-compatible reasoning_effort = none|minimal|low|medium|high|xhigh.
	if effort := p.requestReasoningEffort(intensity); effort != "" {
		body.ReasoningEffort = effort
	}
}

func (p *OpenAIProvider) Name() string {
	if strings.TrimSpace(p.config.Name) != "" {
		return p.config.Name
	}
	return "OpenAI"
}

func (p *OpenAIProvider) Validate() error {
	if strings.TrimSpace(p.config.APIKey) == "" {
		return fmt.Errorf("API key is required")
	}
	return nil
}

// openAIChatRequest OpenAI API 请求体
type openAIChatRequest struct {
	Model       string              `json:"model"`
	Messages    []openAIChatMessage `json:"messages"`
	Temperature float64             `json:"temperature,omitempty"`
	MaxTokens   int                 `json:"max_tokens,omitempty"`
	// implicitMaxTokens 标记 MaxTokens 是默认值而非用户显式给的；只有默认值被上游拒绝时才允许自动调整。
	implicitMaxTokens bool
	Stream            bool                 `json:"stream,omitempty"`
	StreamOptions     *openAIStreamOptions `json:"stream_options,omitempty"`
	Tools             []ai.Tool            `json:"tools,omitempty"`
	// ReasoningEffort OpenAI GPT/o 系列：none|minimal|low|medium|high|xhigh
	ReasoningEffort string `json:"reasoning_effort,omitempty"`
	// Thinking DeepSeek 等 OpenAI 兼容接口的思考开关：{"type":"enabled"|"disabled"}
	Thinking map[string]string `json:"thinking,omitempty"`
}

type openAIStreamOptions struct {
	IncludeUsage bool `json:"include_usage"`
}

type openAIChatMessage struct {
	Role             string        `json:"role"`
	Content          interface{}   `json:"content,omitempty"`
	ToolCalls        []ai.ToolCall `json:"tool_calls,omitempty"`
	ToolCallID       string        `json:"tool_call_id,omitempty"`
	ReasoningContent string        `json:"reasoning_content,omitempty"`
}

func buildOpenAIMessages(reqMessages []ai.Message, modelName string, baseURL string) []openAIChatMessage {
	reqMessages = normalizeOpenAISystemMessageOrder(normalizeOpenAIToolCallHistory(reqMessages))
	messages := make([]openAIChatMessage, len(reqMessages))
	replayReasoningContent := shouldReplayReasoningContent(modelName, baseURL)
	for i, m := range reqMessages {
		if m.Role == "tool" {
			messages[i] = openAIChatMessage{Role: m.Role, Content: m.Content, ToolCallID: m.ToolCallID}
			continue
		}
		if len(m.ToolCalls) > 0 {
			msg := openAIChatMessage{Role: m.Role, Content: m.Content, ToolCalls: m.ToolCalls}
			attachReasoningContent(&msg, m, replayReasoningContent)
			messages[i] = msg
			continue
		}

		if len(m.Images) > 0 {
			var contentParts []map[string]interface{}
			text := m.Content
			if text == "" {
				text = providerImageFallbackPrompt("") // 兼容部分模型（如 ZhipuAI/GLM-4V）强制要求图片必须伴随有效文本块，同时防止强 System Prompt 下模型当成空消息处理
			}
			contentParts = append(contentParts, map[string]interface{}{
				"type": "text",
				"text": text,
			})
			for _, img := range m.Images {
				imgURL := img
				// 仅当直接请求智谱官方 API 域名时（它原生不接受 data 协议前缀），才截取裸 Base64
				if strings.Contains(strings.ToLower(baseURL), "bigmodel") {
					if _, raw, err := ParseDataURI(img); err == nil {
						imgURL = raw
					}
				}
				contentParts = append(contentParts, map[string]interface{}{
					"type": "image_url",
					"image_url": map[string]interface{}{
						"url": imgURL,
					},
				})
			}
			msg := openAIChatMessage{Role: m.Role, Content: contentParts}
			attachReasoningContent(&msg, m, replayReasoningContent)
			messages[i] = msg
		} else {
			msg := openAIChatMessage{Role: m.Role, Content: m.Content}
			attachReasoningContent(&msg, m, replayReasoningContent)
			messages[i] = msg
		}
	}
	return messages
}

// normalizeToolCallHistory removes an interrupted tool-call turn before it is
// serialized. OpenAI-compatible APIs require every assistant tool call to be
// followed immediately by a result for each call ID; a canceled stream can
// otherwise leave an invalid turn in the persisted chat history.
func normalizeToolCallHistory(messages []ai.Message) []ai.Message {
	return normalizeOpenAIToolCallHistory(messages)
}

func normalizeToolCallHistoryForResponses(messages []ai.Message) []ai.Message {
	return normalizeToolCallHistoryWithOptions(messages, false, nil)
}

func normalizeToolCallHistoryForResponsesWithSession(messages []ai.Message, toolCallIDs map[string]struct{}) []ai.Message {
	return normalizeToolCallHistoryWithOptions(messages, true, toolCallIDs)
}

func normalizeToolCallHistoryWithOptions(messages []ai.Message, preserveStandaloneTools bool, standaloneToolCallIDs map[string]struct{}) []ai.Message {
	if len(messages) == 0 {
		return messages
	}
	normalized := make([]ai.Message, 0, len(messages))
	for index := 0; index < len(messages); index++ {
		message := messages[index]
		if message.Role != "assistant" || len(message.ToolCalls) == 0 {
			if message.Role != "tool" || (preserveStandaloneTools && (standaloneToolCallIDs == nil || hasToolCallID(standaloneToolCallIDs, message.ToolCallID))) {
				normalized = append(normalized, message)
			}
			continue
		}

		expected := make(map[string]struct{}, len(message.ToolCalls))
		validIDs := true
		normalizedToolCalls := append([]ai.ToolCall(nil), message.ToolCalls...)
		for callIndex, call := range normalizedToolCalls {
			normalizedArguments, validArguments := normalizeOpenAIToolCallArguments(call.Function.Arguments)
			if !validArguments {
				validIDs = false
			}
			normalizedToolCalls[callIndex].Function.Arguments = normalizedArguments
			id := strings.TrimSpace(call.ID)
			if id == "" {
				validIDs = false
				continue
			}
			if _, duplicate := expected[id]; duplicate {
				validIDs = false
				continue
			}
			expected[id] = struct{}{}
		}

		results := make([]ai.Message, 0, len(expected))
		seen := make(map[string]struct{}, len(expected))
		cursor := index + 1
		for cursor < len(messages) && messages[cursor].Role == "tool" {
			result := messages[cursor]
			id := strings.TrimSpace(result.ToolCallID)
			if _, expectedID := expected[id]; !expectedID {
				validIDs = false
			} else if _, duplicate := seen[id]; duplicate {
				validIDs = false
			} else {
				seen[id] = struct{}{}
				results = append(results, result)
			}
			cursor++
		}
		if len(seen) != len(expected) {
			validIDs = false
		}

		if validIDs {
			message.ToolCalls = normalizedToolCalls
			normalized = append(normalized, message)
			normalized = append(normalized, results...)
		}
		// Skip all contiguous tool results when the assistant turn is invalid;
		// they belong to the discarded turn and must not be replayed separately.
		index = cursor - 1
	}
	return normalized
}

func normalizeOpenAIToolCallArguments(arguments string) (string, bool) {
	trimmed := strings.TrimSpace(arguments)
	if trimmed == "" {
		return `{}`, true
	}

	var object map[string]json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &object); err != nil || object == nil {
		return arguments, false
	}
	return arguments, true
}

func hasToolCallID(toolCallIDs map[string]struct{}, id string) bool {
	_, ok := toolCallIDs[strings.TrimSpace(id)]
	return ok
}

// normalizeOpenAIToolCallHistory is the Chat Completions entry point added by
// PR #935. It shares the stricter validator with Responses while retaining the
// Responses session mode, which may legitimately replay known standalone tool
// results.
func normalizeOpenAIToolCallHistory(messages []ai.Message) []ai.Message {
	return normalizeToolCallHistoryWithOptions(messages, false, nil)
}

// normalizeOpenAISystemMessageOrder keeps strict OpenAI-compatible endpoints
// from rejecting the request. Model chat templates such as Qwen's raise
// "System message must be at the beginning." for any system message past index
// zero, including a second consecutive one, so every system message is folded
// into a single leading message. Non-system messages keep their relative order
// so tool-call sequences remain intact.
func normalizeOpenAISystemMessageOrder(messages []ai.Message) []ai.Message {
	systemCount := 0
	needsReorder := false
	seenNonSystemMessage := false
	for _, message := range messages {
		if message.Role == "system" {
			systemCount++
			if seenNonSystemMessage {
				needsReorder = true
			}
			continue
		}
		seenNonSystemMessage = true
	}
	if systemCount == 0 || (systemCount == 1 && !needsReorder) {
		return messages
	}

	var merged ai.Message
	mergedSet := false
	contents := make([]string, 0, systemCount)
	images := make([]string, 0)
	for _, message := range messages {
		if message.Role != "system" {
			continue
		}
		if !mergedSet {
			merged = message
			mergedSet = true
		}
		if strings.TrimSpace(message.Content) != "" {
			contents = append(contents, message.Content)
		}
		images = append(images, message.Images...)
	}
	merged.Role = "system"
	merged.Content = strings.Join(contents, "\n\n")
	merged.Images = images
	merged.ToolCalls = nil
	merged.ToolCallID = ""
	merged.ReasoningContent = ""

	reordered := make([]ai.Message, 0, len(messages)-systemCount+1)
	reordered = append(reordered, merged)
	for _, message := range messages {
		if message.Role != "system" {
			reordered = append(reordered, message)
		}
	}
	return reordered
}

func attachReasoningContent(msg *openAIChatMessage, source ai.Message, enabled bool) {
	if enabled && source.Role == "assistant" && source.ReasoningContent != "" {
		msg.ReasoningContent = source.ReasoningContent
	}
}

func shouldReplayReasoningContent(modelName string, baseURL string) bool {
	model := strings.ToLower(strings.TrimSpace(modelName))
	base := strings.ToLower(strings.TrimSpace(baseURL))
	return strings.Contains(model, "deepseek") || strings.Contains(base, "deepseek")
}

// openAIChatResponse OpenAI API 响应体
type openAIChatResponse struct {
	Choices []struct {
		Message struct {
			Content          string        `json:"content"`
			ReasoningContent string        `json:"reasoning_content,omitempty"`
			ToolCalls        []ai.ToolCall `json:"tool_calls,omitempty"`
		} `json:"message"`
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
	Usage openAIUsage `json:"usage"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

type openAIUsage struct {
	PromptTokens       int `json:"prompt_tokens"`
	CompletionTokens   int `json:"completion_tokens"`
	TotalTokens        int `json:"total_tokens"`
	PromptTokenDetails *struct {
		CachedTokens int `json:"cached_tokens"`
	} `json:"prompt_tokens_details,omitempty"`
	// A few OpenAI-compatible providers expose one of these fields directly.
	CachedTokens         *int `json:"cached_tokens,omitempty"`
	CacheReadInputTokens *int `json:"cache_read_input_tokens,omitempty"`
}

func normalizeOpenAIUsage(usage openAIUsage) ai.TokenUsage {
	result := ai.TokenUsage{
		PromptTokens:     usage.PromptTokens,
		CompletionTokens: usage.CompletionTokens,
		TotalTokens:      usage.TotalTokens,
	}
	switch {
	case usage.PromptTokenDetails != nil:
		cached := usage.PromptTokenDetails.CachedTokens
		result.CachedTokens = &cached
	case usage.CachedTokens != nil:
		cached := *usage.CachedTokens
		result.CachedTokens = &cached
	case usage.CacheReadInputTokens != nil:
		cached := *usage.CacheReadInputTokens
		result.CachedTokens = &cached
	}
	return result
}

// openAIStreamChunk SSE 流式响应片段
type openAIToolCallDelta struct {
	Index    int    `json:"index"`
	ID       string `json:"id,omitempty"`
	Type     string `json:"type,omitempty"`
	Function *struct {
		Name      string `json:"name,omitempty"`
		Arguments string `json:"arguments,omitempty"`
	} `json:"function,omitempty"`
}

type openAIStreamChunk struct {
	Choices []struct {
		Delta struct {
			Content          string                `json:"content"`
			ReasoningContent string                `json:"reasoning_content"`
			ToolCalls        []openAIToolCallDelta `json:"tool_calls,omitempty"`
		} `json:"delta"`
		FinishReason *string `json:"finish_reason"`
	} `json:"choices"`
	Usage *openAIUsage `json:"usage,omitempty"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

// chatMaxTokens resolves the output budget under the "no limit by default"
// policy (see output_token_budget.go). The second result reports that the
// value is a default rather than a user choice. Native DeepSeek endpoints
// need the documented maximum sent explicitly because omitting it means 8K/64K.
func (p *OpenAIProvider) chatMaxTokens(req ai.ChatRequest) (int, bool) {
	if explicit, ok := explicitOutputTokens(req.MaxTokens, p.config.MaxTokens); ok {
		return explicit, false
	}
	if learned, ok := learnedOutputTokenCap(p.baseURL, p.config.Model); ok {
		return learned, false
	}
	if isDeepSeekHost(p.baseURL) {
		return deepSeekMaxOutputTokens, true
	}
	return 0, false
}

func (p *OpenAIProvider) Chat(ctx context.Context, req ai.ChatRequest) (*ai.ChatResponse, error) {
	if err := p.Validate(); err != nil {
		return nil, err
	}

	requestMessages := prepareOpenAIRequestMessagesForRequest(req.Messages, p.config.Model, p.baseURL, req.ImageFallbackPrompt, req.ImageOmittedNotice)
	messages := buildOpenAIMessages(requestMessages, p.config.Model, p.baseURL)

	temperature := req.Temperature
	if temperature <= 0 {
		temperature = p.config.Temperature
	}

	maxTokens, implicitMaxTokens := p.chatMaxTokens(req)
	body := openAIChatRequest{
		Model:             p.config.Model,
		Messages:          messages,
		Temperature:       temperature,
		MaxTokens:         maxTokens,
		implicitMaxTokens: implicitMaxTokens,
		Stream:            false,
		Tools:             req.Tools,
	}
	p.applyThinkingToRequest(&body)

	respBody, err := p.doRequest(ctx, body)
	if err != nil {
		respBody, err = p.retryClientRejectedChatRequest(ctx, req, body, err)
		if err != nil {
			return nil, err
		}
	}
	defer respBody.Close()

	var result openAIChatResponse
	if err := json.NewDecoder(respBody).Decode(&result); err != nil {
		return nil, fmt.Errorf("parse OpenAI response failed: %w", err)
	}
	if result.Error != nil && result.Error.Message != "" {
		return nil, fmt.Errorf("OpenAI API error: %s", result.Error.Message)
	}
	if len(result.Choices) == 0 {
		return nil, fmt.Errorf("OpenAI returned empty response")
	}

	return &ai.ChatResponse{
		Content:          result.Choices[0].Message.Content,
		ReasoningContent: result.Choices[0].Message.ReasoningContent,
		TokensUsed:       normalizeOpenAIUsage(result.Usage),
		ToolCalls:        result.Choices[0].Message.ToolCalls,
	}, nil
}

func (p *OpenAIProvider) ChatStream(ctx context.Context, req ai.ChatRequest, callback func(ai.StreamChunk)) error {
	if err := p.Validate(); err != nil {
		return err
	}

	requestMessages := prepareOpenAIRequestMessagesForRequest(req.Messages, p.config.Model, p.baseURL, req.ImageFallbackPrompt, req.ImageOmittedNotice)
	messages := buildOpenAIMessages(requestMessages, p.config.Model, p.baseURL)

	temperature := req.Temperature
	if temperature <= 0 {
		temperature = p.config.Temperature
	}

	maxTokens, implicitMaxTokens := p.chatMaxTokens(req)
	body := openAIChatRequest{
		Model:             p.config.Model,
		Messages:          messages,
		Temperature:       temperature,
		MaxTokens:         maxTokens,
		implicitMaxTokens: implicitMaxTokens,
		Stream:            true,
		StreamOptions:     &openAIStreamOptions{IncludeUsage: true},
		Tools:             req.Tools,
	}
	p.applyThinkingToRequest(&body)

	respBody, err := p.doRequest(ctx, body)
	if err != nil {
		respBody, err = p.retryClientRejectedChatRequest(ctx, req, body, err)
		if err != nil {
			return err
		}
	}
	defer respBody.Close()

	receivedContent := false
	truncated := false
	var activeToolCalls []ai.ToolCall
	var streamUsage *ai.TokenUsage

	scanner := bufio.NewScanner(respBody)
	// 增大 scanner buffer，防止长行被截断
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			continue
		}
		if !strings.HasPrefix(line, "data: ") {
			// 非 SSE 数据行，可能是错误信息，记录日志
			if strings.Contains(line, "error") || strings.Contains(line, "Error") {
				callback(ai.StreamChunk{Error: fmt.Sprintf("server returned abnormal response: %s", line), Done: true})
				return nil
			}
			continue
		}
		data := strings.TrimPrefix(line, "data: ")
		if data == "[DONE]" {
			if truncated && req.ReportOutputLimit {
				callback(ai.StreamChunk{Usage: streamUsage})
				return &ai.OutputLimitError{Message: "OpenAI response incomplete: finish_reason=length"}
			}
			callback(ai.StreamChunk{Done: true, Usage: streamUsage})
			return nil
		}

		var chunk openAIStreamChunk
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			continue // 跳过格式异常的行
		}
		if chunk.Error != nil && chunk.Error.Message != "" {
			callback(ai.StreamChunk{Error: fmt.Sprintf("API error: %s", chunk.Error.Message), Done: true})
			return nil
		}
		if chunk.Usage != nil {
			usage := normalizeOpenAIUsage(*chunk.Usage)
			streamUsage = &usage
		}
		if len(chunk.Choices) > 0 {
			choice := chunk.Choices[0]

			// Handle ToolCalls delta
			if len(choice.Delta.ToolCalls) > 0 {
				receivedContent = true
				for _, tcDelta := range choice.Delta.ToolCalls {
					// Expand activeToolCalls slice if index is larger
					for len(activeToolCalls) <= tcDelta.Index {
						activeToolCalls = append(activeToolCalls, ai.ToolCall{Type: "function"})
					}
					if tcDelta.ID != "" {
						activeToolCalls[tcDelta.Index].ID = tcDelta.ID
					}
					if tcDelta.Function != nil {
						if tcDelta.Function.Name != "" {
							activeToolCalls[tcDelta.Index].Function.Name += tcDelta.Function.Name
						}
						if tcDelta.Function.Arguments != "" {
							activeToolCalls[tcDelta.Index].Function.Arguments += tcDelta.Function.Arguments
						}
					}
				}
				// 实时推送目前已解析的 ToolCalls 状态
				callback(ai.StreamChunk{ToolCalls: activeToolCalls})
			}

			content := choice.Delta.Content
			if content != "" {
				receivedContent = true
				callback(ai.StreamChunk{Content: content})
			}

			// 支持 DeepSeek/千问等模型的 reasoning_content 字段
			if choice.Delta.ReasoningContent != "" {
				receivedContent = true
				callback(ai.StreamChunk{
					Thinking:         choice.Delta.ReasoningContent,
					ReasoningContent: choice.Delta.ReasoningContent,
				})
			}

			if choice.FinishReason != nil {
				if *choice.FinishReason == "tool_calls" {
					callback(ai.StreamChunk{ToolCalls: activeToolCalls})
				}
				if *choice.FinishReason == "length" {
					truncated = true
				}
			}
		}
	}

	if err := scanner.Err(); err != nil {
		return fmt.Errorf("read OpenAI streaming response failed: %w", err)
	}

	// 如果流正常结束但没有收到任何内容，可能是 API 响应格式不兼容
	if !receivedContent {
		callback(ai.StreamChunk{Error: "no valid response content received; check the API endpoint and model configuration", Done: true})
		return nil
	}

	if truncated && req.ReportOutputLimit {
		callback(ai.StreamChunk{Usage: streamUsage})
		return &ai.OutputLimitError{Message: "OpenAI response incomplete: finish_reason=length"}
	}
	callback(ai.StreamChunk{Done: true, Usage: streamUsage})
	return nil
}

func (p *OpenAIProvider) retryClientRejectedChatRequest(ctx context.Context, req ai.ChatRequest, body openAIChatRequest, err error) (io.ReadCloser, error) {
	if !isHTTP400Error(err) {
		return nil, err
	}
	if body.implicitMaxTokens && body.MaxTokens > 0 && isOutputTokenLimitRejection(err) {
		// 默认填的上限超过了该模型的能力：用上游报错里给出的上限重试；
		// 报错里没有可用数字就不再发送上限，交给上游自己的默认值。
		capValue, _ := outputTokenCapFromRejection(err, body.MaxTokens)
		rememberOutputTokenCap(p.baseURL, p.config.Model, capValue)
		body.MaxTokens = capValue
		body.implicitMaxTokens = false
		fmt.Printf("[OpenAI] 默认输出上限被上游拒绝，改用 %d 重试（0 表示不发送上限）\n", capValue)
		respBody, retryErr := p.doRequest(ctx, body)
		if retryErr == nil {
			return respBody, nil
		}
		if !isHTTP400Error(retryErr) {
			return nil, retryErr
		}
		err = retryErr
	}
	if body.StreamOptions != nil {
		// Usage reporting is optional. Preserve model capabilities by retrying
		// without stream_options before removing tools or images from the request.
		body.StreamOptions = nil
		respBody, retryErr := p.doRequest(ctx, body)
		if retryErr == nil {
			return respBody, nil
		}
		if !isHTTP400Error(retryErr) {
			return nil, retryErr
		}
		err = retryErr
	}

	if len(body.Tools) > 0 {
		fmt.Println("[OpenAI] 模型不支持 Function Calling，自动降级为纯文本模式")
		body.Tools = nil
		respBody, retryErr := p.doRequest(ctx, body)
		if retryErr == nil {
			return respBody, nil
		}
		if !isHTTP400Error(retryErr) {
			return nil, retryErr
		}
		err = retryErr
	}

	if requestMessagesContainImages(req.Messages) {
		fmt.Println("[OpenAI] 模型不支持图片输入，自动移除图片后重试")
		body.Messages = buildOpenAIMessages(stripImagesFromRequestMessagesWithNotice(req.Messages, req.ImageOmittedNotice), p.config.Model, p.baseURL)
		body.Tools = nil
		respBody, retryErr := p.doRequest(ctx, body)
		if retryErr == nil {
			return respBody, nil
		}
		if !isHTTP400Error(retryErr) {
			return nil, retryErr
		}
		err = retryErr
	}

	return nil, err
}

func prepareOpenAIRequestMessages(messages []ai.Message, modelName string, baseURL string) []ai.Message {
	return prepareOpenAIRequestMessagesForRequest(messages, modelName, baseURL, "", "")
}

func prepareOpenAIRequestMessagesWithImageFallback(messages []ai.Message, modelName string, baseURL string, imageFallbackPrompt string) []ai.Message {
	return prepareOpenAIRequestMessagesForRequest(messages, modelName, baseURL, imageFallbackPrompt, "")
}

func prepareOpenAIRequestMessagesForRequest(messages []ai.Message, modelName string, baseURL string, imageFallbackPrompt string, imageOmittedNotice string) []ai.Message {
	if requestMessagesContainImages(messages) && shouldOmitImagesBeforeRequest(modelName, baseURL) {
		fmt.Println("[OpenAI] 当前模型按文本模型处理，发送前移除图片输入")
		return stripImagesFromRequestMessagesWithNotice(messages, imageOmittedNotice)
	}
	return applyImageFallbackPrompt(messages, imageFallbackPrompt)
}

func shouldOmitImagesBeforeRequest(modelName string, baseURL string) bool {
	model := strings.ToLower(strings.TrimSpace(modelName))
	base := strings.ToLower(strings.TrimSpace(baseURL))
	if model == "" {
		return false
	}

	visionMarkers := []string{
		"vision",
		"vl",
		"image",
		"4v",
		"omni",
		"gpt-4o",
		"gpt-4.1",
		"gpt-5",
		"glm-4v",
	}
	for _, marker := range visionMarkers {
		if strings.Contains(model, marker) || strings.Contains(base, marker) {
			return false
		}
	}

	textOnlyMarkers := []string{
		"minimax-m1",
		"minimax-m2",
		"kimi-k2",
		"deepseek",
		"moonshot-v1",
	}
	for _, marker := range textOnlyMarkers {
		if strings.Contains(model, marker) {
			return true
		}
	}
	return false
}

func requestMessagesContainImages(messages []ai.Message) bool {
	for _, message := range messages {
		if len(message.Images) > 0 {
			return true
		}
	}
	return false
}

func stripImagesFromRequestMessages(messages []ai.Message) []ai.Message {
	return stripImagesFromRequestMessagesWithNotice(messages, "")
}

func stripImagesFromRequestMessagesWithNotice(messages []ai.Message, notice string) []ai.Message {
	omittedImageNotice := providerImageOmittedNotice(notice)
	stripped := make([]ai.Message, len(messages))
	for i, message := range messages {
		stripped[i] = message
		if len(message.Images) == 0 {
			continue
		}

		stripped[i].Images = nil
		content := strings.TrimSpace(stripped[i].Content)
		if content == "" {
			stripped[i].Content = omittedImageNotice
			continue
		}
		stripped[i].Content = content + "\n\n" + omittedImageNotice
	}
	return stripped
}

func (p *OpenAIProvider) doRequest(ctx context.Context, body interface{}) (io.ReadCloser, error) {
	jsonBody, logBody, err := MarshalRequestBodyWithExtra(body, p.config.ExtraBody)
	if err != nil {
		return nil, fmt.Errorf("serialize request failed: %w", err)
	}

	url := ResolveOpenAICompatibleEndpoint(p.baseURL, "chat/completions")
	requestLog := logAIUpstreamRequestStart(p.Name(), http.MethodPost, url, logBody)
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(jsonBody))
	if err != nil {
		err = sanitizeAIUpstreamTransportError(err)
		logAIUpstreamRequestFinish(requestLog, 0, err)
		return nil, fmt.Errorf("create HTTP request failed: %w", err)
	}

	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+p.config.APIKey)

	stream := false
	switch request := body.(type) {
	case openAIChatRequest:
		stream = request.Stream
	case *openAIChatRequest:
		stream = request != nil && request.Stream
	}

	// 仅在流式请求时明确声明 SSE，防止代理缓冲
	if stream {
		httpReq.Header.Set("Accept", "text/event-stream")
		httpReq.Header.Set("Cache-Control", "no-cache")
		httpReq.Header.Set("Connection", "keep-alive")
	}

	// 自定义 headers（用于兼容各类 OpenAI 兼容服务）
	for k, v := range p.config.Headers {
		httpReq.Header.Set(k, v)
	}

	resp, err := openAIHTTPClientForRequest(p.client, stream).Do(httpReq)
	if err != nil {
		err = sanitizeAIUpstreamTransportError(err)
		logAIUpstreamRequestFinish(requestLog, 0, err)
		return nil, fmt.Errorf("request to %s failed: %w", sanitizeAIUpstreamURL(url), err)
	}

	if resp.StatusCode != http.StatusOK {
		defer resp.Body.Close()
		errorDetail := ""
		if stream {
			errorDetail = readOpenAIStreamingErrorBody(resp.Body, resp.ContentLength, openAIErrorBodyReadTimeout(p.client))
		} else {
			errorDetail = readProviderErrorBody(resp.Body, resp.ContentLength)
		}
		statusErr := fmt.Errorf("OpenAI API returned error (HTTP %d): %s", resp.StatusCode, errorDetail)
		logAIUpstreamRequestFinish(requestLog, resp.StatusCode, statusErr)
		return nil, statusErr
	}

	logAIUpstreamRequestFinish(requestLog, resp.StatusCode, nil)
	return resp.Body, nil
}

// isHTTP400Error 检查错误是否为 HTTP 4xx 客户端错误（400/422 等），
// 通常表示模型不支持请求中的某些参数（如 tools/functions）。
func isHTTP400Error(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "(HTTP 400)") ||
		strings.Contains(msg, "(HTTP 422)") ||
		strings.Contains(msg, "(HTTP 404)")
}
