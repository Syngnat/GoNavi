package aiservice

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"GoNavi-Wails/internal/ai"
)

const workBuddyClientCommandName = "workbuddy"

var (
	workBuddyConfigPathFunc = resolveWorkBuddyConfigPath
	workBuddyHomeDirFunc    = resolveWorkBuddyHomeDir
)

var workBuddyMCPClientSpec = externalJSONMCPClientSpec{
	Client:      "workbuddy",
	DisplayName: "WorkBuddy",
	Category:    "desktop",
	CLICommand:  workBuddyClientCommandName,
	ConfigPathFunc: func() (string, error) {
		return workBuddyConfigPathFunc()
	},
	DetectFunc: func() (bool, string) {
		return detectWorkBuddyClient()
	},
	ServerPath:        []string{"mcpServers"},
	TransportType:     "stdio",
	HTTPTransportType: "streamable-http",
	SupportsHTTP:      true,
	DisabledKey:       "disabled",
}

// AIInstallWorkBuddyMCP writes GoNavi into WorkBuddy's user-level MCP config.
func (s *Service) AIInstallWorkBuddyMCP() (ai.MCPClientInstallResult, error) {
	return s.installExternalJSONMCPClient(workBuddyMCPClientSpec)
}

// resolveWorkBuddyConfigPath returns WorkBuddy's user-level MCP config path
// ($WORKBUDDY_HOME/mcp.json, defaulting to ~/.workbuddy/mcp.json).
func resolveWorkBuddyConfigPath() (string, error) {
	configRoot, err := resolveMCPClientConfigRoot("WORKBUDDY_HOME", ".workbuddy")
	if err != nil {
		return "", err
	}
	return filepath.Join(configRoot, "mcp.json"), nil
}

// detectWorkBuddyClient reports whether WorkBuddy is present on this machine.
// Desktop installs maintain ~/.workbuddy (or the platform application support
// directory) without adding a CLI command to PATH, so user-level data
// directories are checked before CLI commands and macOS app bundles.
func detectWorkBuddyClient() (bool, string) {
	if homeDir := workBuddyHomeDirFunc(); homeDir != "" {
		return true, homeDir
	}
	if detected, path := detectLocalCLICommand(workBuddyClientCommandName); detected {
		return true, path
	}
	if appPath := localMCPClientDesktopAppPathFunc(workBuddyClientCommandName); appPath != "" {
		return true, appPath
	}
	return false, ""
}

func resolveWorkBuddyHomeDir() string {
	if configPath, err := workBuddyConfigPathFunc(); err == nil {
		homeDir := filepath.Dir(configPath)
		if info, err := os.Stat(homeDir); err == nil && info.IsDir() {
			return filepath.Clean(homeDir)
		}
	}
	if strings.TrimSpace(os.Getenv("WORKBUDDY_HOME")) != "" {
		return ""
	}
	if appDir, err := resolvePlatformAppConfigDir("WorkBuddy"); err == nil {
		if info, err := os.Stat(appDir); err == nil && info.IsDir() {
			return filepath.Clean(appDir)
		}
	}
	return ""
}

func resolvePlatformAppConfigDir(appName string) (string, error) {
	appName = strings.TrimSpace(appName)
	switch runtime.GOOS {
	case "darwin":
		homeDir, err := resolveMCPClientUserHomeDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(homeDir, "Library", "Application Support", appName), nil
	case "windows":
		appData := strings.TrimSpace(os.Getenv("APPDATA"))
		if appData == "" {
			return "", errMCPClientUserHomeDirUnavailable
		}
		return filepath.Join(filepath.Clean(appData), appName), nil
	default:
		if xdgConfigHome := strings.TrimSpace(os.Getenv("XDG_CONFIG_HOME")); xdgConfigHome != "" {
			return filepath.Join(filepath.Clean(xdgConfigHome), appName), nil
		}
		homeDir, err := resolveMCPClientUserHomeDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(homeDir, ".config", appName), nil
	}
}
