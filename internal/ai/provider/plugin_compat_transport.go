package provider

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai"
)

const (
	pluginCompatStreamTimeout = 5 * time.Minute
	pluginCompatMaxBytes      = 8 << 20
	pluginCompatMaxErrorRunes = 400
)

var (
	pluginCompatHTTPStatusRe   = regexp.MustCompile(`(?i)\bHTTP\s+([45]\d{2})\b`)
	pluginCompatBearerSecretRe = regexp.MustCompile(`(?i)\bBearer\s+\S+`)
	pluginCompatAPIKeySecretRe = regexp.MustCompile(`\bsk-[A-Za-z0-9._-]{8,}\b`)
)

type pluginCompatOperationError struct {
	message string
}

func (e *pluginCompatOperationError) Error() string {
	if e == nil || strings.TrimSpace(e.message) == "" {
		return ErrPluginProviderOperation.Error()
	}
	return e.message
}

func (e *pluginCompatOperationError) Unwrap() error {
	return ErrPluginProviderOperation
}

// NoAutoReplay keeps dispatched plugin compat failures strictly non-retryable
// in runharness even when the upstream message mentions rate limits or 5xx codes.
func (e *pluginCompatOperationError) NoAutoReplay() bool {
	return true
}

func isPluginCompatSecretHeader(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	if lower == "" {
		return false
	}
	return lower == "authorization" ||
		strings.Contains(lower, "key") ||
		strings.Contains(lower, "token") ||
		strings.Contains(lower, "secret") ||
		strings.Contains(lower, "cookie") ||
		strings.Contains(lower, "credential") ||
		strings.Contains(lower, "password") ||
		strings.Contains(lower, "auth")
}

func stripPluginCompatAuthScheme(value string) string {
	for _, prefix := range []string{"Bearer ", "Basic ", "Token "} {
		if len(value) > len(prefix) && strings.EqualFold(value[:len(prefix)], prefix) {
			return strings.TrimSpace(value[len(prefix):])
		}
	}
	return ""
}

func (p *pluginProvider) compatSecrets() []string {
	if p == nil {
		return nil
	}
	capacity := 2 + len(p.config.Headers)*2
	secrets := make([]string, 0, capacity)
	seen := make(map[string]struct{}, capacity)
	add := func(secret string) {
		if secret == "" {
			return
		}
		if _, ok := seen[secret]; ok {
			return
		}
		seen[secret] = struct{}{}
		secrets = append(secrets, secret)
	}
	if key := strings.TrimSpace(p.config.APIKey); key != "" {
		add(key)
		if escaped := url.QueryEscape(key); escaped != key {
			add(escaped)
		}
	}
	for name, value := range p.config.Headers {
		if !isPluginCompatSecretHeader(name) {
			continue
		}
		trimmed := strings.TrimSpace(value)
		if len(trimmed) < 4 {
			continue
		}
		add(trimmed)
		if bare := stripPluginCompatAuthScheme(trimmed); len(bare) >= 4 {
			add(bare)
		}
	}
	return secrets
}

func extractPluginCompatUpstreamMessage(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	status := ""
	if match := pluginCompatHTTPStatusRe.FindStringSubmatch(trimmed); len(match) == 2 {
		status = "HTTP " + match[1]
	}
	if start := strings.IndexByte(trimmed, '{'); start >= 0 {
		if end := strings.LastIndexByte(trimmed, '}'); end > start {
			var payload struct {
				Error struct {
					Message string `json:"message"`
				} `json:"error"`
				Message string `json:"message"`
			}
			if json.Unmarshal([]byte(trimmed[start:end+1]), &payload) == nil {
				detail := strings.TrimSpace(payload.Error.Message)
				if detail == "" {
					detail = strings.TrimSpace(payload.Message)
				}
				if detail != "" {
					if status != "" && !strings.HasPrefix(strings.ToUpper(detail), "HTTP ") {
						return status + ": " + detail
					}
					return detail
				}
			}
		}
	}
	return trimmed
}

func sanitizePluginCompatError(err error, secrets ...string) error {
	if err == nil {
		return nil
	}
	message := extractPluginCompatUpstreamMessage(err.Error())
	if len(secrets) > 0 {
		ordered := make([]string, 0, len(secrets))
		for _, secret := range secrets {
			if trimmed := strings.TrimSpace(secret); trimmed != "" {
				ordered = append(ordered, trimmed)
			}
		}
		sort.Slice(ordered, func(i, j int) bool { return len(ordered[i]) > len(ordered[j]) })
		for _, secret := range ordered {
			message = strings.ReplaceAll(message, secret, "[REDACTED]")
		}
	}
	message = pluginCompatBearerSecretRe.ReplaceAllString(message, "Bearer [REDACTED]")
	message = pluginCompatAPIKeySecretRe.ReplaceAllString(message, "sk-[REDACTED]")
	message = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, message)
	message = strings.Join(strings.Fields(message), " ")
	if message == "" {
		return ErrPluginProviderOperation
	}
	runes := []rune(message)
	if len(runes) > pluginCompatMaxErrorRunes {
		message = string(runes[:pluginCompatMaxErrorRunes]) + "..."
	}
	return &pluginCompatOperationError{message: message}
}

