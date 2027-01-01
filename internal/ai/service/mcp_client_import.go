package aiservice

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	"GoNavi-Wails/internal/ai"

	"github.com/tailscale/hujson"
	"gopkg.in/yaml.v3"
)

type rawImportableMCPEntry struct {
	Fingerprint  string
	SourceClient string
	SourceName   string
	ConfigPath   string
	ServerKey    string
	HasSecrets   bool
	Server       ai.MCPServerConfig
}

// AIScanImportableMCPServers scans local AI client config files for external MCP servers
// (skipping GoNavi's own MCP entries) and returns secret-masked preview items.
func (s *Service) AIScanImportableMCPServers() ([]ai.ImportableMCPServer, error) {
	s.mu.RLock()
	existing := cloneMCPServerConfigs(s.mcpServers)
	s.mu.RUnlock()
	httpStatus := s.AIGetMCPHTTPServerStatus()

	rawItems := collectAllLocalClientMCPEntries(httpStatus)
	results := make([]ai.ImportableMCPServer, 0, len(rawItems))
	for _, item := range rawItems {
		maskedServer, hasSecrets := maskMCPServerForPreview(item.Server)
		results = append(results, ai.ImportableMCPServer{
			Fingerprint:     item.Fingerprint,
			SourceClient:    item.SourceClient,
			SourceName:      item.SourceName,
			ConfigPath:      item.ConfigPath,
			ServerKey:       item.ServerKey,
			AlreadyImported: isMCPServerAlreadyConfigured(item.Server, existing),
			HasSecrets:      hasSecrets,
			MaskedPreview:   buildMCPImportMaskedPreview(maskedServer),
			Server:          maskedServer,
		})
	}
	return results, nil
}

// AIImportExternalMCPServers imports selected external MCP servers by scan fingerprint,
// persisting HTTP headers and sensitive environment variables into 0o600 daily_secrets.json.
func (s *Service) AIImportExternalMCPServers(req ai.MCPImportRequest) (ai.MCPImportResult, error) {
	wanted := make(map[string]struct{}, len(req.Fingerprints))
	for _, fp := range req.Fingerprints {
		if trimmed := strings.TrimSpace(fp); trimmed != "" {
			wanted[trimmed] = struct{}{}
		}
	}
	if len(wanted) == 0 {
		return ai.MCPImportResult{
			Servers: []ai.MCPServerConfig{},
			Message: s.serviceText("ai_service.backend.message.mcp_import_none", nil),
		}, nil
	}

	httpStatus := s.AIGetMCPHTTPServerStatus()
	rawItems := collectAllLocalClientMCPEntries(httpStatus)
	rawByFingerprint := make(map[string]rawImportableMCPEntry, len(rawItems))
	for _, item := range rawItems {
		rawByFingerprint[item.Fingerprint] = item
	}

	s.mu.Lock()
	usedIDs := make(map[string]struct{}, len(s.mcpServers)+len(wanted))
	for _, srv := range s.mcpServers {
		usedIDs[srv.ID] = struct{}{}
	}

	imported := make([]ai.MCPServerConfig, 0, len(wanted))
	skipped := 0
	for _, fp := range req.Fingerprints {
		trimmedFP := strings.TrimSpace(fp)
		if trimmedFP == "" {
			continue
		}
		if _, ok := wanted[trimmedFP]; !ok {
			continue
		}
		delete(wanted, trimmedFP)
		entry, found := rawByFingerprint[trimmedFP]
		if !found {
			skipped++
			continue
		}
		if isMCPServerAlreadyConfigured(entry.Server, s.mcpServers) {
			skipped++
			continue
		}
		candidate := entry.Server
		candidate.ID = allocateUniqueImportedMCPServerID(entry.ServerKey, entry.SourceClient, usedIDs)
		usedIDs[candidate.ID] = struct{}{}
		if req.EnableOnSave {
			candidate.Enabled = true
		}
		normalized := normalizeMCPServerConfig(candidate)
		s.mcpServers = append(s.mcpServers, normalized)
		masked, _ := maskMCPServerForPreview(normalized)
		imported = append(imported, masked)
	}

	var saveErr error
	if len(imported) > 0 {
		saveErr = s.saveConfig()
	}
	s.mu.Unlock()
	if saveErr != nil {
		return ai.MCPImportResult{}, saveErr
	}

	return ai.MCPImportResult{
		ImportedCount: len(imported),
		SkippedCount:  skipped,
		Servers:       imported,
		Message: s.serviceText("ai_service.backend.message.mcp_import_summary", map[string]any{
			"imported": len(imported),
			"skipped":  skipped,
		}),
	}, nil
}

