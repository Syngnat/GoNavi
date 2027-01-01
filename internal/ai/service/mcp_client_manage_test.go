package aiservice

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/ai"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/tailscale/hujson"
)

func isolateExtendedClientsDetected(t *testing.T) map[string]string {
	t.Helper()
	originalPaths := extendedMCPClientPathOverrides
	originalDetects := extendedMCPClientDetectOverrides

	tempDir := t.TempDir()
	paths := make(map[string]string, len(extendedLocalJSONMCPClientSpecs))
	extendedMCPClientPathOverrides = make(map[string]func() (string, error), len(extendedLocalJSONMCPClientSpecs))
	extendedMCPClientDetectOverrides = make(map[string]func() (bool, string), len(extendedLocalJSONMCPClientSpecs))
	for _, spec := range extendedLocalJSONMCPClientSpecs {
		fileName := "mcp.json"
		if spec.Client == "zed" {
			fileName = "settings.json"
		}
		path := filepath.Join(tempDir, spec.Client, fileName)
		paths[spec.Client] = path
		extendedMCPClientPathOverrides[spec.Client] = func() (string, error) { return path, nil }
		detectPath := filepath.Dir(path)
		extendedMCPClientDetectOverrides[spec.Client] = func() (bool, string) { return true, detectPath }
	}
	t.Cleanup(func() {
		extendedMCPClientPathOverrides = originalPaths
		extendedMCPClientDetectOverrides = originalDetects
	})
	return paths
}

func TestAIInstallAndUninstallExtendedMCPClientsWithScopingAndJSONC(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	isolateAdditionalMCPClientConfigs(t)
	extendedPaths := isolateExtendedClientsDetected(t)
	executablePath := isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)

	// Seed VS Code mcp.json with JSONC comments and an unrelated server to verify comment preservation.
	vscodePath := extendedPaths["vscode"]
	if err := os.MkdirAll(filepath.Dir(vscodePath), 0o755); err != nil {
		t.Fatalf("mkdir vscode: %v", err)
	}
	if err := os.WriteFile(vscodePath, []byte(`{
  // existing user comment must survive
  "servers": {
    "other": { "type": "stdio", "command": "npx", "args": ["-y", "demo"], }
  }
}`), 0o644); err != nil {
		t.Fatalf("write vscode jsonc: %v", err)
	}

	service := NewService()
	for _, spec := range extendedLocalJSONMCPClientSpecs {
		t.Run(spec.Client, func(t *testing.T) {
			res, err := service.AIInstallMCPClient(ai.MCPClientInstallRequest{
				Client:               spec.Client,
				Transport:            "stdio",
				AccessMode:           "readonly",
				AllowedConnectionIDs: []string{"dev-mysql", "staging-pg"},
			})
			if err != nil {
				t.Fatalf("AIInstallMCPClient(%s) failed: %v", spec.Client, err)
			}
			if !res.Success || res.Client != spec.Client || res.Transport != "stdio" {
				t.Fatalf("unexpected install result: %#v", res)
			}
			wantArgs := []string{"mcp-server", "--access-mode", "readonly", "--allow-connections", "dev-mysql,staging-pg"}
			if !reflect.DeepEqual(res.Args, wantArgs) {
				t.Fatalf("expected scoped args %#v, got %#v", wantArgs, res.Args)
			}

			statuses := service.AIGetMCPClientInstallStatuses()
			var found *ai.MCPClientInstallStatus
			for i := range statuses {
				if statuses[i].Client == spec.Client {
					found = &statuses[i]
					break
				}
			}
			if found == nil {
				t.Fatalf("status missing for %s", spec.Client)
			}
			if !found.Installed || !found.MatchesCurrent || found.Transport != "stdio" {
				t.Fatalf("expected connected stdio status for %s, got %#v", spec.Client, found)
			}
			if found.AccessMode != "readonly" || !reflect.DeepEqual(found.AllowedConnectionIDs, []string{"dev-mysql", "staging-pg"}) {
				t.Fatalf("expected parsed scope metadata for %s, got %#v", spec.Client, found)
			}
			if found.Command != executablePath {
				t.Fatalf("expected executable %q, got %q", executablePath, found.Command)
			}

			// Verify uninstall removes only gonavi and preserves unrelated servers.
			uninstallRes, err := service.AIUninstallMCPClient(spec.Client)
			if err != nil {
				t.Fatalf("AIUninstallMCPClient(%s) failed: %v", spec.Client, err)
			}
			if !uninstallRes.Success {
				t.Fatalf("unexpected uninstall result: %#v", uninstallRes)
			}
			afterStatuses := service.AIGetMCPClientInstallStatuses()
			for _, st := range afterStatuses {
				if st.Client == spec.Client && st.Installed {
					t.Fatalf("expected %s to be uninstalled, got %#v", spec.Client, st)
				}
			}
		})
	}

	// Verify both JSONC comments and unrelated VS Code server survived install + uninstall.
	rawVSCode, err := os.ReadFile(vscodePath)
	if err != nil {
		t.Fatalf("read vscode config: %v", err)
	}
	if !strings.Contains(string(rawVSCode), "// existing user comment must survive") {
		t.Fatalf("expected VS Code JSONC comment to be preserved, got:\n%s", string(rawVSCode))
	}
	standardized, err := hujson.Standardize(rawVSCode)
	if err != nil {
		t.Fatalf("standardize vscode jsonc: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(standardized, &parsed); err != nil {
		t.Fatalf("unmarshal vscode config: %v", err)
	}
	servers := parsed["servers"].(map[string]any)
	if _, ok := servers["other"]; !ok {
		t.Fatalf("expected unrelated VS Code server to be preserved, got %#v", servers)
	}
	if _, ok := servers["gonavi"]; ok {
		t.Fatalf("expected gonavi server to be removed from VS Code config, got %#v", servers)
	}
}

