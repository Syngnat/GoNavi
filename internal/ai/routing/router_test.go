package routing

import (
	"testing"

	"GoNavi-Wails/internal/ai"
)

func TestTieredModelRouterClassifiesAndRespectsLocalOnlyFence(t *testing.T) {
	providers := []ai.ProviderConfig{
		{ID: "local-ollama", Type: "ollama", BaseURL: "http://127.0.0.1:11434/v1", Model: "qwen2.5-coder:7b"},
		{ID: "cloud-flagship", Type: "openai", BaseURL: "https://api.openai.com/v1", Model: "gpt-5"},
	}
	settings := ModelRoutingSettings{
		Enabled:             true,
		AutoRouteOneShot:    true,
		AutoRouteChat:       true,
		FastProviderID:      "local-ollama",
		FastModel:           "qwen2.5-coder:7b",
		ReasoningProviderID: "cloud-flagship",
		ReasoningModel:      "gpt-5-pro",
	}

	// 1. Short one-shot NL filter routes to Fast tier.
	chosenFast, decFast := SelectProvider(settings, providers, providers[1], true, "status = paid in last 7 days", false)
	if !decFast.Applied || decFast.Tier != TierFast || chosenFast.ID != "local-ollama" {
		t.Fatalf("expected Fast tier local-ollama, got (%+v, %+v)", chosenFast, decFast)
	}

	// 2. Complex SQL optimization / deadlock triage routes to Reasoning tier on non-restricted connection.
	chosenReason, decReason := SelectProvider(settings, providers, providers[0], false, "请排查这条多表 JOIN 慢查询的执行计划与死锁阻塞根因并给出索引设计优化方案", false)
	if !decReason.Applied || decReason.Tier != TierReasoning || chosenReason.ID != "cloud-flagship" || chosenReason.Model != "gpt-5-pro" {
		t.Fatalf("expected Reasoning tier cloud-flagship/gpt-5-pro, got (%+v, %+v)", chosenReason, decReason)
	}

	// 3. On a local_only fenced connection, Reasoning tier MUST NOT route to a cloud provider!
	chosenFenced, decFenced := SelectProvider(settings, providers, providers[0], false, "请排查慢查询死锁根因并优化索引", true)
	if decFenced.Applied || chosenFenced.ID != "local-ollama" || decFenced.Reason != "blocked_by_local_only_privacy_fence" {
		t.Fatalf("expected local_only fence to block cloud routing fallback to local-ollama, got (%+v, %+v)", chosenFenced, decFenced)
	}

	// 4. One-shot XML wrapper with <system_instruction> containing "index"/"join"/"explain" must classify only <user_request>.
	wrappedOneShot := "<system_instruction>Use index, join, explain, migration, architecture best practices.</system_instruction>\n<user_request>status = 1</user_request>"
	if tier := ClassifyPromptTier(true, wrappedOneShot); tier != TierFast {
		t.Fatalf("expected <user_request> extraction to keep short one-shot on TierFast, got %s", tier)
	}
}
