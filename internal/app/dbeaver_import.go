package app

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"GoNavi-Wails/internal/connection"

	"github.com/google/uuid"
)

type externalConnectionParseResult struct {
	Inputs []connection.SavedConnectionInput
	Groups []ConnectionExcelGroupAssignment
}

type dbeaverDataSourcesDocument struct {
	Connections map[string]dbeaverConnectionEntry `json:"connections"`
}

type dbeaverConnectionEntry struct {
	Provider      string                      `json:"provider"`
	Driver        string                      `json:"driver"`
	Name          string                      `json:"name"`
	Folder        string                      `json:"folder"`
	Configuration dbeaverConnectionConfigSpec `json:"configuration"`
}

type dbeaverConnectionConfigSpec struct {
	Host       string                         `json:"host"`
	Port       json.RawMessage                `json:"port"`
	Database   string                         `json:"database"`
	URL        string                         `json:"url"`
	User       string                         `json:"user"`
	Password   string                         `json:"password"`
	Properties map[string]any                 `json:"properties"`
	Handlers   map[string]dbeaverHandlerEntry `json:"handlers"`
}

type dbeaverHandlerEntry struct {
	Enabled    bool           `json:"enabled"`
	Properties map[string]any `json:"properties"`
}

func isDBeaverDataSourcesJSON(content string) bool {
	trimmed := strings.TrimSpace(content)
	if !strings.HasPrefix(trimmed, "{") {
		return false
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &raw); err != nil {
		return false
	}
	// GoNavi 连接包的 connections 是数组，DBeaver 的 connections 是以连接 ID 为键的对象。
	connsRaw, ok := raw["connections"]
	if !ok {
		return false
	}
	connsTrimmed := strings.TrimSpace(string(connsRaw))
	if !strings.HasPrefix(connsTrimmed, "{") {
		return false
	}
	var doc dbeaverDataSourcesDocument
	if err := json.Unmarshal([]byte(trimmed), &doc); err != nil || len(doc.Connections) == 0 {
		return false
	}
	for _, entry := range doc.Connections {
		if strings.TrimSpace(entry.Provider) != "" ||
			strings.TrimSpace(entry.Driver) != "" ||
			strings.TrimSpace(entry.Configuration.URL) != "" ||
			strings.TrimSpace(entry.Configuration.Host) != "" {
			return true
		}
	}
	return false
}

