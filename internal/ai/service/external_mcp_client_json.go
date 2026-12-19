package aiservice

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"GoNavi-Wails/internal/ai"
)

const (
	zCodeClientCommandName       = "zcode"
	kimiCodeClientCommandName    = "kimi"
	cursorClientCommandName      = "cursor"
	cursorAgentCommandName       = "cursor-agent"
	antigravityClientCommandName = "agy"
	antigravityIDECommandName    = "antigravity"
)

var zCodeConfigPathFunc = resolveZCodeConfigPath
var kimiCodeConfigPathFunc = resolveKimiCodeConfigPath
var cursorConfigPathFunc = resolveCursorConfigPath
var antigravityConfigPathFunc = resolveAntigravityConfigPath
var zCodeClientDetectFunc = detectZCodeClient
var zCodeHomeDirFunc = resolveZCodeHomeDir
var cursorHomeDirFunc = resolveCursorHomeDir
var antigravityHomeDirFunc = resolveAntigravityHomeDir

type externalJSONMCPClientSpec struct {
	Client         string
	DisplayName    string
	CLICommand     string
	ConfigPathFunc func() (string, error)
	DetectFunc     func() (bool, string)
	ServerPath     []string
	TransportType  string
	EnabledKey     string
	DisabledKey    string
}

type externalJSONMCPServerConfig struct {
	Type    string
	Command string
	Args    []string
	Enabled bool
}

var zCodeMCPClientSpec = externalJSONMCPClientSpec{
	Client:      "zcode",
	DisplayName: "ZCode",
	CLICommand:  zCodeClientCommandName,
	ConfigPathFunc: func() (string, error) {
		return zCodeConfigPathFunc()
	},
	DetectFunc: func() (bool, string) {
		return zCodeClientDetectFunc()
	},
	ServerPath: []string{"mcp", "servers"},
	EnabledKey: "enable",
}

var kimiCodeMCPClientSpec = externalJSONMCPClientSpec{
	Client:      "kimi",
	DisplayName: "Kimi Code",
	CLICommand:  kimiCodeClientCommandName,
	ConfigPathFunc: func() (string, error) {
		return kimiCodeConfigPathFunc()
	},
	ServerPath: []string{"mcpServers"},
	EnabledKey: "enabled",
}

var cursorMCPClientSpec = externalJSONMCPClientSpec{
	Client:      "cursor",
	DisplayName: "Cursor",
	CLICommand:  cursorClientCommandName,
	ConfigPathFunc: func() (string, error) {
		return cursorConfigPathFunc()
	},
	DetectFunc: func() (bool, string) {
		return detectCursorClient()
	},
	ServerPath: []string{"mcpServers"},
	EnabledKey: "enabled",
}

var antigravityMCPClientSpec = externalJSONMCPClientSpec{
	Client:      "antigravity",
	DisplayName: "Antigravity",
	CLICommand:  antigravityClientCommandName,
	ConfigPathFunc: func() (string, error) {
		return antigravityConfigPathFunc()
	},
	DetectFunc: func() (bool, string) {
		return detectAntigravityClient()
	},
	ServerPath:  []string{"mcpServers"},
	DisabledKey: "disabled",
}

// AIInstallZCodeMCP writes GoNavi into ZCode's user-level MCP config.
func (s *Service) AIInstallZCodeMCP() (ai.MCPClientInstallResult, error) {
	return s.installExternalJSONMCPClient(zCodeMCPClientSpec)
}

// AIInstallKimiMCP writes GoNavi into Kimi Code's user-level MCP config.
func (s *Service) AIInstallKimiMCP() (ai.MCPClientInstallResult, error) {
	return s.installExternalJSONMCPClient(kimiCodeMCPClientSpec)
}

// AIInstallCursorMCP writes GoNavi into Cursor's user-level MCP config.
func (s *Service) AIInstallCursorMCP() (ai.MCPClientInstallResult, error) {
	return s.installExternalJSONMCPClient(cursorMCPClientSpec)
}

