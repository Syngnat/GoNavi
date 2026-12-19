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

func TestWorkBuddyMCPInstallWritesStdioSchemaAndPreservesExistingServers(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)

	if err := os.MkdirAll(filepath.Dir(paths.WorkBuddy), 0o755); err != nil {
		t.Fatalf("MkdirAll returned error: %v", err)
	}
	initial := "{\n  \"mcpServers\": {\n    \"playwright\": {\n      \"type\": \"stdio\",\n      \"command\": \"npx\",\n      \"args\": [\"@playwright/mcp@latest\"]\n    }\n  }\n}\n"
	if err := os.WriteFile(paths.WorkBuddy, []byte(initial), 0o644); err != nil {
		t.Fatalf("WriteFile initial mcp.json returned error: %v", err)
	}

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	result, err := service.AIInstallWorkBuddyMCP()
	if err != nil {
		t.Fatalf("AIInstallWorkBuddyMCP returned error: %v", err)
	}
	if !result.Success || result.Client != "workbuddy" || result.ConfigPath != paths.WorkBuddy {
		t.Fatalf("unexpected install result: %#v", result)
	}

	raw, err := os.ReadFile(paths.WorkBuddy)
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
	if _, exists := servers["playwright"]; !exists {
		t.Fatalf("expected existing playwright server to remain, got %s", raw)
	}
	gonaviEntry, ok := servers[gonaviMCPServerID].(map[string]any)
	if !ok {
		t.Fatalf("gonavi entry missing or not object: %#v", servers)
	}
	if got := gonaviEntry["type"]; got != "stdio" {
		t.Fatalf("type = %#v, want %q", got, "stdio")
	}
	if _, hasEnabled := gonaviEntry["enabled"]; hasEnabled {
		t.Fatalf("WorkBuddy entry should not write unsupported enabled key: %s", raw)
	}
	if got := gonaviEntry["command"]; got != executablePath {
		t.Fatalf("command = %#v, want %q", got, executablePath)
	}

	parsed, found, err := readExternalJSONMCPServerConfig(paths.WorkBuddy, gonaviMCPServerID, workBuddyMCPClientSpec, service.serviceText)
	if err != nil || !found {
		t.Fatalf("readExternalJSONMCPServerConfig = (%#v, %t, %v)", parsed, found, err)
	}
	if !parsed.Enabled || parsed.Type != "stdio" || parsed.Command != executablePath || !reflect.DeepEqual(parsed.Args, []string{"mcp-server"}) {
		t.Fatalf("unexpected parsed WorkBuddy config: %#v", parsed)
	}
}

func TestWorkBuddyMCPDisabledOrMissingTypeMarksUpdateNeededAndReinstallFixesIt(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)

	if err := os.MkdirAll(filepath.Dir(paths.WorkBuddy), 0o755); err != nil {
		t.Fatalf("MkdirAll returned error: %v", err)
	}
	cases := []struct {
		name  string
		entry map[string]any
	}{
		{
			name: "disabled_true",
			entry: map[string]any{
				"type":     "stdio",
				"command":  executablePath,
				"args":     []string{"mcp-server"},
				"env":      map[string]string{},
				"disabled": true,
			},
		},
		{
			name: "missing_type",
			entry: map[string]any{
				"command": executablePath,
				"args":    []string{"mcp-server"},
				"env":     map[string]string{},
			},
		},
	}

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			payload, err := json.MarshalIndent(map[string]any{
				"mcpServers": map[string]any{
					gonaviMCPServerID: tc.entry,
				},
			}, "", "  ")
			if err != nil {
				t.Fatalf("MarshalIndent returned error: %v", err)
			}
			if err := os.WriteFile(paths.WorkBuddy, payload, 0o644); err != nil {
				t.Fatalf("WriteFile returned error: %v", err)
			}

			status := inspectExternalJSONMCPClientInstallStatus(workBuddyMCPClientSpec, executablePath, []string{"mcp-server"}, nil, service.serviceText)
			if !status.Installed || status.MatchesCurrent {
				t.Fatalf("WorkBuddy entry (%s) should be installed=true, matchesCurrent=false, got %#v", tc.name, status)
			}

			if _, err := service.AIInstallWorkBuddyMCP(); err != nil {
				t.Fatalf("AIInstallWorkBuddyMCP returned error: %v", err)
			}
			status = inspectExternalJSONMCPClientInstallStatus(workBuddyMCPClientSpec, executablePath, []string{"mcp-server"}, nil, service.serviceText)
			if !status.Installed || !status.MatchesCurrent {
				t.Fatalf("reinstalled WorkBuddy entry (%s) should be connected, got %#v", tc.name, status)
			}
		})
	}
}

