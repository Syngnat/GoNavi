package aiservice

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// extendedMCPClientPathOverrides allows unit tests to redirect any extended
// client config path into a temporary directory without mutating real user configs.
var extendedMCPClientPathOverrides map[string]func() (string, error)

// extendedMCPClientDetectOverrides allows unit tests to override client
// presence detection deterministically across host environments.
var extendedMCPClientDetectOverrides map[string]func() (bool, string)

type remoteMCPClientDef struct {
	Client      string
	DisplayName string
}

var remoteMCPClientDefs = []remoteMCPClientDef{
	{Client: "openclaw", DisplayName: "OpenClaw"},
	{Client: "hermans", DisplayName: "Hermans"},
	{Client: "dify", DisplayName: "Dify"},
	{Client: "n8n", DisplayName: "n8n"},
	{Client: "coze", DisplayName: "Coze"},
	{Client: "generic-http", DisplayName: "Streamable HTTP / .mcp.json"},
}

var extendedLocalJSONMCPClientSpecs = []externalJSONMCPClientSpec{
	{
		Client:            "claude-desktop",
		DisplayName:       "Claude Desktop",
		Category:          "desktop",
		CLICommand:        "claude-desktop",
		ConfigPathFunc:    extendedConfigPath("claude-desktop", claudeDesktopConfigPath),
		DetectFunc:        extendedDetect("claude-desktop", detectClaudeDesktopClient),
		ServerPath:        []string{"mcpServers"},
		SupportsHTTP:      false,
		HTTPTransportType: "streamable-http",
	},
	{
		Client:            "vscode",
		DisplayName:       "VS Code",
		Category:          "ide",
		CLICommand:        "code",
		ConfigPathFunc:    extendedConfigPath("vscode", func() (string, error) { return resolveAppUserMCPConfigPath("Code") }),
		DetectFunc:        extendedDetect("vscode", func() (bool, string) { return detectAppUserClient("Code", "code", "Visual Studio Code") }),
		ServerPath:        []string{"servers"},
		TransportType:     "stdio",
		HTTPTransportType: "http",
		SupportsHTTP:      true,
		AllowJSONC:        true,
	},
	{
		Client:         "vscode-insiders",
		DisplayName:    "VS Code Insiders",
		Category:       "ide",
		CLICommand:     "code-insiders",
		ConfigPathFunc: extendedConfigPath("vscode-insiders", func() (string, error) { return resolveAppUserMCPConfigPath("Code - Insiders") }),
		DetectFunc: extendedDetect("vscode-insiders", func() (bool, string) {
			return detectAppUserClient("Code - Insiders", "code-insiders", "Visual Studio Code - Insiders")
		}),
		ServerPath:        []string{"servers"},
		TransportType:     "stdio",
		HTTPTransportType: "http",
		SupportsHTTP:      true,
		AllowJSONC:        true,
	},
	{
		Client:            "windsurf",
		DisplayName:       "Windsurf",
		Category:          "ide",
		CLICommand:        "windsurf",
		ConfigPathFunc:    extendedConfigPath("windsurf", resolveWindsurfConfigPath),
		DetectFunc:        extendedDetect("windsurf", detectWindsurfClient),
		ServerPath:        []string{"mcpServers"},
		HTTPTransportType: "streamable-http",
		SupportsHTTP:      true,
	},
	{
		Client:            "trae",
		DisplayName:       "Trae",
		Category:          "ide",
		CLICommand:        "trae",
		ConfigPathFunc:    extendedConfigPath("trae", func() (string, error) { return resolveAppUserMCPConfigPath("Trae") }),
		DetectFunc:        extendedDetect("trae", func() (bool, string) { return detectAppUserClient("Trae", "trae", "Trae") }),
		ServerPath:        []string{"mcpServers"},
		HTTPTransportType: "streamable-http",
		SupportsHTTP:      true,
	},
	{
		Client:            "trae-cn",
		DisplayName:       "Trae CN",
		Category:          "ide",
		CLICommand:        "trae-cn",
		ConfigPathFunc:    extendedConfigPath("trae-cn", func() (string, error) { return resolveAppUserMCPConfigPath("Trae CN") }),
		DetectFunc:        extendedDetect("trae-cn", func() (bool, string) { return detectAppUserClient("Trae CN", "trae-cn", "Trae CN") }),
		ServerPath:        []string{"mcpServers"},
		HTTPTransportType: "streamable-http",
		SupportsHTTP:      true,
	},
	{
		Client:            "kiro",
		DisplayName:       "Kiro",
		Category:          "ide",
		CLICommand:        "kiro",
		ConfigPathFunc:    extendedConfigPath("kiro", resolveKiroConfigPath),
		DetectFunc:        extendedDetect("kiro", detectKiroClient),
		ServerPath:        []string{"mcpServers"},
		DisabledKey:       "disabled",
		HTTPTransportType: "streamable-http",
		SupportsHTTP:      true,
	},
	{
		Client:            "zed",
		DisplayName:       "Zed",
		Category:          "ide",
		CLICommand:        "zed",
		ConfigPathFunc:    extendedConfigPath("zed", resolveZedConfigPath),
		DetectFunc:        extendedDetect("zed", detectZedClient),
		ServerPath:        []string{"context_servers"},
		HTTPTransportType: "streamable-http",
		SupportsHTTP:      true,
		AllowJSONC:        true,
	},
	{
		Client:            "gemini-cli",
		DisplayName:       "Gemini CLI",
		Category:          "cli",
		CLICommand:        "gemini",
		ConfigPathFunc:    extendedConfigPath("gemini-cli", resolveGeminiCLIConfigPath),
		DetectFunc:        extendedDetect("gemini-cli", detectGeminiCLIClient),
		ServerPath:        []string{"mcpServers"},
		HTTPTransportType: "http",
		SupportsHTTP:      true,
	},
	{
		Client:            "qwen-code",
		DisplayName:       "Qwen Code",
		Category:          "cli",
		CLICommand:        "qwen",
		ConfigPathFunc:    extendedConfigPath("qwen-code", resolveQwenCodeConfigPath),
		DetectFunc:        extendedDetect("qwen-code", detectQwenCodeClient),
		ServerPath:        []string{"mcpServers"},
		HTTPTransportType: "http",
		SupportsHTTP:      true,
	},
	{
		Client:            "codebuddy",
		DisplayName:       "CodeBuddy",
		Category:          "cli",
		CLICommand:        "codebuddy",
		ConfigPathFunc:    extendedConfigPath("codebuddy", resolveCodeBuddyConfigPath),
		DetectFunc:        extendedDetect("codebuddy", detectCodeBuddyClient),
		ServerPath:        []string{"mcpServers"},
		HTTPTransportType: "streamable-http",
		SupportsHTTP:      true,
	},
	{
		Client:      "cline",
		DisplayName: "Cline",
		Category:    "plugin",
		CLICommand:  "code",
		ConfigPathFunc: extendedConfigPath("cline", func() (string, error) {
			return resolveVSCodeExtensionMCPPath("saoudrizwan.claude-dev", "cline_mcp_settings.json")
		}),
		DetectFunc:        extendedDetect("cline", func() (bool, string) { return detectVSCodeExtensionStorage("saoudrizwan.claude-dev") }),
		ServerPath:        []string{"mcpServers"},
		DisabledKey:       "disabled",
		HTTPTransportType: "streamableHttp",
		SupportsHTTP:      true,
	},
	{
		Client:      "roo-code",
		DisplayName: "Roo Code",
		Category:    "plugin",
		CLICommand:  "code",
		ConfigPathFunc: extendedConfigPath("roo-code", func() (string, error) {
			return resolveVSCodeExtensionMCPPath("rooveterinaryinc.roo-cline", "mcp_settings.json")
		}),
		DetectFunc:        extendedDetect("roo-code", func() (bool, string) { return detectVSCodeExtensionStorage("rooveterinaryinc.roo-cline") }),
		ServerPath:        []string{"mcpServers"},
		DisabledKey:       "disabled",
		HTTPTransportType: "streamable-http",
		SupportsHTTP:      true,
	},
	{
		Client:      "kilo-code",
		DisplayName: "Kilo Code",
		Category:    "plugin",
		CLICommand:  "code",
		ConfigPathFunc: extendedConfigPath("kilo-code", func() (string, error) {
			return resolveVSCodeExtensionMCPPath("kilocode.kilo-code", "mcp_settings.json")
		}),
		DetectFunc:        extendedDetect("kilo-code", func() (bool, string) { return detectVSCodeExtensionStorage("kilocode.kilo-code") }),
		ServerPath:        []string{"mcpServers"},
		DisabledKey:       "disabled",
		HTTPTransportType: "streamable-http",
		SupportsHTTP:      true,
	},
	{
		Client:            "lm-studio",
		DisplayName:       "LM Studio",
		Category:          "desktop",
		CLICommand:        "lms",
		ConfigPathFunc:    extendedConfigPath("lm-studio", resolveLMStudioConfigPath),
		DetectFunc:        extendedDetect("lm-studio", detectLMStudioClient),
		ServerPath:        []string{"mcpServers"},
		HTTPTransportType: "streamable-http",
		SupportsHTTP:      true,
	},
}

