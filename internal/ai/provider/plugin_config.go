package provider

import (
	"math"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/plugin"
)

const (
	maxPluginContextWindow = 8_000_000
	maxPluginCustomModels  = 128
)

var pluginModelID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,127}$`)
var pluginHeaderName = regexp.MustCompile("^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$")

func isAllowedPluginAPIFormat(format string) bool {
	switch format {
	case "", "openai", "openai-responses", "anthropic", "gemini":
		return true
	default:
		return false
	}
}

// ValidatePluginConfig performs no IO, keyring lookup, normalization or activation.
func ValidatePluginConfig(c ai.ProviderConfig) error {
	if _, _, ok := plugin.ParseAIProviderType(c.Type); !ok {
		return ErrPluginProviderConfig
	}
	if strings.EqualFold(strings.TrimSpace(c.ID), "gonavi-ai") || !pluginText(c.ID, 128, true) || !pluginText(c.Name, 256, true) || !pluginModelID.MatchString(c.Model) {
		return ErrPluginProviderConfig
	}
	if !isAllowedPluginAPIFormat(c.APIFormat) || c.CLIPath != "" || len(c.CLIEnv) != 0 || len(c.ExtraBody) != 0 || c.Effort != "" || c.ThinkingIntensity != "" || c.HeaderTimeoutSeconds != 0 || (c.AuthMode != "" && c.AuthMode != "api-key") {
		return ErrPluginProviderConfig
	}
	if !pluginText(c.APIKey, 16<<10, true) || !pluginText(c.BaseURL, 4096, true) || c.MaxTokens < 0 || c.MaxTokens > 65536 || c.ContextWindow < 0 || (c.ContextWindow > 0 && c.ContextWindow < 1024) || c.ContextWindow > maxPluginContextWindow || math.IsNaN(c.Temperature) || math.IsInf(c.Temperature, 0) || c.Temperature < 0 || c.Temperature > 2 {
		return ErrPluginProviderConfig
	}
	if c.BaseURL != "" {
		u, err := url.Parse(c.BaseURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || u.Fragment != "" || strings.ContainsAny(c.BaseURL, "\r\n") {
			return ErrPluginProviderConfig
		}
	}
	if err := validatePluginCustomModels(c.CustomModels); err != nil {
		return err
	}
	return validatePluginHeaders(c.Headers)
}

func validatePluginCustomModels(models []string) error {
	if len(models) > maxPluginCustomModels {
		return ErrPluginProviderConfig
	}
	seen := make(map[string]struct{}, len(models))
	for _, id := range models {
		if !pluginModelID.MatchString(id) {
			return ErrPluginProviderConfig
		}
		if _, dup := seen[id]; dup {
			return ErrPluginProviderConfig
		}
		seen[id] = struct{}{}
	}
	return nil
}

func pluginText(value string, limit int, empty bool) bool {
	return (empty || value != "") && len(value) <= limit && utf8.ValidString(value) && !strings.ContainsRune(value, 0)
}

func validatePluginHeaders(headers map[string]string) error {
	if len(headers) > 32 {
		return ErrPluginProviderConfig
	}
	seen := make(map[string]bool, len(headers))
	size := 0
	for name, value := range headers {
		key := strings.ToLower(name)
		size += len(name) + len(value)
		if !pluginHeaderName.MatchString(name) || seen[key] || !pluginText(value, 4096, true) || strings.ContainsAny(value, "\r\n") || size > 16<<10 {
			return ErrPluginProviderConfig
		}
		switch key {
		case "host", "content-length", "connection", "transfer-encoding", "upgrade", "proxy-authorization":
			return ErrPluginProviderConfig
		}
		seen[key] = true
	}
	return nil
}

// selectedPluginConfig pins the declared image capability; a caller claim never widens it.
func selectedPluginConfig(c ai.ProviderConfig, supportsImages bool) ai.ProviderConfig {
	images := supportsImages
	headers := make(map[string]string, len(c.Headers))
	for key, value := range c.Headers {
		headers[key] = value
	}
	var customModels []string
	if len(c.CustomModels) > 0 {
		customModels = append([]string(nil), c.CustomModels...)
	}
	return ai.ProviderConfig{
		ID: c.ID, Type: c.Type, Name: c.Name, APIFormat: c.APIFormat, AuthMode: c.AuthMode,
		APIKey: c.APIKey, BaseURL: c.BaseURL, Model: c.Model, Headers: headers,
		MaxTokens: c.MaxTokens, ContextWindow: c.ContextWindow, SupportsImages: &images,
		Temperature: c.Temperature, CustomModels: customModels,
	}
}
