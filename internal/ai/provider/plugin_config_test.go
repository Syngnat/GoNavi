package provider

import (
	"GoNavi-Wails/internal/ai"
	"testing"
)

func pluginTestConfig() ai.ProviderConfig {
	return ai.ProviderConfig{ID: "selected", Type: "plugin:test.models:chat", Name: "Selected provider", Model: "model-1"}
}

func TestPluginConfigRejectsForeignAuthorityBeforeNormalization(t *testing.T) {
	if err := ValidatePluginConfig(pluginTestConfig()); err != nil {
		t.Fatal(err)
	}
	cases := map[string]func(*ai.ProviderConfig){
		"namespace whitespace": func(c *ai.ProviderConfig) { c.Type = " plugin:test.models:chat" },
		"namespace case":       func(c *ai.ProviderConfig) { c.Type = "Plugin:test.models:chat" },
		"builtin id":           func(c *ai.ProviderConfig) { c.ID = " Gonavi-AI " },
		"api format":           func(c *ai.ProviderConfig) { c.APIFormat = "cursor-agent" },
		"cli format":           func(c *ai.ProviderConfig) { c.APIFormat = "claude-cli" },
		"context too large":    func(c *ai.ProviderConfig) { c.ContextWindow = 8_000_001 },
		"cli path":             func(c *ai.ProviderConfig) { c.CLIPath = "x" },
		"cli env":              func(c *ai.ProviderConfig) { c.CLIEnv = map[string]string{"TOKEN": "secret"} },
		"effort":               func(c *ai.ProviderConfig) { c.Effort = "high" },
		"thinking":             func(c *ai.ProviderConfig) { c.ThinkingIntensity = "high" },
		"auth":                 func(c *ai.ProviderConfig) { c.AuthMode = "bearer" },
		"userinfo":             func(c *ai.ProviderConfig) { c.BaseURL = "https://secret@example.invalid" },
		"header duplicate":     func(c *ai.ProviderConfig) { c.Headers = map[string]string{"X-Key": "a", "x-key": "b"} },
		"header forbidden":     func(c *ai.ProviderConfig) { c.Headers = map[string]string{"Host": "example.invalid"} },
		"header newline":       func(c *ai.ProviderConfig) { c.Headers = map[string]string{"X-Key": "a\nb"} },
		"extra body":           func(c *ai.ProviderConfig) { c.ExtraBody = map[string]any{"seed": 1} },
		"custom model invalid": func(c *ai.ProviderConfig) { c.CustomModels = []string{"bad model"} },
		"custom model dup":     func(c *ai.ProviderConfig) { c.CustomModels = []string{"gpt-6.2-sol", "gpt-6.2-sol"} },
		"custom model overflow": func(c *ai.ProviderConfig) {
			models := make([]string, maxPluginCustomModels+1)
			for i := range models {
				models[i] = "model-" + string(rune('a'+(i%26))) + "-" + string(rune('a'+((i/26)%26))) + "-" + string(rune('0'+(i%10)))
			}
			c.CustomModels = models
		},
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			c := pluginTestConfig()
			mutate(&c)
			if err := ValidatePluginConfig(c); err == nil {
				t.Fatal("invalid configuration accepted")
			}
		})
	}
}

func TestPluginConfigPinsDeclaredImages(t *testing.T) {
	c := pluginTestConfig()
	claimed := true
	c.SupportsImages = &claimed
	if err := ValidatePluginConfig(c); err != nil {
		t.Fatalf("explicit image capability rejected: %v", err)
	}
	declared := selectedPluginConfig(c, true)
	if declared.SupportsImages == nil || !*declared.SupportsImages {
		t.Fatal("declared image capability dropped")
	}
	textOnly := selectedPluginConfig(c, false)
	if textOnly.SupportsImages == nil || *textOnly.SupportsImages {
		t.Fatal("caller claim widened image capability")
	}
}
