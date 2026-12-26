package aiservice

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"GoNavi-Wails/internal/ai"
)

type mcpStdioScopeArgs struct {
	AccessMode           string
	AllowedConnectionIDs []string
}

func normalizeMCPAccessMode(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "default", "inherit":
		return "", nil
	case "schema-only", "schema_only", "schemaonly":
		return "schema-only", nil
	case "readonly", "read-only", "read_only":
		return "readonly", nil
	case "readwrite", "read-write", "read_write":
		return "readwrite", nil
	case "full":
		return "full", nil
	default:
		return "", fmt.Errorf("unsupported mcp access mode %q", strings.TrimSpace(raw))
	}
}

func normalizeMCPAllowedConnectionIDs(ids []string) []string {
	if len(ids) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(ids))
	result := make([]string, 0, len(ids))
	for _, raw := range ids {
		for _, part := range strings.Split(raw, ",") {
			id := strings.TrimSpace(part)
			if id == "" {
				continue
			}
			if _, exists := seen[id]; exists {
				continue
			}
			seen[id] = struct{}{}
			result = append(result, id)
		}
	}
	if len(result) == 0 {
		return nil
	}
	return result
}

func buildScopedMCPStdioArgs(baseArgs []string, accessMode string, allowedConnectionIDs []string) []string {
	result := make([]string, 0, len(baseArgs)+4)
	result = append(result, baseArgs...)
	mode, err := normalizeMCPAccessMode(accessMode)
	if err == nil {
		switch mode {
		case "schema-only":
			result = append(result, "--schema-only")
		case "readonly", "readwrite":
			result = append(result, "--access-mode", mode)
		}
	}
	allowed := normalizeMCPAllowedConnectionIDs(allowedConnectionIDs)
	if len(allowed) > 0 {
		result = append(result, "--allow-connections", strings.Join(allowed, ","))
	}
	return result
}

func splitScopedMCPStdioArgs(args []string) ([]string, mcpStdioScopeArgs) {
	base := make([]string, 0, len(args))
	var scope mcpStdioScopeArgs
	for i := 0; i < len(args); i++ {
		token := strings.TrimSpace(args[i])
		switch {
		case token == "--schema-only":
			scope.AccessMode = "schema-only"
		case token == "--access-mode" && i+1 < len(args):
			i++
			if normalized, err := normalizeMCPAccessMode(args[i]); err == nil {
				scope.AccessMode = normalized
			}
		case strings.HasPrefix(token, "--access-mode="):
			if normalized, err := normalizeMCPAccessMode(strings.TrimPrefix(token, "--access-mode=")); err == nil {
				scope.AccessMode = normalized
			}
		case token == "--allow-connections" && i+1 < len(args):
			i++
			scope.AllowedConnectionIDs = normalizeMCPAllowedConnectionIDs([]string{args[i]})
		case strings.HasPrefix(token, "--allow-connections="):
			scope.AllowedConnectionIDs = normalizeMCPAllowedConnectionIDs([]string{strings.TrimPrefix(token, "--allow-connections=")})
		default:
			base = append(base, args[i])
		}
	}
	return base, scope
}

func matchesLocalMCPHTTPServer(configuredURL string, headers map[string]string, httpStatus ai.MCPHTTPServerStatus) bool {
	if !httpStatus.Running {
		return false
	}
	configuredURL = strings.TrimSpace(configuredURL)
	expectedURL := strings.TrimSpace(httpStatus.URL)
	if configuredURL == "" || expectedURL == "" {
		return false
	}
	if !strings.EqualFold(configuredURL, expectedURL) {
		return false
	}
	expectedAuth := strings.TrimSpace(httpStatus.AuthorizationHeader)
	if expectedAuth == "" {
		return false
	}
	keys := make([]string, 0, len(headers))
	for k := range headers {
		if strings.EqualFold(strings.TrimSpace(k), "Authorization") {
			keys = append(keys, k)
		}
	}
	if len(keys) == 0 {
		return false
	}
	sort.Strings(keys)
	actualAuth := strings.TrimSpace(headers[keys[0]])
	return subtle.ConstantTimeCompare([]byte(actualAuth), []byte(expectedAuth)) == 1
}

