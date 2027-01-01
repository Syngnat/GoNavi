package aiservice

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"GoNavi-Wails/internal/ai"

	"go.yaml.in/yaml/v3"
)

// AIUninstallMCPClient 从指定外部客户端配置中原子移除 GoNavi MCP 条目，不影响其他 MCP 服务。
func (s *Service) AIUninstallMCPClient(client string) (ai.MCPClientInstallResult, error) {
	key := strings.ToLower(strings.TrimSpace(client))
	if spec, ok := s.lookupExternalJSONMCPClientSpec(key); ok {
		configPath, err := spec.ConfigPathFunc()
		if err != nil {
			return ai.MCPClientInstallResult{}, externalMCPClientError(s.serviceText, "ai.service.mcp_client.external.config_path_failed", spec.DisplayName, map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)})
		}
		removed, err := deleteExternalJSONMCPServerConfig(configPath, gonaviMCPServerID, spec, s.serviceText)
		if err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		return s.uninstallResult(spec.Client, spec.DisplayName, configPath, removed), nil
	}
	switch key {
	case "claude-code":
		configPath, err := resolveClaudeMCPConfigPath()
		if err != nil {
			return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.claude_code.config_path_failed", map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)}))
		}
		removed, err := deleteClaudeCodeMCPServerConfig(configPath, gonaviMCPServerID, s.serviceText)
		if err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		return s.uninstallResult("claude-code", "Claude Code", configPath, removed), nil
	case "codex":
		configPath, err := codexConfigPathFunc()
		if err != nil {
			return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.codex.config_path_failed", map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)}))
		}
		removed, err := deleteTOMLMCPServerConfig(configPath, gonaviMCPServerID, "Codex", s.serviceText)
		if err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		return s.uninstallResult("codex", "Codex", configPath, removed), nil
	case "opencode":
		configPath, err := openCodeConfigPathFunc()
		if err != nil {
			return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.opencode.config_path_failed", map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)}))
		}
		removed, affectedPath, err := deleteOpenCodeLayeredMCPServerConfig(configPath, gonaviMCPServerID, s.serviceText)
		if err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		if strings.TrimSpace(affectedPath) == "" {
			affectedPath = configPath
		}
		return s.uninstallResult("opencode", "OpenCode", affectedPath, removed), nil
	case "deepseek-harness":
		configPath, err := deepSeekHarnessConfigPathFunc()
		if err != nil {
			return ai.MCPClientInstallResult{}, externalMCPClientError(s.serviceText, "ai.service.mcp_client.external.config_path_failed", "DeepSeek Harness", map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)})
		}
		removed, err := deleteDeepSeekHarnessMCPServerConfig(configPath, s.serviceText)
		if err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		return s.uninstallResult("deepseek-harness", "DeepSeek Harness", configPath, removed), nil
	case "grok-build":
		configPath, err := grokBuildConfigPathFunc()
		if err != nil {
			return ai.MCPClientInstallResult{}, externalMCPClientError(s.serviceText, "ai.service.mcp_client.external.config_path_failed", "Grok Build", map[string]any{"detail": localizeMCPClientPathDetail(s.serviceText, err)})
		}
		removed, err := deleteTOMLMCPServerConfig(configPath, gonaviMCPServerID, "Grok Build", s.serviceText)
		if err != nil {
			return ai.MCPClientInstallResult{}, err
		}
		return s.uninstallResult("grok-build", "Grok Build", configPath, removed), nil
	default:
		return ai.MCPClientInstallResult{}, fmt.Errorf("%s", s.serviceText("ai.service.mcp_client.install.unsupported_client", map[string]any{
			"client": strings.TrimSpace(client),
		}))
	}
}

func (s *Service) uninstallResult(client string, displayName string, configPath string, removed bool) ai.MCPClientInstallResult {
	removeMCPGuideSkillForClient(client, configPath)
	msgKey := "ai.service.mcp_client.uninstall.not_found"
	if removed {
		msgKey = "ai.service.mcp_client.uninstall.success"
	}
	return ai.MCPClientInstallResult{
		Success:    true,
		Client:     client,
		ConfigPath: configPath,
		Message:    mcpClientInstallText(s.serviceText, msgKey, map[string]any{"label": displayName}),
	}
}