func parseDBeaverDataSourcesJSON(content string) (externalConnectionParseResult, error) {
	var doc dbeaverDataSourcesDocument
	if err := json.Unmarshal([]byte(content), &doc); err != nil {
		return externalConnectionParseResult{}, err
	}

	keys := make([]string, 0, len(doc.Connections))
	for k := range doc.Connections {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	result := externalConnectionParseResult{
		Inputs: make([]connection.SavedConnectionInput, 0, len(keys)),
	}
	for _, key := range keys {
		entry := doc.Connections[key]
		input, groupPath, ok := parseDBeaverConnectionEntry(entry)
		if !ok {
			continue
		}
		result.Inputs = append(result.Inputs, input)
		if groupPath != "" {
			result.Groups = append(result.Groups, ConnectionExcelGroupAssignment{
				ConnectionName: input.Name,
				GroupPath:      groupPath,
			})
		}
	}
	return result, nil
}

func parseDBeaverConnectionEntry(entry dbeaverConnectionEntry) (connection.SavedConnectionInput, string, bool) {
	urlParsed, hasURL := parseJDBCURL(entry.Configuration.URL)

	dbType, defaultPort, ok := resolveDBeaverType(entry, urlParsed, hasURL)
	if !ok {
		return connection.SavedConnectionInput{}, "", false
	}

	connID := "conn-" + uuid.New().String()[:8]
	config := connection.ConnectionConfig{
		ID:               connID,
		Type:             dbType,
		Host:             strings.TrimSpace(entry.Configuration.Host),
		Port:             parseJSONPort(entry.Configuration.Port, defaultPort),
		User:             strings.TrimSpace(entry.Configuration.User),
		Password:         entry.Configuration.Password,
		Database:         strings.TrimSpace(entry.Configuration.Database),
		ConnectionParams: urlParsed.ConnectionParams,
		UseSSL:           urlParsed.UseSSL,
		SSLMode:          urlParsed.SSLMode,
	}

	if hasURL {
		if config.Host == "" {
			config.Host = urlParsed.Host
		}
		if parseJSONPort(entry.Configuration.Port, 0) <= 0 && urlParsed.Port > 0 {
			config.Port = urlParsed.Port
		}
		if config.Database == "" {
			config.Database = urlParsed.Database
		}
	}

	if dbType == "sqlite" || dbType == "duckdb" {
		filePath := firstNonEmpty(config.Database, config.Host)
		if filePath == "" {
			return connection.SavedConnectionInput{}, "", false
		}
		config.Host = filePath
		config.Database = filePath
		config.Port = 0
	} else if config.Host == "" {
		return connection.SavedConnectionInput{}, "", false
	}

	applyDBeaverSSL(&config, entry.Configuration)
	applyDBeaverSSH(&config, entry.Configuration)

	name := strings.TrimSpace(entry.Name)
	if name == "" {
		if config.Type == "sqlite" || config.Type == "duckdb" {
			name = config.Database
		} else if config.User != "" {
			name = fmt.Sprintf("%s@%s:%d", config.User, config.Host, config.Port)
		} else {
			name = fmt.Sprintf("%s:%d", config.Host, config.Port)
		}
	}

	folderPath := normalizeExternalGroupPath(entry.Folder)
	return connection.SavedConnectionInput{
		ID:     connID,
		Name:   name,
		Config: config,
	}, folderPath, true
}

func resolveDBeaverType(entry dbeaverConnectionEntry, urlParsed parsedJDBCURL, hasURL bool) (string, int, bool) {
	for _, candidate := range []string{entry.Driver, entry.Provider} {
		if dbType, defaultPort, ok := normalizeExternalDBType(candidate); ok {
			return dbType, defaultPort, true
		}
	}
	if hasURL && urlParsed.Type != "" {
		return urlParsed.Type, urlParsed.Port, true
	}
	return "", 0, false
}

func parseJSONPort(raw json.RawMessage, fallback int) int {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return fallback
	}
	trimmed = strings.Trim(trimmed, "\"")
	if v, err := strconv.Atoi(strings.TrimSpace(trimmed)); err == nil && v > 0 && v <= 65535 {
		return v
	}
	return fallback
}

func applyDBeaverSSL(config *connection.ConnectionConfig, spec dbeaverConnectionConfigSpec) {
	if handler, ok := spec.Handlers["ssl"]; ok && handler.Enabled {
		config.UseSSL = true
		if config.SSLMode == "" {
			config.SSLMode = "required"
		}
	}
	for k, v := range spec.Properties {
		lower := strings.ToLower(strings.TrimSpace(k))
		val := strings.TrimSpace(fmt.Sprintf("%v", v))
		switch lower {
		case "usessl", "ssl":
			if parseNavicatBool(val) {
				config.UseSSL = true
				if config.SSLMode == "" {
					config.SSLMode = "required"
				}
			}
		case "sslmode":
			if mode := resolveNavicatPostgresSSLMode(val); mode != "" && mode != "disable" {
				config.UseSSL = true
				config.SSLMode = mode
			}
		}
	}
}

func applyDBeaverSSH(config *connection.ConnectionConfig, spec dbeaverConnectionConfigSpec) {
	handler, ok := spec.Handlers["ssh_tunnel"]
	if !ok || !handler.Enabled {
		return
	}
	props := handler.Properties
	host := dbeaverPropString(props, "host")
	if host == "" {
		return
	}
	config.UseSSH = true
	config.SSH = connection.SSHConfig{
		Host:    host,
		Port:    parseNavicatInt(dbeaverPropString(props, "port"), 22),
		User:    dbeaverPropString(props, "user"),
		KeyPath: firstNonEmpty(dbeaverPropString(props, "keyPath"), dbeaverPropString(props, "privateKey")),
	}
}

func dbeaverPropString(props map[string]any, key string) string {
	if len(props) == 0 {
		return ""
	}
	val, ok := props[key]
	if !ok || val == nil {
		return ""
	}
	return strings.TrimSpace(fmt.Sprintf("%v", val))
}

func normalizeExternalGroupPath(raw string) string {
	cleaned := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	parts := strings.Split(cleaned, "/")
	kept := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			kept = append(kept, trimmed)
		}
	}
	return strings.Join(kept, "/")
}