func TestResolveWorkBuddyConfigPathHonorsWorkBuddyHome(t *testing.T) {
	homeDir := t.TempDir()
	t.Setenv("HOME", homeDir)
	t.Setenv("USERPROFILE", homeDir)
	t.Setenv("WORKBUDDY_HOME", "")

	got, err := resolveWorkBuddyConfigPath()
	if err != nil {
		t.Fatalf("resolveWorkBuddyConfigPath returned error: %v", err)
	}
	if want := filepath.Join(homeDir, ".workbuddy", "mcp.json"); got != want {
		t.Fatalf("default WorkBuddy config path = %q, want %q", got, want)
	}

	customRoot := filepath.Join(t.TempDir(), "custom-workbuddy")
	t.Setenv("WORKBUDDY_HOME", customRoot)
	got, err = resolveWorkBuddyConfigPath()
	if err != nil {
		t.Fatalf("resolveWorkBuddyConfigPath with WORKBUDDY_HOME returned error: %v", err)
	}
	if want := filepath.Join(customRoot, "mcp.json"); got != want {
		t.Fatalf("WORKBUDDY_HOME config path = %q, want %q", got, want)
	}
}

func TestDetectWorkBuddyClientChecksHomeDirThenCLIThenDesktopApp(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalCLIPathFunc := localCLICommandPathFunc
	originalHomeDirFunc := workBuddyHomeDirFunc
	originalDesktopAppFunc := localMCPClientDesktopAppPathFunc
	t.Cleanup(func() {
		localCLICommandPathFunc = originalCLIPathFunc
		workBuddyHomeDirFunc = originalHomeDirFunc
		localMCPClientDesktopAppPathFunc = originalDesktopAppFunc
	})

	localMCPClientDesktopAppPathFunc = func(string) string { return "" }
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }

	homeDir := t.TempDir()
	workBuddyHomeDirFunc = func() string { return homeDir }
	detected, path := detectWorkBuddyClient()
	if !detected || path != homeDir {
		t.Fatalf("home dir detection = (%t, %q), want (true, %q)", detected, path, homeDir)
	}

	workBuddyHomeDirFunc = func() string { return "" }
	if detected, path := detectWorkBuddyClient(); detected || path != "" {
		t.Fatalf("missing WorkBuddy should not be detected, got (%t, %q)", detected, path)
	}

	localCLICommandPathFunc = func(name string) (string, error) {
		if strings.TrimSpace(name) == "workbuddy" {
			return "/usr/local/bin/workbuddy", nil
		}
		return "", errors.New("not found")
	}
	detected, path = detectWorkBuddyClient()
	if !detected || filepath.Base(path) != "workbuddy" {
		t.Fatalf("workbuddy CLI detection = (%t, %q), want detected", detected, path)
	}

	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	localMCPClientDesktopAppPathFunc = func(name string) string {
		if name == "workbuddy" {
			return "/Applications/WorkBuddy.app"
		}
		return ""
	}
	detected, path = detectWorkBuddyClient()
	if !detected || path != "/Applications/WorkBuddy.app" {
		t.Fatalf("WorkBuddy desktop app detection = (%t, %q), want /Applications/WorkBuddy.app", detected, path)
	}
}
