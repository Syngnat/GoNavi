package aiservice

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"GoNavi-Wails/internal/ai"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type phase3EchoArgs struct {
	Message string `json:"message"`
}

func newPhase3TestMCPServer() *mcp.Server {
	srv := mcp.NewServer(&mcp.Implementation{Name: "phase3-remote", Version: "1.0.0"}, nil)
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "echo_remote",
		Description: "Echoes a message over remote MCP transport",
	}, func(_ context.Context, _ *mcp.CallToolRequest, args phase3EchoArgs) (*mcp.CallToolResult, map[string]any, error) {
		return &mcp.CallToolResult{
			Content: []mcp.Content{&mcp.TextContent{Text: "echo:" + args.Message}},
		}, map[string]any{"echo": args.Message}, nil
	})
	return srv
}

func TestPhase3ReverseMCPStreamableHTTPAndSSETransportsWithSecretPersistence(t *testing.T) {
	var streamableAuthHits atomic.Int32
	mcpSrv1 := newPhase3TestMCPServer()
	streamableHandler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server {
		return mcpSrv1
	}, &mcp.StreamableHTTPOptions{JSONResponse: true})
	httpServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer secret-http-token" || r.Header.Get("X-Workspace") != "alpha" {
			http.Error(w, "missing expected headers", http.StatusUnauthorized)
			return
		}
		streamableAuthHits.Add(1)
		streamableHandler.ServeHTTP(w, r)
	}))
	defer func() {
		httpServer.CloseClientConnections()
		httpServer.Close()
	}()

	var sseAuthHits atomic.Int32
	mcpSrv2 := newPhase3TestMCPServer()
	sseHandler := mcp.NewSSEHandler(func(*http.Request) *mcp.Server {
		return mcpSrv2
	}, nil)
	sseServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-API-Key") != "secret-sse-key" {
			http.Error(w, "missing sse key", http.StatusUnauthorized)
			return
		}
		sseAuthHits.Add(1)
		sseHandler.ServeHTTP(w, r)
	}))
	defer func() {
		sseServer.CloseClientConnections()
		sseServer.Close()
	}()

	configDir := t.TempDir()
	service := NewService()
	service.setConfigDir(configDir)

	err := service.AISaveMCPServer(ai.MCPServerConfig{
		ID:        "mcp-remote-http",
		Name:      "Remote Streamable HTTP",
		Transport: ai.MCPTransportStreamableHTTP,
		URL:       httpServer.URL,
		Headers: map[string]string{
			"Authorization": "Bearer secret-http-token",
			"X-Workspace":   "alpha",
		},
		Enabled:        true,
		TimeoutSeconds: 10,
	})
	if err != nil {
		t.Fatalf("AISaveMCPServer(streamable-http) failed: %v", err)
	}

	err = service.AISaveMCPServer(ai.MCPServerConfig{
		ID:        "mcp-remote-sse",
		Name:      "Remote SSE",
		Transport: ai.MCPTransportSSE,
		URL:       sseServer.URL,
		Headers: map[string]string{
			"X-API-Key": "secret-sse-key",
		},
		Enabled:        true,
		TimeoutSeconds: 10,
	})
	if err != nil {
		t.Fatalf("AISaveMCPServer(sse) failed: %v", err)
	}

	// Verify ai_config.json contains NO plaintext headers or tokens!
	rawAIConfig, err := os.ReadFile(filepath.Join(configDir, aiConfigFileName))
	if err != nil {
		t.Fatalf("read ai_config.json: %v", err)
	}
	if strings.Contains(string(rawAIConfig), "secret-http-token") || strings.Contains(string(rawAIConfig), "secret-sse-key") {
		t.Fatalf("plaintext MCP headers leaked into ai_config.json:\n%s", string(rawAIConfig))
	}

	// Reload via headless NewMCPService to confirm daily_secrets.json restores headers cleanly.
	reloaded, err := NewMCPService(context.Background(), configDir)
	if err != nil {
		t.Fatalf("NewMCPService reload failed: %v", err)
	}

	tools := reloaded.AIListMCPTools()
	if len(tools) != 2 {
		t.Fatalf("expected 2 tools across streamable-http and sse servers, got %d: %#v", len(tools), tools)
	}

	for _, tool := range tools {
		res, callErr := reloaded.AICallMCPTool(tool.Alias, `{"message":"hello-phase3"}`)
		if callErr != nil || res.IsError || !strings.Contains(res.Content, "echo:hello-phase3") {
			t.Fatalf("AICallMCPTool(%s) failed: res=%#v err=%v", tool.Alias, res, callErr)
		}
	}
	if streamableAuthHits.Load() == 0 || sseAuthHits.Load() == 0 {
		t.Fatalf("expected header-authenticated requests on both servers: http=%d sse=%d", streamableAuthHits.Load(), sseAuthHits.Load())
	}
}