func deleteClaudeCodeMCPServerConfig(configPath string, serverID string, textFuncs ...mcpClientInstallTextFunc) (bool, error) {
	text := firstMCPClientInstallText(textFuncs)
	if _, err := os.Stat(configPath); err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, fmt.Errorf("%s", mcpClientInstallText(text, "ai.service.mcp_client.claude_code.config_read_failed", map[string]any{"detail": err.Error()}))
	}
	root, err := readClaudeCodeConfig(configPath, text)
	if err != nil {
		return false, err
	}
	rawServers, exists := root["mcpServers"]
	if !exists || rawServers == nil {
		return false, nil
	}
	mcpServers, ok := rawServers.(map[string]any)
	if !ok {
		return false, nil
	}
	trimmedID := strings.TrimSpace(serverID)
	if _, present := mcpServers[trimmedID]; !present {
		return false, nil
	}
	delete(mcpServers, trimmedID)
	data, err := json.MarshalIndent(root, "", "  ")
	if err != nil {
		return false, fmt.Errorf("%s", mcpClientInstallText(text, "ai.service.mcp_client.claude_code.config_serialize_failed", map[string]any{"detail": err.Error()}))
	}
	if err := writeMCPConfigFileAtomically(configPath, append(data, '\n')); err != nil {
		return false, fmt.Errorf("%s", mcpClientInstallText(text, "ai.service.mcp_client.claude_code.config_write_failed", map[string]any{"detail": err.Error()}))
	}
	return true, nil
}

func deleteOpenCodeLayeredMCPServerConfig(configPath string, serverID string, textFuncs ...mcpClientInstallTextFunc) (bool, string, error) {
	text := firstMCPClientInstallText(textFuncs)
	layerPaths, err := openCodeConfigLayerPaths(configPath, text)
	if err != nil {
		return false, "", err
	}
	anyRemoved := false
	affectedPath := ""
	for _, layerPath := range layerPaths {
		removed, delErr := deleteOpenCodeMCPServerConfig(layerPath, serverID, text)
		if delErr != nil {
			return false, "", delErr
		}
		if removed {
			anyRemoved = true
			affectedPath = layerPath
		}
	}
	return anyRemoved, affectedPath, nil
}

func deleteOpenCodeMCPServerConfig(configPath string, serverID string, textFuncs ...mcpClientInstallTextFunc) (bool, error) {
	text := firstMCPClientInstallText(textFuncs)
	return deleteJSONCMCPServerEntry(
		configPath,
		[]string{"mcp"},
		serverID,
		func(path, expected string) error { return openCodeConfigFormatError(text, path, expected) },
		func(err error) error { return formatOpenCodeJSONCError(text, "ai.service.mcp_client.opencode.config_read_failed", err) },
		func(err error) error { return formatOpenCodeJSONCError(text, "ai.service.mcp_client.opencode.config_parse_failed", err) },
		func(err error) error { return formatOpenCodeJSONCError(text, "ai.service.mcp_client.opencode.config_serialize_failed", err) },
		func(err error) error { return formatOpenCodeJSONCError(text, "ai.service.mcp_client.opencode.config_write_failed", err) },
	)
}

func deleteTOMLMCPServerConfig(configPath string, serverID string, displayName string, textFuncs ...mcpClientInstallTextFunc) (bool, error) {
	text := firstMCPClientInstallText(textFuncs)
	data, err := os.ReadFile(configPath)
	if err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, externalMCPClientError(text, "ai.service.mcp_client.external.config_read_failed", displayName, map[string]any{"detail": err.Error()})
	}
	updated, removed := removeTOMLMCPServerBlock(string(data), strings.TrimSpace(serverID))
	if !removed {
		return false, nil
	}
	if err := writeMCPConfigFileAtomically(configPath, []byte(updated)); err != nil {
		return false, externalMCPClientError(text, "ai.service.mcp_client.external.config_write_failed", displayName, map[string]any{"detail": err.Error()})
	}
	return true, nil
}