func TestAIInstallMCPClientHTTPTransportValidationAndMatchesCurrent(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	isolateAdditionalMCPClientConfigs(t)
	extendedPaths := isolateExtendedClientsDetected(t)
	isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)

	service := NewService()
	// Clients without HTTP support must reject transport=http cleanly.
	for _, stdioOnlyClient := range []string{"claude-desktop", "codex", "grok-build"} {
		if _, err := service.AIInstallMCPClient(ai.MCPClientInstallRequest{
			Client:    stdioOnlyClient,
			Transport: "http",
		}); err == nil {
			t.Fatalf("expected HTTP install to fail for stdio-only client %s", stdioOnlyClient)
		}
	}

	// Attempting HTTP install when local HTTP server is stopped must fail clearly.
	if _, err := service.AIInstallMCPClient(ai.MCPClientInstallRequest{
		Client:    "vscode",
		Transport: "http",
	}); err == nil {
		t.Fatalf("expected HTTP install to fail when local MCP HTTP server is not running")
	}

	// Simulate running local HTTP MCP server.
	service.mcpHTTPMu.Lock()
	service.mcpHTTP = &mcpHTTPServerRuntime{
		status: ai.MCPHTTPServerStatus{
			Enabled:             true,
			Running:             true,
			Addr:                "127.0.0.1:8765",
			Path:                "/mcp",
			URL:                 "http://127.0.0.1:8765/mcp",
			Token:               "gnv_test_token",
			AuthorizationHeader: "Bearer gnv_test_token",
		},
	}
	service.mcpHTTPMu.Unlock()

	res, err := service.AIInstallMCPClient(ai.MCPClientInstallRequest{
		Client:    "vscode",
		Transport: "http",
	})
	if err != nil {
		t.Fatalf("AIInstallMCPClient(vscode, http) failed: %v", err)
	}
	if !res.Success || res.Transport != "http" || res.Command != "http://127.0.0.1:8765/mcp" {
		t.Fatalf("unexpected HTTP install result: %#v", res)
	}

	raw, err := os.ReadFile(extendedPaths["vscode"])
	if err != nil {
		t.Fatalf("read vscode config: %v", err)
	}
	standardized, err := hujson.Standardize(raw)
	if err != nil {
		t.Fatalf("standardize vscode HTTP config: %v", err)
	}
	var parsedVSCode map[string]any
	if err := json.Unmarshal(standardized, &parsedVSCode); err != nil {
		t.Fatalf("unmarshal vscode HTTP config: %v", err)
	}
	vsGonavi := parsedVSCode["servers"].(map[string]any)["gonavi"].(map[string]any)
	if vsGonavi["type"] != "http" || vsGonavi["headers"].(map[string]any)["Authorization"] != "Bearer gnv_test_token" {
		t.Fatalf("unexpected vscode HTTP config content:\n%s", string(raw))
	}

	// Running HTTP server matches current.
	findStatus := func(client string) ai.MCPClientInstallStatus {
		for _, st := range service.AIGetMCPClientInstallStatuses() {
			if st.Client == client {
				return st
			}
		}
		t.Fatalf("status not found for %s", client)
		return ai.MCPClientInstallStatus{}
	}
	vsStatus := findStatus("vscode")
	if !vsStatus.Installed || !vsStatus.MatchesCurrent || vsStatus.Transport != "http" {
		t.Fatalf("expected matched HTTP status for vscode, got %#v", vsStatus)
	}

	// Stopped HTTP server must NOT report MatchesCurrent=true even if URL/token match cached config.
	service.mcpHTTPMu.Lock()
	service.mcpHTTP = nil
	service.mcpHTTPMu.Unlock()
	if stoppedStatus := findStatus("vscode"); stoppedStatus.MatchesCurrent {
		t.Fatalf("expected stopped HTTP server not to match current, got %#v", stoppedStatus)
	}

	// matchesLocalMCPHTTPServer must fail closed on empty auth header.
	if matchesLocalMCPHTTPServer("http://127.0.0.1:8765/mcp", map[string]string{}, ai.MCPHTTPServerStatus{
		Running:             true,
		URL:                 "http://127.0.0.1:8765/mcp",
		AuthorizationHeader: "",
	}) {
		t.Fatalf("expected empty AuthorizationHeader not to match")
	}
}

