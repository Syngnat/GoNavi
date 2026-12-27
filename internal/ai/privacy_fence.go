package ai

import (
	"net"
	"net/url"
	"sort"
	"strings"
)

// ConnectionAIFenceMode controls what AI and MCP features are permitted on a
// specific saved database connection.
type ConnectionAIFenceMode string

const (
	// FenceModeInherit follows GoNavi's global AI safety and context settings.
	FenceModeInherit ConnectionAIFenceMode = ""
	// FenceModeSchemaOnly allows DDL and metadata inspection only; row queries and samples are blocked.
	FenceModeSchemaOnly ConnectionAIFenceMode = "schema_only"
	// FenceModeLocalOnly permits AI interaction only when the active model runs on a local loopback endpoint.
	FenceModeLocalOnly ConnectionAIFenceMode = "local_only"
	// FenceModeDisabled completely blocks AI and MCP access to the connection.
	FenceModeDisabled ConnectionAIFenceMode = "disabled"
)

// ConnectionAIFenceRule defines per-connection privacy and model-routing guards.
type ConnectionAIFenceRule struct {
	ConnectionID      string                `json:"connectionId"`
	Mode              ConnectionAIFenceMode `json:"mode,omitempty"`
	BlockExternalMCP  bool                  `json:"blockExternalMcp,omitempty"`
	ForceValueMasking bool                  `json:"forceValueMasking,omitempty"`
	ForceReadOnly     bool                  `json:"forceReadOnly,omitempty"`
}

// AIFenceSettings holds global production auto-protection defaults and explicit
// per-connection AI privacy fence rules.
type AIFenceSettings struct {
	ProductionAutoFence bool                    `json:"productionAutoFence,omitempty"`
	Rules               []ConnectionAIFenceRule `json:"rules,omitempty"`
}

// EffectiveConnectionFence represents the resolved privacy posture for one
// connection after combining explicit rules with production environment defaults.
type EffectiveConnectionFence struct {
	ConnectionID           string                `json:"connectionId"`
	EnvironmentType        string                `json:"environmentType,omitempty"`
	IsProduction           bool                  `json:"isProduction,omitempty"`
	ProductionAutoApplied  bool                  `json:"productionAutoApplied,omitempty"`
	Mode                   ConnectionAIFenceMode `json:"mode"`
	BlockExternalMCP       bool                  `json:"blockExternalMcp"`
	ForceValueMasking      bool                  `json:"forceValueMasking"`
	ForceReadOnly          bool                  `json:"forceReadOnly"`
}

// NormalizeFenceMode normalizes persisted or user-supplied fence mode strings.
func NormalizeFenceMode(mode ConnectionAIFenceMode) ConnectionAIFenceMode {
	switch strings.ToLower(strings.TrimSpace(string(mode))) {
	case "schema_only", "schema-only", "schemaonly":
		return FenceModeSchemaOnly
	case "local_only", "local-only", "localonly":
		return FenceModeLocalOnly
	case "disabled", "blocked", "off":
		return FenceModeDisabled
	default:
		return FenceModeInherit
	}
}

// NormalizeAIFenceSettings deduplicates per-connection rules deterministically
// and drops rules that carry no active restriction.
func NormalizeAIFenceSettings(settings AIFenceSettings) AIFenceSettings {
	byID := make(map[string]ConnectionAIFenceRule, len(settings.Rules))
	for _, raw := range settings.Rules {
		id := strings.TrimSpace(raw.ConnectionID)
		if id == "" {
			continue
		}
		rule := ConnectionAIFenceRule{
			ConnectionID:      id,
			Mode:              NormalizeFenceMode(raw.Mode),
			BlockExternalMCP:  raw.BlockExternalMCP,
			ForceValueMasking: raw.ForceValueMasking,
			ForceReadOnly:     raw.ForceReadOnly,
		}
		if rule.Mode == FenceModeInherit && !rule.BlockExternalMCP && !rule.ForceValueMasking && !rule.ForceReadOnly {
			delete(byID, id)
			continue
		}
		byID[id] = rule
	}
	if len(byID) == 0 {
		return AIFenceSettings{ProductionAutoFence: settings.ProductionAutoFence}
	}
	rules := make([]ConnectionAIFenceRule, 0, len(byID))
	for _, rule := range byID {
		rules = append(rules, rule)
	}
	sort.Slice(rules, func(i, j int) bool {
		return rules[i].ConnectionID < rules[j].ConnectionID
	})
	return AIFenceSettings{
		ProductionAutoFence: settings.ProductionAutoFence,
		Rules:               rules,
	}
}

// IsProductionEnvironmentType reports whether a saved connection's environment
// tag marks it as a production datasource.
func IsProductionEnvironmentType(envType string) bool {
	switch strings.ToLower(strings.TrimSpace(envType)) {
	case "prod", "production", "online", "\u751f\u4ea7", "\u751f\u4ea7\u73af\u5883":
		return true
	default:
		return false
	}
}

// ResolveEffectiveConnectionFence computes the effective AI privacy fence for a
// saved connection ID and its environment type.
func ResolveEffectiveConnectionFence(settings AIFenceSettings, connectionID string, environmentType string) EffectiveConnectionFence {
	id := strings.TrimSpace(connectionID)
	isProd := IsProductionEnvironmentType(environmentType)
	effective := EffectiveConnectionFence{
		ConnectionID:    id,
		EnvironmentType: strings.TrimSpace(environmentType),
		IsProduction:    isProd,
		Mode:            FenceModeInherit,
	}
	for _, rule := range settings.Rules {
		if strings.TrimSpace(rule.ConnectionID) == id && id != "" {
			effective.Mode = NormalizeFenceMode(rule.Mode)
			effective.BlockExternalMCP = rule.BlockExternalMCP
			effective.ForceValueMasking = rule.ForceValueMasking
			effective.ForceReadOnly = rule.ForceReadOnly
			break
		}
	}
	if isProd && settings.ProductionAutoFence {
		if !effective.ForceValueMasking || !effective.ForceReadOnly {
			effective.ProductionAutoApplied = true
		}
		effective.ForceValueMasking = true
		effective.ForceReadOnly = true
	}
	return effective
}

// IsLocalLoopbackProvider reports whether providerConfig points exclusively to
// a local loopback inference server (such as Ollama, LM Studio, or local vLLM
// on 127.0.0.1 / localhost / ::1) rather than a cloud API or cloud CLI agent.
func IsLocalLoopbackProvider(cfg ProviderConfig) bool {
	idLower := strings.ToLower(strings.TrimSpace(cfg.ID))
	typeLower := strings.ToLower(strings.TrimSpace(cfg.Type))
	if idLower == "gonavi-ai" || typeLower == "gonavi-ai" || strings.HasPrefix(idLower, "plugin:") || strings.HasPrefix(typeLower, "plugin:") {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(cfg.AuthMode), "local-cli") {
		return false
	}
	format := strings.ToLower(strings.TrimSpace(cfg.APIFormat))
	if strings.HasSuffix(format, "-cli") || format == "cursor-agent" {
		return false
	}
	rawURL := strings.TrimSpace(cfg.BaseURL)
	if rawURL == "" {
		return false
	}
	parsed, err := url.Parse(rawURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return false
	}
	host := strings.ToLower(strings.TrimSpace(parsed.Hostname()))
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