// AIInstallAntigravityMCP writes GoNavi into Antigravity's user-level MCP config.
func (s *Service) AIInstallAntigravityMCP() (ai.MCPClientInstallResult, error) {
	return s.installExternalJSONMCPClient(antigravityMCPClientSpec)
}

func resolveZCodeConfigPath() (string, error) {
	homeDir, err := resolveMCPClientUserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(homeDir, ".zcode", "cli", "config.json"), nil
}

func resolveKimiCodeConfigPath() (string, error) {
	configRoot, err := resolveMCPClientConfigRoot("KIMI_CODE_HOME", ".kimi-code")
	if err != nil {
		return "", err
	}
	return filepath.Join(configRoot, "mcp.json"), nil
}

func resolveCursorConfigPath() (string, error) {
	configRoot, err := resolveMCPClientConfigRoot("CURSOR_HOME", ".cursor")
	if err != nil {
		return "", err
	}
	return filepath.Join(configRoot, "mcp.json"), nil
}

// resolveAntigravityConfigPath returns Antigravity's global MCP config path.
// Antigravity App, IDE, and CLI share ~/.gemini/config/mcp_config.json; older
// standalone IDE installs that only populated ~/.gemini/antigravity/mcp_config.json
// fall back to that existing file so upgrades remain compatible.
func resolveAntigravityConfigPath() (string, error) {
	homeDir, err := resolveMCPClientUserHomeDir()
	if err != nil {
		return "", err
	}
	primaryPath := filepath.Join(homeDir, ".gemini", "config", "mcp_config.json")
	if info, err := os.Stat(primaryPath); err == nil && !info.IsDir() {
		return primaryPath, nil
	}
	legacyPath := filepath.Join(homeDir, ".gemini", "antigravity", "mcp_config.json")
	if info, err := os.Stat(legacyPath); err == nil && !info.IsDir() {
		return legacyPath, nil
	}
	return primaryPath, nil
}

// detectZCodeClient reports whether a ZCode installation is present and returns
// the path surfaced in the status UI. ZCode installs a CLI (zcode) and a
// per-user data directory (~/.zcode) on every platform, but its installer does
// not reliably put the zcode command on PATH, so a PATH-only lookup would
// report a false negative even though ZCode is installed. The user-level
// ~/.zcode directory is a fixed, cross-platform installation marker, so it is
// used as the fallback.
func detectZCodeClient() (bool, string) {
	if detected, path := detectLocalCLICommand(zCodeClientCommandName); detected {
		return true, path
	}
	if homeDir := zCodeHomeDirFunc(); homeDir != "" {
		return true, homeDir
	}
	return false, ""
}

func resolveZCodeHomeDir() string {
	configPath, err := resolveZCodeConfigPath()
	if err != nil {
		return ""
	}
	// The MCP config lives at ~/.zcode/cli/config.json; the installation marker
	// is the directory two levels up (~/.zcode).
	homeDir := filepath.Dir(filepath.Dir(configPath))
	info, err := os.Stat(homeDir)
	if err != nil || !info.IsDir() {
		return ""
	}
	return filepath.Clean(homeDir)
}

// detectCursorClient reports whether Cursor is present on this machine.
// The IDE keeps a stable user-level ~/.cursor directory even when the
// cursor / cursor-agent commands are missing from PATH (common for GUI
// installs), so that directory is checked first. CLI lookup is only a
// fallback for machines that have the CLI without a populated home dir.
func detectCursorClient() (bool, string) {
	if homeDir := cursorHomeDirFunc(); homeDir != "" {
		return true, homeDir
	}
	if detected, path := detectLocalCLICommand(cursorAgentCommandName); detected {
		return true, path
	}
	return detectLocalCLICommand(cursorClientCommandName)
}

func resolveCursorHomeDir() string {
	configPath, err := cursorConfigPathFunc()
	if err != nil {
		return ""
	}
	homeDir := filepath.Dir(configPath)
	info, err := os.Stat(homeDir)
	if err != nil || !info.IsDir() {
		return ""
	}
	return filepath.Clean(homeDir)
}

