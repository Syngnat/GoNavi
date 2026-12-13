package aiservice

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"GoNavi-Wails/shared/i18n"
)

func TestAntigravityMCPInstallWritesCleanSchemaAndPreservesExistingServers(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)

	if err := os.MkdirAll(filepath.Dir(paths.Antigravity), 0o755); err != nil {
		t.Fatalf("MkdirAll returned error: %v", err)
	}
	initial := "{\n  \"mcpServers\": {\n    \"magpie\": {\n      \"serverUrl\": \"http://127.0.0.1:4193/mcp\"\n    }\n  }\n}\n"
	if err := os.WriteFile(paths.Antigravity, []byte(initial), 0o644); err != nil {
		t.Fatalf("WriteFile initial mcp_config.json returned error: %v", err)
	}

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	result, err := service.AIInstallAntigravityMCP()
	if err != nil {
		t.Fatalf("AIInstallAntigravityMCP returned error: %v", err)
	}
	if !result.Success || result.Client != "antigravity" || result.ConfigPath != paths.Antigravity {
		t.Fatalf("unexpected install result: %#v", result)
	}

	raw, err := os.ReadFile(paths.Antigravity)
	if err != nil {
		t.Fatalf("ReadFile returned error: %v", err)
	}
	var root map[string]any
	if err := json.Unmarshal(raw, &root); err != nil {
		t.Fatalf("Unmarshal returned error: %v", err)
	}
	servers, ok := root["mcpServers"].(map[string]any)
	if !ok {
		t.Fatalf("mcpServers missing or not object: %#v", root)
	}
	if _, exists := servers["magpie"]; !exists {
		t.Fatalf("expected existing magpie server to remain, got %s", raw)
	}
	gonaviEntry, ok := servers[gonaviMCPServerID].(map[string]any)
	if !ok {
		t.Fatalf("gonavi entry missing or not object: %#v", servers)
	}
	if _, hasEnabled := gonaviEntry["enabled"]; hasEnabled {
		t.Fatalf("Antigravity entry should not write unsupported enabled key: %s", raw)
	}
	if got := gonaviEntry["command"]; got != executablePath {
		t.Fatalf("command = %#v, want %q", got, executablePath)
	}

	parsed, found, err := readExternalJSONMCPServerConfig(paths.Antigravity, gonaviMCPServerID, antigravityMCPClientSpec, service.serviceText)
	if err != nil || !found {
		t.Fatalf("readExternalJSONMCPServerConfig = (%#v, %t, %v)", parsed, found, err)
	}
	if !parsed.Enabled || parsed.Command != executablePath || !reflect.DeepEqual(parsed.Args, []string{"mcp-server"}) {
		t.Fatalf("unexpected parsed Antigravity config: %#v", parsed)
	}
}

func TestAntigravityMCPDisabledFlagMarksStatusUpdateNeededAndReinstallClearsIt(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)

	if err := os.MkdirAll(filepath.Dir(paths.Antigravity), 0o755); err != nil {
		t.Fatalf("MkdirAll returned error: %v", err)
	}
	payload, err := json.MarshalIndent(map[string]any{
		"mcpServers": map[string]any{
			gonaviMCPServerID: map[string]any{
				"command":  executablePath,
				"args":     []string{"mcp-server"},
				"env":      map[string]string{},
				"disabled": true,
			},
		},
	}, "", "  ")
	if err != nil {
		t.Fatalf("MarshalIndent returned error: %v", err)
	}
	if err := os.WriteFile(paths.Antigravity, payload, 0o644); err != nil {
		t.Fatalf("WriteFile returned error: %v", err)
	}

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	status := inspectExternalJSONMCPClientInstallStatus(antigravityMCPClientSpec, executablePath, []string{"mcp-server"}, nil, service.serviceText)
	if !status.Installed || status.MatchesCurrent {
		t.Fatalf("disabled Antigravity entry should be installed=true, matchesCurrent=false, got %#v", status)
	}

	if _, err := service.AIInstallAntigravityMCP(); err != nil {
		t.Fatalf("AIInstallAntigravityMCP returned error: %v", err)
	}
	status = inspectExternalJSONMCPClientInstallStatus(antigravityMCPClientSpec, executablePath, []string{"mcp-server"}, nil, service.serviceText)
	if !status.Installed || !status.MatchesCurrent {
		t.Fatalf("reinstalled Antigravity entry should be connected, got %#v", status)
	}
}

