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

type additionalMCPClientConfigPaths struct {
	ZCode           string
	DeepSeekHarness string
	KimiCode        string
	GrokBuild       string
	Cursor          string
	Antigravity     string
	WorkBuddy       string
	Qoder           string
}

func isolateAdditionalMCPClientConfigs(t *testing.T) additionalMCPClientConfigPaths {
	t.Helper()
	originalZCodeConfigPathFunc := zCodeConfigPathFunc
	originalDeepSeekHarnessConfigPathFunc := deepSeekHarnessConfigPathFunc
	originalKimiCodeConfigPathFunc := kimiCodeConfigPathFunc
	originalGrokBuildConfigPathFunc := grokBuildConfigPathFunc
	originalCursorConfigPathFunc := cursorConfigPathFunc
	originalAntigravityConfigPathFunc := antigravityConfigPathFunc
	originalWorkBuddyConfigPathFunc := workBuddyConfigPathFunc
	originalQoderConfigPathFunc := qoderConfigPathFunc
	originalExtendedPathOverrides := extendedMCPClientPathOverrides
	originalExtendedDetectOverrides := extendedMCPClientDetectOverrides

	tempDir := t.TempDir()
	paths := additionalMCPClientConfigPaths{
		ZCode:           filepath.Join(tempDir, "zcode", "config.json"),
		DeepSeekHarness: filepath.Join(tempDir, "deepseek-harness", "cordis.patch.yml"),
		KimiCode:        filepath.Join(tempDir, "kimi", "mcp.json"),
		GrokBuild:       filepath.Join(tempDir, "grok", "config.toml"),
		Cursor:          filepath.Join(tempDir, "cursor", "mcp.json"),
		Antigravity:     filepath.Join(tempDir, "antigravity", "mcp_config.json"),
		WorkBuddy:       filepath.Join(tempDir, "workbuddy", "mcp.json"),
		Qoder:           filepath.Join(tempDir, "qoder", "mcp.json"),
	}
	zCodeConfigPathFunc = func() (string, error) { return paths.ZCode, nil }
	deepSeekHarnessConfigPathFunc = func() (string, error) { return paths.DeepSeekHarness, nil }
	kimiCodeConfigPathFunc = func() (string, error) { return paths.KimiCode, nil }
	grokBuildConfigPathFunc = func() (string, error) { return paths.GrokBuild, nil }
	cursorConfigPathFunc = func() (string, error) { return paths.Cursor, nil }
	antigravityConfigPathFunc = func() (string, error) { return paths.Antigravity, nil }
	workBuddyConfigPathFunc = func() (string, error) { return paths.WorkBuddy, nil }
	qoderConfigPathFunc = func() (string, error) { return paths.Qoder, nil }
	extendedMCPClientPathOverrides = make(map[string]func() (string, error), len(extendedLocalJSONMCPClientSpecs))
	extendedMCPClientDetectOverrides = make(map[string]func() (bool, string), len(extendedLocalJSONMCPClientSpecs))
	for _, spec := range extendedLocalJSONMCPClientSpecs {
		clientPath := filepath.Join(tempDir, "extended", spec.Client, "mcp.json")
		extendedMCPClientPathOverrides[spec.Client] = func() (string, error) { return clientPath, nil }
		extendedMCPClientDetectOverrides[spec.Client] = func() (bool, string) { return false, "" }
	}
	t.Cleanup(func() {
		zCodeConfigPathFunc = originalZCodeConfigPathFunc
		deepSeekHarnessConfigPathFunc = originalDeepSeekHarnessConfigPathFunc
		kimiCodeConfigPathFunc = originalKimiCodeConfigPathFunc
		grokBuildConfigPathFunc = originalGrokBuildConfigPathFunc
		cursorConfigPathFunc = originalCursorConfigPathFunc
		antigravityConfigPathFunc = originalAntigravityConfigPathFunc
		workBuddyConfigPathFunc = originalWorkBuddyConfigPathFunc
		qoderConfigPathFunc = originalQoderConfigPathFunc
		extendedMCPClientPathOverrides = originalExtendedPathOverrides
		extendedMCPClientDetectOverrides = originalExtendedDetectOverrides
	})
	return paths
}

func isolateAdditionalMCPClientExecutable(t *testing.T) string {
	t.Helper()
	originalExecutablePathFunc := localMCPExecutablePathFunc
	executablePath := filepath.Join(t.TempDir(), "GoNavi.exe")
	if err := os.WriteFile(executablePath, []byte("gonavi"), 0o755); err != nil {
		t.Fatalf("WriteFile executable returned error: %v", err)
	}
	localMCPExecutablePathFunc = func() (string, error) { return executablePath, nil }
	t.Cleanup(func() { localMCPExecutablePathFunc = originalExecutablePathFunc })
	return executablePath
}