// detectAntigravityClient reports whether Google Antigravity (App, IDE, or CLI)
// is present on this machine. GUI installs maintain ~/.gemini/antigravity even
// when neither agy nor antigravity is on PATH, so user-level installation
// markers are checked before CLI commands and macOS app bundles.
func detectAntigravityClient() (bool, string) {
	if homeDir := antigravityHomeDirFunc(); homeDir != "" {
		return true, homeDir
	}
	if detected, path := detectLocalCLICommand(antigravityClientCommandName); detected {
		return true, path
	}
	if detected, path := detectLocalCLICommand(antigravityIDECommandName); detected {
		return true, path
	}
	if appPath := localMCPClientDesktopAppPathFunc(antigravityClientCommandName); appPath != "" {
		return true, appPath
	}
	return false, ""
}

func resolveAntigravityHomeDir() string {
	homeDir, err := resolveMCPClientUserHomeDir()
	if err != nil {
		return ""
	}
	for _, candidate := range []string{
		filepath.Join(homeDir, ".gemini", "antigravity"),
		filepath.Join(homeDir, ".gemini", "antigravity-cli"),
	} {
		if info, err := os.Stat(candidate); err == nil && info.IsDir() {
			return filepath.Clean(candidate)
		}
	}
	configPath := filepath.Join(homeDir, ".gemini", "config", "mcp_config.json")
	if info, err := os.Stat(configPath); err == nil && !info.IsDir() {
		return filepath.Clean(filepath.Dir(configPath))
	}
	return ""
}

func detectExternalJSONMCPClientCommand(spec externalJSONMCPClientSpec) (bool, string) {
	if spec.DetectFunc != nil {
		return spec.DetectFunc()
	}
	return detectLocalCLICommand(spec.CLICommand)
}

func requireExternalJSONMCPClientCommand(spec externalJSONMCPClientSpec, textFuncs ...mcpClientInstallTextFunc) error {
	if detected, _ := detectExternalJSONMCPClientCommand(spec); detected {
		return nil
	}
	text := firstMCPClientInstallText(textFuncs)
	return fmt.Errorf("%s", mcpClientInstallText(text, "ai.service.mcp_client.local_client_not_detected", map[string]any{
		"label":   strings.TrimSpace(spec.DisplayName),
		"command": strings.TrimSpace(spec.CLICommand),
	}))
}

func resolveMCPClientUserHomeDir() (string, error) {
	homeDir, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	homeDir = strings.TrimSpace(homeDir)
	if homeDir == "" {
		return "", errMCPClientUserHomeDirUnavailable
	}
	return filepath.Clean(homeDir), nil
}

func resolveMCPClientConfigRoot(envName string, defaultDirName string) (string, error) {
	configRoot := strings.TrimSpace(os.Getenv(envName))
	if configRoot != "" {
		return filepath.Clean(configRoot), nil
	}
	homeDir, err := resolveMCPClientUserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(homeDir, defaultDirName), nil
}

func (s *Service) installExternalJSONMCPClient(spec externalJSONMCPClientSpec) (ai.MCPClientInstallResult, error) {
	configPath, err := spec.ConfigPathFunc()
	if err != nil {
		return ai.MCPClientInstallResult{}, externalMCPClientError(
			s.serviceText,
			"ai.service.mcp_client.external.config_path_failed",
			spec.DisplayName,
			map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)},
		)
	}
	if err := requireExternalJSONMCPClientCommand(spec, s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}

	command, args, err := resolveCurrentLocalMCPCommand(s.serviceText)
	if err != nil {
		return ai.MCPClientInstallResult{}, err
	}

	if err := upsertExternalJSONMCPServerConfig(configPath, gonaviMCPServerID, command, args, spec, s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	return ai.MCPClientInstallResult{
		Success:    true,
		Client:     spec.Client,
		Message:    externalMCPClientText(s.serviceText, "ai.service.mcp_client.external.install_success", spec.DisplayName, nil),
		ConfigPath: configPath,
		Command:    command,
		Args:       append([]string(nil), args...),
	}, nil
}

