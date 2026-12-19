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

func TestQoderMCPInstallWritesStdioSchemaAndPreservesExistingSettings(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)

	if err := os.MkdirAll(filepath.Dir(paths.Qoder), 0o755); err != nil {
		t.Fatalf("MkdirAll returned error: %v", err)
	}
	initial := "{\n  \"theme\": \"dark\",\n  \"mcpServers\": {\n    \"memory\": {\n      \"type\": \"stdio\",\n      \"command\": \"npx\",\n      \"args\": [\"-y\", \"@modelcontextprotocol/server-memory\"]\n    }\n  }\n}\n"
	if err := os.WriteFile(paths.Qoder, []byte(initial), 0o644); err != nil {
		t.Fatalf("WriteFile initial Qoder config returned error: %v", err)
	}

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	result, err := service.AIInstallQoderMCP()
	if err != nil {
		t.Fatalf("AIInstallQoderMCP returned error: %v", err)
	}
	if !result.Success || result.Client != "qoder" || result.ConfigPath != paths.Qoder {
		t.Fatalf("unexpected install result: %#v", result)
	}

	raw, err := os.ReadFile(paths.Qoder)
	if err != nil {
		t.Fatalf("ReadFile returned error: %v", err)
	}
	var root map[string]any
	if err := json.Unmarshal(raw, &root); err != nil {
		t.Fatalf("Unmarshal returned error: %v", err)
	}
	if root["theme"] != "dark" {
		t.Fatalf("expected existing Qoder settings to remain, got %s", raw)
	}
	servers, ok := root["mcpServers"].(map[string]any)
	if !ok {
		t.Fatalf("mcpServers missing or not object: %#v", root)
	}
	if _, exists := servers["memory"]; !exists {
		t.Fatalf("expected existing memory server to remain, got %s", raw)
	}
	gonaviEntry, ok := servers[gonaviMCPServerID].(map[string]any)
	if !ok {
		t.Fatalf("gonavi entry missing or not object: %#v", servers)
	}
	if got := gonaviEntry["type"]; got != "stdio" {
		t.Fatalf("type = %#v, want %q", got, "stdio")
	}
	if _, hasEnabled := gonaviEntry["enabled"]; hasEnabled {
		t.Fatalf("Qoder entry should not write unsupported enabled key: %s", raw)
	}
	if got := gonaviEntry["command"]; got != executablePath {
		t.Fatalf("command = %#v, want %q", got, executablePath)
	}

	parsed, found, err := readExternalJSONMCPServerConfig(paths.Qoder, gonaviMCPServerID, qoderMCPClientSpec, service.serviceText)
	if err != nil || !found {
		t.Fatalf("readExternalJSONMCPServerConfig = (%#v, %t, %v)", parsed, found, err)
	}
	if !parsed.Enabled || parsed.Type != "stdio" || parsed.Command != executablePath || !reflect.DeepEqual(parsed.Args, []string{"mcp-server"}) {
		t.Fatalf("unexpected parsed Qoder config: %#v", parsed)
	}
}