func allocateUniqueImportedMCPServerID(serverKey string, sourceClient string, used map[string]struct{}) string {
	base := sanitizeExtensionID(serverKey, "mcp")
	if base == "" {
		base = sanitizeExtensionID(sourceClient+"-server", "mcp")
	}
	if _, taken := used[base]; !taken {
		return base
	}
	withSource := sanitizeExtensionID(sourceClient+"-"+serverKey, "mcp")
	if withSource != "" {
		if _, taken := used[withSource]; !taken {
			return withSource
		}
	}
	for idx := 2; idx < 1000; idx++ {
		candidate := fmt.Sprintf("%s-%d", base, idx)
		if _, taken := used[candidate]; !taken {
			return candidate
		}
	}
	return normalizeMCPServerConfig(ai.MCPServerConfig{}).ID
}

func collectAllLocalClientMCPEntries(httpStatus ai.MCPHTTPServerStatus) []rawImportableMCPEntry {
	entries := make([]rawImportableMCPEntry, 0)
	seenPaths := make(map[string]struct{})
	claimPath := func(rawPath string) (string, bool) {
		trimmed := strings.TrimSpace(rawPath)
		if trimmed == "" || !fileExistsRegular(trimmed) {
			return "", false
		}
		cleaned := filepath.Clean(trimmed)
		key := strings.ToLower(cleaned)
		if _, exists := seenPaths[key]; exists {
			return "", false
		}
		seenPaths[key] = struct{}{}
		return cleaned, true
	}

	// 1. Claude Code (~/.claude.json) — explicit CLI config so claude-desktop is not double-scanned
	if rawPath, err := claudeCodeConfigPathFunc(); err == nil {
		if path, ok := claimPath(rawPath); ok {
			entries = append(entries, scanJSONFileMCPEntries("claude-code", "Claude Code", path, []string{"mcpServers"}, false, httpStatus)...)
		}
	}

	// 2. Core + extended JSON/JSONC specs (includes claude-desktop)
	jsonSpecs := []externalJSONMCPClientSpec{
		cursorMCPClientSpec,
		antigravityMCPClientSpec,
		workBuddyMCPClientSpec,
		qoderMCPClientSpec,
		zCodeMCPClientSpec,
		kimiCodeMCPClientSpec,
	}
	jsonSpecs = append(jsonSpecs, extendedLocalJSONMCPClientSpecs...)
	for _, spec := range jsonSpecs {
		if spec.ConfigPathFunc == nil {
			continue
		}
		rawPath, err := spec.ConfigPathFunc()
		if err != nil {
			continue
		}
		if path, ok := claimPath(rawPath); ok {
			entries = append(entries, scanJSONFileMCPEntries(spec.Client, spec.DisplayName, path, spec.ServerPath, spec.AllowJSONC, httpStatus)...)
		}
	}

	// 3. OpenCode (~/.config/opencode/opencode.json)
	if rawPath, err := openCodeConfigPathFunc(); err == nil {
		if path, ok := claimPath(rawPath); ok {
			entries = append(entries, scanJSONFileMCPEntries("opencode", "OpenCode", path, []string{"mcp"}, true, httpStatus)...)
		}
	}

	// 4. Codex & Grok Build (TOML [mcp_servers.<key>])
	if rawPath, err := codexConfigPathFunc(); err == nil {
		if path, ok := claimPath(rawPath); ok {
			entries = append(entries, scanTOMLFileMCPEntries("codex", "Codex", path, httpStatus)...)
		}
	}
	if rawPath, err := grokBuildConfigPathFunc(); err == nil {
		if path, ok := claimPath(rawPath); ok {
			entries = append(entries, scanTOMLFileMCPEntries("grok-build", "Grok Build", path, httpStatus)...)
		}
	}

	// 5. DeepSeek Harness (YAML mcp_servers:)
	if rawPath, err := deepSeekHarnessConfigPathFunc(); err == nil {
		if path, ok := claimPath(rawPath); ok {
			entries = append(entries, scanYAMLFileMCPEntries("deepseek-harness", "DeepSeek Harness", path, httpStatus)...)
		}
	}

	return entries
}