func removeTOMLMCPServerBlock(content string, serverID string) (string, bool) {
	lines := strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n")
	mainHeader := fmt.Sprintf("[mcp_servers.%s]", serverID)
	nestedPrefix := fmt.Sprintf("[mcp_servers.%s.", serverID)

	start, end := -1, -1
	for index, line := range lines {
		trimmed := strings.TrimSpace(line)
		header := stripTOMLInlineComment(trimmed)
		if start == -1 {
			if header == mainHeader || strings.HasPrefix(header, nestedPrefix) {
				start = index
			}
			continue
		}
		if isTOMLHeaderLine(trimmed) && header != mainHeader && !strings.HasPrefix(header, nestedPrefix) {
			end = index
			break
		}
	}
	if start == -1 {
		return content, false
	}
	if end == -1 {
		end = len(lines)
	}
	before := strings.TrimRight(strings.Join(lines[:start], "\n"), "\n")
	after := strings.TrimLeft(strings.Join(lines[end:], "\n"), "\n")
	switch {
	case before == "" && after == "":
		return "", true
	case before == "":
		return after, true
	case after == "":
		return before + "\n", true
	default:
		return before + "\n\n" + after, true
	}
}

func removeYAMLMappingKey(mapping *yaml.Node, key string) {
	if mapping == nil || mapping.Kind != yaml.MappingNode {
		return
	}
	kept := make([]*yaml.Node, 0, len(mapping.Content))
	for i := 0; i+1 < len(mapping.Content); i += 2 {
		if mapping.Content[i].Value == key {
			continue
		}
		kept = append(kept, mapping.Content[i], mapping.Content[i+1])
	}
	mapping.Content = kept
}

func deleteDeepSeekHarnessMCPServerConfig(configPath string, textFuncs ...mcpClientInstallTextFunc) (bool, error) {
	text := firstMCPClientInstallText(textFuncs)
	if _, err := os.Stat(configPath); err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, externalMCPClientError(text, "ai.service.mcp_client.external.config_read_failed", "DeepSeek Harness", map[string]any{"detail": err.Error()})
	}
	document, root, err := readDeepSeekHarnessPatchDocument(configPath, text)
	if err != nil {
		return false, err
	}
	removed := false
	keptPatches := make([]*yaml.Node, 0, len(root.Content))
	for _, patch := range root.Content {
		if patch == nil || patch.Kind != yaml.MappingNode {
			keptPatches = append(keptPatches, patch)
			continue
		}
		insertNode := yamlMappingValue(patch, "insert")
		if insertNode == nil || insertNode.Kind != yaml.SequenceNode {
			keptPatches = append(keptPatches, patch)
			continue
		}
		keptEntries := make([]*yaml.Node, 0, len(insertNode.Content))
		for _, entry := range insertNode.Content {
			id, _, _ := yamlMappingString(entry, "id")
			if id == deepSeekHarnessMCPEntryID {
				removed = true
				continue
			}
			keptEntries = append(keptEntries, entry)
		}
		if len(keptEntries) == 0 && len(insertNode.Content) > 0 {
			removeYAMLMappingKey(patch, "insert")
			if len(patch.Content) == 0 {
				continue
			}
			keptPatches = append(keptPatches, patch)
			continue
		}
		insertNode.Content = keptEntries
		keptPatches = append(keptPatches, patch)
	}
	if !removed {
		return false, nil
	}
	root.Content = keptPatches
	data, err := yaml.Marshal(document)
	if err != nil {
		return false, externalMCPClientError(text, "ai.service.mcp_client.external.config_serialize_failed", "DeepSeek Harness", map[string]any{"detail": err.Error()})
	}
	if err := writeMCPConfigFileAtomically(configPath, data); err != nil {
		return false, externalMCPClientError(text, "ai.service.mcp_client.external.config_write_failed", "DeepSeek Harness", map[string]any{"detail": err.Error()})
	}
	return true, nil
}