func inspectExternalJSONMCPClientInstallStatus(spec externalJSONMCPClientSpec, expectedCommand string, expectedArgs []string, expectedErr error, textFuncs ...mcpClientInstallTextFunc) ai.MCPClientInstallStatus {
	text := firstMCPClientInstallText(textFuncs)
	configPath, pathErr := spec.ConfigPathFunc()
	clientDetected, clientPath := detectExternalJSONMCPClientCommand(spec)
	status := ai.MCPClientInstallStatus{
		Client:         spec.Client,
		DisplayName:    spec.DisplayName,
		InstallMode:    "auto",
		ClientDetected: clientDetected,
		ClientCommand:  spec.CLICommand,
		ClientPath:     clientPath,
		ConfigPath:     strings.TrimSpace(configPath),
		Message:        externalMCPClientText(text, "ai.service.mcp_client.external.status.missing", spec.DisplayName, nil),
	}
	if pathErr != nil {
		status.Message = externalMCPClientText(text, "ai.service.mcp_client.external.config_path_failed", spec.DisplayName, map[string]any{"detail": localizeMCPClientPathDetail(text, pathErr)})
		return status
	}

	serverConfig, found, err := readExternalJSONMCPServerConfig(configPath, gonaviMCPServerID, spec, text)
	if err != nil {
		status.Installed = found
		status.Message = err.Error()
		if found {
			status.Command = strings.TrimSpace(serverConfig.Command)
			status.Args = append([]string(nil), serverConfig.Args...)
		}
		return status
	}
	if !found {
		return status
	}

	status.Installed = true
	status.Command = strings.TrimSpace(serverConfig.Command)
	status.Args = append([]string(nil), serverConfig.Args...)
	if !status.ClientDetected {
		status.Message = externalMCPClientText(text, "ai.service.mcp_client.local_client_not_detected", spec.DisplayName, map[string]any{
			"command": status.ClientCommand,
		})
		return status
	}
	if expectedErr != nil {
		status.Message = externalMCPClientText(text, "ai.service.mcp_client.external.status.path_check_failed", spec.DisplayName, map[string]any{"detail": expectedErr.Error()})
		return status
	}
	typeMatches := strings.TrimSpace(spec.TransportType) == "" ||
		strings.EqualFold(strings.TrimSpace(serverConfig.Type), strings.TrimSpace(spec.TransportType))
	status.MatchesCurrent = serverConfig.Enabled && typeMatches && sameMCPCommand(serverConfig.Command, serverConfig.Args, expectedCommand, expectedArgs)
	if status.MatchesCurrent {
		status.Message = externalMCPClientText(text, "ai.service.mcp_client.external.status.connected", spec.DisplayName, nil)
		return status
	}
	status.Message = externalMCPClientText(text, "ai.service.mcp_client.external.status.path_mismatch", spec.DisplayName, nil)
	return status
}

func repairExternalJSONMCPClientConfig(spec externalJSONMCPClientSpec, expectedCommand string, expectedArgs []string, text mcpClientInstallTextFunc) error {
	detected, _ := detectExternalJSONMCPClientCommand(spec)
	if !detected {
		return nil
	}
	configPath, err := spec.ConfigPathFunc()
	if err != nil {
		return err
	}
	serverConfig, found, err := readExternalJSONMCPServerConfig(configPath, gonaviMCPServerID, spec, text)
	typeMatches := strings.TrimSpace(spec.TransportType) == "" ||
		strings.EqualFold(strings.TrimSpace(serverConfig.Type), strings.TrimSpace(spec.TransportType))
	if err != nil || !found || !serverConfig.Enabled || !typeMatches || sameMCPCommand(serverConfig.Command, serverConfig.Args, expectedCommand, expectedArgs) {
		return err
	}
	if !shouldRepairInstalledLocalMCPCommand(serverConfig.Command, serverConfig.Args, expectedCommand, expectedArgs) {
		return nil
	}
	return upsertExternalJSONMCPServerConfig(configPath, gonaviMCPServerID, expectedCommand, expectedArgs, spec, text)
}