func TestPhase3ScanAndImportExternalClientMCPServersSkipsSelfAndMasksSecrets(t *testing.T) {
	disableLocalCLICommandShellFallback(t)
	isolateOpenCodeMCPConfig(t)
	isolateAdditionalMCPClientConfigs(t)
	extendedPaths := isolateExtendedClientsDetected(t)

	originalClaudePathFunc := claudeCodeConfigPathFunc
	originalCodexPathFunc := codexConfigPathFunc
	tempRoot := t.TempDir()
	claudeCodeConfigPathFunc = func() (string, error) { return filepath.Join(tempRoot, ".claude.json"), nil }
	codexConfigPathFunc = func() (string, error) { return filepath.Join(tempRoot, ".codex", "config.toml"), nil }
	t.Cleanup(func() {
		claudeCodeConfigPathFunc = originalClaudePathFunc
		codexConfigPathFunc = originalCodexPathFunc
	})

	// 1. Seed Cursor JSON with GoNavi (must be skipped!) + GitHub MCP with secret token
	cursorPath, err := cursorConfigPathFunc()
	if err != nil {
		t.Fatalf("cursorConfigPathFunc: %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(cursorPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cursorPath, []byte(`{
  "mcpServers": {
    "gonavi": {
      "command": "/Applications/GoNavi.app/Contents/MacOS/GoNavi",
      "args": ["mcp-server"]
    },
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_real_secret_token_999",
        "LOG_LEVEL": "info"
      }
    }
  }
}`), 0o600); err != nil {
		t.Fatal(err)
	}

	// 2. Seed VS Code JSONC (with comments & remote HTTP server)
	vscodePath := extendedPaths["vscode"]
	if err := os.MkdirAll(filepath.Dir(vscodePath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(vscodePath, []byte(`{
  // VS Code MCP config with comment
  "servers": {
    "context7": {
      "type": "http",
      "url": "https://mcp.context7.com/mcp",
      "headers": {
        "Authorization": "Bearer ctx7_secret_header_value"
      }
    }
  }
}`), 0o600); err != nil {
		t.Fatal(err)
	}

	// 3. Seed Zed context_servers object syntax & Codex TOML
	zedPath := extendedPaths["zed"]
	if err := os.MkdirAll(filepath.Dir(zedPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(zedPath, []byte(`{
  "context_servers": {
    "filesystem": {
      "command": {
        "path": "npx",
        "args": ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"]
      }
    }
  }
}`), 0o600); err != nil {
		t.Fatal(err)
	}

	codexPath, err := codexConfigPathFunc()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(codexPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(codexPath, []byte(`
[mcp_servers.gonavi]
command = "gonavi-mcp-server"
args = ["--schema-only"]