func mockLocalMCPClientCommandsDetected(t *testing.T) {
	t.Helper()
	originalCLIPathFunc := localCLICommandPathFunc
	commandRoot := t.TempDir()
	localCLICommandPathFunc = func(command string) (string, error) {
		return filepath.Join(commandRoot, strings.TrimSpace(command)+".cmd"), nil
	}
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })
}

// isolateDeepSeekHarnessClientFallbacks disables the DeepSeek Harness detection
// fallbacks (DSH home directory and npx cache), so tests exercise the plain
// PATH-based detection without depending on the developer machine's ~/.dsh or
// ~/.npm layout.
func isolateDeepSeekHarnessClientFallbacks(t *testing.T) {
	t.Helper()
	originalHomeDirFunc := deepSeekHarnessHomeDirFunc
	originalNpxPackageDirFunc := deepSeekHarnessNpxPackageDirFunc
	deepSeekHarnessHomeDirFunc = func() string { return filepath.Join(t.TempDir(), "no-dsh-home") }
	deepSeekHarnessNpxPackageDirFunc = func() string { return "" }
	t.Cleanup(func() {
		deepSeekHarnessHomeDirFunc = originalHomeDirFunc
		deepSeekHarnessNpxPackageDirFunc = originalNpxPackageDirFunc
	})
}

// isolateZCodeHomeFallback disables the ZCode ~/.zcode home-directory fallback so
// tests exercise the plain PATH-based detection without depending on whether the
// developer machine happens to have ~/.zcode installed.
func isolateZCodeHomeFallback(t *testing.T) {
	t.Helper()
	originalHomeDirFunc := zCodeHomeDirFunc
	zCodeHomeDirFunc = func() string { return "" }
	t.Cleanup(func() { zCodeHomeDirFunc = originalHomeDirFunc })
}

func isolateCursorHomeFallback(t *testing.T) {
	t.Helper()
	originalHomeDirFunc := cursorHomeDirFunc
	cursorHomeDirFunc = func() string { return "" }
	t.Cleanup(func() { cursorHomeDirFunc = originalHomeDirFunc })
}

func isolateAntigravityHomeFallback(t *testing.T) {
	t.Helper()
	originalHomeDirFunc := antigravityHomeDirFunc
	antigravityHomeDirFunc = func() string { return "" }
	t.Cleanup(func() { antigravityHomeDirFunc = originalHomeDirFunc })
}

func isolateWorkBuddyHomeFallback(t *testing.T) {
	t.Helper()
	originalHomeDirFunc := workBuddyHomeDirFunc
	workBuddyHomeDirFunc = func() string { return "" }
	t.Cleanup(func() { workBuddyHomeDirFunc = originalHomeDirFunc })
}

func isolateQoderHomeFallback(t *testing.T) {
	t.Helper()
	originalHomeDirFunc := qoderHomeDirFunc
	qoderHomeDirFunc = func() string { return "" }
	t.Cleanup(func() { qoderHomeDirFunc = originalHomeDirFunc })
}

func TestLocalMCPClientInstallersRejectUndetectedClientsWithoutWritingConfig(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	additionalPaths := isolateAdditionalMCPClientConfigs(t)
	isolateDeepSeekHarnessClientFallbacks(t)
	isolateZCodeHomeFallback(t)
	isolateCursorHomeFallback(t)
	isolateAntigravityHomeFallback(t)
	isolateWorkBuddyHomeFallback(t)
	isolateQoderHomeFallback(t)
	openCodePath := isolateOpenCodeMCPConfig(t)
	originalClaudeConfigPathFunc := claudeCodeConfigPathFunc
	originalCodexConfigPathFunc := codexConfigPathFunc
	originalCLIPathFunc := localCLICommandPathFunc
	t.Cleanup(func() {
		claudeCodeConfigPathFunc = originalClaudeConfigPathFunc
		codexConfigPathFunc = originalCodexConfigPathFunc
		localCLICommandPathFunc = originalCLIPathFunc
	})

	configRoot := t.TempDir()
	claudePath := filepath.Join(configRoot, "claude", "config.json")
	codexPath := filepath.Join(configRoot, "codex", "config.toml")
	claudeCodeConfigPathFunc = func() (string, error) { return claudePath, nil }
	codexConfigPathFunc = func() (string, error) { return codexPath, nil }
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	isolateAdditionalMCPClientExecutable(t)

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	installers := []struct {
		name string
		path string
		run  func() error
	}{
		{name: "Claude Code", path: claudePath, run: func() error { _, err := service.AIInstallClaudeCodeMCP(); return err }},
		{name: "Codex", path: codexPath, run: func() error { _, err := service.AIInstallCodexMCP(); return err }},
		{name: "OpenCode", path: openCodePath, run: func() error { _, err := service.AIInstallOpenCodeMCP(); return err }},
		{name: "Cursor", path: additionalPaths.Cursor, run: func() error { _, err := service.AIInstallCursorMCP(); return err }},
		{name: "Antigravity", path: additionalPaths.Antigravity, run: func() error { _, err := service.AIInstallAntigravityMCP(); return err }},
		{name: "WorkBuddy", path: additionalPaths.WorkBuddy, run: func() error { _, err := service.AIInstallWorkBuddyMCP(); return err }},
		{name: "Qoder", path: additionalPaths.Qoder, run: func() error { _, err := service.AIInstallQoderMCP(); return err }},
		{name: "ZCode", path: additionalPaths.ZCode, run: func() error { _, err := service.AIInstallZCodeMCP(); return err }},
		{name: "DeepSeek Harness", path: additionalPaths.DeepSeekHarness, run: func() error { _, err := service.AIInstallDeepSeekHarnessMCP(); return err }},
		{name: "Kimi Code", path: additionalPaths.KimiCode, run: func() error { _, err := service.AIInstallKimiMCP(); return err }},
		{name: "Grok Build", path: additionalPaths.GrokBuild, run: func() error { _, err := service.AIInstallGrokBuildMCP(); return err }},
	}

	for _, installer := range installers {
		t.Run(installer.name, func(t *testing.T) {
			if err := installer.run(); err == nil {
				t.Fatalf("expected %s install to reject an undetected client", installer.name)
			} else if !strings.Contains(err.Error(), "was not detected") {
				t.Fatalf("expected %s install error to explain the missing client, got %q", installer.name, err)
			}
			if _, err := os.Stat(installer.path); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("%s config should not be written when the client is undetected, stat error = %v", installer.name, err)
			}
		})
	}
}

