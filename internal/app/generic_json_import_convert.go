package app

import (
	"fmt"
	"math"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/datasource"

	"github.com/google/uuid"
)

func resolveGenericJSONDBType(raw string) (dbType string, defaultPort int, oceanBaseProtocol string, ok bool) {
	key := strings.ToLower(strings.TrimSpace(raw))
	if key == "" {
		return "", 0, "", false
	}
	if spec, found := datasource.Lookup(key); found {
		return spec.Type, spec.DefaultPort, "", true
	}
	switch key {
	case "oceanbase-oracle", "oceanbase_oracle":
		return "oceanbase", 2881, "oracle", true
	case "chromadb", "chroma":
		return "chroma", 8000, "", true
	case "easysearch":
		return "elasticsearch", 9200, "", true
	case "goldendb":
		return "goldendb", 3306, "", true
	case "sphinx":
		return "sphinx", 9306, "", true
	case "iris":
		return "iris", 1972, "", true
	case "cache":
		return "cache", 1972, "", true
	case "milvus", "milvusdb":
		return "milvus", 19530, "", true
	case "qdrant":
		return "qdrant", 6333, "", true
	case "nacos":
		return "nacos", 8848, "", true
	case "mqtt", "mqtts":
		return "mqtt", 1883, "", true
	case "kafka":
		return "kafka", 9092, "", true
	case "rocketmq":
		return "rocketmq", 9876, "", true
	case "rabbitmq":
		return "rabbitmq", 5672, "", true
	case "pulsar":
		return "pulsar", 6650, "", true
	}
	if extType, extPort, found := normalizeExternalDBType(key); found {
		return extType, extPort, "", true
	}
	canonical := normalizeDriverType(key)
	if isConnectionExcelType(canonical) {
		return canonical, 0, "", true
	}
	return "", 0, "", false
}

func convertGenericJSONConnection(
	rawItem genericJSONConnectionItem,
	profilesByID map[string]genericJSONTransportLayer,
) (connection.SavedConnectionInput, bool) {
	item := mergeGenericJSONNestedConfig(rawItem)
	rawConnStr := firstNonEmpty(item.ConnectionString, item.URI, item.URL)
	urlParsed, hasJDBC := parseJDBCURL(rawConnStr)

	rawType := firstNonEmpty(item.DBType, item.DBTypeAlt, item.Type, item.Driver)
	dbType, defaultPort, obProtocol, ok := resolveGenericJSONDBType(rawType)
	if !ok && hasJDBC && urlParsed.Type != "" {
		dbType, defaultPort, ok = urlParsed.Type, urlParsed.Port, true
	}
	if !ok {
		return connection.SavedConnectionInput{}, false
	}

	connID := "conn-" + uuid.New().String()[:8]
	config := connection.ConnectionConfig{
		ID:                connID,
		Type:              dbType,
		Host:              strings.TrimSpace(item.Host),
		Port:              parseJSONPort(item.Port, defaultPort),
		User:              firstNonEmpty(item.Username, item.User),
		Password:          item.Password,
		Database:          firstNonEmpty(item.Database, item.DBName),
		ReadOnly:          item.ReadOnly || item.ReadOnlyAlt,
		ConnectionParams:  firstNonEmpty(item.URLParams, item.ConnectionParams, item.ConnectionParamsAlt, urlParsed.ConnectionParams),
		Timeout:           firstPositiveInt(item.ConnectTimeoutSecs, item.Timeout),
		QueryTimeout:      firstPositiveInt(item.QueryTimeoutSecs, item.QueryTimeout),
		OceanBaseProtocol: obProtocol,
	}

	if hasJDBC {
		if config.Host == "" {
			config.Host = urlParsed.Host
		}
		if parseJSONPort(item.Port, 0) <= 0 && urlParsed.Port > 0 {
			config.Port = urlParsed.Port
		}
		if config.Database == "" {
			config.Database = urlParsed.Database
		}
		if urlParsed.UseSSL {
			config.UseSSL = true
			if config.SSLMode == "" {
				config.SSLMode = urlParsed.SSLMode
			}
		}
	} else if rawConnStr != "" && config.URI == "" && !strings.HasPrefix(strings.ToLower(rawConnStr), "jdbc:") {
		config.URI = rawConnStr
	}

	if dbType == "sqlite" || dbType == "duckdb" {
		filePath := firstNonEmpty(config.Database, config.Host)
		if filePath == "" {
			return connection.SavedConnectionInput{}, false
		}
		config.Host = filePath
		config.Database = filePath
		config.Port = 0
	} else if config.Host == "" && config.URI == "" && strings.TrimSpace(item.RedisClusterNodes) == "" && strings.TrimSpace(item.RedisSentinelNodes) == "" {
		return connection.SavedConnectionInput{}, false
	}

	applyGenericJSONExtras(&config, item, profilesByID)
	name := resolveGenericJSONConnectionName(item, config)

	return connection.SavedConnectionInput{
		ID:                         connID,
		Name:                       name,
		EnvironmentType:            resolveGenericJSONEnvironment(item),
		Config:                     config,
		IncludeDatabases:           cloneStringSlice(firstNonEmptySlice(item.VisibleDatabases, item.IncludeDatabases)),
		IncludeDatabasePatterns:    cloneStringSlice(item.VisibleDatabasePattern),
		SchemaVisibilityByDatabase: buildGenericJSONSchemaVisibility(item.VisibleSchemas),
		IconColor:                  strings.TrimSpace(item.Color),
	}, true
}