func TestOpenCodeJSONCAndLayeredUninstallAndClaudeCodeUninstall(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	isolateAdditionalMCPClientConfigs(t)
	isolateExtendedClientsDetected(t)
	isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)

	// OpenCode layered config: gonavi in opencode.json, comment in opencode.jsonc.
	openCodeDir := t.TempDir()
	openCodeJSONPath := filepath.Join(openCodeDir, "opencode.json")
	openCodeJSONCPath := filepath.Join(openCodeDir, "opencode.jsonc")
	originalOpenCodePath := openCodeConfigPathFunc
	openCodeConfigPathFunc = func() (string, error) { return openCodeJSONCPath, nil }
	t.Cleanup(func() { openCodeConfigPathFunc = originalOpenCodePath })

	if err := os.WriteFile(openCodeJSONPath, []byte(`{"mcp":{"gonavi":{"type":"local","command":["GoNavi.exe","mcp-server"]}}}`), 0o644); err != nil {
		t.Fatalf("write opencode.json: %v", err)
	}
	if err := os.WriteFile(openCodeJSONCPath, []byte("{\n  // keep opencode comment\n  \"mcp\": {\n    \"other\": {\"type\": \"local\", \"command\": [\"npx\", \"demo\"]}\n  }\n}\n"), 0o644); err != nil {
		t.Fatalf("write opencode.jsonc: %v", err)
	}

	service := NewService()
	service.mcpHTTPMu.Lock()
	service.mcpHTTP = &mcpHTTPServerRuntime{
		status: ai.MCPHTTPServerStatus{
			Enabled:             true,
			Running:             true,
			URL:                 "http://127.0.0.1:8765/mcp",
			AuthorizationHeader: "Bearer gnv_opencode_token",
		},
	}
	service.mcpHTTPMu.Unlock()

	if _, err := service.AIInstallMCPClient(ai.MCPClientInstallRequest{
		Client:    "opencode",
		Transport: "http",
	}); err != nil {
		t.Fatalf("install opencode http: %v", err)
	}
	jsoncAfterInstall, err := os.ReadFile(openCodeJSONCPath)
	if err != nil {
		t.Fatalf("read opencode.jsonc: %v", err)
	}
	if !strings.Contains(string(jsoncAfterInstall), "// keep opencode comment") {
		t.Fatalf("expected opencode.jsonc comment preserved after HTTP install:\n%s", string(jsoncAfterInstall))
	}

	// Uninstall must remove gonavi from BOTH opencode.jsonc AND opencode.json!
	if _, err := service.AIUninstallMCPClient("opencode"); err != nil {
		t.Fatalf("uninstall opencode: %v", err)
	}
	for _, st := range service.AIGetMCPClientInstallStatuses() {
		if st.Client == "opencode" && st.Installed {
			t.Fatalf("expected opencode to be uninstalled across all layers, got %#v", st)
		}
	}
	jsoncAfterUninstall, err := os.ReadFile(openCodeJSONCPath)
	if err != nil {
		t.Fatalf("read opencode.jsonc after uninstall: %v", err)
	}
	if !strings.Contains(string(jsoncAfterUninstall), "// keep opencode comment") {
		t.Fatalf("expected opencode.jsonc comment preserved after uninstall:\n%s", string(jsoncAfterUninstall))
	}

	// Claude Code install + uninstall.
	claudePath := filepath.Join(t.TempDir(), ".claude.json")
	originalClaudePath := claudeCodeConfigPathFunc
	claudeCodeConfigPathFunc = func() (string, error) { return claudePath, nil }
	t.Cleanup(func() { claudeCodeConfigPathFunc = originalClaudePath })

	if _, err := service.AIInstallMCPClient(ai.MCPClientInstallRequest{
		Client:    "claude-code",
		Transport: "http",
	}); err != nil {
		t.Fatalf("install claude-code http: %v", err)
	}
	if _, err := service.AIUninstallMCPClient("claude-code"); err != nil {
		t.Fatalf("uninstall claude-code: %v", err)
	}
	for _, st := range service.AIGetMCPClientInstallStatuses() {
		if st.Client == "claude-code" && st.Installed {
			t.Fatalf("expected claude-code uninstalled, got %#v", st)
		}
	}
}