func TestDeepSeekHarnessStatusDoesNotReportConnectedWhenClientCommandIsMissing(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	isolateDeepSeekHarnessClientFallbacks(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	if err := upsertDeepSeekHarnessMCPServerConfig(paths.DeepSeekHarness, executablePath, []string{"mcp-server"}, service.serviceText); err != nil {
		t.Fatalf("upsertDeepSeekHarnessMCPServerConfig returned error: %v", err)
	}

	status := inspectDeepSeekHarnessMCPInstallStatus(executablePath, []string{"mcp-server"}, nil, service.serviceText)
	if !status.Installed || status.Command != executablePath {
		t.Fatalf("expected the existing DeepSeek Harness config to be reported, got %#v", status)
	}
	if status.ClientDetected {
		t.Fatalf("expected DeepSeek Harness CLI detection to remain false, got %#v", status)
	}
	if status.MatchesCurrent {
		t.Fatalf("an orphaned DeepSeek Harness config must not be reported as connected, got %#v", status)
	}
	if !strings.Contains(status.Message, "was not detected") {
		t.Fatalf("expected the missing-client explanation, got %q", status.Message)
	}
}

func TestAdditionalMCPClientInstallersWriteCurrentUserConfigs(t *testing.T) {
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)
	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))

	zCodeInitial := map[string]any{
		"theme": "dark",
		"mcp": map[string]any{
			"servers": map[string]any{
				"memory": map[string]any{"command": "memory-server"},
			},
		},
	}
	zCodeData, err := json.MarshalIndent(zCodeInitial, "", "  ")
	if err != nil {
		t.Fatalf("MarshalIndent ZCode config returned error: %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(paths.ZCode), 0o755); err != nil {
		t.Fatalf("MkdirAll ZCode dir returned error: %v", err)
	}
	if err := os.WriteFile(paths.ZCode, append(zCodeData, '\n'), 0o644); err != nil {
		t.Fatalf("WriteFile ZCode config returned error: %v", err)
	}

	kimiInitial := map[string]any{
		"mcpServers": map[string]any{
			"memory": map[string]any{"command": "memory-server"},
		},
	}
	kimiData, err := json.MarshalIndent(kimiInitial, "", "  ")
	if err != nil {
		t.Fatalf("MarshalIndent Kimi config returned error: %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(paths.KimiCode), 0o755); err != nil {
		t.Fatalf("MkdirAll Kimi dir returned error: %v", err)
	}
	if err := os.WriteFile(paths.KimiCode, append(kimiData, '\n'), 0o644); err != nil {
		t.Fatalf("WriteFile Kimi config returned error: %v", err)
	}

	cursorInitial := map[string]any{
		"mcpServers": map[string]any{
			"memory": map[string]any{"command": "memory-server"},
		},
	}
	cursorData, err := json.MarshalIndent(cursorInitial, "", "  ")
	if err != nil {
		t.Fatalf("MarshalIndent Cursor config returned error: %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(paths.Cursor), 0o755); err != nil {
		t.Fatalf("MkdirAll Cursor dir returned error: %v", err)
	}
	if err := os.WriteFile(paths.Cursor, append(cursorData, '\n'), 0o644); err != nil {
		t.Fatalf("WriteFile Cursor config returned error: %v", err)
	}

	if err := os.MkdirAll(filepath.Dir(paths.GrokBuild), 0o755); err != nil {
		t.Fatalf("MkdirAll Grok dir returned error: %v", err)
	}
	grokInitial := strings.Join([]string{
		`model = "grok-4.6"`,
		``,
		`[mcp_servers.memory]`,
		`command = "memory-server"`,
		``,
	}, "\n")
	if err := os.WriteFile(paths.GrokBuild, []byte(grokInitial), 0o644); err != nil {
		t.Fatalf("WriteFile Grok config returned error: %v", err)
	}

	if err := os.MkdirAll(filepath.Dir(paths.DeepSeekHarness), 0o755); err != nil {
		t.Fatalf("MkdirAll DeepSeek Harness dir returned error: %v", err)
	}
	deepSeekInitial := strings.Join([]string{
		"# Existing Harness preferences must survive the GoNavi entry.",
		"- insert:",
		"    - id: existing-plugin",
		"      name: example-plugin",
		"      config:",
		"        enabled: !!js process.env.EXAMPLE_ENABLED",
		"- insert:",
		"    - id: gonavi-mcp",
		"      name: '@deepseek-ai/dsh-mcp-client'",
		"      config:",
		"        serverName: gonavi",
		"        transport: stdio",
		"        command: old-gonavi",
		"        args: [mcp-server]",
		"        reconnect: 3",
		"",
	}, "\n")
	if err := os.WriteFile(paths.DeepSeekHarness, []byte(deepSeekInitial), 0o644); err != nil {
		t.Fatalf("WriteFile DeepSeek Harness config returned error: %v", err)
	}

	installers := []struct {
		name string
		path string
		run  func() error
	}{
		{name: "ZCode", path: paths.ZCode, run: func() error { _, err := service.AIInstallZCodeMCP(); return err }},
		{name: "DeepSeek Harness", path: paths.DeepSeekHarness, run: func() error { _, err := service.AIInstallDeepSeekHarnessMCP(); return err }},
		{name: "Kimi Code", path: paths.KimiCode, run: func() error { _, err := service.AIInstallKimiMCP(); return err }},
		{name: "Grok Build", path: paths.GrokBuild, run: func() error { _, err := service.AIInstallGrokBuildMCP(); return err }},
		{name: "Cursor", path: paths.Cursor, run: func() error { _, err := service.AIInstallCursorMCP(); return err }},
		{name: "Antigravity", path: paths.Antigravity, run: func() error { _, err := service.AIInstallAntigravityMCP(); return err }},
		{name: "WorkBuddy", path: paths.WorkBuddy, run: func() error { _, err := service.AIInstallWorkBuddyMCP(); return err }},
		{name: "Qoder", path: paths.Qoder, run: func() error { _, err := service.AIInstallQoderMCP(); return err }},
	}
	for _, installer := range installers {
		if err := installer.run(); err != nil {
			t.Fatalf("%s installer returned error: %v", installer.name, err)
		}
		if _, err := os.Stat(installer.path); err != nil {
			t.Fatalf("%s config was not written: %v", installer.name, err)
		}
	}

	zCodeConfig, found, err := readExternalJSONMCPServerConfig(paths.ZCode, gonaviMCPServerID, zCodeMCPClientSpec, service.serviceText)
	if err != nil || !found {
		t.Fatalf("read ZCode GoNavi MCP config = (%#v, %t, %v)", zCodeConfig, found, err)
	}
	if !zCodeConfig.Enabled || zCodeConfig.Command != executablePath || !reflect.DeepEqual(zCodeConfig.Args, []string{"mcp-server"}) {
		t.Fatalf("unexpected ZCode config: %#v", zCodeConfig)
	}
	zCodeSaved, err := os.ReadFile(paths.ZCode)
	if err != nil {
		t.Fatalf("ReadFile ZCode config returned error: %v", err)
	}
	if !strings.Contains(string(zCodeSaved), `"theme": "dark"`) || !strings.Contains(string(zCodeSaved), `"memory"`) {
		t.Fatalf("expected unrelated ZCode settings to remain, got %s", zCodeSaved)
	}

	kimiConfig, found, err := readExternalJSONMCPServerConfig(paths.KimiCode, gonaviMCPServerID, kimiCodeMCPClientSpec, service.serviceText)
	if err != nil || !found {
		t.Fatalf("read Kimi GoNavi MCP config = (%#v, %t, %v)", kimiConfig, found, err)
	}
	if !kimiConfig.Enabled || kimiConfig.Command != executablePath || !reflect.DeepEqual(kimiConfig.Args, []string{"mcp-server"}) {
		t.Fatalf("unexpected Kimi config: %#v", kimiConfig)
	}

	cursorConfig, found, err := readExternalJSONMCPServerConfig(paths.Cursor, gonaviMCPServerID, cursorMCPClientSpec, service.serviceText)
	if err != nil || !found {
		t.Fatalf("read Cursor GoNavi MCP config = (%#v, %t, %v)", cursorConfig, found, err)
	}
	if !cursorConfig.Enabled || cursorConfig.Command != executablePath || !reflect.DeepEqual(cursorConfig.Args, []string{"mcp-server"}) {
		t.Fatalf("unexpected Cursor config: %#v", cursorConfig)
	}
	cursorSaved, err := os.ReadFile(paths.Cursor)
	if err != nil {
		t.Fatalf("ReadFile Cursor config returned error: %v", err)
	}
	if !strings.Contains(string(cursorSaved), `"memory"`) {
		t.Fatalf("expected unrelated Cursor settings to remain, got %s", cursorSaved)
	}

	grokConfig, found, err := readGrokBuildMCPServerConfig(paths.GrokBuild, gonaviMCPServerID, service.serviceText)
	if err != nil || !found {
		t.Fatalf("read Grok GoNavi MCP config = (%#v, %t, %v)", grokConfig, found, err)
	}
	if grokConfig.Command != executablePath || !reflect.DeepEqual(grokConfig.Args, []string{"mcp-server"}) || grokConfig.StartupTimeoutSec != defaultGrokBuildMCPStartupTimeoutSecond {
		t.Fatalf("unexpected Grok config: %#v", grokConfig)
	}
	grokSaved, err := os.ReadFile(paths.GrokBuild)
	if err != nil {
		t.Fatalf("ReadFile Grok config returned error: %v", err)
	}
	if !strings.Contains(string(grokSaved), `model = "grok-4.6"`) || !strings.Contains(string(grokSaved), `[mcp_servers.memory]`) {
		t.Fatalf("expected unrelated Grok config to remain, got %s", grokSaved)
	}

	deepSeekConfig, found, err := readDeepSeekHarnessMCPServerConfig(paths.DeepSeekHarness, service.serviceText)
	if err != nil || !found {
		t.Fatalf("read DeepSeek Harness GoNavi MCP config = (%#v, %t, %v)", deepSeekConfig, found, err)
	}
	if deepSeekConfig.Command != executablePath || !reflect.DeepEqual(deepSeekConfig.Args, []string{"mcp-server"}) {
		t.Fatalf("unexpected DeepSeek Harness config: %#v", deepSeekConfig)
	}
	deepSeekSaved, err := os.ReadFile(paths.DeepSeekHarness)
	if err != nil {
		t.Fatalf("ReadFile DeepSeek Harness config returned error: %v", err)
	}
	if !strings.Contains(string(deepSeekSaved), "existing-plugin") || !strings.Contains(string(deepSeekSaved), "!!js") || !strings.Contains(string(deepSeekSaved), "reconnect: 3") {
		t.Fatalf("expected unrelated and managed DeepSeek Harness settings to remain intact, got %s", deepSeekSaved)
	}

	if _, err := service.AIInstallDeepSeekHarnessMCP(); err != nil {
		t.Fatalf("repeat DeepSeek Harness install returned error: %v", err)
	}
	deepSeekSaved, err = os.ReadFile(paths.DeepSeekHarness)
	if err != nil {
		t.Fatalf("ReadFile repeated DeepSeek Harness config returned error: %v", err)
	}
	if strings.Count(string(deepSeekSaved), "id: gonavi-mcp") != 1 {
		t.Fatalf("expected one DeepSeek Harness GoNavi entry, got %s", deepSeekSaved)
	}
}

func TestAdditionalMCPClientStatusesReportCurrentInstallations(t *testing.T) {
	isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)
	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))

	if _, err := service.AIInstallZCodeMCP(); err != nil {
		t.Fatalf("AIInstallZCodeMCP returned error: %v", err)
	}
	if _, err := service.AIInstallDeepSeekHarnessMCP(); err != nil {
		t.Fatalf("AIInstallDeepSeekHarnessMCP returned error: %v", err)
	}
	if _, err := service.AIInstallKimiMCP(); err != nil {
		t.Fatalf("AIInstallKimiMCP returned error: %v", err)
	}
	if _, err := service.AIInstallGrokBuildMCP(); err != nil {
		t.Fatalf("AIInstallGrokBuildMCP returned error: %v", err)
	}
	if _, err := service.AIInstallCursorMCP(); err != nil {
		t.Fatalf("AIInstallCursorMCP returned error: %v", err)
	}
	if _, err := service.AIInstallAntigravityMCP(); err != nil {
		t.Fatalf("AIInstallAntigravityMCP returned error: %v", err)
	}
	if _, err := service.AIInstallWorkBuddyMCP(); err != nil {
		t.Fatalf("AIInstallWorkBuddyMCP returned error: %v", err)
	}
	if _, err := service.AIInstallQoderMCP(); err != nil {
		t.Fatalf("AIInstallQoderMCP returned error: %v", err)
	}

	statuses := service.AIGetMCPClientInstallStatuses()
	expectedCount := 11 + len(extendedLocalJSONMCPClientSpecs) + len(remoteMCPClientDefs)
	if len(statuses) != expectedCount {
		t.Fatalf("expected %d MCP client statuses, got %d", expectedCount, len(statuses))
	}
	byClient := make(map[string]bool, len(statuses))
	for _, status := range statuses {
		byClient[status.Client] = true
		if status.Client == "zcode" || status.Client == "deepseek-harness" || status.Client == "kimi" || status.Client == "grok-build" || status.Client == "cursor" || status.Client == "antigravity" || status.Client == "workbuddy" || status.Client == "qoder" {
			if !status.Installed || !status.MatchesCurrent || status.Command != executablePath || !reflect.DeepEqual(status.Args, []string{"mcp-server"}) {
				t.Fatalf("unexpected %s status: %#v", status.Client, status)
			}
			if status.InstallMode != "auto" {
				t.Fatalf("expected %s auto install mode, got %#v", status.Client, status)
			}
		}
	}
	for _, client := range []string{"zcode", "deepseek-harness", "kimi", "grok-build", "cursor", "antigravity", "workbuddy", "qoder"} {
		if !byClient[client] {
			t.Fatalf("missing %s status: %#v", client, statuses)
		}
	}

}

