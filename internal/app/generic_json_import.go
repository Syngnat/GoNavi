package app

import (
	"encoding/json"
	"strings"

	"GoNavi-Wails/internal/connection"
)

type genericJSONBundle struct {
	Format         string                      `json:"format"`
	Version        int                         `json:"version"`
	Connections    []genericJSONConnectionItem `json:"connections"`
	Layout         *genericJSONSidebarLayout   `json:"layout"`
	Groups         []genericJSONGroupEntry     `json:"groups"`
	TunnelProfiles []genericJSONTransportLayer `json:"tunnelProfiles"`
}

type genericJSONSidebarLayout struct {
	Groups []genericJSONGroupEntry `json:"groups"`
	Order  []genericJSONOrderEntry `json:"order"`
}

type genericJSONGroupEntry struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	ParentID string `json:"parentId"`
	Parent   string `json:"parent_id"`
}

type genericJSONOrderEntry struct {
	Type          string                  `json:"type"`
	ID            string                  `json:"id"`
	Children      []genericJSONOrderEntry `json:"children"`
	ConnectionIDs []string                `json:"connectionIds"`
}

type genericJSONTransportLayer struct {
	ID            string          `json:"id"`
	Type          string          `json:"type"`
	Enabled       *bool           `json:"enabled"`
	ProfileID     string          `json:"profile_id"`
	ProfileIDAlt  string          `json:"profileId"`
	Host          string          `json:"host"`
	Port          json.RawMessage `json:"port"`
	User          string          `json:"user"`
	Username      string          `json:"username"`
	Password      string          `json:"password"`
	KeyPath       string          `json:"key_path"`
	KeyPathAlt    string          `json:"keyPath"`
	PrivateKey    string          `json:"privateKey"`
	KeyPassphrase string          `json:"key_passphrase"`
	KeyPassAlt    string          `json:"keyPassphrase"`
	ConnectSecs   int             `json:"connect_timeout_secs"`
	ProxyType     string          `json:"proxy_type"`
	ProxyTypeAlt  string          `json:"proxyType"`
	URL           string          `json:"url"`
	Token         string          `json:"token"`
}

type genericJSONNestedConfig struct {
	Type     string          `json:"type"`
	DBType   string          `json:"db_type"`
	Host     string          `json:"host"`
	Port     json.RawMessage `json:"port"`
	Username string          `json:"username"`
	User     string          `json:"user"`
	Password string          `json:"password"`
	Database string          `json:"database"`
	URI      string          `json:"uri"`
	URL      string          `json:"url"`
}

type genericJSONConnectionItem struct {
	ID                     string                      `json:"id"`
	Name                   string                      `json:"name"`
	DBType                 string                      `json:"db_type"`
	DBTypeAlt              string                      `json:"dbType"`
	Type                   string                      `json:"type"`
	Driver                 string                      `json:"driver"`
	Host                   string                      `json:"host"`
	Port                   json.RawMessage             `json:"port"`
	Username               string                      `json:"username"`
	User                   string                      `json:"user"`
	Password               string                      `json:"password"`
	Database               string                      `json:"database"`
	DBName                 string                      `json:"dbName"`
	URLParams              string                      `json:"url_params"`
	ConnectionParams       string                      `json:"connectionParams"`
	ConnectionParamsAlt    string                      `json:"connection_params"`
	ConnectionString       string                      `json:"connection_string"`
	URI                    string                      `json:"uri"`
	URL                    string                      `json:"url"`
	Color                  string                      `json:"color"`
	EnvironmentType        string                      `json:"environmentType"`
	Environment            string                      `json:"environment"`
	IsProduction           bool                        `json:"is_production"`
	ReadOnly               bool                        `json:"read_only"`
	ReadOnlyAlt            bool                        `json:"readOnly"`
	SSL                    bool                        `json:"ssl"`
	UseSSL                 bool                        `json:"useSSL"`
	UseSSLAlt              bool                        `json:"use_ssl"`
	SSLMode                string                      `json:"ssl_mode"`
	SSLModeAlt             string                      `json:"sslMode"`
	CACertPath             string                      `json:"ca_cert_path"`
	SSLCAPath              string                      `json:"sslCAPath"`
	ClientCertPath         string                      `json:"client_cert_path"`
	SSLCertPath            string                      `json:"sslCertPath"`
	ClientKeyPath          string                      `json:"client_key_path"`
	SSLKeyPath             string                      `json:"sslKeyPath"`
	ConnectTimeoutSecs     int                         `json:"connect_timeout_secs"`
	Timeout                int                         `json:"timeout"`
	QueryTimeoutSecs       int                         `json:"query_timeout_secs"`
	QueryTimeout           int                         `json:"queryTimeout"`
	KeepAliveIntervalSecs  int                         `json:"keepalive_interval_secs"`
	OracleConnectionType   string                      `json:"oracle_connection_type"`
	VisibleDatabases       []string                    `json:"visible_databases"`
	IncludeDatabases       []string                    `json:"includeDatabases"`
	VisibleDatabasePattern []string                    `json:"visible_database_patterns"`
	VisibleSchemas         map[string][]string         `json:"visible_schemas"`
	RedisConnectionMode    string                      `json:"redis_connection_mode"`
	RedisSentinelMaster    string                      `json:"redis_sentinel_master"`
	RedisSentinelNodes     string                      `json:"redis_sentinel_nodes"`
	RedisSentinelUsername  string                      `json:"redis_sentinel_username"`
	RedisSentinelPassword  string                      `json:"redis_sentinel_password"`
	RedisClusterNodes      string                      `json:"redis_cluster_nodes"`
	RedisDatabaseAliases   map[string]string           `json:"redis_database_aliases"`
	TransportLayers        []genericJSONTransportLayer `json:"transport_layers"`
	SSH                    *genericJSONTransportLayer  `json:"ssh"`
	SSHTunnel              *genericJSONTransportLayer  `json:"sshTunnel"`
	NestedConfig           *genericJSONNestedConfig    `json:"config"`
	Group                  string                      `json:"group"`
	Folder                 string                      `json:"folder"`
	GroupPath              string                      `json:"groupPath"`
	GroupPathAlt           string                      `json:"group_path"`
	GroupID                string                      `json:"groupId"`
	GroupIDAlt             string                      `json:"group_id"`
}

