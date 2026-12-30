package aiservice

import (
	"context"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/provider"
)

const providerModelProbeTimeout = 25 * time.Second

// AITestProviderModel 对指定模型发送最小真实探测请求（带完整 Headers 与 ExtraBody），
// 只有上游目标模型真实返回成功时才标记 checkKind="model-response" 与 modelVerified=true。
func (s *Service) AITestProviderModel(config ai.ProviderConfig) map[string]interface{} {
	if isPluginProviderConfig(config) {
		return s.testPluginProvider(config)
	}
	if isBuiltinAIProviderConfig(config) {
		return s.testBuiltinAIProvider()
	}
	resolved, err := s.resolveTestProviderConfig(config)
	if err != nil {
		return s.providerTestResult("none", err)
	}
	if isLocalCLIAuthProvider(resolved) || strings.TrimSpace(resolved.Model) == "" {
		checkKind, healthErr := s.checkLegacyProviderHealth(resolved)
		return s.providerTestResult(checkKind, healthErr)
	}
	switch normalizedProviderType(resolved) {
	case "openai", "anthropic", "gemini", "cursor-agent":
		probeProvider, provErr := provider.NewProvider(resolved)
		if provErr != nil {
			return s.providerTestResult("none", provErr)
		}
		ctx, cancel := context.WithTimeout(s.agentLifecycleContext(), providerModelProbeTimeout)
		defer cancel()
		// MaxTokens=16 satisfies OpenAI Responses API minimum max_output_tokens while staying minimal.
		_, chatErr := probeProvider.Chat(ctx, ai.ChatRequest{
			Messages: []ai.Message{
				{Role: "user", Content: "ping"},
			},
			MaxTokens:   16,
			Temperature: 0,
		})
		if chatErr != nil {
			return s.providerTestResult("none", chatErr)
		}
		return s.providerTestResult("model-response", nil)
	default:
		checkKind, healthErr := s.checkLegacyProviderHealth(resolved)
		return s.providerTestResult(checkKind, healthErr)
	}
}