func applyGenericJSONExtras(
	config *connection.ConnectionConfig,
	item genericJSONConnectionItem,
	profilesByID map[string]genericJSONTransportLayer,
) {
	if item.KeepAliveIntervalSecs > 0 {
		config.KeepAliveEnabled = true
		minutes := int(math.Ceil(float64(item.KeepAliveIntervalSecs) / 60.0))
		if minutes < 1 {
			minutes = 1
		}
		config.KeepAliveIntervalMinutes = minutes
	}

	sslMode := firstNonEmpty(item.SSLMode, item.SSLModeAlt)
	if item.SSL || item.UseSSL || item.UseSSLAlt || (sslMode != "" && !strings.EqualFold(sslMode, "disable")) {
		config.UseSSL = true
		if resolved := resolveNavicatPostgresSSLMode(sslMode); resolved != "" && resolved != "disable" {
			config.SSLMode = resolved
		} else if config.SSLMode == "" {
			config.SSLMode = "required"
		}
	}
	config.SSLCAPath = firstNonEmpty(item.CACertPath, item.SSLCAPath)
	config.SSLCertPath = firstNonEmpty(item.ClientCertPath, item.SSLCertPath)
	config.SSLKeyPath = firstNonEmpty(item.ClientKeyPath, item.SSLKeyPath)

	if config.Type == "oracle" && strings.EqualFold(strings.TrimSpace(item.OracleConnectionType), "sid") && config.Database != "" {
		if !strings.Contains(strings.ToUpper(config.ConnectionParams), "SID=") {
			if config.ConnectionParams != "" {
				config.ConnectionParams += "&SID=" + config.Database
			} else {
				config.ConnectionParams = "SID=" + config.Database
			}
		}
	}

	if config.Type == "redis" {
		switch strings.ToLower(strings.TrimSpace(item.RedisConnectionMode)) {
		case "sentinel":
			config.Topology = "sentinel"
			config.RedisSentinelMaster = strings.TrimSpace(item.RedisSentinelMaster)
			config.RedisSentinelUser = strings.TrimSpace(item.RedisSentinelUsername)
			config.RedisSentinelPassword = item.RedisSentinelPassword
			config.Hosts = splitGenericHostList(item.RedisSentinelNodes)
		case "cluster":
			config.Topology = "cluster"
			config.Hosts = splitGenericHostList(item.RedisClusterNodes)
		case "standalone":
			config.Topology = "single"
		}
		if config.Host == "" && len(config.Hosts) > 0 {
			applyHostPortFromEndpoint(config, config.Hosts[0], 6379)
		}
	}

	applyGenericJSONTransportLayers(config, item, profilesByID)
}

func applyGenericJSONTransportLayers(
	config *connection.ConnectionConfig,
	item genericJSONConnectionItem,
	profilesByID map[string]genericJSONTransportLayer,
) {
	for _, rawLayer := range item.TransportLayers {
		if rawLayer.Enabled != nil && !*rawLayer.Enabled {
			continue
		}
		layer := resolveGenericJSONTransportLayer(rawLayer, profilesByID)
		switch strings.ToLower(strings.TrimSpace(layer.Type)) {
		case "ssh":
			applyGenericJSONSSHLayer(config, layer)
		case "proxy":
			applyGenericJSONProxyLayer(config, layer)
		case "http_tunnel", "http-tunnel", "httptunnel":
			applyGenericJSONHTTPTunnelLayer(config, layer)
		}
	}
	if !config.UseSSH {
		if item.SSH != nil && (item.SSH.Enabled == nil || *item.SSH.Enabled) {
			applyGenericJSONSSHLayer(config, *item.SSH)
		} else if item.SSHTunnel != nil && (item.SSHTunnel.Enabled == nil || *item.SSHTunnel.Enabled) {
			applyGenericJSONSSHLayer(config, *item.SSHTunnel)
		}
	}
}

func resolveGenericJSONTransportLayer(
	layer genericJSONTransportLayer,
	profilesByID map[string]genericJSONTransportLayer,
) genericJSONTransportLayer {
	profileID := firstNonEmpty(layer.ProfileID, layer.ProfileIDAlt)
	if profileID == "" {
		return layer
	}
	profile, ok := profilesByID[profileID]
	if !ok {
		return layer
	}
	if strings.TrimSpace(profile.Type) == "" {
		profile.Type = layer.Type
	}
	return profile
}