func fileExistsRegular(path string) bool {
	if strings.TrimSpace(path) == "" {
		return false
	}
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func scanJSONFileMCPEntries(
	clientKey string,
	clientName string,
	configPath string,
	serverPath []string,
	allowJSONC bool,
	httpStatus ai.MCPHTTPServerStatus,
) []rawImportableMCPEntry {
	data, err := os.ReadFile(configPath)
	if err != nil || len(strings.TrimSpace(string(data))) == 0 {
		return nil
	}
	if allowJSONC {
		if std, stdErr := hujson.Standardize(data); stdErr == nil {
			data = std
		}
	}
	var root map[string]any
	if err := json.Unmarshal(data, &root); err != nil || len(root) == 0 {
		return nil
	}
	curr := root
	for _, seg := range serverPath {
		next, ok := curr[seg].(map[string]any)
		if !ok {
			return nil
		}
		curr = next
	}
	return extractMCPEntriesFromServerMap(clientKey, clientName, configPath, curr, httpStatus)
}

func scanYAMLFileMCPEntries(
	clientKey string,
	clientName string,
	configPath string,
	httpStatus ai.MCPHTTPServerStatus,
) []rawImportableMCPEntry {
	data, err := os.ReadFile(configPath)
	if err != nil || len(strings.TrimSpace(string(data))) == 0 {
		return nil
	}
	var root map[string]any
	if err := yaml.Unmarshal(data, &root); err != nil || len(root) == 0 {
		return nil
	}
	servers, ok := root["mcp_servers"].(map[string]any)
	if !ok {
		return nil
	}
	return extractMCPEntriesFromServerMap(clientKey, clientName, configPath, servers, httpStatus)
}

func scanTOMLFileMCPEntries(
	clientKey string,
	clientName string,
	configPath string,
	httpStatus ai.MCPHTTPServerStatus,
) []rawImportableMCPEntry {
	rawText, err := os.ReadFile(configPath)
	if err != nil || len(strings.TrimSpace(string(rawText))) == 0 {
		return nil
	}
	keys := discoverTOMLMCPServerKeys(string(rawText))
	if len(keys) == 0 {
		return nil
	}
	out := make([]rawImportableMCPEntry, 0, len(keys))
	for _, key := range keys {
		parsed, found, parseErr := parseCodexMCPServerConfig(string(rawText), key)
		remoteURL := parseTOMLMCPServerStringField(string(rawText), key, "url")
		if (parseErr != nil || !found || strings.TrimSpace(parsed.Command) == "") && remoteURL == "" {
			continue
		}
		env := parseTOMLMCPServerSubTable(string(rawText), key, "env")
		headers := parseTOMLMCPServerSubTable(string(rawText), key, "http_headers")
		transport := ai.MCPTransportStdio
		if strings.TrimSpace(parsed.Command) == "" && remoteURL != "" {
			transport = normalizeMCPTransport("", remoteURL, "")
		}
		cfg := normalizeMCPServerConfig(ai.MCPServerConfig{
			ID:             sanitizeExtensionID(key, "mcp"),
			Name:           key,
			Transport:      transport,
			Command:        parsed.Command,
			Args:           parsed.Args,
			Env:            env,
			URL:            remoteURL,
			Headers:        headers,
			Enabled:        true,
			TimeoutSeconds: defaultMCPServerTimeoutSeconds,
		})
		if isGoNaviSelfMCPEntry(key, cfg, httpStatus) {
			continue
		}
		out = append(out, buildRawImportableEntry(clientKey, clientName, configPath, key, cfg))
	}
	return out
}

func parseTOMLMCPServerStringField(content string, serverID string, fieldName string) string {
	lines := strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n")
	mainHeader := fmt.Sprintf("[mcp_servers.%s]", strings.TrimSpace(serverID))
	inside := false
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		header := stripTOMLInlineComment(trimmed)
		if !inside {
			if header == mainHeader {
				inside = true
			}
			continue
		}
		if isTOMLHeaderLine(trimmed) {
			break
		}
		k, v, ok := splitTOMLAssignment(trimmed)
		if ok && strings.TrimSpace(k) == fieldName {
			if parsed, err := parseTOMLString(stripTOMLInlineComment(v)); err == nil {
				return strings.TrimSpace(parsed)
			}
		}
	}
	return ""
}

