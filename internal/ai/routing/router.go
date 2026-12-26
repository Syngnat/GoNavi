// Package routing implements intent-aware tiered model routing (Fast/Local Tier
// vs Reasoning/Flagship Tier) while strictly honoring connection-level AI
// privacy fences (such as local_only loopback requirements).
package routing

import (
	"strings"
	"unicode/utf8"

	"GoNavi-Wails/internal/ai"
)

// ModelTier identifies the target inference tier for an AI request.
type ModelTier string

const (
	// TierDefault keeps the user's currently active provider/model unchanged.
	TierDefault ModelTier = "default"
	// TierFast routes lightweight completion, NL filter, and short lookup tasks to a low-latency or local model.
	TierFast ModelTier = "fast"
	// TierReasoning routes multi-table SQL optimization, architecture review, incident triage, and batch scripting to a flagship reasoning model.
	TierReasoning ModelTier = "reasoning"
)

// ModelRoutingSettings persists user preferences for tiered model dispatch.
type ModelRoutingSettings struct {
	Enabled             bool   `json:"enabled"`
	AutoRouteOneShot    bool   `json:"autoRouteOneShot"`
	AutoRouteChat       bool   `json:"autoRouteChat"`
	FastProviderID      string `json:"fastProviderId,omitempty"`
	FastModel           string `json:"fastModel,omitempty"`
	ReasoningProviderID string `json:"reasoningProviderId,omitempty"`
	ReasoningModel      string `json:"reasoningModel,omitempty"`
}

// RouteDecision describes the resolved provider/model and why it was chosen.
type RouteDecision struct {
	Tier       ModelTier `json:"tier"`
	ProviderID string    `json:"providerId"`
	Model      string    `json:"model,omitempty"`
	Applied    bool      `json:"applied"`
	Reason     string    `json:"reason"`
}

var reasoningKeywords = []string{
	"explain", "optimize", "performance", "slow", "deadlock", "lock", "blocker",
	"architecture", "migrate", "migration", "diff", "refactor", "script", "reconcile",
	"join", "subquery", "window function", "partition", "sharding", "index",
	"优化", "慢查询", "执行计划", "死锁", "锁等待", "阻塞", "架构", "迁移", "对账",
	"脚本", "分批", "根因", "排查", "索引设计", "多表", "复杂", "对比", "重构",
}

// NormalizeSettings cleans whitespace and ensures consistent boolean flags.
func NormalizeSettings(in ModelRoutingSettings) ModelRoutingSettings {
	return ModelRoutingSettings{
		Enabled:             in.Enabled,
		AutoRouteOneShot:    in.AutoRouteOneShot,
		AutoRouteChat:       in.AutoRouteChat,
		FastProviderID:      strings.TrimSpace(in.FastProviderID),
		FastModel:           strings.TrimSpace(in.FastModel),
		ReasoningProviderID: strings.TrimSpace(in.ReasoningProviderID),
		ReasoningModel:      strings.TrimSpace(in.ReasoningModel),
	}
}

// ClassifyPromptTier determines whether a task belongs on the Fast tier or Reasoning tier.
func ClassifyPromptTier(isOneShot bool, prompt string) ModelTier {
	trimmed := extractRoutingIntentText(prompt)
	if isOneShot {
		// Ambient inline completions, NL filters, and chart recommendations are latency-critical.
		if utf8.RuneCountInString(trimmed) <= 1800 && !hasMultipleReasoningSignals(trimmed, 3) {
			return TierFast
		}
		return TierReasoning
	}
	if trimmed == "" {
		return TierDefault
	}
	runeCount := utf8.RuneCountInString(trimmed)
	if hasMultipleReasoningSignals(trimmed, 1) || runeCount > 260 || strings.Count(strings.ToUpper(trimmed), "JOIN ") >= 2 {
		return TierReasoning
	}
	if runeCount <= 120 {
		return TierFast
	}
	return TierDefault
}

func hasMultipleReasoningSignals(text string, threshold int) bool {
	lower := strings.ToLower(text)
	hits := 0
	for _, kw := range reasoningKeywords {
		if strings.Contains(lower, kw) {
			hits++
			if hits >= threshold {
				return true
			}
		}
	}
	return false
}

func extractRoutingIntentText(raw string) string {
	trimmed := strings.TrimSpace(raw)
	const openTag = "<user_request>"
	const closeTag = "</user_request>"
	lower := strings.ToLower(trimmed)
	if start := strings.LastIndex(lower, openTag); start >= 0 {
		inner := trimmed[start+len(openTag):]
		if end := strings.Index(strings.ToLower(inner), closeTag); end >= 0 {
			if candidate := strings.TrimSpace(inner[:end]); candidate != "" {
				return candidate
			}
		}
	}
	return trimmed
}

// SelectProvider resolves the target provider and model override from configured
// providers while enforcing requireLocalLoopback for local_only fenced connections.
func SelectProvider(
	settings ModelRoutingSettings,
	providers []ai.ProviderConfig,
	fallback ai.ProviderConfig,
	isOneShot bool,
	prompt string,
	requireLocalLoopback bool,
) (ai.ProviderConfig, RouteDecision) {
	norm := NormalizeSettings(settings)
	if !norm.Enabled {
		return fallback, RouteDecision{Tier: TierDefault, ProviderID: fallback.ID, Model: fallback.Model, Reason: "routing_disabled"}
	}
	if isOneShot && !norm.AutoRouteOneShot {
		return fallback, RouteDecision{Tier: TierDefault, ProviderID: fallback.ID, Model: fallback.Model, Reason: "oneshot_routing_disabled"}
	}
	if !isOneShot && !norm.AutoRouteChat {
		return fallback, RouteDecision{Tier: TierDefault, ProviderID: fallback.ID, Model: fallback.Model, Reason: "chat_routing_disabled"}
	}

	tier := ClassifyPromptTier(isOneShot, prompt)
	var targetID, targetModel string
	switch tier {
	case TierFast:
		targetID = norm.FastProviderID
		targetModel = norm.FastModel
	case TierReasoning:
		targetID = norm.ReasoningProviderID
		targetModel = norm.ReasoningModel
	default:
		return fallback, RouteDecision{Tier: TierDefault, ProviderID: fallback.ID, Model: fallback.Model, Reason: "balanced_default"}
	}

	if targetID == "" {
		return fallback, RouteDecision{Tier: tier, ProviderID: fallback.ID, Model: fallback.Model, Reason: "tier_provider_unconfigured"}
	}
	candidate, found := findProviderByID(providers, targetID)
	if !found {
		return fallback, RouteDecision{Tier: tier, ProviderID: fallback.ID, Model: fallback.Model, Reason: "tier_provider_not_found"}
	}
	if requireLocalLoopback && !ai.IsLocalLoopbackProvider(candidate) {
		return fallback, RouteDecision{
			Tier:       tier,
			ProviderID: fallback.ID,
			Model:      fallback.Model,
			Reason:     "blocked_by_local_only_privacy_fence",
		}
	}
	if targetModel != "" {
		candidate.Model = targetModel
	}
	return candidate, RouteDecision{
		Tier:       tier,
		ProviderID: candidate.ID,
		Model:      candidate.Model,
		Applied:    true,
		Reason:     "routed_" + string(tier),
	}
}

func findProviderByID(providers []ai.ProviderConfig, id string) (ai.ProviderConfig, bool) {
	for _, p := range providers {
		if strings.EqualFold(strings.TrimSpace(p.ID), strings.TrimSpace(id)) {
			return p, true
		}
	}
	return ai.ProviderConfig{}, false
}