func isLegacyGoNaviConnectionArray(trimmed string) bool {
	if !strings.HasPrefix(trimmed, "[") {
		return false
	}
	var items []map[string]json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &items); err != nil {
		return false
	}
	if len(items) == 0 {
		return true
	}
	for _, item := range items {
		cfgRaw, hasConfig := item["config"]
		if !hasConfig {
			return false
		}
		var cfg map[string]json.RawMessage
		if err := json.Unmarshal(cfgRaw, &cfg); err != nil {
			return false
		}
		if _, hasType := cfg["type"]; !hasType {
			return false
		}
	}
	return true
}

func mergeGenericJSONNestedConfig(item genericJSONConnectionItem) genericJSONConnectionItem {
	if item.NestedConfig == nil {
		return item
	}
	nested := item.NestedConfig
	item.DBType = firstNonEmpty(item.DBType, nested.DBType)
	item.Type = firstNonEmpty(item.Type, nested.Type)
	item.Host = firstNonEmpty(item.Host, nested.Host)
	if len(item.Port) == 0 {
		item.Port = nested.Port
	}
	item.Username = firstNonEmpty(item.Username, nested.Username)
	item.User = firstNonEmpty(item.User, nested.User)
	if item.Password == "" {
		item.Password = nested.Password
	}
	item.Database = firstNonEmpty(item.Database, nested.Database)
	item.URI = firstNonEmpty(item.URI, nested.URI)
	item.URL = firstNonEmpty(item.URL, nested.URL)
	return item
}

func hasGenericConnectionTypeField(item genericJSONConnectionItem) bool {
	merged := mergeGenericJSONNestedConfig(item)
	return firstNonEmpty(
		merged.DBType,
		merged.DBTypeAlt,
		merged.Type,
		merged.Driver,
		merged.ConnectionString,
		merged.URI,
		merged.URL,
	) != ""
}

func isGenericConnectionsJSON(content string) bool {
	trimmed := strings.TrimSpace(content)
	if strings.HasPrefix(trimmed, "{") {
		var raw map[string]json.RawMessage
		if err := json.Unmarshal([]byte(trimmed), &raw); err != nil {
			return false
		}
		if _, hasKind := raw["kind"]; hasKind {
			return false
		}
		connsRaw, ok := raw["connections"]
		if !ok || !strings.HasPrefix(strings.TrimSpace(string(connsRaw)), "[") {
			return false
		}
		var bundle genericJSONBundle
		if err := json.Unmarshal([]byte(trimmed), &bundle); err != nil {
			return false
		}
		if len(bundle.Connections) == 0 {
			return strings.TrimSpace(bundle.Format) != "" || bundle.Layout != nil || len(bundle.TunnelProfiles) > 0
		}
		for _, item := range bundle.Connections {
			if hasGenericConnectionTypeField(item) {
				return true
			}
		}
		return false
	}

	if !strings.HasPrefix(trimmed, "[") || isLegacyGoNaviConnectionArray(trimmed) {
		return false
	}
	var items []genericJSONConnectionItem
	if err := json.Unmarshal([]byte(trimmed), &items); err != nil || len(items) == 0 {
		return false
	}
	for _, item := range items {
		if hasGenericConnectionTypeField(item) {
			return true
		}
	}
	return false
}

