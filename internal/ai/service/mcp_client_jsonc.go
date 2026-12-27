package aiservice

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/tailscale/hujson"
)

func upsertJSONCMCPServerEntry(
	configPath string,
	serverPath []string,
	serverID string,
	entry map[string]any,
	initSchema string,
	formatErr func(path string, expected string) error,
	readErr func(error) error,
	parseErr func(error) error,
	serializeErr func(error) error,
	dirErr func(error) error,
	writeErr func(error) error,
) error {
	if err := os.MkdirAll(filepath.Dir(configPath), 0o755); err != nil {
		return dirErr(err)
	}
	existed := true
	data, err := os.ReadFile(configPath)
	if err != nil {
		if !os.IsNotExist(err) {
			return readErr(err)
		}
		existed = false
		data = []byte("{}\n")
	}
	if strings.TrimSpace(string(data)) == "" {
		data = []byte("{}\n")
	}

	root, err := hujson.Parse(data)
	if err != nil {
		return parseErr(err)
	}
	if root.Value.Kind() != '{' {
		return formatErr("JSON root", "an object")
	}
	standard, err := standardizeHUJSONMap(&root)
	if err != nil {
		return parseErr(err)
	}

	operations, err := buildJSONCUpsertOperations(standard, serverPath, strings.TrimSpace(serverID), entry, formatErr)
	if err != nil {
		return err
	}
	patch, err := json.Marshal(operations)
	if err != nil {
		return serializeErr(err)
	}
	if err := root.Patch(patch); err != nil {
		return serializeErr(err)
	}
	root.Format()
	payload := root.Pack()
	if !existed && strings.TrimSpace(initSchema) != "" {
		if _, hasSchema := standard["$schema"]; !hasSchema {
			payload, err = addJSONCSchema(payload, initSchema)
			if err != nil {
				return serializeErr(err)
			}
		}
	}
	if entryContainsSensitiveHeaders(entry) {
		if err := writeMCPConfigFileAtomicallySensitive(configPath, payload); err != nil {
			return writeErr(err)
		}
		return nil
	}
	if err := writeMCPConfigFileAtomically(configPath, payload); err != nil {
		return writeErr(err)
	}
	return nil
}

func entryContainsSensitiveHeaders(entry map[string]any) bool {
	if len(entry) == 0 {
		return false
	}
	switch headers := entry["headers"].(type) {
	case map[string]string:
		return len(headers) > 0
	case map[string]any:
		return len(headers) > 0
	default:
		return false
	}
}

func deleteJSONCMCPServerEntry(
	configPath string,
	serverPath []string,
	serverID string,
	formatErr func(path string, expected string) error,
	readErr func(error) error,
	parseErr func(error) error,
	serializeErr func(error) error,
	writeErr func(error) error,
) (bool, error) {
	data, err := os.ReadFile(configPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return false, nil
		}
		return false, readErr(err)
	}
	if strings.TrimSpace(string(data)) == "" {
		return false, nil
	}
	root, err := hujson.Parse(data)
	if err != nil {
		return false, parseErr(err)
	}
	if root.Value.Kind() != '{' {
		return false, formatErr("JSON root", "an object")
	}
	standard, err := standardizeHUJSONMap(&root)
	if err != nil {
		return false, parseErr(err)
	}

	current := standard
	pointerParts := make([]string, 0, len(serverPath)+1)
	for i, segment := range serverPath {
		raw, exists := current[segment]
		if !exists || raw == nil {
			return false, nil
		}
		next, ok := raw.(map[string]any)
		if !ok {
			return false, formatErr(strings.Join(serverPath[:i+1], "."), "an object")
		}
		current = next
		pointerParts = append(pointerParts, escapeJSONPointerToken(segment))
	}
	trimmedID := strings.TrimSpace(serverID)
	if _, present := current[trimmedID]; !present {
		return false, nil
	}
	pointerParts = append(pointerParts, escapeJSONPointerToken(trimmedID))
	patch, err := json.Marshal([]map[string]any{
		{"op": "remove", "path": "/" + strings.Join(pointerParts, "/")},
	})
	if err != nil {
		return false, serializeErr(err)
	}
	if err := root.Patch(patch); err != nil {
		return false, serializeErr(err)
	}
	root.Format()
	if err := writeMCPConfigFileAtomically(configPath, root.Pack()); err != nil {
		return false, writeErr(err)
	}
	return true, nil
}