func TestResolveKimiCodeConfigPathHonorsKimiCodeHome(t *testing.T) {
	root := filepath.Join(t.TempDir(), "kimi-home")
	t.Setenv("KIMI_CODE_HOME", root)
	path, err := resolveKimiCodeConfigPath()
	if err != nil {
		t.Fatalf("resolveKimiCodeConfigPath returned error: %v", err)
	}
	if want := filepath.Join(root, "mcp.json"); path != want {
		t.Fatalf("Kimi config path = %q, want %q", path, want)
	}
}

func TestResolveCursorConfigPathHonorsCursorHome(t *testing.T) {
	root := filepath.Join(t.TempDir(), "cursor-home")
	t.Setenv("CURSOR_HOME", root)
	path, err := resolveCursorConfigPath()
	if err != nil {
		t.Fatalf("resolveCursorConfigPath returned error: %v", err)
	}
	if want := filepath.Join(root, "mcp.json"); path != want {
		t.Fatalf("Cursor config path = %q, want %q", path, want)
	}
}

func TestDeepSeekHarnessClientDetectedViaHomeDir(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	home := filepath.Join(t.TempDir(), "dsh-home")
	if err := os.MkdirAll(filepath.Join(home, "profiles"), 0o755); err != nil {
		t.Fatalf("MkdirAll DSH home profiles returned error: %v", err)
	}
	originalHomeDirFunc := deepSeekHarnessHomeDirFunc
	deepSeekHarnessHomeDirFunc = func() string { return home }
	t.Cleanup(func() { deepSeekHarnessHomeDirFunc = originalHomeDirFunc })

	detected, path := detectDeepSeekHarnessClient()
	if !detected {
		t.Fatal("expected the DeepSeek Harness client to be detected via its home directory")
	}
	if path != home {
		t.Fatalf("detected client path = %q, want %q", path, home)
	}
}