func findExtendedLocalJSONMCPClientSpec(client string) (externalJSONMCPClientSpec, bool) {
	key := strings.ToLower(strings.TrimSpace(client))
	for _, spec := range extendedLocalJSONMCPClientSpecs {
		if spec.Client == key {
			return spec, true
		}
	}
	return externalJSONMCPClientSpec{}, false
}

func extendedConfigPath(client string, fallback func() (string, error)) func() (string, error) {
	return func() (string, error) {
		if override, ok := extendedMCPClientPathOverrides[client]; ok && override != nil {
			return override()
		}
		return fallback()
	}
}

func extendedDetect(client string, fallback func() (bool, string)) func() (bool, string) {
	return func() (bool, string) {
		if override, ok := extendedMCPClientDetectOverrides[client]; ok && override != nil {
			return override()
		}
		return fallback()
	}
}

func resolveAppUserMCPConfigPath(appName string) (string, error) {
	appDir, err := resolvePlatformAppConfigDir(appName)
	if err != nil {
		return "", err
	}
	return filepath.Join(appDir, "User", "mcp.json"), nil
}

func detectAppUserClient(appName string, cliCommand string, macAppName string) (bool, string) {
	if appDir, err := resolvePlatformAppConfigDir(appName); err == nil {
		userDir := filepath.Join(appDir, "User")
		if isExistingDir(userDir) {
			return true, filepath.Clean(userDir)
		}
		if isExistingDir(appDir) {
			return true, filepath.Clean(appDir)
		}
	}
	if cliCommand != "" {
		if detected, path := detectLocalCLICommand(cliCommand); detected {
			return true, path
		}
	}
	if macAppName != "" {
		if appPath := detectMacOSAppBundleByName(macAppName); appPath != "" {
			return true, appPath
		}
	}
	return false, ""
}

