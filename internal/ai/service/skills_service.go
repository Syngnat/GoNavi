package aiservice

import (
	"strings"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/shared/i18n"

	"github.com/google/uuid"
)

func normalizeSkillConfigs(configs []ai.SkillConfig, localizer *i18n.Localizer) []ai.SkillConfig {
	normalized := make([]ai.SkillConfig, 0, len(configs))
	for _, config := range configs {
		normalized = append(normalized, normalizeSkillConfig(config, localizer))
	}
	return normalized
}

func normalizeSkillConfig(config ai.SkillConfig, localizer *i18n.Localizer) ai.SkillConfig {
	id := sanitizeExtensionID(strings.TrimSpace(config.ID), "skill")
	if id == "" {
		id = "skill-" + uuid.New().String()[:8]
	}

	requiredTools := make([]string, 0, len(config.RequiredTools))
	seenRequiredTools := make(map[string]struct{}, len(config.RequiredTools))
	for _, toolName := range config.RequiredTools {
		trimmed := strings.TrimSpace(toolName)
		if trimmed == "" {
			continue
		}
		if _, ok := seenRequiredTools[trimmed]; ok {
			continue
		}
		seenRequiredTools[trimmed] = struct{}{}
		requiredTools = append(requiredTools, trimmed)
	}

	return ai.SkillConfig{
		ID:            id,
		Name:          firstNonEmpty(strings.TrimSpace(config.Name), serviceTextFromLocalizer(localizer, "ai_service.backend.message.skill_unnamed", nil)),
		Description:   strings.TrimSpace(config.Description),
		SystemPrompt:  normalizeUserPromptText(config.SystemPrompt),
		Enabled:       config.Enabled,
		Scopes:        normalizeSkillScopes(config.Scopes),
		RequiredTools: requiredTools,
	}
}

func cloneSkillConfigs(configs []ai.SkillConfig) []ai.SkillConfig {
	cloned := make([]ai.SkillConfig, 0, len(configs))
	for _, config := range configs {
		next := config
		next.Scopes = append([]string(nil), config.Scopes...)
		next.RequiredTools = append([]string(nil), config.RequiredTools...)
		cloned = append(cloned, next)
	}
	return cloned
}

func normalizeSkillScopes(scopes []string) []string {
	if len(scopes) == 0 {
		return []string{string(ai.SkillScopeGlobal)}
	}

	allowed := map[string]struct{}{
		string(ai.SkillScopeGlobal):        {},
		string(ai.SkillScopeDatabase):      {},
		string(ai.SkillScopeJVM):           {},
		string(ai.SkillScopeJVMDiagnostic): {},
	}
	seen := make(map[string]struct{}, len(scopes))
	normalized := make([]string, 0, len(scopes))
	for _, scope := range scopes {
		trimmed := strings.TrimSpace(scope)
		if _, ok := allowed[trimmed]; !ok {
			continue
		}
		if _, ok := seen[trimmed]; ok {
			continue
		}
		seen[trimmed] = struct{}{}
		normalized = append(normalized, trimmed)
	}
	if len(normalized) == 0 {
		return []string{string(ai.SkillScopeGlobal)}
	}
	return normalized
}