func (p *pluginProvider) hasDeclaredModel(modelID string) bool {
	for _, model := range p.declaration.Models {
		if model.ID == modelID {
			return true
		}
	}
	return false
}

func isHostCompatOnlyPluginAPIFormat(format string) bool {
	switch format {
	case "openai-responses", "anthropic", "gemini":
		return true
	default:
		return false
	}
}

func normalizePluginGeminiBaseURL(raw string) string {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	lower := strings.ToLower(trimmed)
	switch {
	case strings.HasSuffix(lower, "/v1beta"):
		return strings.TrimRight(trimmed[:len(trimmed)-len("/v1beta")], "/")
	case strings.HasSuffix(lower, "/v1"):
		return strings.TrimRight(trimmed[:len(trimmed)-len("/v1")], "/")
	default:
		return trimmed
	}
}

// usesHostOpenAICompatTransport routes OpenAI Responses, Anthropic Messages,
// Gemini native API requests, and gateway-scanned custom models (outside the
// static manifest model slice) through GoNavi's native HTTP clients while
// remaining strictly fenced by the pinned plugin's lifecycle, generation,
// digest, and frozen secrets.
func (p *pluginProvider) usesHostOpenAICompatTransport() bool {
	if isHostCompatOnlyPluginAPIFormat(p.config.APIFormat) {
		return true
	}
	return !p.hasDeclaredModel(p.config.Model)
}

func pluginCompatTextChunkBytes(chunk ai.StreamChunk) int {
	reasoningLen := len(chunk.ReasoningContent)
	if len(chunk.Thinking) > reasoningLen {
		reasoningLen = len(chunk.Thinking)
	}
	return len(chunk.Content) + reasoningLen
}

func pluginCompatToolCallsBytes(calls []ai.ToolCall) int {
	total := 0
	for _, call := range calls {
		total += len(call.ID) + len(call.Type) + len(call.Function.Name) + len(call.Function.Arguments)
	}
	return total
}

func mergePluginCompatToolCalls(apiFormat string, current []ai.ToolCall, incoming []ai.ToolCall) []ai.ToolCall {
	if len(incoming) == 0 {
		return current
	}
	if apiFormat == "anthropic" {
		merged := append([]ai.ToolCall(nil), current...)
		for _, call := range incoming {
			replaced := false
			if call.ID != "" {
				for i := range merged {
					if merged[i].ID == call.ID {
						merged[i] = call
						replaced = true
						break
					}
				}
			}
			if !replaced {
				merged = append(merged, call)
			}
		}
		return merged
	}
	// OpenAI Chat Completions and OpenAI Responses stream cumulative tool call
	// snapshots on every delta; clone because OpenAIProvider reuses its slice.
	cloned := make([]ai.ToolCall, len(incoming))
	copy(cloned, incoming)
	return cloned
}

func finalizePluginCompatToolCalls(calls []ai.ToolCall, offered map[string]bool) ([]ai.ToolCall, error) {
	if len(calls) == 0 {
		return nil, nil
	}
	finalCalls := make([]ai.ToolCall, len(calls))
	copy(finalCalls, calls)
	for i := range finalCalls {
		if finalCalls[i].Type == "" {
			finalCalls[i].Type = "function"
		}
		if strings.TrimSpace(finalCalls[i].Function.Arguments) == "" {
			finalCalls[i].Function.Arguments = "{}"
		}
	}
	if err := validatePluginToolCalls(finalCalls, offered); err != nil {
		return nil, err
	}
	return finalCalls, nil
}

