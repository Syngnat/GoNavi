package app

import (
	"net"
	"net/url"
	"strconv"
	"strings"
)

type parsedJDBCURL struct {
	Type             string
	Host             string
	Port             int
	Database         string
	ConnectionParams string
	UseSSL           bool
	SSLMode          string
}

func normalizeExternalDBType(raw string) (string, int, bool) {
	key := strings.ToLower(strings.TrimSpace(raw))
	if key == "" {
		return "", 0, false
	}
	switch {
	case strings.Contains(key, "mariadb"):
		return "mariadb", 3306, true
	case strings.Contains(key, "starrocks"):
		return "starrocks", 9030, true
	case strings.Contains(key, "doris") || strings.Contains(key, "diros"):
		return "diros", 9030, true
	case strings.Contains(key, "oceanbase"):
		return "oceanbase", 2881, true
	case strings.Contains(key, "mysql"):
		return "mysql", 3306, true
	case strings.Contains(key, "kingbase"):
		return "kingbase", 54321, true
	case strings.Contains(key, "highgo"):
		return "highgo", 5866, true
	case strings.Contains(key, "vastbase"):
		return "vastbase", 5432, true
	case strings.Contains(key, "opengauss"):
		return "opengauss", 5432, true
	case strings.Contains(key, "gaussdb"):
		return "gaussdb", 8000, true
	case strings.Contains(key, "postgres"):
		return "postgres", 5432, true
	case strings.Contains(key, "sqlserver") || strings.Contains(key, "mssql") || strings.Contains(key, "jtds"):
		return "sqlserver", 1433, true
	case strings.Contains(key, "oracle"):
		return "oracle", 1521, true
	case strings.Contains(key, "sqlite"):
		return "sqlite", 0, true
	case strings.Contains(key, "duckdb"):
		return "duckdb", 0, true
	case strings.Contains(key, "clickhouse"):
		return "clickhouse", 9000, true
	case strings.Contains(key, "dameng") || key == "dm" || strings.HasPrefix(key, "dm_") || strings.Contains(key, "dmjdbc"):
		return "dameng", 5236, true
	case strings.Contains(key, "mongo"):
		return "mongodb", 27017, true
	case strings.Contains(key, "redis"):
		return "redis", 6379, true
	case strings.Contains(key, "elastic"):
		return "elasticsearch", 9200, true
	case strings.Contains(key, "hive"):
		return "hive", 10000, true
	case strings.Contains(key, "trino") || strings.Contains(key, "presto"):
		return "trino", 8080, true
	case strings.Contains(key, "taos") || strings.Contains(key, "tdengine"):
		return "tdengine", 6030, true
	case strings.Contains(key, "iotdb"):
		return "iotdb", 6667, true
	default:
		return "", 0, false
	}
}

func parseJDBCURL(rawURL string) (parsedJDBCURL, bool) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return parsedJDBCURL{}, false
	}

	rest := trimmed
	if strings.HasPrefix(strings.ToLower(rest), "jdbc:") {
		rest = rest[len("jdbc:"):]
	}

	colonIdx := strings.IndexByte(rest, ':')
	if colonIdx <= 0 {
		return parsedJDBCURL{}, false
	}

	scheme := strings.ToLower(strings.TrimSpace(rest[:colonIdx]))
	tail := rest[colonIdx+1:]

	if scheme == "sqlite" || scheme == "duckdb" {
		return parseFileJDBCURL(scheme, tail)
	}
	if scheme == "oracle" {
		return parseOracleJDBCURL(tail)
	}
	if scheme == "sqlserver" || scheme == "jtds" {
		return parseSQLServerJDBCURL(tail)
	}

	dbType, defaultPort, ok := normalizeExternalDBType(scheme)
	if !ok {
		return parsedJDBCURL{}, false
	}

	// 支持 jdbc:clickhouse:http://host:8123/db 与 jdbc:oceanbase:oracle://... 等二级前缀
	if !strings.HasPrefix(tail, "//") {
		if slashIdx := strings.Index(tail, "://"); slashIdx >= 0 {
			tail = tail[slashIdx+1:]
		}
	}

	return parseStandardJDBCURL(dbType, defaultPort, tail)
}

func parseFileJDBCURL(dbType string, tail string) (parsedJDBCURL, bool) {
	path := strings.TrimSpace(tail)
	if qIdx := strings.IndexByte(path, '?'); qIdx >= 0 {
		path = path[:qIdx]
	}
	path = strings.TrimPrefix(path, "file:")
	if strings.HasPrefix(path, "//") && !strings.HasPrefix(path, "///") {
		path = strings.TrimPrefix(path, "//")
	}
	if strings.HasPrefix(path, "///") && len(path) > 4 && path[4] == ':' {
		// Windows path like ///C:/data/app.db
		path = path[3:]
	} else if len(path) > 2 && path[0] == '/' && path[2] == ':' {
		// Windows path like /C:/data/app.db (common in DataGrip JDBC URLs)
		path = path[1:]
	}
	path = strings.TrimSpace(path)
	if path == "" {
		return parsedJDBCURL{}, false
	}
	return parsedJDBCURL{
		Type:     dbType,
		Host:     path,
		Port:     0,
		Database: path,
	}, true
}

