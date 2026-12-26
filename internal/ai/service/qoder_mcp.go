package aiservice

import (
	"os"
	"path/filepath"
	"strings"

	"GoNavi-Wails/internal/ai"
)

const (
	qoderClientCommandName = "qodercli"
	qoderCLICNCommandName  = "qoderclicn"
	qoderIDECommandName    = "qoder"
)

var (
	qoderConfigPathFunc    = resolveQoderConfigPath
	qoderHomeDirFunc       = resolveQoderHomeDir
	qoderIDEConfigPathFunc = resolveQoderIDEConfigPath
	qoderCLIConfigPathFunc = resolveQoderCLIConfigPath
)

var qoderMCPClientSpec = externalJSONMCPClientSpec{
	Client:      "qoder",
	DisplayName: "Qoder",
	Category:    "ide",
	CLICommand:  qoderClientCommandName,
	ConfigPathFunc: func() (string, error) {
		return qoderConfigPathFunc()
	},
	DetectFunc: func() (bool, string) {
		return detectQoderClient()
	},
	ServerPath:        []string{"mcpServers"},
	TransportType:     "stdio",
	HTTPTransportType: "streamable-http",
	SupportsHTTP:      true,
	DisabledKey:       "disabled",
}

// AIInstallQoderMCP writes GoNavi into Qoder's user-level MCP config.
func (s *Service) AIInstallQoderMCP() (ai.MCPClientInstallResult, error) {
	return s.installExternalJSONMCPClient(qoderMCPClientSpec)
}

func resolveQoderIDEConfigPath() (string, error) {
	appDir, err := resolvePlatformAppConfigDir("Qoder")
	if err != nil {
		return "", err
	}
	return filepath.Join(appDir, "SharedClientCache", "mcp.json"), nil
}

func resolveQoderCLIConfigPath() (string, error) {
	configRoot, err := resolveMCPClientConfigRoot("QODER_CONFIG_DIR", ".qoder")
	if err != nil {
		return "", err
	}
	return filepath.Join(configRoot, "settings.json"), nil
}

// resolveQoderConfigPath resolves Qoder's user-level MCP config path.
// Explicit QODER_CONFIG_DIR targets Qoder CLI (<dir>/settings.json). Otherwise
// Qoder IDE's SharedClientCache/mcp.json is preferred when the IDE installation
// or its config file is present; standalone Qoder CLI installs resolve to
// ~/.qoder/settings.json.
func resolveQoderConfigPath() (string, error) {
	if strings.TrimSpace(os.Getenv("QODER_CONFIG_DIR")) != "" {
		return qoderCLIConfigPathFunc()
	}

	idePath, ideErr := qoderIDEConfigPathFunc()
	cliPath, cliErr := qoderCLIConfigPathFunc()

	if ideErr == nil {
		if info, err := os.Stat(idePath); err == nil && !info.IsDir() {
			return idePath, nil
		}
		sharedCacheDir := filepath.Dir(idePath)
		appDir := filepath.Dir(sharedCacheDir)
		if isExistingDir(sharedCacheDir) || isExistingDir(appDir) || localMCPClientDesktopAppPathFunc(qoderClientCommandName) != "" {
			return idePath, nil
		}
	}

	if cliErr == nil {
		if info, err := os.Stat(cliPath); err == nil && !info.IsDir() {
			return cliPath, nil
		}
		if isExistingDir(filepath.Dir(cliPath)) {
			return cliPath, nil
		}
		if detected, _ := detectLocalCLICommand(qoderClientCommandName); detected {
			return cliPath, nil
		}
		if detected, _ := detectLocalCLICommand(qoderCLICNCommandName); detected {
			return cliPath, nil
		}
	}

	if ideErr == nil {
		return idePath, nil
	}
	return cliPath, cliErr
}

// detectQoderClient reports whether Qoder IDE or Qoder CLI is installed.
func detectQoderClient() (bool, string) {
	if homeDir := qoderHomeDirFunc(); homeDir != "" {
		return true, homeDir
	}
	for _, commandName := range []string{qoderClientCommandName, qoderCLICNCommandName, qoderIDECommandName} {
		if detected, path := detectLocalCLICommand(commandName); detected {
			return true, path
		}
	}
	if appPath := localMCPClientDesktopAppPathFunc(qoderClientCommandName); appPath != "" {
		return true, appPath
	}
	return false, ""
}

func resolveQoderHomeDir() string {
	if configDir := strings.TrimSpace(os.Getenv("QODER_CONFIG_DIR")); configDir != "" {
		cleaned := filepath.Clean(configDir)
		if isExistingDir(cleaned) {
			return cleaned
		}
		return ""
	}
	if idePath, err := qoderIDEConfigPathFunc(); err == nil {
		sharedCacheDir := filepath.Dir(idePath)
		if isExistingDir(sharedCacheDir) {
			return filepath.Clean(sharedCacheDir)
		}
		appDir := filepath.Dir(sharedCacheDir)
		if isExistingDir(appDir) {
			return filepath.Clean(appDir)
		}
	}
	if cliPath, err := qoderCLIConfigPathFunc(); err == nil {
		cliDir := filepath.Dir(cliPath)
		if isExistingDir(cliDir) {
			return filepath.Clean(cliDir)
		}
	}
	return ""
}

func isExistingDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}