func readExternalJSONMCPServerConfig(configPath string, serverID string, spec externalJSONMCPClientSpec, textFuncs ...mcpClientInstallTextFunc) (externalJSONMCPServerConfig, bool, error) {
	text := firstMCPClientInstallText(textFuncs)
	root, err := readExternalJSONMCPConfig(configPath, spec.DisplayName, text)
	if err != nil {
		return externalJSONMCPServerConfig{}, false, err
	}
	servers, exists, err := readExternalJSONMapAtPath(root, spec.ServerPath, spec, text)
	if err != nil || !exists {
		return externalJSONMCPServerConfig{}, false, err
	}
	rawServer, exists := servers[strings.TrimSpace(serverID)]
	if !exists || rawServer == nil {
		return externalJSONMCPServerConfig{}, false, nil
	}
	serverMap, ok := rawServer.(map[string]any)
	if !ok {
		return externalJSONMCPServerConfig{}, true, externalJSONMCPConfigFormatError(text, spec, strings.Join(append(append([]string(nil), spec.ServerPath...), strings.TrimSpace(serverID)), "."), "an object")
	}
	serverConfig, err := decodeExternalJSONMCPServerConfig(serverMap, serverID, spec, text)
	return serverConfig, true, err
}

func upsertExternalJSONMCPServerConfig(configPath string, serverID string, command string, args []string, spec externalJSONMCPClientSpec, textFuncs ...mcpClientInstallTextFunc) error {
	text := firstMCPClientInstallText(textFuncs)
	if err := os.MkdirAll(filepath.Dir(configPath), 0o755); err != nil {
		return externalMCPClientError(text, "ai.service.mcp_client.external.config_dir_create_failed", spec.DisplayName, map[string]any{"detail": err.Error()})
	}
	root, err := readExternalJSONMCPConfig(configPath, spec.DisplayName, text)
	if err != nil {
		return err
	}
	servers, err := ensureExternalJSONMapAtPath(root, spec.ServerPath, spec, text)
	if err != nil {
		return err
	}
	entry := map[string]any{
		"command": command,
		"args":    append([]string(nil), args...),
		"env":     map[string]string{},
	}
	if transportType := strings.TrimSpace(spec.TransportType); transportType != "" {
		entry["type"] = transportType
	}
	if key := strings.TrimSpace(spec.EnabledKey); key != "" {
		entry[key] = true
	}
	servers[strings.TrimSpace(serverID)] = entry

	data, err := json.MarshalIndent(root, "", "  ")
	if err != nil {
		return externalMCPClientError(text, "ai.service.mcp_client.external.config_serialize_failed", spec.DisplayName, map[string]any{"detail": err.Error()})
	}
	if err := writeMCPConfigFileAtomically(configPath, append(data, '\n')); err != nil {
		return externalMCPClientError(text, "ai.service.mcp_client.external.config_write_failed", spec.DisplayName, map[string]any{"detail": err.Error()})
	}
	return nil
}

func readExternalJSONMCPConfig(configPath string, displayName string, textFuncs ...mcpClientInstallTextFunc) (map[string]any, error) {
	text := firstMCPClientInstallText(textFuncs)
	data, err := os.ReadFile(configPath)
	if err != nil {
		if os.IsNotExist(err) {
			return map[string]any{}, nil
		}
		return nil, externalMCPClientError(text, "ai.service.mcp_client.external.config_read_failed", displayName, map[string]any{"detail": err.Error()})
	}
	if strings.TrimSpace(string(data)) == "" {
		return map[string]any{}, nil
	}

	var root map[string]any
	if err := json.Unmarshal(data, &root); err != nil {
		return nil, externalMCPClientError(text, "ai.service.mcp_client.external.config_parse_failed", displayName, map[string]any{"detail": err.Error()})
	}
	if root == nil {
		return map[string]any{}, nil
	}
	return root, nil
}