func parseTOMLMCPServerSubTable(content string, serverID string, subTable string) map[string]string {
	lines := strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n")
	envHeader := fmt.Sprintf("[mcp_servers.%s.%s]", strings.TrimSpace(serverID), strings.TrimSpace(subTable))
	inside := false
	env := make(map[string]string)
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		header := stripTOMLInlineComment(trimmed)
		if !inside {
			if header == envHeader {
				inside = true
			}
			continue
		}
		if isTOMLHeaderLine(trimmed) {
			break
		}
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		k, v, ok := splitTOMLAssignment(trimmed)
		if !ok {
			continue
		}
		if parsedVal, err := parseTOMLString(stripTOMLInlineComment(v)); err == nil {
			env[strings.TrimSpace(k)] = parsedVal
		}
	}
	return env
}

func discoverTOMLMCPServerKeys(content string) []string {
	seen := make(map[string]struct{})
	keys := make([]string, 0)
	for _, rawLine := range strings.Split(content, "\n") {
		line := strings.TrimSpace(stripTOMLInlineComment(rawLine))
		if !strings.HasPrefix(line, "[mcp_servers.") || !strings.HasSuffix(line, "]") {
			continue
		}
		inner := strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(line, "[mcp_servers."), "]"))
		if strings.Contains(inner, ".") {
			continue
		}
		key := strings.Trim(inner, `"'`)
		if key == "" {
			continue
		}
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func extractMCPEntriesFromServerMap(
	clientKey string,
	clientName string,
	configPath string,
	servers map[string]any,
	httpStatus ai.MCPHTTPServerStatus,
) []rawImportableMCPEntry {
	keys := make([]string, 0, len(servers))
	for k := range servers {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	out := make([]rawImportableMCPEntry, 0, len(keys))
	for _, key := range keys {
		rawEntry, ok := servers[key].(map[string]any)
		if !ok || len(rawEntry) == 0 {
			continue
		}
		cfg, ok := decodeExternalMapToMCPServerConfig(key, rawEntry)
		if !ok || isGoNaviSelfMCPEntry(key, cfg, httpStatus) {
			continue
		}
		out = append(out, buildRawImportableEntry(clientKey, clientName, configPath, key, cfg))
	}
	return out
}

func decodeExternalMapToMCPServerConfig(key string, entry map[string]any) (ai.MCPServerConfig, bool) {
	enabled := true
	if disabled, ok := entry["disabled"].(bool); ok && disabled {
		enabled = false
	}
	if en, ok := entry["enabled"].(bool); ok && !en {
		enabled = false
	}
	if en, ok := entry["enable"].(bool); ok && !en {
		enabled = false
	}

	rawType, _ := entry["type"].(string)
	if rawType == "" {
		rawType, _ = entry["transport"].(string)
	}

	command, args, env := extractExternalCommandArgsEnv(entry)
	endpointURL := firstNonEmpty(
		stringField(entry, "url"),
		stringField(entry, "serverUrl"),
		stringField(entry, "httpUrl"),
	)
	headers := stringMapField(entry, "headers")

	if command == "" && endpointURL == "" {
		return ai.MCPServerConfig{}, false
	}
	transport := normalizeMCPTransport(ai.MCPTransport(rawType), endpointURL, command)
	if !isSupportedMCPTransport(transport) {
		if endpointURL != "" {
			transport = ai.MCPTransportStreamableHTTP
		} else {
			transport = ai.MCPTransportStdio
		}
	}
	return normalizeMCPServerConfig(ai.MCPServerConfig{
		ID:             sanitizeExtensionID(key, "mcp"),
		Name:           key,
		Transport:      transport,
		Command:        command,
		Args:           args,
		Env:            env,
		URL:            endpointURL,
		Headers:        headers,
		Enabled:        enabled,
		TimeoutSeconds: defaultMCPServerTimeoutSeconds,
	}), true
}

func extractExternalCommandArgsEnv(entry map[string]any) (string, []string, map[string]string) {
	env := stringMapField(entry, "env")
	if len(env) == 0 {
		env = stringMapField(entry, "environment")
	}
	args := stringSliceField(entry, "args")

	switch rawCmd := entry["command"].(type) {
	case string:
		return strings.TrimSpace(rawCmd), args, env
	case []any:
		cmdSlice := anySliceToStrings(rawCmd)
		if len(cmdSlice) == 0 {
			return "", args, env
		}
		return cmdSlice[0], append(cmdSlice[1:], args...), env
	case map[string]any:
		// Zed context_servers object syntax: { path: "...", args: [...], env: {...} }
		cmdPath := firstNonEmpty(stringField(rawCmd, "path"), stringField(rawCmd, "command"))
		nestedArgs := stringSliceField(rawCmd, "args")
		if len(nestedArgs) > 0 {
			args = nestedArgs
		}
		nestedEnv := stringMapField(rawCmd, "env")
		if len(nestedEnv) > 0 {
			env = nestedEnv
		}
		return cmdPath, args, env
	default:
		return "", args, env
	}
}

func isGoNaviSelfMCPEntry(serverKey string, cfg ai.MCPServerConfig, httpStatus ai.MCPHTTPServerStatus) bool {
	lowerKey := strings.ToLower(strings.TrimSpace(serverKey))
	if lowerKey == "gonavi" || lowerKey == "gonavi-mcp" || lowerKey == "gonavi-ai" || strings.HasPrefix(lowerKey, "gonavi-") {
		return true
	}
	if cfg.Command != "" {
		base := strings.ToLower(strings.TrimSuffix(filepath.Base(cfg.Command), ".exe"))
		if strings.Contains(base, "gonavi") {
			return true
		}
		for _, arg := range cfg.Args {
			lowerArg := strings.ToLower(strings.TrimSpace(arg))
			if lowerArg == "mcp-server" || lowerArg == "--mcp-server" || strings.Contains(lowerArg, "gonavi-mcp-server") {
				return true
			}
		}
	}
	if cfg.URL != "" {
		candidateURL := normalizeLoopbackMCPURL(cfg.URL)
		if configured := normalizeLoopbackMCPURL(httpStatus.URL); configured != "" && strings.EqualFold(candidateURL, configured) {
			return true
		}
		defaultURL := normalizeLoopbackMCPURL(buildMCPHTTPURL(defaultMCPHTTPAddr, defaultMCPHTTPPath))
		if defaultURL != "" && strings.EqualFold(candidateURL, defaultURL) {
			return true
		}
	}
	return false
}

func normalizeLoopbackMCPURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	normalized := strings.ReplaceAll(strings.ToLower(trimmed), "://localhost:", "://127.0.0.1:")
	return strings.TrimRight(normalized, "/")
}