func buildJSONCUpsertOperations(
	standard map[string]any,
	serverPath []string,
	serverID string,
	entry map[string]any,
	formatErr func(path string, expected string) error,
) ([]map[string]any, error) {
	current := standard
	prefixParts := make([]string, 0, len(serverPath))
	for i, segment := range serverPath {
		raw, exists := current[segment]
		if !exists || raw == nil {
			nested := map[string]any{serverID: entry}
			for j := len(serverPath) - 1; j > i; j-- {
				nested = map[string]any{serverPath[j]: nested}
			}
			targetPath := "/" + strings.Join(append(prefixParts, escapeJSONPointerToken(segment)), "/")
			return []map[string]any{
				{"op": "add", "path": targetPath, "value": nested},
			}, nil
		}
		next, ok := raw.(map[string]any)
		if !ok {
			return nil, formatErr(strings.Join(serverPath[:i+1], "."), "an object")
		}
		current = next
		prefixParts = append(prefixParts, escapeJSONPointerToken(segment))
	}
	leafPath := "/" + strings.Join(append(prefixParts, escapeJSONPointerToken(serverID)), "/")
	return []map[string]any{
		{"op": "add", "path": leafPath, "value": entry},
	}, nil
}

func standardizeHUJSONMap(root *hujson.Value) (map[string]any, error) {
	clone := root.Clone()
	clone.Standardize()
	var result map[string]any
	if err := json.Unmarshal(clone.Pack(), &result); err != nil {
		return nil, err
	}
	if result == nil {
		return map[string]any{}, nil
	}
	return result, nil
}

func addJSONCSchema(payload []byte, schemaURL string) ([]byte, error) {
	root, err := hujson.Parse(payload)
	if err != nil {
		return nil, err
	}
	patch, err := json.Marshal([]map[string]any{
		{"op": "add", "path": "/$schema", "value": schemaURL},
	})
	if err != nil {
		return nil, err
	}
	if err := root.Patch(patch); err != nil {
		return nil, err
	}
	root.Format()
	return root.Pack(), nil
}

func formatExternalJSONCError(text mcpClientInstallTextFunc, spec externalJSONMCPClientSpec, key string, err error) error {
	return externalMCPClientError(text, key, spec.DisplayName, map[string]any{"detail": err.Error()})
}

func formatOpenCodeJSONCError(text mcpClientInstallTextFunc, key string, err error) error {
	return fmt.Errorf("%s", mcpClientInstallText(text, key, map[string]any{"detail": err.Error()}))
}

func upsertExternalJSONCMCPServerEntry(configPath string, serverID string, entry map[string]any, spec externalJSONMCPClientSpec, text mcpClientInstallTextFunc) error {
	return upsertJSONCMCPServerEntry(
		configPath,
		spec.ServerPath,
		serverID,
		entry,
		"",
		func(path, expected string) error { return externalJSONMCPConfigFormatError(text, spec, path, expected) },
		func(err error) error { return formatExternalJSONCError(text, spec, "ai.service.mcp_client.external.config_read_failed", err) },
		func(err error) error { return formatExternalJSONCError(text, spec, "ai.service.mcp_client.external.config_parse_failed", err) },
		func(err error) error { return formatExternalJSONCError(text, spec, "ai.service.mcp_client.external.config_serialize_failed", err) },
		func(err error) error { return formatExternalJSONCError(text, spec, "ai.service.mcp_client.external.config_dir_create_failed", err) },
		func(err error) error { return formatExternalJSONCError(text, spec, "ai.service.mcp_client.external.config_write_failed", err) },
	)
}

func deleteExternalJSONCMCPServerEntry(configPath string, serverID string, spec externalJSONMCPClientSpec, text mcpClientInstallTextFunc) (bool, error) {
	return deleteJSONCMCPServerEntry(
		configPath,
		spec.ServerPath,
		serverID,
		func(path, expected string) error { return externalJSONMCPConfigFormatError(text, spec, path, expected) },
		func(err error) error { return formatExternalJSONCError(text, spec, "ai.service.mcp_client.external.config_read_failed", err) },
		func(err error) error { return formatExternalJSONCError(text, spec, "ai.service.mcp_client.external.config_parse_failed", err) },
		func(err error) error { return formatExternalJSONCError(text, spec, "ai.service.mcp_client.external.config_serialize_failed", err) },
		func(err error) error { return formatExternalJSONCError(text, spec, "ai.service.mcp_client.external.config_write_failed", err) },
	)
}