func TestRepairPreservesScopedMCPStdioArgs(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	isolateAdditionalMCPClientConfigs(t)
	extendedPaths := isolateExtendedClientsDetected(t)
	newExecutable := isolateAdditionalMCPClientExecutable(t)

	windsurfSpec, ok := findExtendedLocalJSONMCPClientSpec("windsurf")
	if !ok {
		t.Fatal("windsurf spec missing")
	}
	missingOldExecutable := filepath.Join(t.TempDir(), "old", "GoNavi.exe")
	if err := upsertExternalJSONMCPServerConfig(
		extendedPaths["windsurf"],
		gonaviMCPServerID,
		missingOldExecutable,
		[]string{"mcp-server", "--schema-only", "--allow-connections", "dev-1"},
		windsurfSpec,
	); err != nil {
		t.Fatalf("seed old windsurf config: %v", err)
	}

	service := NewService()
	if err := RepairInstalledLocalMCPClientConfigs(service); err != nil {
		t.Fatalf("RepairInstalledLocalMCPClientConfigs failed: %v", err)
	}

	cfg, found, err := readExternalJSONMCPServerConfig(extendedPaths["windsurf"], gonaviMCPServerID, windsurfSpec)
	if err != nil || !found {
		t.Fatalf("read repaired config failed: found=%v err=%v", found, err)
	}
	wantArgs := []string{"mcp-server", "--schema-only", "--allow-connections", "dev-1"}
	if cfg.Command != newExecutable || !reflect.DeepEqual(cfg.Args, wantArgs) {
		t.Fatalf("expected repaired command %q with preserved scope args %#v, got %q %#v", newExecutable, wantArgs, cfg.Command, cfg.Args)
	}
}