func TestDeepSeekHarnessClientNotDetectedViaEmptyHomeDir(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	home := filepath.Join(t.TempDir(), "empty-home")
	if err := os.MkdirAll(home, 0o755); err != nil {
		t.Fatalf("MkdirAll empty home returned error: %v", err)
	}
	originalHomeDirFunc := deepSeekHarnessHomeDirFunc
	deepSeekHarnessHomeDirFunc = func() string { return home }
	t.Cleanup(func() { deepSeekHarnessHomeDirFunc = originalHomeDirFunc })
	originalNpxPackageDirFunc := deepSeekHarnessNpxPackageDirFunc
	deepSeekHarnessNpxPackageDirFunc = func() string { return "" }
	t.Cleanup(func() { deepSeekHarnessNpxPackageDirFunc = originalNpxPackageDirFunc })

	if detected, _ := detectDeepSeekHarnessClient(); detected {
		t.Fatal("an unrelated empty directory must not count as a DeepSeek Harness installation")
	}
}

func TestDeepSeekHarnessClientDetectedViaNpxCache(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	packageDir := filepath.Join(t.TempDir(), "npx", "hash", "node_modules", "@deepseek-ai", "dsh")
	if err := os.MkdirAll(packageDir, 0o755); err != nil {
		t.Fatalf("MkdirAll npx package dir returned error: %v", err)
	}
	if err := os.WriteFile(filepath.Join(packageDir, "package.json"), []byte(`{"name":"@deepseek-ai/dsh"}`), 0o644); err != nil {
		t.Fatalf("WriteFile package.json returned error: %v", err)
	}
	originalNpxPackageDirFunc := deepSeekHarnessNpxPackageDirFunc
	deepSeekHarnessNpxPackageDirFunc = func() string { return packageDir }
	t.Cleanup(func() { deepSeekHarnessNpxPackageDirFunc = originalNpxPackageDirFunc })
	originalHomeDirFunc := deepSeekHarnessHomeDirFunc
	deepSeekHarnessHomeDirFunc = func() string { return filepath.Join(t.TempDir(), "no-dsh-home") }
	t.Cleanup(func() { deepSeekHarnessHomeDirFunc = originalHomeDirFunc })

	detected, path := detectDeepSeekHarnessClient()
	if !detected {
		t.Fatal("expected the DeepSeek Harness client to be detected via the npx cache package")
	}
	if path != packageDir {
		t.Fatalf("detected client path = %q, want %q", path, packageDir)
	}
}