func TestResolveAntigravityConfigPathPrefersPrimaryAndFallsBackToLegacy(t *testing.T) {
	homeDir := t.TempDir()
	t.Setenv("HOME", homeDir)
	t.Setenv("USERPROFILE", homeDir)

	primaryPath := filepath.Join(homeDir, ".gemini", "config", "mcp_config.json")
	legacyPath := filepath.Join(homeDir, ".gemini", "antigravity", "mcp_config.json")

	// Default to ~/.gemini/config/mcp_config.json when neither exists.
	got, err := resolveAntigravityConfigPath()
	if err != nil {
		t.Fatalf("resolveAntigravityConfigPath returned error: %v", err)
	}
	if got != primaryPath {
		t.Fatalf("default path = %q, want %q", got, primaryPath)
	}

	// Fall back to existing legacy file if primary does not exist.
	if err := os.MkdirAll(filepath.Dir(legacyPath), 0o755); err != nil {
		t.Fatalf("MkdirAll legacy returned error: %v", err)
	}
	if err := os.WriteFile(legacyPath, []byte(`{"mcpServers":{}}`), 0o644); err != nil {
		t.Fatalf("WriteFile legacy returned error: %v", err)
	}
	got, err = resolveAntigravityConfigPath()
	if err != nil {
		t.Fatalf("resolveAntigravityConfigPath legacy returned error: %v", err)
	}
	if got != legacyPath {
		t.Fatalf("legacy fallback path = %q, want %q", got, legacyPath)
	}

	// Prefer primary once ~/.gemini/config/mcp_config.json exists.
	if err := os.MkdirAll(filepath.Dir(primaryPath), 0o755); err != nil {
		t.Fatalf("MkdirAll primary returned error: %v", err)
	}
	if err := os.WriteFile(primaryPath, []byte(`{"mcpServers":{}}`), 0o644); err != nil {
		t.Fatalf("WriteFile primary returned error: %v", err)
	}
	got, err = resolveAntigravityConfigPath()
	if err != nil {
		t.Fatalf("resolveAntigravityConfigPath primary returned error: %v", err)
	}
	if got != primaryPath {
		t.Fatalf("primary path = %q, want %q", got, primaryPath)
	}
}

func TestDetectAntigravityClientChecksHomeDirThenCLI(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalCLIPathFunc := localCLICommandPathFunc
	originalHomeDirFunc := antigravityHomeDirFunc
	originalDesktopAppFunc := localMCPClientDesktopAppPathFunc
	t.Cleanup(func() {
		localCLICommandPathFunc = originalCLIPathFunc
		antigravityHomeDirFunc = originalHomeDirFunc
		localMCPClientDesktopAppPathFunc = originalDesktopAppFunc
	})

	localDesktopEmpty := func(string) string { return "" }
	localMCPClientDesktopAppPathFunc = localDesktopEmpty
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }

	homeDir := t.TempDir()
	antigravityHomeDirFunc = func() string { return homeDir }
	detected, path := detectAntigravityClient()
	if !detected || path != homeDir {
		t.Fatalf("home dir detection = (%t, %q), want (true, %q)", detected, path, homeDir)
	}

	antigravityHomeDirFunc = func() string { return "" }
	if detected, path := detectAntigravityClient(); detected || path != "" {
		t.Fatalf("missing Antigravity should not be detected, got (%t, %q)", detected, path)
	}

	localCLICommandPathFunc = func(name string) (string, error) {
		if strings.TrimSpace(name) == "antigravity" {
			return "/usr/local/bin/antigravity", nil
		}
		return "", errors.New("not found")
	}
	detected, path = detectAntigravityClient()
	if !detected || filepath.Base(path) != "antigravity" {
		t.Fatalf("antigravity CLI detection = (%t, %q), want detected", detected, path)
	}
}