func TestUninstallTOMLInlineCommentsAndYAMLSiblingKeysPreserved(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	paths := isolateAdditionalMCPClientConfigs(t)
	originalCodexPath := codexConfigPathFunc
	codexPath := filepath.Join(t.TempDir(), "codex", "config.toml")
	codexConfigPathFunc = func() (string, error) { return codexPath, nil }
	t.Cleanup(func() { codexConfigPathFunc = originalCodexPath })

	if err := os.MkdirAll(filepath.Dir(codexPath), 0o755); err != nil {
		t.Fatalf("mkdir codex: %v", err)
	}
	// Regression test: inline comment on subsequent section header must NOT cause truncation!
	initialTOML := "[mcp_servers.gonavi] # managed by GoNavi\ncommand = \"GoNavi.exe\"\nargs = [\"mcp-server\"]\n\n[mcp_servers.other] # user comment\ncommand = \"npx\"\nargs = [\"-y\", \"demo\"]\n"
	if err := os.WriteFile(codexPath, []byte(initialTOML), 0o644); err != nil {
		t.Fatalf("write codex config: %v", err)
	}

	service := NewService()
	res, err := service.AIUninstallMCPClient("codex")
	if err != nil || !res.Success {
		t.Fatalf("AIUninstallMCPClient(codex) failed: res=%#v err=%v", res, err)
	}
	updatedTOML, err := os.ReadFile(codexPath)
	if err != nil {
		t.Fatalf("read codex config: %v", err)
	}
	if strings.Contains(string(updatedTOML), "[mcp_servers.gonavi]") || !strings.Contains(string(updatedTOML), "[mcp_servers.other] # user comment") {
		t.Fatalf("unexpected codex TOML after uninstall:\n%s", string(updatedTOML))
	}

	// Regression test: DeepSeek Harness YAML patch with sibling keys beside 'insert' preserves siblings.
	if err := os.MkdirAll(filepath.Dir(paths.DeepSeekHarness), 0o755); err != nil {
		t.Fatalf("mkdir dsh: %v", err)
	}
	seedYAML := "- target: mcp.servers\n  insert:\n    - id: gonavi-mcp\n      command: GoNavi.exe\n"
	if err := os.WriteFile(paths.DeepSeekHarness, []byte(seedYAML), 0o644); err != nil {
		t.Fatalf("write dsh yaml: %v", err)
	}
	if _, err := service.AIUninstallMCPClient("deepseek-harness"); err != nil {
		t.Fatalf("uninstall deepseek harness: %v", err)
	}
	rawYAML, err := os.ReadFile(paths.DeepSeekHarness)
	if err != nil {
		t.Fatalf("read deepseek yaml: %v", err)
	}
	if strings.Contains(string(rawYAML), deepSeekHarnessMCPEntryID) {
		t.Fatalf("expected gonavi-mcp removed from deepseek yaml:\n%s", string(rawYAML))
	}
	if !strings.Contains(string(rawYAML), "target: mcp.servers") {
		t.Fatalf("expected sibling patch key 'target' to be preserved:\n%s", string(rawYAML))
	}
}

