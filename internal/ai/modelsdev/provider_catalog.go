package modelsdev

import (
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strings"
)

const (
	maxProviderModels    = 40
	flagshipPerLabLimit  = 3
	recommendedMarkLimit = 3
)

// ProviderModel 表示 models.dev 某家供应商下经过清洗与智能排序的一条可用对话模型。
type ProviderModel struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Family        string `json:"family,omitempty"`
	ProviderID    string `json:"providerId,omitempty"`
	ContextWindow int    `json:"contextWindow"`
	ReleaseDate   string `json:"releaseDate,omitempty"`
	ToolCall      bool   `json:"toolCall,omitempty"`
	Reasoning     bool   `json:"reasoning,omitempty"`
	Vision        bool   `json:"vision,omitempty"`
	Multimodal    bool   `json:"multimodal,omitempty"`
	Recommended   bool   `json:"recommended,omitempty"`
}

// ProviderPresetResult 是按供应商预设/接口地址查到的实时推荐模型包。
type ProviderPresetResult struct {
	ProviderID   string          `json:"providerId"`
	ProviderName string          `json:"providerName"`
	Source       string          `json:"source"`
	DefaultModel string          `json:"defaultModel"`
	Models       []ProviderModel `json:"models"`
}

type rankedWireModel struct {
	model  ProviderModel
	status string
}

type providerRecord struct {
	id     string
	name   string
	api    string
	models []ProviderModel
}

var (
	datedSuffixPattern  = regexp.MustCompile(`-(20\d{6}|20\d{2}-\d{2}-\d{2}|\d{6})$`)
	nonChatIDSubstrings = []string{
		"embedding", "moderation", "whisper", "transcribe", "tts",
		"dall-e", "sora", "imagen", "veo", "realtime",
		"audio-preview", "search-preview", "computer-use-preview",
		"imagine-video", "imagine-image", "video-", "image-generation",
	}
	nicheVariantSuffixes = []string{
		"-healthcare", "-legal", "-character", "-finance", "-medical",
	}
	flagshipLabProviders = []string{
		"openai", "anthropic", "deepseek", "google",
		"zhipuai", "moonshotai-cn", "alibaba-cn", "minimax", "xai",
	}
)

func buildProviderModel(providerKey, mapKey string, wire wireModel) (rankedWireModel, bool) {
	status := strings.ToLower(strings.TrimSpace(wire.Status))
	if status == "deprecated" {
		return rankedWireModel{}, false
	}
	modelID := strings.TrimSpace(wire.ID)
	if modelID == "" {
		modelID = strings.TrimSpace(mapKey)
	}
	if modelID == "" || !isChatModelCandidate(modelID, wire) {
		return rankedWireModel{}, false
	}
	name := strings.TrimSpace(wire.Name)
	if name == "" {
		name = modelID
	}
	return rankedWireModel{
		status: status,
		model: ProviderModel{
			ID:            modelID,
			Name:          name,
			Family:        strings.TrimSpace(wire.Family),
			ProviderID:    normalizeModelID(providerKey),
			ContextWindow: max(wire.Limit.Context, 0),
			ReleaseDate:   strings.TrimSpace(wire.ReleaseDate),
			ToolCall:      wire.ToolCall,
			Reasoning:     wire.Reasoning,
			Vision:        slices.Contains(wire.Modalities.Input, "image"),
			Multimodal:    hasMultimodalInput(wire.Modalities.Input),
		},
	}, true
}

func hasMultimodalInput(inputs []string) bool {
	for _, modality := range inputs {
		switch strings.ToLower(strings.TrimSpace(modality)) {
		case "", "text":
			continue
		default:
			return true
		}
	}
	return false
}

func isChatModelCandidate(modelID string, wire wireModel) bool {
	if len(wire.Modalities.Output) > 0 && !slices.Contains(wire.Modalities.Output, "text") {
		return false
	}
	lower := strings.ToLower(modelID)
	for _, token := range nonChatIDSubstrings {
		if strings.Contains(lower, token) {
			return false
		}
	}
	return true
}

func buildProviderRecord(providerID, name, api string, candidates []rankedWireModel) providerRecord {
	nativePrefixes := nativePrefixesForProvider(providerID)
	ranked := rankCandidates(candidates, nativePrefixes)
	return providerRecord{
		id:     providerID,
		name:   strings.TrimSpace(name),
		api:    strings.TrimSpace(api),
		models: ranked,
	}
}

