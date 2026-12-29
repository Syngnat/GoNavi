package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/dailysecret"
)

const cloudBackupPreviewMaxBytes = 64 * 1024

// CloudBackupPreviewItemResult carries safe, read-only preview content for a
// single entry inside a decrypted remote backup snapshot.
type CloudBackupPreviewItemResult struct {
	Category  string `json:"category"`
	ItemKey   string `json:"itemKey"`
	Title     string `json:"title"`
	Format    string `json:"format"`
	Content   string `json:"content"`
	Redacted  bool   `json:"redacted,omitempty"`
	Truncated bool   `json:"truncated,omitempty"`
}

// CloudBackupPreviewItem returns safe, read-only preview content for a single
// connection or file inside the currently previewed remote backup snapshot.
func (a *App) CloudBackupPreviewItem(confirmationToken, category, itemKey string) (CloudBackupPreviewItemResult, error) {
	payload, ok := a.loadCachedCloudBackupPreviewPayload(confirmationToken)
	if !ok {
		return CloudBackupPreviewItemResult{}, errors.New("restore preview expired; check the remote backup again")
	}
	cat := strings.TrimSpace(category)
	key := strings.TrimSpace(itemKey)
	if cat == "" || key == "" {
		return CloudBackupPreviewItemResult{}, errors.New("preview category and item key are required")
	}

	if cat == CloudBackupCategoryConnections {
		return buildCloudBackupConnectionPreview(payload, key)
	}
	return buildCloudBackupFilePreview(payload, cat, key)
}

func buildCloudBackupConnectionPreview(payload cloudBackupPayload, itemKey string) (CloudBackupPreviewItemResult, error) {
	for _, item := range payload.Connections.Connections {
		id := strings.TrimSpace(item.ID)
		if id == "" {
			id = strings.TrimSpace(item.Config.ID)
		}
		if id != itemKey && strings.TrimSpace(item.Name) != itemKey {
			continue
		}
		summary := map[string]any{
			"id":       id,
			"name":     strings.TrimSpace(item.Name),
			"type":     strings.TrimSpace(item.Config.Type),
			"host":     strings.TrimSpace(item.Config.Host),
			"port":     item.Config.Port,
			"user":     strings.TrimSpace(item.Config.User),
			"database": strings.TrimSpace(item.Config.Database),
			"useSSL":   item.Config.UseSSL,
			"useSSH":   item.Config.UseSSH,
		}
		if groupPath := resolveCloudBackupConnectionGroupPath(payload.ConnectionSidebarLayout, id); groupPath != "" {
			summary["group"] = groupPath
		}
		if item.Config.UseSSH && strings.TrimSpace(item.Config.SSH.Host) != "" {
			summary["sshHost"] = strings.TrimSpace(item.Config.SSH.Host)
			summary["sshPort"] = item.Config.SSH.Port
			summary["sshUser"] = strings.TrimSpace(item.Config.SSH.User)
		}
		formatted, err := json.MarshalIndent(summary, "", "  ")
		if err != nil {
			return CloudBackupPreviewItemResult{}, err
		}
		title := strings.TrimSpace(item.Name)
		if title == "" {
			title = id
		}
		return CloudBackupPreviewItemResult{
			Category: CloudBackupCategoryConnections,
			ItemKey:  itemKey,
			Title:    title,
			Format:   "json",
			Content:  string(formatted),
			Redacted: true,
		}, nil
	}
	return CloudBackupPreviewItemResult{}, fmt.Errorf("connection %q not found in preview", itemKey)
}

func buildCloudBackupFilePreview(payload cloudBackupPayload, category, itemKey string) (CloudBackupPreviewItemResult, error) {
	normalizedKey := filepath.ToSlash(filepath.Clean(itemKey))
	for _, file := range payload.Files {
		filePath := filepath.ToSlash(filepath.Clean(file.Path))
		if filePath != normalizedKey {
			continue
		}
		if filePath == "daily_secrets.json" {
			return buildDailySecretsSummaryPreview(file.Data, category, filePath), nil
		}
		format := "text"
		redacted := false
		rawText := string(file.Data)
		lower := strings.ToLower(filePath)
		switch {
		case strings.HasSuffix(lower, ".sql"):
			format = "sql"
		case strings.HasSuffix(lower, ".json"):
			format = "json"
			var parsed any
			if err := json.Unmarshal(file.Data, &parsed); err != nil {
				rawText = `{"note": "Malformed JSON content redacted for safety"}`
				redacted = true
			} else {
				sanitized, didRedact := redactCloudBackupJSONValue("", parsed)
				redacted = didRedact
				if pretty, marshalErr := json.MarshalIndent(sanitized, "", "  "); marshalErr != nil {
					rawText = `{"note": "JSON preview content redacted for safety"}`
					redacted = true
				} else {
					rawText = string(pretty)
				}
			}
		}
		rawText, truncated := truncateUTF8StringByBytes(rawText, cloudBackupPreviewMaxBytes)
		return CloudBackupPreviewItemResult{
			Category:  category,
			ItemKey:   filePath,
			Title:     filepath.Base(filePath),
			Format:    format,
			Content:   rawText,
			Redacted:  redacted,
			Truncated: truncated,
		}, nil
	}
	return CloudBackupPreviewItemResult{}, fmt.Errorf("file %q not found in preview", itemKey)
}