// AIInstallMCPClient 统一把 GoNavi MCP 写入指定本地客户端，支持 Stdio / 本机 HTTP 传输与访问档位/连接范围隔离。
func (s *Service) AIInstallMCPClient(req ai.MCPClientInstallRequest) (ai.MCPClientInstallResult, error) {
	client := strings.ToLower(strings.TrimSpace(req.Client))
	if client == "" {
		return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.install.client_required", nil))
	}
	transport := strings.ToLower(strings.TrimSpace(req.Transport))
	if transport == "" {
		transport = "stdio"
	}
	if transport != "stdio" && transport != "http" {
		return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.install.unsupported_transport", map[string]any{
			"transport": strings.TrimSpace(req.Transport),
		}))
	}
	accessMode, err := normalizeMCPAccessMode(req.AccessMode)
	if err != nil {
		return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.install.unsupported_access_mode", map[string]any{
			"mode": strings.TrimSpace(req.AccessMode),
		}))
	}
	allowedIDs := normalizeMCPAllowedConnectionIDs(req.AllowedConnectionIDs)

	var result ai.MCPClientInstallResult
	if spec, ok := s.lookupExternalJSONMCPClientSpec(client); ok {
		result, err = s.installExternalJSONMCPClientWithOptions(spec, transport, accessMode, allowedIDs)
	} else {
		switch client {
		case "claude-code":
			result, err = s.installClaudeCodeMCPWithOptions(transport, accessMode, allowedIDs)
		case "codex":
			if transport == "http" {
				return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.install.http_unsupported", map[string]any{"label": "Codex"}))
			}
			result, err = s.installCodexMCPWithOptions(accessMode, allowedIDs)
		case "opencode":
			result, err = s.installOpenCodeMCPWithOptions(transport, accessMode, allowedIDs)
		case "deepseek-harness":
			if transport == "http" {
				return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.install.http_unsupported", map[string]any{"label": "DeepSeek Harness"}))
			}
			result, err = s.installDeepSeekHarnessMCPWithOptions(accessMode, allowedIDs)
		case "grok-build":
			if transport == "http" {
				return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.install.http_unsupported", map[string]any{"label": "Grok Build"}))
			}
			result, err = s.installGrokBuildMCPWithOptions(accessMode, allowedIDs)
		default:
			return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.install.unsupported_client", map[string]any{
				"client": strings.TrimSpace(req.Client),
			}))
		}
	}
	if err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	if req.InjectGuideSkill {
		guidePath, guideErr := injectMCPGuideSkillForClient(client, result.ConfigPath)
		if guideErr != nil {
			return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.install.guide_inject_failed", map[string]any{
				"detail": guideErr.Error(),
			}))
		}
		result.GuidePath = guidePath
	}
	return result, nil
}

func (s *Service) lookupExternalJSONMCPClientSpec(client string) (externalJSONMCPClientSpec, bool) {
	switch client {
	case "cursor":
		return cursorMCPClientSpec, true
	case "antigravity":
		return antigravityMCPClientSpec, true
	case "workbuddy":
		return workBuddyMCPClientSpec, true
	case "qoder":
		return qoderMCPClientSpec, true
	case "zcode":
		return zCodeMCPClientSpec, true
	case "kimi":
		return kimiCodeMCPClientSpec, true
	default:
		return findExtendedLocalJSONMCPClientSpec(client)
	}
}