func nativePrefixesForProvider(providerID string) []string {
	switch providerID {
	case "alibaba", "alibaba-cn", "alibaba-coding-plan", "alibaba-coding-plan-cn":
		return []string{"qwen"}
	case "zhipuai", "zai", "zhipuai-coding-plan", "zai-coding-plan":
		return []string{"glm"}
	case "moonshotai", "moonshotai-cn":
		return []string{"kimi", "moonshot"}
	case "minimax", "minimax-cn":
		return []string{"minimax"}
	case "volcengine", "volcengine-coding-plan":
		return []string{"doubao", "deepseek", "kimi", "glm"}
	default:
		return nil
	}
}

func rankCandidates(candidates []rankedWireModel, nativePrefixes []string) []ProviderModel {
	if len(candidates) == 0 {
		return nil
	}
	ordered := append([]rankedWireModel(nil), candidates...)
	sort.SliceStable(ordered, func(i, j int) bool {
		a, b := ordered[i], ordered[j]
		tierA, tierB := modelQualityTier(a), modelQualityTier(b)
		if tierA != tierB {
			return tierA < tierB
		}
		if a.model.ToolCall != b.model.ToolCall {
			return a.model.ToolCall
		}
		if len(nativePrefixes) > 0 {
			natA, natB := matchesNativePrefix(a.model.ID, nativePrefixes), matchesNativePrefix(b.model.ID, nativePrefixes)
			if natA != natB {
				return natA
			}
		}
		if a.model.ReleaseDate != b.model.ReleaseDate {
			return a.model.ReleaseDate > b.model.ReleaseDate
		}
		if a.model.ContextWindow != b.model.ContextWindow {
			return a.model.ContextWindow > b.model.ContextWindow
		}
		if len(a.model.ID) != len(b.model.ID) {
			return len(a.model.ID) < len(b.model.ID)
		}
		return a.model.ID < b.model.ID
	})

	result := make([]ProviderModel, 0, min(len(ordered), maxProviderModels))
	seen := make(map[string]struct{}, len(ordered))
	recommendedCount := 0
	for _, item := range ordered {
		key := normalizeModelID(item.model.ID)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		model := item.model
		if recommendedCount < recommendedMarkLimit && modelQualityTier(item) == 0 {
			model.Recommended = true
			recommendedCount++
		}
		result = append(result, model)
		if len(result) >= maxProviderModels {
			break
		}
	}
	return result
}

func modelQualityTier(item rankedWireModel) int {
	lower := strings.ToLower(item.model.ID)
	for _, suffix := range nicheVariantSuffixes {
		if strings.HasSuffix(lower, suffix) {
			return 3
		}
	}
	if strings.Contains(lower, "/") {
		return 2
	}
	if item.status == "beta" || item.status == "alpha" {
		return 1
	}
	if datedSuffixPattern.MatchString(lower) {
		return 1
	}
	return 0
}