func (p *pluginProvider) newHostCompatTransport() (Provider, error) {
	baseURL := strings.TrimSpace(p.config.BaseURL)
	if baseURL == "" {
		baseURL = strings.TrimSpace(p.declaration.DefaultBaseURL)
	}
	if baseURL == "" {
		return nil, ErrPluginProviderConfig
	}
	headers := make(map[string]string, len(p.config.Headers))
	for k, v := range p.config.Headers {
		headers[k] = v
	}
	images := p.declaration.SupportsImages
	compatCfg := ai.ProviderConfig{
		ID:             p.config.ID,
		Type:           "openai",
		Name:           p.config.Name,
		APIFormat:      p.config.APIFormat,
		AuthMode:       "api-key",
		APIKey:         p.config.APIKey,
		BaseURL:        baseURL,
		Model:          p.config.Model,
		Headers:        headers,
		MaxTokens:      p.config.MaxTokens,
		ContextWindow:  p.config.ContextWindow,
		SupportsImages: &images,
		Temperature:    p.config.Temperature,
	}
	var (
		transport Provider
		err       error
	)
	switch p.config.APIFormat {
	case "openai-responses":
		transport, err = NewOpenAIResponsesProvider(compatCfg)
	case "anthropic":
		compatCfg.Type = "anthropic"
		transport, err = NewAnthropicProvider(compatCfg)
	case "gemini":
		compatCfg.Type = "gemini"
		compatCfg.BaseURL = normalizePluginGeminiBaseURL(baseURL)
		transport, err = NewGeminiProvider(compatCfg)
	default:
		transport, err = NewOpenAIProvider(compatCfg)
	}
	if err != nil {
		return nil, ErrPluginProviderConfig
	}
	return transport, nil
}

func (p *pluginProvider) chatStreamOpenAICompat(
	ctx context.Context,
	req ai.ChatRequest,
	offered map[string]bool,
	reportOutputLimit bool,
	callback func(ai.StreamChunk),
) error {
	transport, err := p.newHostCompatTransport()
	if err != nil {
		return err
	}
	req.ReportOutputLimit = reportOutputLimit
	streamCtx, cancel := context.WithTimeout(ctx, pluginCompatStreamTimeout)
	defer cancel()
	var (
		liveErr          error
		chunkErr         error
		streamTextBytes  int
		pendingToolCalls []ai.ToolCall
		toolCallsFlushed bool
	)
	err = transport.ChatStream(streamCtx, req, func(chunk ai.StreamChunk) {
		if liveErr != nil || chunkErr != nil {
			return
		}
		if checkErr := p.live(streamCtx); checkErr != nil {
			liveErr = checkErr
			cancel()
			return
		}
		if strings.TrimSpace(chunk.Error) != "" {
			chunkErr = sanitizePluginCompatError(errors.New(chunk.Error), p.compatSecrets()...)
			cancel()
			return
		}
		if len(chunk.ToolCalls) > 0 {
			if !p.declaration.SupportsTools {
				chunkErr = ErrPluginProviderResponse
				cancel()
				return
			}
			pendingToolCalls = mergePluginCompatToolCalls(p.config.APIFormat, pendingToolCalls, chunk.ToolCalls)
			toolBytes := pluginCompatToolCallsBytes(pendingToolCalls)
			if len(pendingToolCalls) > 64 || toolBytes > 48<<10 || streamTextBytes+toolBytes > pluginCompatMaxBytes {
				chunkErr = ErrPluginProviderResponse
				cancel()
				return
			}
		}
		streamTextBytes += pluginCompatTextChunkBytes(chunk)
		if streamTextBytes+pluginCompatToolCallsBytes(pendingToolCalls) > pluginCompatMaxBytes {
			chunkErr = ErrPluginProviderResponse
			cancel()
			return
		}
		outChunk := chunk
		outChunk.ToolCalls = nil
		if outChunk.Done {
			if len(pendingToolCalls) > 0 {
				finalCalls, valErr := finalizePluginCompatToolCalls(pendingToolCalls, offered)
				if valErr != nil {
					chunkErr = ErrPluginProviderResponse
					cancel()
					return
				}
				outChunk.ToolCalls = finalCalls
				toolCallsFlushed = true
			}
			callback(outChunk)
		} else if outChunk.Content != "" || outChunk.ReasoningContent != "" || outChunk.Thinking != "" || outChunk.Usage != nil {
			callback(outChunk)
		}
		if checkErr := p.live(streamCtx); checkErr != nil {
			liveErr = checkErr
			cancel()
		}
	})
	if liveErr != nil {
		return pluginCallError(ctx, liveErr)
	}
	if chunkErr != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		var compatErr *pluginCompatOperationError
		if errors.As(chunkErr, &compatErr) {
			return compatErr
		}
		return pluginCallError(ctx, chunkErr)
	}
	if checkErr := p.live(ctx); checkErr != nil {
		return pluginCallError(ctx, checkErr)
	}
	if err != nil {
		var limit *ai.OutputLimitError
		if errors.As(err, &limit) {
			return &ai.OutputLimitError{}
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return sanitizePluginCompatError(err, p.compatSecrets()...)
	}
	if len(pendingToolCalls) > 0 && !toolCallsFlushed {
		finalCalls, valErr := finalizePluginCompatToolCalls(pendingToolCalls, offered)
		if valErr != nil {
			return ErrPluginProviderResponse
		}
		callback(ai.StreamChunk{ToolCalls: finalCalls})
	}
	return nil
}