func TestDeepSeekHarnessInstallSucceedsWhenDetectedViaHomeDir(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	home := filepath.Join(t.TempDir(), "dsh-home")
	if err := os.MkdirAll(filepath.Join(home, "profiles"), 0o755); err != nil {
		t.Fatalf("MkdirAll DSH home profiles returned error: %v", err)
	}
	originalHomeDirFunc := deepSeekHarnessHomeDirFunc
	deepSeekHarnessHomeDirFunc = func() string { return home }
	t.Cleanup(func() { deepSeekHarnessHomeDirFunc = originalHomeDirFunc })

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	if _, err := service.AIInstallDeepSeekHarnessMCP(); err != nil {
		t.Fatalf("AIInstallDeepSeekHarnessMCP should succeed when DSH is detected via its home directory, got error: %v", err)
	}
	if _, err := os.Stat(paths.DeepSeekHarness); err != nil {
		t.Fatalf("DeepSeek Harness config was not written: %v", err)
	}
	config, found, err := readDeepSeekHarnessMCPServerConfig(paths.DeepSeekHarness, service.serviceText)
	if err != nil || !found {
		t.Fatalf("read DeepSeek Harness GoNavi MCP config = (%#v, %t, %v)", config, found, err)
	}
	if config.Command != executablePath || !reflect.DeepEqual(config.Args, []string{"mcp-server"}) {
		t.Fatalf("unexpected DeepSeek Harness config: %#v", config)
	}
}