func applyGenericJSONSSHLayer(config *connection.ConnectionConfig, layer genericJSONTransportLayer) {
	if config.UseSSH {
		return
	}
	host := strings.TrimSpace(layer.Host)
	if host == "" {
		return
	}
	config.UseSSH = true
	config.SSH = connection.SSHConfig{
		Host:           host,
		Port:           parseJSONPort(layer.Port, 22),
		User:           firstNonEmpty(layer.User, layer.Username),
		Password:       layer.Password,
		KeyPath:        firstNonEmpty(layer.KeyPath, layer.KeyPathAlt, layer.PrivateKey),
		KeyPassphrase:  firstNonEmpty(layer.KeyPassphrase, layer.KeyPassAlt),
		ConnectTimeout: layer.ConnectSecs,
	}
}

func applyGenericJSONProxyLayer(config *connection.ConnectionConfig, layer genericJSONTransportLayer) {
	if config.UseProxy {
		return
	}
	host := strings.TrimSpace(layer.Host)
	if host == "" {
		return
	}
	proxyType := strings.ToLower(firstNonEmpty(layer.ProxyType, layer.ProxyTypeAlt))
	if proxyType != "http" {
		proxyType = "socks5"
	}
	config.UseProxy = true
	config.Proxy = connection.ProxyConfig{
		Type:     proxyType,
		Host:     host,
		Port:     parseJSONPort(layer.Port, 1080),
		User:     firstNonEmpty(layer.Username, layer.User),
		Password: layer.Password,
	}
}

func applyGenericJSONHTTPTunnelLayer(config *connection.ConnectionConfig, layer genericJSONTransportLayer) {
	if config.UseHTTPTunnel {
		return
	}
	target := firstNonEmpty(layer.URL, layer.Host)
	if target == "" {
		return
	}
	config.UseHTTPTunnel = true
	config.HTTPTunnel = connection.HTTPTunnelConfig{
		Host:     target,
		Port:     parseJSONPort(layer.Port, 0),
		User:     firstNonEmpty(layer.User, layer.Username),
		Password: firstNonEmpty(layer.Password, layer.Token),
	}
}

func resolveGenericJSONConnectionName(item genericJSONConnectionItem, config connection.ConnectionConfig) string {
	if name := strings.TrimSpace(item.Name); name != "" {
		return name
	}
	if config.Type == "sqlite" || config.Type == "duckdb" {
		return config.Database
	}
	if config.User != "" && config.Host != "" {
		return fmt.Sprintf("%s@%s:%d", config.User, config.Host, config.Port)
	}
	if config.Host != "" {
		return fmt.Sprintf("%s:%d", config.Host, config.Port)
	}
	return config.Type
}

func resolveGenericJSONEnvironment(item genericJSONConnectionItem) string {
	env := strings.ToLower(firstNonEmpty(item.EnvironmentType, item.Environment))
	switch env {
	case connectionExcelEnvProduction, "prod":
		return connectionExcelEnvProduction
	case connectionExcelEnvTest, "staging", "qa":
		return connectionExcelEnvTest
	case connectionExcelEnvDev, "dev":
		return connectionExcelEnvDev
	case connectionExcelEnvLocal:
		return connectionExcelEnvLocal
	}
	if item.IsProduction {
		return connectionExcelEnvProduction
	}
	return ""
}

func buildGenericJSONSchemaVisibility(raw map[string][]string) map[string]connection.SchemaVisibilityRule {
	if len(raw) == 0 {
		return nil
	}
	result := make(map[string]connection.SchemaVisibilityRule, len(raw))
	for dbName, schemas := range raw {
		trimmedDB := strings.TrimSpace(dbName)
		if trimmedDB == "" || len(schemas) == 0 {
			continue
		}
		result[trimmedDB] = connection.SchemaVisibilityRule{
			Mode:    "include",
			Schemas: cloneStringSlice(schemas),
		}
	}
	if len(result) == 0 {
		return nil
	}
	return result
}

func splitGenericHostList(raw string) []string {
	parts := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == ';' || r == '\n' || r == '\r'
	})
	result := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			result = append(result, trimmed)
		}
	}
	return result
}

func applyHostPortFromEndpoint(config *connection.ConnectionConfig, endpoint string, defaultPort int) {
	var parsed parsedJDBCURL
	applyHostPort(&parsed, endpoint, defaultPort)
	if parsed.Host != "" {
		config.Host = parsed.Host
		config.Port = parsed.Port
	}
}

func firstPositiveInt(values ...int) int {
	for _, v := range values {
		if v > 0 {
			return v
		}
	}
	return 0
}

func firstNonEmptySlice(slices ...[]string) []string {
	for _, s := range slices {
		if len(s) > 0 {
			return s
		}
	}
	return nil
}