func readExternalJSONMapAtPath(root map[string]any, path []string, spec externalJSONMCPClientSpec, text mcpClientInstallTextFunc) (map[string]any, bool, error) {
	current := root
	for index, key := range path {
		value, exists := current[key]
		if !exists || value == nil {
			return nil, false, nil
		}
		next, ok := value.(map[string]any)
		if !ok {
			return nil, false, externalJSONMCPConfigFormatError(text, spec, strings.Join(path[:index+1], "."), "an object")
		}
		current = next
	}
	return current, true, nil
}

func ensureExternalJSONMapAtPath(root map[string]any, path []string, spec externalJSONMCPClientSpec, text mcpClientInstallTextFunc) (map[string]any, error) {
	if root == nil {
		return nil, externalJSONMCPConfigFormatError(text, spec, "JSON root", "an object")
	}
	current := root
	for index, key := range path {
		value, exists := current[key]
		if !exists || value == nil {
			next := map[string]any{}
			current[key] = next
			current = next
			continue
		}
		next, ok := value.(map[string]any)
		if !ok {
			return nil, externalJSONMCPConfigFormatError(text, spec, strings.Join(path[:index+1], "."), "an object")
		}
		current = next
	}
	return current, nil
}

func decodeExternalJSONMCPServerConfig(serverMap map[string]any, serverID string, spec externalJSONMCPClientSpec, text mcpClientInstallTextFunc) (externalJSONMCPServerConfig, error) {
	pathPrefix := strings.Join(append(append([]string(nil), spec.ServerPath...), strings.TrimSpace(serverID)), ".")
	command, ok := serverMap["command"].(string)
	if !ok || strings.TrimSpace(command) == "" {
		return externalJSONMCPServerConfig{}, externalJSONMCPConfigFormatError(text, spec, pathPrefix+".command", "a non-empty string")
	}
	args, err := decodeJSONLikeStringSlice(serverMap["args"])
	if err != nil {
		return externalJSONMCPServerConfig{}, externalJSONMCPConfigFormatError(text, spec, pathPrefix+".args", "a string array")
	}
	transportType := ""
	if rawType, exists := serverMap["type"]; exists && rawType != nil {
		value, ok := rawType.(string)
		if !ok {
			return externalJSONMCPServerConfig{}, externalJSONMCPConfigFormatError(text, spec, pathPrefix+".type", "a string")
		}
		transportType = strings.TrimSpace(value)
	}
	enabled := true
	if key := strings.TrimSpace(spec.EnabledKey); key != "" {
		if rawEnabled, exists := serverMap[key]; exists {
			value, ok := rawEnabled.(bool)
			if !ok {
				return externalJSONMCPServerConfig{}, externalJSONMCPConfigFormatError(text, spec, pathPrefix+"."+key, "a boolean")
			}
			enabled = value
		}
	}
	if key := strings.TrimSpace(spec.DisabledKey); key != "" {
		if rawDisabled, exists := serverMap[key]; exists {
			value, ok := rawDisabled.(bool)
			if !ok {
				return externalJSONMCPServerConfig{}, externalJSONMCPConfigFormatError(text, spec, pathPrefix+"."+key, "a boolean")
			}
			enabled = enabled && !value
		}
	}
	return externalJSONMCPServerConfig{
		Type:    transportType,
		Command: strings.TrimSpace(command),
		Args:    append([]string(nil), args...),
		Enabled: enabled,
	}, nil
}

func externalJSONMCPConfigFormatError(text mcpClientInstallTextFunc, spec externalJSONMCPClientSpec, path string, expected string) error {
	return externalMCPClientError(text, "ai.service.mcp_client.external.config_format_invalid", spec.DisplayName, map[string]any{
		"path":     path,
		"expected": expected,
	})
}

func externalMCPClientError(text mcpClientInstallTextFunc, key string, displayName string, params map[string]any) error {
	return fmt.Errorf("%s", externalMCPClientText(text, key, displayName, params))
}

func externalMCPClientText(text mcpClientInstallTextFunc, key string, displayName string, params map[string]any) string {
	values := make(map[string]any, len(params)+1)
	for name, value := range params {
		values[name] = value
	}
	values["label"] = displayName
	return mcpClientInstallText(text, key, values)
}