func detectClaudeDesktopClient() (bool, string) {
	if configPath, err := claudeDesktopConfigPathFunc(); err == nil {
		if info, statErr := os.Stat(configPath); statErr == nil && !info.IsDir() {
			return true, filepath.Clean(configPath)
		}
		if dir := filepath.Dir(configPath); isExistingDir(dir) {
			return true, filepath.Clean(dir)
		}
	}
	if runtime.GOOS == "windows" {
		if localAppData := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); localAppData != "" {
			candidate := filepath.Join(filepath.Clean(localAppData), "AnthropicClaude")
			if isExistingDir(candidate) {
				return true, candidate
			}
		}
	}
	if appPath := localMCPClientDesktopAppPathFunc(claudeCodeClientCommandName); appPath != "" {
		return true, appPath
	}
	return false, ""
}

func resolveWindsurfConfigPath() (string, error) {
	if custom := strings.TrimSpace(os.Getenv("WINDSURF_HOME")); custom != "" {
		return filepath.Join(filepath.Clean(custom), "mcp_config.json"), nil
	}
	homeDir, err := resolveMCPClientUserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(homeDir, ".codeium", "windsurf", "mcp_config.json"), nil
}

func detectWindsurfClient() (bool, string) {
	if configPath, err := resolveWindsurfConfigPath(); err == nil {
		if dir := filepath.Dir(configPath); isExistingDir(dir) {
			return true, filepath.Clean(dir)
		}
	}
	if detected, path := detectLocalCLICommand("windsurf"); detected {
		return true, path
	}
	if appPath := detectMacOSAppBundleByName("Windsurf"); appPath != "" {
		return true, appPath
	}
	return false, ""
}

func resolveKiroConfigPath() (string, error) {
	configRoot, err := resolveMCPClientConfigRoot("KIRO_HOME", ".kiro")
	if err != nil {
		return "", err
	}
	return filepath.Join(configRoot, "settings", "mcp.json"), nil
}

func detectKiroClient() (bool, string) {
	if configPath, err := resolveKiroConfigPath(); err == nil {
		homeDir := filepath.Dir(filepath.Dir(configPath))
		if isExistingDir(homeDir) {
			return true, filepath.Clean(homeDir)
		}
	}
	if detected, path := detectLocalCLICommand("kiro"); detected {
		return true, path
	}
	if appPath := detectMacOSAppBundleByName("Kiro"); appPath != "" {
		return true, appPath
	}
	return false, ""
}

func resolveZedConfigPath() (string, error) {
	if runtime.GOOS == "windows" {
		appDir, err := resolvePlatformAppConfigDir("Zed")
		if err != nil {
			return "", err
		}
		return filepath.Join(appDir, "settings.json"), nil
	}
	if xdgConfigHome := strings.TrimSpace(os.Getenv("XDG_CONFIG_HOME")); xdgConfigHome != "" {
		return filepath.Join(filepath.Clean(xdgConfigHome), "zed", "settings.json"), nil
	}
	homeDir, err := resolveMCPClientUserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(homeDir, ".config", "zed", "settings.json"), nil
}