func TestDeepSeekHarnessStatusConnectedWhenHomeDetectedAndConfigMatches(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	home := filepath.Join(t.TempDir(), "dsh-home")
	if err := os.MkdirAll(filepath.Join(home, "profiles"), 0o755); err != nil {
		t.Fatalf("MkdirAll DSH home profiles returned error: %v", err)
	}
	originalHomeDirFunc := deepSeekHarnessHomeDirFunc
	deepSeekHarnessHomeDirFunc = func() string { return home }
	t.Cleanup(func() { deepSeekHarnessHomeDirFunc = originalHomeDirFunc })

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	if err := upsertDeepSeekHarnessMCPServerConfig(paths.DeepSeekHarness, executablePath, []string{"mcp-server"}, service.serviceText); err != nil {
		t.Fatalf("upsertDeepSeekHarnessMCPServerConfig returned error: %v", err)
	}

	status := inspectDeepSeekHarnessMCPInstallStatus(executablePath, []string{"mcp-server"}, nil, service.serviceText)
	if !status.ClientDetected {
		t.Fatalf("expected the DeepSeek Harness client to be detected via its home directory, got %#v", status)
	}
	if !status.Installed || !status.MatchesCurrent {
		t.Fatalf("expected the DeepSeek Harness config to be reported as connected, got %#v", status)
	}
}