func (s *Service) requireLocalMCPHTTPStatusForInstall() (ai.MCPHTTPServerStatus, error) {
	status := s.AIGetMCPHTTPServerStatus()
	if !status.Running || strings.TrimSpace(status.URL) == "" {
		return ai.MCPHTTPServerStatus{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.http.not_running", nil))
	}
	return status, nil
}

func (s *Service) installExternalJSONMCPClientWithOptions(spec externalJSONMCPClientSpec, transport string, accessMode string, allowedIDs []string) (ai.MCPClientInstallResult, error) {
	configPath, err := spec.ConfigPathFunc()
	if err != nil {
		return ai.MCPClientInstallResult{}, externalMCPClientError(s.serviceText, "ai.service.mcp_client.external.config_path_failed", spec.DisplayName, map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)})
	}
	if err := requireExternalJSONMCPClientCommand(spec, s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	if transport == "http" {
		if !spec.SupportsHTTP {
			return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.install.http_unsupported", map[string]any{"label": spec.DisplayName}))
		}
		httpStatus, err := s.requireLocalMCPHTTPStatusForInstall()
		if err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		if err := upsertExternalJSONMCPHTTPConfig(configPath, gonaviMCPServerID, httpStatus.URL, httpStatus.AuthorizationHeader, spec, s.serviceText); err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		return ai.MCPClientInstallResult{
			Success:    true,
			Client:     spec.Client,
			Transport:  "http",
			Message:    externalMCPClientText(s.serviceText, "ai.service.mcp_client.external.install_success", spec.DisplayName, nil),
			ConfigPath: configPath,
			Command:    httpStatus.URL,
		}, nil
	}
	command, baseArgs, err := resolveCurrentLocalMCPCommand(s.serviceText)
	if err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	args := buildScopedMCPStdioArgs(baseArgs, accessMode, allowedIDs)
	if err := upsertExternalJSONMCPServerConfig(configPath, gonaviMCPServerID, command, args, spec, s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	return ai.MCPClientInstallResult{
		Success:    true,
		Client:     spec.Client,
		Transport:  "stdio",
		Message:    externalMCPClientText(s.serviceText, "ai.service.mcp_client.external.install_success", spec.DisplayName, nil),
		ConfigPath: configPath,
		Command:    command,
		Args:       append([]string(nil), args...),
	}, nil
}

func (s *Service) installClaudeCodeMCPWithOptions(transport string, accessMode string, allowedIDs []string) (ai.MCPClientInstallResult, error) {
	configPath, err := resolveClaudeMCPConfigPath()
	if err != nil {
		return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.claude_code.config_path_failed", map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)}))
	}
	if err := requireLocalMCPClientCommand(claudeCodeClientCommandName, "Claude Code", s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	if transport == "http" {
		httpStatus, err := s.requireLocalMCPHTTPStatusForInstall()
		if err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		if err := upsertClaudeCodeMCPHTTPConfig(configPath, gonaviMCPServerID, httpStatus.URL, httpStatus.AuthorizationHeader, s.serviceText); err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		return ai.MCPClientInstallResult{
			Success:    true,
			Client:     "claude-code",
			Transport:  "http",
			Message:    s.serviceText("ai.service.mcp_client.claude_code.install_success", nil),
			ConfigPath: configPath,
			Command:    httpStatus.URL,
		}, nil
	}
	command, baseArgs, err := resolveCurrentLocalMCPCommand(s.serviceText)
	if err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	args := buildScopedMCPStdioArgs(baseArgs, accessMode, allowedIDs)
	if err := upsertClaudeCodeMCPServerConfig(configPath, gonaviMCPServerID, claudeCodeMCPServerConfig{
		Type:    "stdio",
		Command: command,
		Args:    append([]string(nil), args...),
		Env:     map[string]string{},
	}, s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	return ai.MCPClientInstallResult{
		Success:    true,
		Client:     "claude-code",
		Transport:  "stdio",
		Message:    s.serviceText("ai.service.mcp_client.claude_code.install_success", nil),
		ConfigPath: configPath,
		Command:    command,
		Args:       append([]string(nil), args...),
	}, nil
}

func (s *Service) installCodexMCPWithOptions(accessMode string, allowedIDs []string) (ai.MCPClientInstallResult, error) {
	configPath, err := codexConfigPathFunc()
	if err != nil {
		return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.codex.config_path_failed", map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)}))
	}
	if err := requireLocalMCPClientCommand(codexClientCommandName, "Codex", s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	command, baseArgs, err := resolveCurrentLocalMCPCommand(s.serviceText)
	if err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	args := buildScopedMCPStdioArgs(baseArgs, accessMode, allowedIDs)
	if err := upsertCodexMCPServerConfig(configPath, gonaviMCPServerID, codexMCPServerConfig{
		Command:           command,
		Args:              append([]string(nil), args...),
		StartupTimeoutSec: defaultCodexMCPStartupTimeoutSecond,
	}, s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	return ai.MCPClientInstallResult{
		Success:    true,
		Client:     "codex",
		Transport:  "stdio",
		Message:    s.serviceText("ai.service.mcp_client.codex.install_success", nil),
		ConfigPath: configPath,
		Command:    command,
		Args:       append([]string(nil), args...),
	}, nil
}

func (s *Service) installOpenCodeMCPWithOptions(transport string, accessMode string, allowedIDs []string) (ai.MCPClientInstallResult, error) {
	configPath, err := openCodeConfigPathFunc()
	if err != nil {
		return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.opencode.config_path_failed", map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)}))
	}
	if err := requireLocalMCPClientCommand(openCodeClientCommandName, "OpenCode", s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	if transport == "http" {
		httpStatus, err := s.requireLocalMCPHTTPStatusForInstall()
		if err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		if err := upsertOpenCodeMCPHTTPConfig(configPath, gonaviMCPServerID, httpStatus.URL, httpStatus.AuthorizationHeader, s.serviceText); err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		return ai.MCPClientInstallResult{
			Success:    true,
			Client:     "opencode",
			Transport:  "http",
			Message:    s.serviceText("ai.service.mcp_client.opencode.install_success", nil),
			ConfigPath: configPath,
			Command:    httpStatus.URL,
		}, nil
	}
	command, baseArgs, err := resolveCurrentLocalMCPCommand(s.serviceText)
	if err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	args := buildScopedMCPStdioArgs(baseArgs, accessMode, allowedIDs)
	enabled := true
	if err := upsertOpenCodeMCPServerConfig(configPath, gonaviMCPServerID, openCodeMCPServerConfig{
		Type:    "local",
		Command: append([]string{command}, args...),
		Enabled: &enabled,
	}, s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	return ai.MCPClientInstallResult{
		Success:    true,
		Client:     "opencode",
		Transport:  "stdio",
		Message:    s.serviceText("ai.service.mcp_client.opencode.install_success", nil),
		ConfigPath: configPath,
		Command:    command,
		Args:       append([]string(nil), args...),
	}, nil
}

func (s *Service) installDeepSeekHarnessMCPWithOptions(accessMode string, allowedIDs []string) (ai.MCPClientInstallResult, error) {
	configPath, err := deepSeekHarnessConfigPathFunc()
	if err != nil {
		return ai.MCPClientInstallResult{}, externalMCPClientError(s.serviceText, "ai.service.mcp_client.external.config_path_failed", "DeepSeek Harness", map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)})
	}
	if err := requireDeepSeekHarnessClient(s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	command, baseArgs, err := resolveCurrentLocalMCPCommand(s.serviceText)
	if err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	args := buildScopedMCPStdioArgs(baseArgs, accessMode, allowedIDs)
	if err := upsertDeepSeekHarnessMCPServerConfig(configPath, command, args, s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	return ai.MCPClientInstallResult{
		Success:    true,
		Client:     "deepseek-harness",
		Transport:  "stdio",
		Message:    externalMCPClientText(s.serviceText, "ai.service.mcp_client.external.install_success", "DeepSeek Harness", nil),
		ConfigPath: configPath,
		Command:    command,
		Args:       append([]string(nil), args...),
	}, nil
}

func (s *Service) installGrokBuildMCPWithOptions(accessMode string, allowedIDs []string) (ai.MCPClientInstallResult, error) {
	configPath, err := grokBuildConfigPathFunc()
	if err != nil {
		return ai.MCPClientInstallResult{}, externalMCPClientError(s.serviceText, "ai.service.mcp_client.external.config_path_failed", "Grok Build", map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)})
	}
	if err := requireLocalMCPClientCommand(grokBuildClientCommandName, "Grok Build", s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	command, baseArgs, err := resolveCurrentLocalMCPCommand(s.serviceText)
	if err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	args := buildScopedMCPStdioArgs(baseArgs, accessMode, allowedIDs)
	if err := upsertGrokBuildMCPServerConfig(configPath, gonaviMCPServerID, grokBuildMCPServerConfig{
		Command:           command,
		Args:              append([]string(nil), args...),
		StartupTimeoutSec: defaultGrokBuildMCPStartupTimeoutSecond,
	}, s.serviceText); err != nil {
		return ai.MCPClientInstallResult{}, err
	}
	return ai.MCPClientInstallResult{
		Success:    true,
		Client:     "grok-build",
		Transport:  "stdio",
		Message:    externalMCPClientText(s.serviceText, "ai.service.mcp_client.external.install_success", "Grok Build", nil),
		ConfigPath: configPath,
		Command:    command,
		Args:       append([]string(nil), args...),
	}, nil
}

func upsertClaudeCodeMCPHTTPConfig(configPath string, serverID string, endpointURL string, authorizationHeader string, textFuncs ...mcpClientInstallTextFunc) error {
	text := firstMCPClientInstallText(textFuncs)
	if err := os.MkdirAll(filepath.Dir(configPath), 0o755); err != nil {
		return fmt.Errorf("%s", mcpClientInstallText(text, "ai.service.mcp_client.claude_code.config_dir_create_failed", map[string]any{"detail": err.Error()}))
	}
	root, err := readClaudeCodeConfig(configPath, text)
	if err != nil {
		return err
	}
	mcpServers, err := ensureJSONMap(root, "mcpServers", text)
	if err != nil {
		return err
	}
	headers := map[string]string{}
	if auth := strings.TrimSpace(authorizationHeader); auth != "" {
		headers["Authorization"] = auth
	}
	mcpServers[strings.TrimSpace(serverID)] = map[string]any{
		"type":    "http",
		"url":     strings.TrimSpace(endpointURL),
		"headers": headers,
	}
	root["mcpServers"] = mcpServers
	data, err := json.MarshalIndent(root, "", "  ")
	if err != nil {
		return fmt.Errorf("%s", mcpClientInstallText(text, "ai.service.mcp_client.claude_code.config_serialize_failed", map[string]any{"detail": err.Error()}))
	}
	if err := writeMCPConfigFileAtomicallySensitive(configPath, append(data, '\n')); err != nil {
		return fmt.Errorf("%s", mcpClientInstallText(text, "ai.service.mcp_client.claude_code.config_write_failed", map[string]any{"detail": err.Error()}))
	}
	return nil
}

func upsertOpenCodeMCPHTTPConfig(configPath string, serverID string, endpointURL string, authorizationHeader string, textFuncs ...mcpClientInstallTextFunc) error {
	text := firstMCPClientInstallText(textFuncs)
	headers := map[string]string{}
	if auth := strings.TrimSpace(authorizationHeader); auth != "" {
		headers["Authorization"] = auth
	}
	entry := map[string]any{
		"type":    "remote",
		"url":     strings.TrimSpace(endpointURL),
		"headers": headers,
		"enabled": true,
	}
	return upsertJSONCMCPServerEntry(
		configPath,
		[]string{"mcp"},
		serverID,
		entry,
		openCodeConfigSchema,
		func(path, expected string) error { return openCodeConfigFormatError(text, path, expected) },
		func(err error) error { return formatOpenCodeJSONCError(text, "ai.service.mcp_client.opencode.config_read_failed", err) },
		func(err error) error { return formatOpenCodeJSONCError(text, "ai.service.mcp_client.opencode.config_parse_failed", err) },
		func(err error) error { return formatOpenCodeJSONCError(text, "ai.service.mcp_client.opencode.config_serialize_failed", err) },
		func(err error) error { return formatOpenCodeJSONCError(text, "ai.service.mcp_client.opencode.config_dir_create_failed", err) },
		func(err error) error { return formatOpenCodeJSONCError(text, "ai.service.mcp_client.opencode.config_write_failed", err) },
	)
}