func detectZedClient() (bool, string) {
	if configPath, err := resolveZedConfigPath(); err == nil {
		if dir := filepath.Dir(configPath); isExistingDir(dir) {
			return true, filepath.Clean(dir)
		}
	}
	if detected, path := detectLocalCLICommand("zed"); detected {
		return true, path
	}
	if appPath := detectMacOSAppBundleByName("Zed"); appPath != "" {
		return true, appPath
	}
	return false, ""
}

func resolveGeminiCLIConfigPath() (string, error) {
	configRoot, err := resolveMCPClientConfigRoot("GEMINI_CLI_HOME", ".gemini")
	if err != nil {
		return "", err
	}
	return filepath.Join(configRoot, "settings.json"), nil
}

func detectGeminiCLIClient() (bool, string) {
	if detected, path := detectLocalCLICommand("gemini"); detected {
		return true, path
	}
	if configPath, err := resolveGeminiCLIConfigPath(); err == nil {
		if info, statErr := os.Stat(configPath); statErr == nil && !info.IsDir() {
			return true, filepath.Clean(configPath)
		}
	}
	return false, ""
}

func resolveQwenCodeConfigPath() (string, error) {
	configRoot, err := resolveMCPClientConfigRoot("QWEN_CODE_HOME", ".qwen")
	if err != nil {
		return "", err
	}
	return filepath.Join(configRoot, "settings.json"), nil
}

func detectQwenCodeClient() (bool, string) {
	if detected, path := detectLocalCLICommand("qwen"); detected {
		return true, path
	}
	if configPath, err := resolveQwenCodeConfigPath(); err == nil {
		if dir := filepath.Dir(configPath); isExistingDir(dir) {
			return true, filepath.Clean(dir)
		}
	}
	return false, ""
}

func resolveCodeBuddyConfigPath() (string, error) {
	configRoot, err := resolveMCPClientConfigRoot("CODEBUDDY_HOME", ".codebuddy")
	if err != nil {
		return "", err
	}
	return filepath.Join(configRoot, "mcp.json"), nil
}

func detectCodeBuddyClient() (bool, string) {
	if detected, path := detectLocalCLICommand("codebuddy"); detected {
		return true, path
	}
	if configPath, err := resolveCodeBuddyConfigPath(); err == nil {
		if dir := filepath.Dir(configPath); isExistingDir(dir) {
			return true, filepath.Clean(dir)
		}
	}
	if appPath := detectMacOSAppBundleByName("CodeBuddy"); appPath != "" {
		return true, appPath
	}
	return false, ""
}

func resolveVSCodeExtensionMCPPath(extensionID string, fileName string) (string, error) {
	appDir, err := resolvePlatformAppConfigDir("Code")
	if err != nil {
		return "", err
	}
	return filepath.Join(appDir, "User", "globalStorage", extensionID, "settings", fileName), nil
}

func detectVSCodeExtensionStorage(extensionID string) (bool, string) {
	appDir, err := resolvePlatformAppConfigDir("Code")
	if err != nil {
		return false, ""
	}
	extDir := filepath.Join(appDir, "User", "globalStorage", extensionID)
	if isExistingDir(extDir) {
		return true, filepath.Clean(extDir)
	}
	return false, ""
}

func resolveLMStudioConfigPath() (string, error) {
	configRoot, err := resolveMCPClientConfigRoot("LMSTUDIO_HOME", ".lmstudio")
	if err != nil {
		return "", err
	}
	return filepath.Join(configRoot, "mcp.json"), nil
}

func detectLMStudioClient() (bool, string) {
	if configPath, err := resolveLMStudioConfigPath(); err == nil {
		if dir := filepath.Dir(configPath); isExistingDir(dir) {
			return true, filepath.Clean(dir)
		}
	}
	if detected, path := detectLocalCLICommand("lms"); detected {
		return true, path
	}
	if appPath := detectMacOSAppBundleByName("LM Studio"); appPath != "" {
		return true, appPath
	}
	return false, ""
}

func detectMacOSAppBundleByName(appName string) string {
	appName = strings.TrimSpace(appName)
	if appName == "" || runtime.GOOS != "darwin" {
		return ""
	}
	candidates := []string{
		filepath.Join("/Applications", appName+".app"),
	}
	if homeDir, err := resolveMCPClientUserHomeDir(); err == nil && strings.TrimSpace(homeDir) != "" {
		candidates = append(candidates, filepath.Join(homeDir, "Applications", appName+".app"))
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && info.IsDir() {
			return candidate
		}
	}
	return ""
}