func TestResolveDeepSeekHarnessNpxPackageDirScansNpmCache(t *testing.T) {
	cacheRoot := filepath.Join(t.TempDir(), "npm-cache")
	t.Setenv("npm_config_cache", cacheRoot)
	packageDir := filepath.Join(cacheRoot, "_npx", "abc123", "node_modules", "@deepseek-ai", "dsh")
	if err := os.MkdirAll(packageDir, 0o755); err != nil {
		t.Fatalf("MkdirAll npx package dir returned error: %v", err)
	}
	if err := os.WriteFile(filepath.Join(packageDir, "package.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatalf("WriteFile package.json returned error: %v", err)
	}
	if got := resolveDeepSeekHarnessNpxPackageDir(); got != packageDir {
		t.Fatalf("resolveDeepSeekHarnessNpxPackageDir = %q, want %q", got, packageDir)
	}
}

func TestResolveDeepSeekHarnessNpxPackageDirEmptyWithoutCache(t *testing.T) {
	cacheRoot := filepath.Join(t.TempDir(), "empty-cache")
	t.Setenv("npm_config_cache", cacheRoot)
	if got := resolveDeepSeekHarnessNpxPackageDir(); got != "" {
		t.Fatalf("resolveDeepSeekHarnessNpxPackageDir = %q, want empty", got)
	}
}

func TestDetectZCodeClientFallsBackToUserHomeDir(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	homeDir := t.TempDir()
	originalHomeDirFunc := zCodeHomeDirFunc
	zCodeHomeDirFunc = func() string { return homeDir }
	t.Cleanup(func() { zCodeHomeDirFunc = originalHomeDirFunc })

	detected, path := detectZCodeClient()
	if !detected {
		t.Fatal("expected ZCode client to be detected via its user home directory")
	}
	if path != homeDir {
		t.Fatalf("detected client path = %q, want %q", path, homeDir)
	}
}

func TestDetectZCodeClientSkipsHomeDirWhenMissing(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	originalHomeDirFunc := zCodeHomeDirFunc
	zCodeHomeDirFunc = func() string { return "" }
	t.Cleanup(func() { zCodeHomeDirFunc = originalHomeDirFunc })

	if detected, path := detectZCodeClient(); detected || path != "" {
		t.Fatalf("home-directory fallback must not fire when missing, got (%t, %q)", detected, path)
	}
}

func TestZCodeStatusConnectedWhenOnlyHomeDirDetected(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)

	homeDir := t.TempDir()
	originalHomeDirFunc := zCodeHomeDirFunc
	zCodeHomeDirFunc = func() string { return homeDir }
	t.Cleanup(func() { zCodeHomeDirFunc = originalHomeDirFunc })

	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	if err := upsertExternalJSONMCPServerConfig(paths.ZCode, gonaviMCPServerID, executablePath, []string{"mcp-server"}, zCodeMCPClientSpec, service.serviceText); err != nil {
		t.Fatalf("upsertExternalJSONMCPServerConfig returned error: %v", err)
	}

	status := inspectExternalJSONMCPClientInstallStatus(zCodeMCPClientSpec, executablePath, []string{"mcp-server"}, nil, service.serviceText)
	if !status.ClientDetected || status.ClientPath != homeDir {
		t.Fatalf("expected ZCode detected via home directory, got %#v", status)
	}
	if !status.Installed || !status.MatchesCurrent {
		t.Fatalf("expected ZCode config to be reported as connected, got %#v", status)
	}
}

func TestDetectCursorClientFallsBackToUserHomeDir(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	homeDir := t.TempDir()
	originalHomeDirFunc := cursorHomeDirFunc
	cursorHomeDirFunc = func() string { return homeDir }
	t.Cleanup(func() { cursorHomeDirFunc = originalHomeDirFunc })

	detected, path := detectCursorClient()
	if !detected {
		t.Fatal("expected Cursor client to be detected via its user home directory")
	}
	if path != homeDir {
		t.Fatalf("detected client path = %q, want %q", path, homeDir)
	}
}

func TestDetectCursorClientSkipsHomeDirWhenMissing(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	originalHomeDirFunc := cursorHomeDirFunc
	cursorHomeDirFunc = func() string { return "" }
	t.Cleanup(func() { cursorHomeDirFunc = originalHomeDirFunc })

	if detected, path := detectCursorClient(); detected || path != "" {
		t.Fatalf("home-directory fallback must not fire when missing, got (%t, %q)", detected, path)
	}
}

func TestCursorStatusConnectedWhenOnlyHomeDirDetected(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)

	homeDir := t.TempDir()
	originalHomeDirFunc := cursorHomeDirFunc
	cursorHomeDirFunc = func() string { return homeDir }
	t.Cleanup(func() { cursorHomeDirFunc = originalHomeDirFunc })

	originalCLIPathFunc := localCLICommandPathFunc
	localCLICommandPathFunc = func(string) (string, error) { return "", errors.New("not found") }
	t.Cleanup(func() { localCLICommandPathFunc = originalCLIPathFunc })

	service := NewService()
	service.AISetLanguage(string(i18n.LanguageEnUS))
	if err := upsertExternalJSONMCPServerConfig(paths.Cursor, gonaviMCPServerID, executablePath, []string{"mcp-server"}, cursorMCPClientSpec, service.serviceText); err != nil {
		t.Fatalf("upsertExternalJSONMCPServerConfig returned error: %v", err)
	}

	status := inspectExternalJSONMCPClientInstallStatus(cursorMCPClientSpec, executablePath, []string{"mcp-server"}, nil, service.serviceText)
	if !status.ClientDetected || status.ClientPath != homeDir {
		t.Fatalf("expected Cursor detected via home directory, got %#v", status)
	}
	if !status.Installed || !status.MatchesCurrent {
		t.Fatalf("expected Cursor config to be reported as connected, got %#v", status)
	}
}