func TestExtendedClientEnvPathResolvers(t *testing.T) {
	base := t.TempDir()
	t.Setenv("WINDSURF_HOME", filepath.Join(base, "windsurf"))
	t.Setenv("KIRO_HOME", filepath.Join(base, "kiro"))
	t.Setenv("GEMINI_CLI_HOME", filepath.Join(base, "gemini"))
	t.Setenv("QWEN_CODE_HOME", filepath.Join(base, "qwen"))
	t.Setenv("CODEBUDDY_HOME", filepath.Join(base, "codebuddy"))
	t.Setenv("LMSTUDIO_HOME", filepath.Join(base, "lmstudio"))

	cases := []struct {
		name string
		fn   func() (string, error)
		want string
	}{
		{"windsurf", resolveWindsurfConfigPath, filepath.Join(base, "windsurf", "mcp_config.json")},
		{"kiro", resolveKiroConfigPath, filepath.Join(base, "kiro", "settings", "mcp.json")},
		{"gemini", resolveGeminiCLIConfigPath, filepath.Join(base, "gemini", "settings.json")},
		{"qwen", resolveQwenCodeConfigPath, filepath.Join(base, "qwen", "settings.json")},
		{"codebuddy", resolveCodeBuddyConfigPath, filepath.Join(base, "codebuddy", "mcp.json")},
		{"lmstudio", resolveLMStudioConfigPath, filepath.Join(base, "lmstudio", "mcp.json")},
	}
	for _, tc := range cases {
		got, err := tc.fn()
		if err != nil {
			t.Fatalf("%s resolver failed: %v", tc.name, err)
		}
		if filepath.Clean(got) != filepath.Clean(tc.want) {
			t.Fatalf("%s path = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestAIVerifyLocalMCPServerRejectsUnknownTransportAndSupportsInMemory(t *testing.T) {
	service := NewService()
	badRes := service.AIVerifyLocalMCPServer(ai.MCPVerifyRequest{Transport: "sse"})
	if badRes.Success {
		t.Fatalf("expected unknown transport 'sse' to fail, got %#v", badRes)
	}

	server := mcp.NewServer(&mcp.Implementation{Name: "gonavi-ai", Version: "1.2.3"}, nil)
	mcp.AddTool(server, &mcp.Tool{Name: "get_connections", Description: "List connections"}, func(context.Context, *mcp.CallToolRequest, struct{}) (*mcp.CallToolResult, struct{}, error) {
		return &mcp.CallToolResult{}, struct{}{}, nil
	})
	mcp.AddTool(server, &mcp.Tool{Name: "inspect_source", Description: "Inspect source"}, func(context.Context, *mcp.CallToolRequest, struct{}) (*mcp.CallToolResult, struct{}, error) {
		return &mcp.CallToolResult{}, struct{}{}, nil
	})

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	clientTransport, serverTransport := mcp.NewInMemoryTransports()
	serverSession, err := server.Connect(ctx, serverTransport, nil)
	if err != nil {
		t.Fatalf("server connect: %v", err)
	}
	defer serverSession.Close()

	res := verifyMCPViaTransport(ctx, "stdio", "GoNavi.exe mcp-server", clientTransport, time.Now(), nil)
	if !res.Success || res.ToolCount != 2 || res.ServerName != "gonavi-ai" || res.ServerVersion != "1.2.3" {
		t.Fatalf("unexpected verify result: %#v", res)
	}
	if !reflect.DeepEqual(res.ToolNames, []string{"get_connections", "inspect_source"}) {
		t.Fatalf("unexpected sorted tool names: %#v", res.ToolNames)
	}
}

func TestAIInstallAndUninstallInjectsAndCleansGuideSkill(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	isolateAdditionalMCPClientConfigs(t)
	isolateExtendedClientsDetected(t)
	isolateAdditionalMCPClientExecutable(t)
	mockLocalMCPClientCommandsDetected(t)

	guideRoot := t.TempDir()
	origOverride := mcpGuideSkillPathOverride
	mcpGuideSkillPathOverride = func(client string, _ string) (string, error) {
		switch client {
		case "cursor":
			return filepath.Join(guideRoot, "cursor", "rules", "gonavi-mcp-guide.mdc"), nil
		case "claude-code":
			return filepath.Join(guideRoot, "claude", "skills", gonaviMCPGuideSkillDirName, "SKILL.md"), nil
		default:
			return filepath.Join(guideRoot, client, "gonavi-mcp-guide.md"), nil
		}
	}
	t.Cleanup(func() { mcpGuideSkillPathOverride = origOverride })

	service := NewService()
	cases := []struct {
		client  string
		wantSub string
	}{
		{"cursor", "alwaysApply: false"},
		{"claude-code", "name: gonavi-mcp-guide"},
		{"vscode", "GoNavi MCP Database Workflow Guide"},
	}
	for _, tc := range cases {
		res, err := service.AIInstallMCPClient(ai.MCPClientInstallRequest{
			Client:           tc.client,
			Transport:        "stdio",
			InjectGuideSkill: true,
		})
		if err != nil {
			t.Fatalf("install %s with guide skill failed: %v", tc.client, err)
		}
		if strings.TrimSpace(res.GuidePath) == "" {
			t.Fatalf("expected non-empty GuidePath for %s", tc.client)
		}
		content, err := os.ReadFile(res.GuidePath)
		if err != nil {
			t.Fatalf("read guide file for %s: %v", tc.client, err)
		}
		if !strings.Contains(string(content), tc.wantSub) {
			t.Fatalf("guide content for %s missing %q:\n%s", tc.client, tc.wantSub, string(content))
		}
		if _, err := service.AIUninstallMCPClient(tc.client); err != nil {
			t.Fatalf("uninstall %s failed: %v", tc.client, err)
		}
		if _, err := os.Stat(res.GuidePath); !os.IsNotExist(err) {
			t.Fatalf("expected guide file %s to be cleaned up on uninstall", res.GuidePath)
		}
	}
}