func isMCPServerAlreadyConfigured(candidate ai.MCPServerConfig, existing []ai.MCPServerConfig) bool {
	for _, srv := range existing {
		if srv.Transport != candidate.Transport {
			continue
		}
		if isRemoteMCPTransport(candidate.Transport) {
			if strings.EqualFold(strings.TrimSpace(srv.URL), strings.TrimSpace(candidate.URL)) {
				return true
			}
			continue
		}
		if strings.EqualFold(strings.TrimSpace(srv.Command), strings.TrimSpace(candidate.Command)) &&
			slices.Equal(srv.Args, candidate.Args) {
			return true
		}
	}
	return false
}

func buildRawImportableEntry(
	clientKey string,
	clientName string,
	configPath string,
	serverKey string,
	cfg ai.MCPServerConfig,
) rawImportableMCPEntry {
	sum := sha256.Sum256([]byte(strings.Join([]string{
		clientKey,
		serverKey,
		string(cfg.Transport),
		cfg.Command,
		strings.Join(cfg.Args, "\x00"),
		cfg.URL,
	}, "\x00")))
	_, bundle := splitMCPServerSecrets(cfg)
	return rawImportableMCPEntry{
		Fingerprint:  hex.EncodeToString(sum[:8]),
		SourceClient: clientKey,
		SourceName:   clientName,
		ConfigPath:   configPath,
		ServerKey:    serverKey,
		HasSecrets:   bundle.HasAny(),
		Server:       cfg,
	}
}