func matchesNativePrefix(modelID string, prefixes []string) bool {
	lower := strings.ToLower(modelID)
	if strings.Contains(lower, "/") {
		return false
	}
	for _, prefix := range prefixes {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	return false
}

// ProviderModels 按 GoNavi 供应商预设、接入模式与接口地址从 models.dev 返回实时模型列表。
func (c *Catalog) ProviderModels(presetKey, connectionMode, baseURL string) ProviderPresetResult {
	empty := ProviderPresetResult{Source: "none", Models: []ProviderModel{}}
	if c == nil || len(c.providers) == 0 {
		return empty
	}
	preset := normalizeModelID(presetKey)
	mode := normalizeModelID(connectionMode)
	rawURL := strings.TrimSpace(baseURL)

	// 1. 精确映射内置供应商与模式
	for _, providerID := range providerKeysForPreset(preset, mode, rawURL) {
		if rec, ok := c.providers[providerID]; ok && len(rec.models) > 0 {
			return resultFromRecord(rec, "models-dev-provider")
		}
	}

	// 2. 按接口 URL 主机名在 models.dev 全量供应商中自动识别（支持 300+ 第三方兼容网关）
	if rec, ok := c.matchProviderByURL(rawURL); ok && len(rec.models) > 0 {
		return resultFromRecord(rec, "models-dev-host")
	}

	// 3. 自定义 / 多模型聚合中转站（如 A6API / 华龙算力 / One API）：自动聚合主流实验室最新旗舰
	if preset == "custom" || preset == "" {
		flagships := c.curatedFlagshipModels()
		if len(flagships) > 0 {
			return ProviderPresetResult{
				ProviderID:   "flagship",
				ProviderName: "models.dev",
				Source:       "models-dev-flagship",
				DefaultModel: flagships[0].ID,
				Models:       flagships,
			}
		}
	}

	return empty
}

func resultFromRecord(rec providerRecord, source string) ProviderPresetResult {
	copied := append([]ProviderModel(nil), rec.models...)
	defaultModel := ""
	if len(copied) > 0 {
		defaultModel = copied[0].ID
	}
	name := rec.name
	if name == "" {
		name = rec.id
	}
	return ProviderPresetResult{
		ProviderID:   rec.id,
		ProviderName: name,
		Source:       source,
		DefaultModel: defaultModel,
		Models:       copied,
	}
}

func providerKeysForPreset(preset, mode, baseURL string) []string {
	lowerURL := strings.ToLower(baseURL)
	switch preset {
	case "openai":
		return []string{"openai"}
	case "anthropic":
		if mode == "subscription" {
			return nil
		}
		return []string{"anthropic"}
	case "deepseek":
		return []string{"deepseek"}
	case "gemini":
		return []string{"google"}
	case "qwen-bailian", "qwen-coding-plan":
		if preset == "qwen-coding-plan" || mode == "coding-plan" || strings.Contains(lowerURL, "coding.dashscope") || strings.Contains(lowerURL, "coding-intl.dashscope") {
			return []string{"alibaba-coding-plan-cn", "alibaba-coding-plan"}
		}
		if strings.Contains(lowerURL, "dashscope-intl") {
			return []string{"alibaba", "alibaba-cn"}
		}
		return []string{"alibaba-cn", "alibaba"}
	case "zhipu":
		if strings.Contains(lowerURL, "/coding/") {
			return []string{"zhipuai-coding-plan", "zai-coding-plan"}
		}
		if strings.Contains(lowerURL, "api.z.ai") {
			return []string{"zai", "zhipuai"}
		}
		return []string{"zhipuai", "zai"}
	case "moonshot":
		if strings.Contains(lowerURL, "moonshot.ai") {
			return []string{"moonshotai", "moonshotai-cn"}
		}
		return []string{"moonshotai-cn", "moonshotai"}
	case "xiaomi-mimo":
		if strings.Contains(lowerURL, "token-plan") {
			return []string{"xiaomi-token-plan-cn", "xiaomi"}
		}
		return []string{"xiaomi"}
	case "volcengine-ark":
		if mode == "coding-plan" || strings.Contains(lowerURL, "/coding/") {
			return []string{"volcengine-coding-plan", "volcengine"}
		}
		return []string{"volcengine"}
	case "minimax":
		if strings.Contains(lowerURL, "minimaxi.com") {
			return []string{"minimax-cn", "minimax"}
		}
		return []string{"minimax", "minimax-cn"}
	case "grok", "xai":
		return []string{"xai"}
	default:
		return nil
	}
}

func (c *Catalog) matchProviderByURL(rawURL string) (providerRecord, bool) {
	host := extractURLHost(rawURL)
	if host == "" {
		return providerRecord{}, false
	}
	candidates := c.hostProviders[host]
	if len(candidates) == 0 {
		return providerRecord{}, false
	}
	targetPath := extractURLPath(rawURL)
	bestIdx := -1
	bestScore := -1
	for i, providerID := range candidates {
		rec := c.providers[providerID]
		if len(rec.models) == 0 {
			continue
		}
		score := 1
		recPath := extractURLPath(rec.api)
		if targetPath != "" && recPath != "" {
			if targetPath == recPath {
				score = 4
			} else if strings.HasPrefix(targetPath, recPath) || strings.HasPrefix(recPath, targetPath) {
				score = 3
			}
		}
		if score > bestScore {
			bestScore = score
			bestIdx = i
		}
	}
	if bestIdx < 0 {
		return providerRecord{}, false
	}
	return c.providers[candidates[bestIdx]], true
}

func (c *Catalog) curatedFlagshipModels() []ProviderModel {
	result := make([]ProviderModel, 0, len(flagshipLabProviders)*flagshipPerLabLimit)
	seen := make(map[string]struct{}, len(flagshipLabProviders)*flagshipPerLabLimit)
	for _, providerID := range flagshipLabProviders {
		rec, ok := c.providers[providerID]
		if !ok {
			continue
		}
		taken := 0
		for _, model := range rec.models {
			if strings.Contains(model.ID, "/") {
				continue
			}
			key := normalizeModelID(model.ID)
			if _, dup := seen[key]; dup {
				continue
			}
			seen[key] = struct{}{}
			copyModel := model
			copyModel.Recommended = taken == 0
			result = append(result, copyModel)
			taken++
			if taken >= flagshipPerLabLimit {
				break
			}
		}
	}
	return result
}

func extractURLHost(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Hostname() == "" {
		return ""
	}
	return strings.ToLower(parsed.Hostname())
}

func extractURLPath(raw string) string {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	return strings.TrimRight(strings.ToLower(parsed.Path), "/")
}