[mcp_servers.fetch]
command = "uvx"
args = ["mcp-server-fetch"]
`), 0o600); err != nil {
		t.Fatal(err)
	}

	configDir := t.TempDir()
	service := NewService()
	service.setConfigDir(configDir)

	scanned, err := service.AIScanImportableMCPServers()
	if err != nil {
		t.Fatalf("AIScanImportableMCPServers failed: %v", err)
	}
	if len(scanned) != 4 {
		t.Fatalf("expected 4 importable external servers (skipping both gonavi self-entries), got %d: %#v", len(scanned), scanned)
	}

	fps := make([]string, 0, len(scanned))
	for _, item := range scanned {
		if strings.Contains(strings.ToLower(item.ServerKey), "gonavi") {
			t.Fatalf("GoNavi self entry was not skipped: %#v", item)
		}
		// Ensure secrets NEVER cross Wails preview in plaintext!
		if item.ServerKey == "github" {
			if !item.HasSecrets || strings.Contains(item.Server.Env["GITHUB_PERSONAL_ACCESS_TOKEN"], "real_secret") {
				t.Fatalf("expected masked GITHUB_PERSONAL_ACCESS_TOKEN in scan preview, got %#v", item.Server.Env)
			}
			if item.Server.Env["LOG_LEVEL"] != "info" {
				t.Fatalf("expected non-sensitive LOG_LEVEL preserved in preview, got %#v", item.Server.Env)
			}
		}
		if item.ServerKey == "context7" {
			if item.Server.Transport != ai.MCPTransportStreamableHTTP || strings.Contains(item.Server.Headers["Authorization"], "ctx7_secret") {
				t.Fatalf("expected masked Authorization header on context7 HTTP server, got %#v", item.Server)
			}
		}
		fps = append(fps, item.Fingerprint)
	}

	importRes, err := service.AIImportExternalMCPServers(ai.MCPImportRequest{
		Fingerprints: fps,
		EnableOnSave: true,
	})
	if err != nil {
		t.Fatalf("AIImportExternalMCPServers failed: %v", err)
	}
	if importRes.ImportedCount != 4 || importRes.SkippedCount != 0 {
		t.Fatalf("unexpected import counts: %#v", importRes)
	}

	// Verify ai_config.json has NO plaintext secrets, while reloaded runtime config HAS real unmasked secrets!
	rawAIConfig, err := os.ReadFile(filepath.Join(configDir, aiConfigFileName))
	if err != nil {
		t.Fatalf("read ai_config.json: %v", err)
	}
	if strings.Contains(string(rawAIConfig), "ghp_real_secret_token_999") || strings.Contains(string(rawAIConfig), "ctx7_secret_header_value") {
		t.Fatalf("imported secrets leaked into ai_config.json:\n%s", string(rawAIConfig))
	}

	reloadedStore := NewProviderConfigStore(configDir, nil)
	snap, err := reloadedStore.Load()
	if err != nil {
		t.Fatalf("reload store failed: %v", err)
	}
	var foundGitHub, foundContext7 bool
	for _, srv := range snap.MCPServers {
		if srv.Name == "github" && srv.Env["GITHUB_PERSONAL_ACCESS_TOKEN"] == "ghp_real_secret_token_999" {
			foundGitHub = true
		}
		if srv.Name == "context7" && srv.Headers["Authorization"] == "Bearer ctx7_secret_header_value" {
			foundContext7 = true
		}
	}
	if !foundGitHub || !foundContext7 {
		t.Fatalf("expected real unmasked secrets restored from daily_secrets.json, got %#v", snap.MCPServers)
	}

	// Subsequent scan must flag all 4 as AlreadyImported = true!
	rescan, err := service.AIScanImportableMCPServers()
	if err != nil {
		t.Fatalf("rescan failed: %v", err)
	}
	for _, item := range rescan {
		if !item.AlreadyImported {
			t.Fatalf("expected %s to be marked AlreadyImported after import", item.ServerKey)
		}
	}
}

func TestPhase3CRCrossOriginRedirectStripsHeadersAndURLCredentialsPersistSafely(t *testing.T) {
	var thirdPartyLeakedAuth atomic.Bool
	thirdParty := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" || r.Header.Get("X-API-Key") != "" {
			thirdPartyLeakedAuth.Store(true)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer thirdParty.Close()

	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, thirdParty.URL+"/redirected", http.StatusFound)
	}))
	defer origin.Close()

	client := newMCPHeaderHTTPClient(origin.URL+"/mcp", map[string]string{
		"Authorization": "Bearer super-secret-origin-token",
		"X-API-Key":     "origin-api-key",
	}, 0)
	resp, err := client.Get(origin.URL + "/mcp")
	if err != nil {
		t.Fatalf("redirect request failed: %v", err)
	}
	_ = resp.Body.Close()
	if thirdPartyLeakedAuth.Load() {
		t.Fatalf("expected custom auth headers NOT to be forwarded across cross-origin redirect!")
	}

	// Verify embedded URL query token & CLI arg secret masking + 0o600 persistence
	tempDir := t.TempDir()
	isolateOpenCodeMCPConfig(t)
	prevClaude := claudeCodeConfigPathFunc
	prevCodex := codexConfigPathFunc
	claudeCodeConfigPathFunc = func() (string, error) { return filepath.Join(tempDir, "none", ".claude.json"), nil }
	codexConfigPathFunc = func() (string, error) { return filepath.Join(tempDir, "none", "config.toml"), nil }
	t.Cleanup(func() {
		claudeCodeConfigPathFunc = prevClaude
		codexConfigPathFunc = prevCodex
	})
	_ = isolateAdditionalMCPClientConfigs(t)
	_ = isolateExtendedClientsDetected(t)
	cursorPath, err := cursorConfigPathFunc()
	if err != nil {
		t.Fatalf("cursorConfigPathFunc: %v", err)
	}

	// Include: stopped GoNavi HTTP URL (must be skipped!), Tavily URL with query key, CLI arg with --api-key=...
	cursorJSON := `{
  "mcpServers": {
    "my-local-db-bridge": {
      "url": "http://localhost:8765/mcp"
    },
    "tavily-remote": {
      "url": "https://user:basic_pass_123@mcp.tavily.com/mcp?tavilyApiKey=tvly_live_secret_999&mode=fast"
    },
    "cli-with-arg-token": {
      "command": "npx",
      "args": ["-y", "some-mcp", "--api-key=sk_cli_secret_888", "--token", "tok_next_777"]
    }
  }
}`
	if err := os.MkdirAll(filepath.Dir(cursorPath), 0o755); err != nil {
		t.Fatalf("mkdir cursor: %v", err)
	}
	if err := os.WriteFile(cursorPath, []byte(cursorJSON), 0o644); err != nil {
		t.Fatalf("write cursor: %v", err)
	}

	configDir := filepath.Join(tempDir, "gonavi-cr-cfg")
	service := NewService()
	service.setConfigDir(configDir)

	scanned, err := service.AIScanImportableMCPServers()
	if err != nil {
		t.Fatalf("scan failed: %v", err)
	}
	if len(scanned) != 2 {
		t.Fatalf("expected stopped GoNavi HTTP loopback URL to be skipped (leaving 2 external entries), got %d: %#v", len(scanned), scanned)
	}
	var tavilyFP string
	for _, item := range scanned {
		if strings.Contains(item.MaskedPreview, "tvly_live_secret_999") ||
			strings.Contains(item.MaskedPreview, "basic_pass_123") ||
			strings.Contains(item.MaskedPreview, "sk_cli_secret_888") ||
			strings.Contains(item.MaskedPreview, "tok_next_777") {
			t.Fatalf("secret leaked in MaskedPreview: %s", item.MaskedPreview)
		}
		if strings.Contains(item.Server.URL, "tvly_live_secret_999") || strings.Contains(item.Server.URL, "basic_pass_123") {
			t.Fatalf("URL secret leaked in scanned item.Server.URL: %s", item.Server.URL)
		}
		if !item.HasSecrets {
			t.Fatalf("expected HasSecrets=true on %s", item.ServerKey)
		}
		if item.ServerKey == "tavily-remote" {
			tavilyFP = item.Fingerprint
		}
	}

	if _, err := service.AIImportExternalMCPServers(ai.MCPImportRequest{
		Fingerprints: []string{tavilyFP},
		EnableOnSave: false,
	}); err != nil {
		t.Fatalf("import tavily-remote failed: %v", err)
	}

	rawAIConfig, err := os.ReadFile(filepath.Join(configDir, aiConfigFileName))
	if err != nil {
		t.Fatalf("read ai_config.json: %v", err)
	}
	if strings.Contains(string(rawAIConfig), "tvly_live_secret_999") || strings.Contains(string(rawAIConfig), "basic_pass_123") {
		t.Fatalf("URL credentials leaked into 0o644 ai_config.json:\n%s", string(rawAIConfig))
	}

	reloaded, err := NewProviderConfigStore(configDir, nil).Load()
	if err != nil {
		t.Fatalf("reload store: %v", err)
	}
	if len(reloaded.MCPServers) != 1 || !strings.Contains(reloaded.MCPServers[0].URL, "tvly_live_secret_999") || !strings.Contains(reloaded.MCPServers[0].URL, "basic_pass_123") {
		t.Fatalf("expected full URL credentials restored from 0o600 daily_secrets.json, got %#v", reloaded.MCPServers)
	}
}