func maskMCPServerForPreview(cfg ai.MCPServerConfig) (ai.MCPServerConfig, bool) {
	cloned := cloneMCPServerConfigs([]ai.MCPServerConfig{cfg})[0]
	hasSecrets := false
	if strings.TrimSpace(cloned.URL) != "" {
		if maskedURL, urlHadSecret := redactMCPURLForDisplay(cloned.URL); urlHadSecret {
			hasSecrets = true
			cloned.URL = maskedURL
		}
	}
	if len(cloned.Args) > 0 {
		if maskedArgs, argsHadSecret := redactMCPArgsForDisplay(cloned.Args); argsHadSecret {
			hasSecrets = true
			cloned.Args = maskedArgs
		}
	}
	if len(cloned.Headers) > 0 {
		for k, v := range cloned.Headers {
			if strings.TrimSpace(v) != "" {
				hasSecrets = true
				cloned.Headers[k] = maskSecretPreviewString(v)
			}
		}
	}
	if len(cloned.Env) > 0 {
		for k, v := range cloned.Env {
			if isSensitiveMCPEnvKey(k) && strings.TrimSpace(v) != "" {
				hasSecrets = true
				cloned.Env[k] = maskSecretPreviewString(v)
			}
		}
	}
	return cloned, hasSecrets
}

func redactMCPArgsForDisplay(args []string) ([]string, bool) {
	if len(args) == 0 {
		return nil, false
	}
	out := append([]string(nil), args...)
	redacted := false
	for i := 0; i < len(out); i++ {
		arg := strings.TrimSpace(out[i])
		if arg == "" {
			continue
		}
		if eqIdx := strings.Index(arg, "="); eqIdx > 0 {
			lhs := strings.TrimLeft(arg[:eqIdx], "-")
			rhs := arg[eqIdx+1:]
			if isSensitiveMCPEnvKey(lhs) && strings.TrimSpace(rhs) != "" {
				out[i] = arg[:eqIdx+1] + maskSecretPreviewString(rhs)
				redacted = true
			}
			continue
		}
		if strings.HasPrefix(arg, "-") {
			flagName := strings.TrimLeft(arg, "-")
			if (flagName == "e" || flagName == "env") && i+1 < len(out) {
				next := strings.TrimSpace(out[i+1])
				if eqIdx := strings.Index(next, "="); eqIdx > 0 && isSensitiveMCPEnvKey(next[:eqIdx]) {
					out[i+1] = next[:eqIdx+1] + maskSecretPreviewString(next[eqIdx+1:])
					redacted = true
					i++
				}
				continue
			}
			if isSensitiveMCPEnvKey(flagName) && i+1 < len(out) && !strings.HasPrefix(strings.TrimSpace(out[i+1]), "-") {
				out[i+1] = maskSecretPreviewString(out[i+1])
				redacted = true
				i++
			}
		}
	}
	return out, redacted
}

func maskSecretPreviewString(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) <= 6 {
		return "••••••"
	}
	return trimmed[:3] + "••••••"
}

func buildMCPImportMaskedPreview(cfg ai.MCPServerConfig) string {
	if isRemoteMCPTransport(cfg.Transport) {
		return fmt.Sprintf("[%s] %s", cfg.Transport, cfg.URL)
	}
	if len(cfg.Args) == 0 {
		return cfg.Command
	}
	return cfg.Command + " " + strings.Join(cfg.Args, " ")
}

func stringField(m map[string]any, key string) string {
	if v, ok := m[key].(string); ok {
		return strings.TrimSpace(v)
	}
	return ""
}

func stringSliceField(m map[string]any, key string) []string {
	raw, ok := m[key].([]any)
	if !ok {
		return nil
	}
	return anySliceToStrings(raw)
}

func anySliceToStrings(raw []any) []string {
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
			out = append(out, strings.TrimSpace(s))
		}
	}
	return out
}

func stringMapField(m map[string]any, key string) map[string]string {
	raw, ok := m[key].(map[string]any)
	if !ok || len(raw) == 0 {
		return nil
	}
	out := make(map[string]string, len(raw))
	for k, v := range raw {
		trimmedKey := strings.TrimSpace(k)
		if trimmedKey == "" || v == nil {
			continue
		}
		if s, ok := v.(string); ok {
			out[trimmedKey] = s
		} else {
			out[trimmedKey] = fmt.Sprint(v)
		}
	}
	return out
}