func parseOracleJDBCURL(tail string) (parsedJDBCURL, bool) {
	atIdx := strings.IndexByte(tail, '@')
	if atIdx < 0 {
		return parsedJDBCURL{}, false
	}
	target := strings.TrimSpace(tail[atIdx+1:])
	if qIdx := strings.IndexByte(target, '?'); qIdx >= 0 {
		target = target[:qIdx]
	}

	result := parsedJDBCURL{
		Type: "oracle",
		Port: 1521,
	}

	// jdbc:oracle:thin:@//host:1521/service_name
	if strings.HasPrefix(target, "//") {
		parsed, err := url.Parse("oracle:" + target)
		if err != nil || parsed.Hostname() == "" {
			return parsedJDBCURL{}, false
		}
		result.Host = parsed.Hostname()
		if p, err := strconv.Atoi(parsed.Port()); err == nil && p > 0 {
			result.Port = p
		}
		result.Database = strings.TrimPrefix(parsed.Path, "/")
		return result, true
	}

	// jdbc:oracle:thin:@host:1521/service_name 或 jdbc:oracle:thin:@host:1521:SID
	if slashIdx := strings.IndexByte(target, '/'); slashIdx > 0 {
		hostPort := target[:slashIdx]
		result.Database = strings.TrimSpace(target[slashIdx+1:])
		applyHostPort(&result, hostPort, 1521)
		return result, result.Host != ""
	}

	parts := strings.Split(target, ":")
	if len(parts) >= 2 {
		result.Host = strings.TrimSpace(parts[0])
		if p, err := strconv.Atoi(strings.TrimSpace(parts[1])); err == nil && p > 0 {
			result.Port = p
		}
		if len(parts) >= 3 && strings.TrimSpace(parts[2]) != "" {
			result.ConnectionParams = "SID=" + strings.TrimSpace(parts[2])
		}
		return result, result.Host != ""
	}
	return parsedJDBCURL{}, false
}

func parseSQLServerJDBCURL(tail string) (parsedJDBCURL, bool) {
	clean := tail
	if strings.HasPrefix(clean, "sqlserver:") {
		clean = clean[len("sqlserver:"):]
	}
	clean = strings.TrimPrefix(clean, "//")
	segments := strings.Split(clean, ";")
	if len(segments) == 0 || strings.TrimSpace(segments[0]) == "" {
		return parsedJDBCURL{}, false
	}

	result := parsedJDBCURL{
		Type: "sqlserver",
		Port: 1433,
	}
	hostPart := strings.TrimSpace(segments[0])
	if slashIdx := strings.IndexByte(hostPart, '/'); slashIdx > 0 {
		result.Database = strings.TrimSpace(hostPart[slashIdx+1:])
		hostPart = hostPart[:slashIdx]
	}
	if backslashIdx := strings.IndexByte(hostPart, '\\'); backslashIdx > 0 {
		hostPart = hostPart[:backslashIdx]
	}
	applyHostPort(&result, hostPart, 1433)

	for _, seg := range segments[1:] {
		eqIdx := strings.IndexByte(seg, '=')
		if eqIdx <= 0 {
			continue
		}
		k := strings.ToLower(strings.TrimSpace(seg[:eqIdx]))
		v := strings.TrimSpace(seg[eqIdx+1:])
		switch k {
		case "databasename", "database":
			if v != "" {
				result.Database = v
			}
		case "encrypt":
			if parseNavicatBool(v) {
				result.UseSSL = true
				if result.SSLMode == "" {
					result.SSLMode = "required"
				}
			}
		case "trustservercertificate":
			if parseNavicatBool(v) && result.UseSSL {
				result.SSLMode = "skip-verify"
			}
		}
	}

	return result, result.Host != ""
}

func parseStandardJDBCURL(dbType string, defaultPort int, tail string) (parsedJDBCURL, bool) {
	normalized := tail
	if !strings.HasPrefix(normalized, "//") {
		normalized = "//" + strings.TrimLeft(normalized, "/")
	}
	parsed, err := url.Parse(dbType + ":" + normalized)
	if err != nil {
		return parsedJDBCURL{}, false
	}

	host := strings.TrimSpace(parsed.Hostname())
	if host == "" {
		return parsedJDBCURL{}, false
	}
	port := defaultPort
	if p, err := strconv.Atoi(parsed.Port()); err == nil && p > 0 {
		port = p
	}
	dbName := strings.TrimPrefix(strings.TrimSpace(parsed.Path), "/")
	if slashIdx := strings.IndexByte(dbName, '/'); slashIdx >= 0 {
		dbName = dbName[:slashIdx]
	}

	result := parsedJDBCURL{
		Type:     dbType,
		Host:     host,
		Port:     port,
		Database: dbName,
	}

	query := parsed.Query()
	applyJDBCQuerySSL(&result, query)
	return result, true
}

func applyHostPort(result *parsedJDBCURL, hostPort string, defaultPort int) {
	trimmed := strings.TrimSpace(hostPort)
	if trimmed == "" {
		return
	}
	if host, portStr, err := net.SplitHostPort(trimmed); err == nil {
		result.Host = strings.TrimSpace(host)
		if p, parseErr := strconv.Atoi(strings.TrimSpace(portStr)); parseErr == nil && p > 0 {
			result.Port = p
		} else {
			result.Port = defaultPort
		}
		return
	}
	result.Host = strings.Trim(trimmed, "[]")
	result.Port = defaultPort
}

func applyJDBCQuerySSL(result *parsedJDBCURL, query url.Values) {
	for key, values := range query {
		if len(values) == 0 {
			continue
		}
		lowerKey := strings.ToLower(strings.TrimSpace(key))
		val := strings.TrimSpace(values[0])
		switch lowerKey {
		case "usessl", "ssl":
			if parseNavicatBool(val) {
				result.UseSSL = true
				if result.SSLMode == "" {
					result.SSLMode = "required"
				}
			}
		case "sslmode":
			mode := resolveNavicatPostgresSSLMode(val)
			if mode != "" && mode != "disable" {
				result.UseSSL = true
				result.SSLMode = mode
			} else if strings.EqualFold(val, "disable") {
				result.UseSSL = false
				result.SSLMode = "disable"
			}
		}
	}
}