func TestQoderMCPDisabledFlagMarksUpdateNeededAndReinstallClearsIt(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)

	if err := os.MkdirAll(filepath.Dir(paths.Qoder), 0o755); err != nil {
		t.Fatalf("MkdirAll returned error: %v", err)
	}
	payload, err := json.MarshalIndent(map[string]any{
		"mcpServers": map[string]any{
			gonaviMCPServerID: map[string]any{
				"type":     "stdio",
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
	if err := os.WriteFile(paths.Qoder, payload, 0o644); err != nil {
		t.Fatalf("WriteFile returned error: %v", err)
	}

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	status := inspectExternalJSONMCPClientInstallStatus(qoderMCPClientSpec, executablePath, []string{"mcp-server"}, nil, service.serviceText)
	if !status.Installed || status.MatchesCurrent {
		t.Fatalf("disabled Qoder entry should be installed=true, matchesCurrent=false, got %#v", status)
	}

	if _, err := service.AIInstallQoderMCP(); err != nil {
		t.Fatalf("AIInstallQoderMCP returned error: %v", err)
	}
	status = inspectExternalJSONMCPClientInstallStatus(qoderMCPClientSpec, executablePath, []string{"mcp-server"}, nil, service.serviceText)
	if !status.Installed || !status.MatchesCurrent {
		t.Fatalf("reinstalled Qoder entry should be connected, got %#v", status)
	}
}

func TestResolveQoderConfigPathSupportsIDEAndCLIAndEnvOverride(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalIDEFunc := qoderIDEConfigPathFunc
	originalCLIFunc := qoderCLIConfigPathFunc
	originalCLIPathFunc := localCLICommandPathFunc
	originalDesktopAppFunc := localMCPClientDesktopAppPathFunc
	t.Cleanup(func() {
		qoderIDEConfigPathFunc = originalIDEFunc
		qoderCLIConfigPathFunc = originalCLIFunc
		localCLICommandPathFunc = originalCLIPathFunc
		localMCPClientDesktopAppPathFunc = originalDesktopAppFunc
	})

	root := t.TempDir()
	idePath := filepath.Join(root, "AppSupport", "Qoder", "SharedClientCache", "mcp.json")
	cliPath := filepath.Join(root, "home", ".qoder", "settings.json")
	qoderIDEConfigPathFunc = func() (string, error) { return idePath, nil }
	qoderCLIConfigPathFunc = func() (string, error) { return cliPath, nil }
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	localMCPClientDesktopAppPathFunc = func(string) string { return "" }
	t.Setenv("QODER_CONFIG_DIR", "")

	// Default when nothing exists yet falls back to IDE SharedClientCache/mcp.json.
	got, err := resolveQoderConfigPath()
	if err != nil {
		t.Fatalf("resolveQoderConfigPath default error: %v", err)
	}
	if got != idePath {
		t.Fatalf("default path = %q, want %q", got, idePath)
	}

	// Standalone Qoder CLI install (~/.qoder exists, no IDE dir) resolves to settings.json.
	if err := os.MkdirAll(filepath.Dir(cliPath), 0o755); err != nil {
		t.Fatalf("MkdirAll cli dir error: %v", err)
	}
	got, err = resolveQoderConfigPath()
	if err != nil {
		t.Fatalf("resolveQoderConfigPath CLI error: %v", err)
	}
	if got != cliPath {
		t.Fatalf("CLI path = %q, want %q", got, cliPath)
	}

	// Once Qoder IDE SharedClientCache exists, IDE config takes precedence even if ~/.qoder exists.
	if err := os.MkdirAll(filepath.Dir(idePath), 0o755); err != nil {
		t.Fatalf("MkdirAll ide dir error: %v", err)
	}
	got, err = resolveQoderConfigPath()
	if err != nil {
		t.Fatalf("resolveQoderConfigPath IDE error: %v", err)
	}
	if got != idePath {
		t.Fatalf("IDE path = %q, want %q", got, idePath)
	}

	// Explicit QODER_CONFIG_DIR always routes to the CLI config path.
	overrideDir := filepath.Join(root, "override-qoder")
	t.Setenv("QODER_CONFIG_DIR", overrideDir)
	qoderCLIConfigPathFunc = resolveQoderCLIConfigPath
	got, err = resolveQoderConfigPath()
	if err != nil {
		t.Fatalf("resolveQoderConfigPath QODER_CONFIG_DIR error: %v", err)
	}
	if want := filepath.Join(overrideDir, "settings.json"); got != want {
		t.Fatalf("QODER_CONFIG_DIR path = %q, want %q", got, want)
	}
}

func TestDetectQoderClientChecksHomeDirThenCLIsThenDesktopApp(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalCLIPathFunc := localCLICommandPathFunc
	originalHomeDirFunc := qoderHomeDirFunc
	originalDesktopAppFunc := localMCPClientDesktopAppPathFunc
	t.Cleanup(func() {
		localCLICommandPathFunc = originalCLIPathFunc
		qoderHomeDirFunc = originalHomeDirFunc
		localMCPClientDesktopAppPathFunc = originalDesktopAppFunc
	})

	localMCPClientDesktopAppPathFunc = func(string) string { return "" }
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }

	homeDir := t.TempDir()
	qoderHomeDirFunc = func() string { return homeDir }
	detected, path := detectQoderClient()
	if !detected || path != homeDir {
		t.Fatalf("home dir detection = (%t, %q), want (true, %q)", detected, path, homeDir)
	}

	qoderHomeDirFunc = func() string { return "" }
	if detected, path := detectQoderClient(); detected || path != "" {
		t.Fatalf("missing Qoder should not be detected, got (%t, %q)", detected, path)
	}

	for _, cmd := range []string{"qodercli", "qoderclicn", "qoder"} {
		resetLocalCLICommandCache()
		localCLICommandPathFunc = func(name string) (string, error) {
			if strings.TrimSpace(name) == cmd {
				return "/usr/local/bin/" + cmd, nil
			}
			return "", errors.New("not found")
		}
		detected, path = detectQoderClient()
		if !detected || filepath.Base(path) != cmd {
			t.Fatalf("%s CLI detection = (%t, %q), want detected", cmd, detected, path)
		}
	}

	resetLocalCLICommandCache()
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	localMCPClientDesktopAppPathFunc = func(name string) string {
		if name == "qodercli" {
			return "/Applications/Qoder.app"
		}
		return ""
	}
	detected, path = detectQoderClient()
	if !detected || path != "/Applications/Qoder.app" {
		t.Fatalf("Qoder desktop app detection = (%t, %q), want /Applications/Qoder.app", detected, path)
	}
}