func parseGenericConnectionsJSON(content string) (externalConnectionParseResult, map[string]map[string]string, error) {
	trimmed := strings.TrimSpace(content)
	var bundle genericJSONBundle
	if strings.HasPrefix(trimmed, "[") {
		if err := json.Unmarshal([]byte(trimmed), &bundle.Connections); err != nil {
			return externalConnectionParseResult{}, nil, err
		}
	} else {
		if err := json.Unmarshal([]byte(trimmed), &bundle); err != nil {
			return externalConnectionParseResult{}, nil, err
		}
	}

	groupPathsByConnID := buildGenericJSONGroupPathMap(bundle)
	profilesByID := buildGenericJSONTunnelProfileMap(bundle.TunnelProfiles)

	result := externalConnectionParseResult{
		Inputs: make([]connection.SavedConnectionInput, 0, len(bundle.Connections)),
	}
	redisAliasesByConnID := make(map[string]map[string]string)

	for _, item := range bundle.Connections {
		input, ok := convertGenericJSONConnection(item, profilesByID)
		if !ok {
			continue
		}
		result.Inputs = append(result.Inputs, input)

		groupPath := resolveGenericJSONItemGroupPath(item, groupPathsByConnID, bundle.Groups)
		if groupPath != "" {
			result.Groups = append(result.Groups, ConnectionExcelGroupAssignment{
				ConnectionName: input.Name,
				GroupPath:      groupPath,
			})
		}
		if len(item.RedisDatabaseAliases) > 0 {
			redisAliasesByConnID[input.ID] = cloneStringMap(item.RedisDatabaseAliases)
		}
	}

	if len(redisAliasesByConnID) == 0 {
		redisAliasesByConnID = nil
	}
	return result, redisAliasesByConnID, nil
}

func buildGenericJSONGroupPathMap(bundle genericJSONBundle) map[string]string {
	paths := make(map[string]string)
	if bundle.Layout == nil {
		return paths
	}
	groupNames := make(map[string]string, len(bundle.Layout.Groups))
	for _, group := range bundle.Layout.Groups {
		id := strings.TrimSpace(group.ID)
		name := strings.TrimSpace(group.Name)
		if id != "" && name != "" {
			groupNames[id] = name
		}
	}
	var walk func(entries []genericJSONOrderEntry, prefix string)
	walk = func(entries []genericJSONOrderEntry, prefix string) {
		for _, entry := range entries {
			entryID := strings.TrimSpace(entry.ID)
			if entryID == "" {
				continue
			}
			switch strings.ToLower(strings.TrimSpace(entry.Type)) {
			case "group":
				name := groupNames[entryID]
				nextPrefix := prefix
				if name != "" {
					nextPrefix = normalizeExternalGroupPath(prefix + "/" + name)
				}
				for _, connID := range entry.ConnectionIDs {
					trimmedID := strings.TrimSpace(connID)
					if trimmedID != "" && nextPrefix != "" {
						paths[trimmedID] = nextPrefix
					}
				}
				walk(entry.Children, nextPrefix)
			case "connection":
				if prefix != "" {
					paths[entryID] = prefix
				}
			}
		}
	}
	walk(bundle.Layout.Order, "")
	return paths
}

func resolveGenericJSONItemGroupPath(
	item genericJSONConnectionItem,
	layoutPaths map[string]string,
	flatGroups []genericJSONGroupEntry,
) string {
	if id := strings.TrimSpace(item.ID); id != "" {
		if path := layoutPaths[id]; path != "" {
			return path
		}
	}
	if direct := firstNonEmpty(item.GroupPath, item.GroupPathAlt, item.Group, item.Folder); direct != "" {
		return normalizeExternalGroupPath(direct)
	}
	groupID := firstNonEmpty(item.GroupID, item.GroupIDAlt)
	if groupID == "" || len(flatGroups) == 0 {
		return ""
	}
	byID := make(map[string]genericJSONGroupEntry, len(flatGroups))
	for _, group := range flatGroups {
		if id := strings.TrimSpace(group.ID); id != "" {
			byID[id] = group
		}
	}
	parts := make([]string, 0, 4)
	visited := make(map[string]struct{}, 4)
	for currentID := groupID; currentID != ""; {
		if _, seen := visited[currentID]; seen {
			break
		}
		visited[currentID] = struct{}{}
		group, ok := byID[currentID]
		if !ok {
			break
		}
		if name := strings.TrimSpace(group.Name); name != "" {
			parts = append([]string{name}, parts...)
		}
		currentID = firstNonEmpty(group.ParentID, group.Parent)
	}
	return normalizeExternalGroupPath(strings.Join(parts, "/"))
}

func buildGenericJSONTunnelProfileMap(profiles []genericJSONTransportLayer) map[string]genericJSONTransportLayer {
	result := make(map[string]genericJSONTransportLayer, len(profiles))
	for _, profile := range profiles {
		if id := strings.TrimSpace(profile.ID); id != "" {
			result[id] = profile
		}
	}
	return result
}
