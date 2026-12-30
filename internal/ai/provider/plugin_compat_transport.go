package provider

import (
	"context"
	"errors"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai"
)

const (
	pluginCompatStreamTimeout = 5 * time.Minute
	pluginCompatMaxBytes      = 8 << 20
)

func (p *pluginProvider) hasDeclaredModel(modelID string) bool {
	for _, model := range p.declaration.Models {
		if model.ID == modelID {
			return true
		}
	}
	return false
}

// usesHostOpenAICompatTransport routes OpenAI Responses API requests and
// gateway-scanned custom models (outside the static manifest model slice)
// through GoNavi's native OpenAI / Responses client while remaining strictly
// fenced by the pinned plugin's lifecycle, generation, digest, and frozen secrets.
func (p *pluginProvider) usesHostOpenAICompatTransport() bool {
	if p.config.APIFormat == "openai-responses" {
		return true
	}
	return !p.hasDeclaredModel(p.config.Model)
}

func pluginCompatChunkBytes(chunk ai.StreamChunk) int {
	total := len(chunk.Content) + len(chunk.ReasoningContent)
	for _, call := range chunk.ToolCalls {
		total += len(call.ID) + len(call.Type) + len(call.Function.Name) + len(call.Function.Arguments)
	}
	return total
}

func (p *pluginProvider) chatStreamOpenAICompat(
	ctx context.Context,
	req ai.ChatRequest,
	offered map[string]bool,
	reportOutputLimit bool,
	callback func(ai.StreamChunk),
) error {
	baseURL := strings.TrimSpace(p.config.BaseURL)
	if baseURL == "" {
		baseURL = strings.TrimSpace(p.declaration.DefaultBaseURL)
	}
	if baseURL == "" {
		return ErrPluginProviderConfig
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
	if p.config.APIFormat == "openai-responses" {
		transport, err = NewOpenAIResponsesProvider(compatCfg)
	} else {
		transport, err = NewOpenAIProvider(compatCfg)
	}
	if err != nil {
		return ErrPluginProviderConfig
	}
	req.ReportOutputLimit = reportOutputLimit
	streamCtx, cancel := context.WithTimeout(ctx, pluginCompatStreamTimeout)
	defer cancel()
	var liveErr error
	var chunkErr error
	var totalBytes int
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
			chunkErr = ErrPluginProviderOperation
			cancel()
			return
		}
		totalBytes += pluginCompatChunkBytes(chunk)
		if totalBytes > pluginCompatMaxBytes {
			chunkErr = ErrPluginProviderResponse
			cancel()
			return
		}
		if len(chunk.ToolCalls) > 0 {
			if !p.declaration.SupportsTools || validatePluginToolCalls(chunk.ToolCalls, offered) != nil {
				chunkErr = ErrPluginProviderResponse
				cancel()
				return
			}
		}
		callback(chunk)
		if checkErr := p.live(streamCtx); checkErr != nil {
			liveErr = checkErr
			cancel()
		}
	})
	if liveErr != nil {
		return pluginCallError(ctx, liveErr)
	}
	if chunkErr != nil {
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
		return pluginCallError(ctx, err)
	}
	return nil
}