func truncateUTF8StringByBytes(text string, maxBytes int) (string, bool) {
	if maxBytes <= 0 {
		return "", len(text) > 0
	}
	if len(text) <= maxBytes {
		return text, false
	}
	cut := maxBytes
	for cut > 0 && !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut], true
}

func buildDailySecretsSummaryPreview(data []byte, category, filePath string) CloudBackupPreviewItemResult {
	var parsed dailysecret.File
	if err := json.Unmarshal(data, &parsed); err != nil {
		return CloudBackupPreviewItemResult{
			Category: category,
			ItemKey:  filePath,
			Title:    filepath.Base(filePath),
			Format:   "json",
			Content:  `{"note": "Encrypted credential bundle (values redacted)"}`,
			Redacted: true,
		}
	}
	summary := map[string]any{
		"connectionsWithSecrets": len(parsed.Connections),
		"aiProvidersWithSecrets": len(parsed.AIProviders),
		"mcpServersWithSecrets":  len(parsed.MCPServers),
		"hasGlobalProxySecret":   parsed.GlobalProxy != nil && parsed.GlobalProxy.HasAny(),
		"hasMcpHttpServerToken":  parsed.MCPHTTPServer != nil && parsed.MCPHTTPServer.HasAny(),
	}
	pretty, _ := json.MarshalIndent(summary, "", "  ")
	return CloudBackupPreviewItemResult{
		Category: category,
		ItemKey:  filePath,
		Title:    filepath.Base(filePath),
		Format:   "json",
		Content:  string(pretty),
		Redacted: true,
	}
}

func redactCloudBackupJSONValue(key string, value any) (any, bool) {
	lowerKey := strings.ToLower(strings.TrimSpace(key))
	if isSensitivePreviewJSONKey(lowerKey) {
		switch v := value.(type) {
		case nil:
			return nil, false
		case string:
			if strings.TrimSpace(v) != "" {
				return "••••••••", true
			}
			return v, false
		case map[string]any:
			if len(v) > 0 {
				return "••••••••", true
			}
			return v, false
		case []any:
			if len(v) > 0 {
				return "••••••••", true
			}
			return v, false
		default:
			return "••••••••", true
		}
	}
	switch typed := value.(type) {
	case map[string]any:
		out := make(map[string]any, len(typed))
		redacted := false
		for k, v := range typed {
			nextV, did := redactCloudBackupJSONValue(k, v)
			out[k] = nextV
			if did {
				redacted = true
			}
		}
		return out, redacted
	case []any:
		out := make([]any, len(typed))
		redacted := false
		for i, item := range typed {
			nextV, did := redactCloudBackupJSONValue("", item)
			out[i] = nextV
			if did {
				redacted = true
			}
		}
		return out, redacted
	default:
		return value, false
	}
}

func isSensitivePreviewJSONKey(lowerKey string) bool {
	if lowerKey == "" {
		return false
	}
	for _, token := range []string{
		"password", "passwd", "secret", "apikey", "api_key", "token",
		"privatekey", "private_key", "passphrase", "authorization", "cookie",
		"sensitiveheaders", "headers", "clienv", "cli_env", "dsn",
		"accesskey", "access_key", "secretkey", "secret_key", "credential",
	} {
		if strings.Contains(lowerKey, token) {
			return true
		}
	}
	return lowerKey == "uri" ||
		strings.HasSuffix(lowerKey, "uri") ||
		strings.HasPrefix(lowerKey, "uri_") ||
		strings.HasSuffix(lowerKey, "_uri")
}

func resolveCloudBackupConnectionGroupPath(layout *connection.ConnectionSidebarLayout, connectionID string) string {
	if layout == nil || strings.TrimSpace(connectionID) == "" || len(layout.ConnectionTags) == 0 {
		return ""
	}
	tagByID := make(map[string]connection.ConnectionTag, len(layout.ConnectionTags))
	ownerTagID := ""
	for _, tag := range layout.ConnectionTags {
		tagByID[tag.ID] = tag
		if ownerTagID != "" {
			continue
		}
		for _, cid := range tag.ConnectionIDs {
			if strings.TrimSpace(cid) == connectionID {
				ownerTagID = tag.ID
				break
			}
		}
	}
	if ownerTagID == "" {
		return ""
	}
	parts := make([]string, 0, 4)
	seen := make(map[string]struct{}, 4)
	current := ownerTagID
	for current != "" {
		if _, visited := seen[current]; visited {
			break
		}
		seen[current] = struct{}{}
		tag, ok := tagByID[current]
		if !ok {
			break
		}
		if name := strings.TrimSpace(tag.Name); name != "" {
			parts = append(parts, name)
		}
		current = strings.TrimSpace(tag.ParentTagID)
	}
	for left, right := 0, len(parts)-1; left < right; left, right = left+1, right-1 {
		parts[left], parts[right] = parts[right], parts[left]
	}
	return strings.Join(parts, " / ")
}
