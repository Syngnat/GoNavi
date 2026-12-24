package db

import (
	"net/url"
	"strings"

	"GoNavi-Wails/internal/connection"
)

const kingbaseSysCatalogSchema = "sys_catalog"

// kingbaseRawConfiguredSearchPath extracts the explicit search_path value from
// connection params, falling back to the URI. Connection params win because
// they are also applied last when the DSN is assembled.
func kingbaseRawConfiguredSearchPath(config connection.ConnectionConfig) string {
	params := url.Values{}
	mergeConnectionParamValuesWithAllowlist(
		params,
		connectionParamsFromURI(config.URI, "kingbase", "postgres", "postgresql"),
		kingbaseConnectionParamNames,
	)
	mergeConnectionParamValuesWithAllowlist(
		params,
		connectionParamsFromText(config.ConnectionParams),
		kingbaseConnectionParamNames,
	)
	return strings.TrimSpace(params.Get("search_path"))
}

// kingbaseConfiguredSearchPath returns the explicit Kingbase search_path with
// "sys_catalog" appended as a trailing fallback when not already specified.
// KingbaseES implicitly prepends sys_catalog ahead of search_path whenever
// sys_catalog is omitted, causing unqualified business tables such as sys_user
// to resolve to sys_catalog.sys_user instead of the selected user schema.
func kingbaseConfiguredSearchPath(config connection.ConnectionConfig) string {
	return ensureKingbaseSearchPathSysCatalogFallback(kingbaseRawConfiguredSearchPath(config))
}

// ensureKingbaseSearchPathSysCatalogFallback appends "sys_catalog" to the end
// of a non-empty Kingbase search_path unless sys_catalog is already present.
// When the caller explicitly names sys_catalog (at any position), the existing
// ordering is preserved verbatim.
func ensureKingbaseSearchPathSysCatalogFallback(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if kingbaseSearchPathContainsSchema(trimmed, kingbaseSysCatalogSchema) {
		return trimmed
	}
	cleaned := strings.TrimRight(trimmed, ", \t\r\n")
	if cleaned == "" {
		return ""
	}
	return cleaned + `,"` + kingbaseSysCatalogSchema + `"`
}

// withNormalizedKingbaseSearchPathConfig rewrites an explicit Kingbase
// search_path into ConnectionParams with the trailing "sys_catalog" fallback so
// both built-in drivers and already-installed optional driver agent binaries
// receive the normalized search_path at Connect time.
func withNormalizedKingbaseSearchPathConfig(config connection.ConnectionConfig) connection.ConnectionConfig {
	rawSearchPath := kingbaseRawConfiguredSearchPath(config)
	if rawSearchPath == "" {
		return config
	}
	normalized := ensureKingbaseSearchPathSysCatalogFallback(rawSearchPath)
	if normalized == rawSearchPath {
		return config
	}
	params := connectionParamsFromText(config.ConnectionParams)
	if params == nil {
		params = url.Values{}
	}
	for key := range params {
		if strings.EqualFold(strings.TrimSpace(key), "search_path") {
			params.Del(key)
		}
	}
	params.Set("search_path", normalized)
	updated := config
	updated.ConnectionParams = params.Encode()
	return updated
}

func isKingbaseSystemCatalogSchema(name string) bool {
	cleaned := strings.ToLower(normalizeKingbaseIdentCommon(name))
	if cleaned == "" {
		return false
	}
	switch cleaned {
	case "pg_catalog", "information_schema", "sys_catalog", "sys_toast":
		return true
	}
	return strings.HasPrefix(cleaned, "pg_") ||
		strings.HasPrefix(cleaned, "sys_temp") ||
		strings.HasPrefix(cleaned, "sys_toast")
}

// buildKingbaseAutoSearchPath builds the auto-discovered Kingbase search_path
// with all user schemas and public placed before "sys_catalog".
func buildKingbaseAutoSearchPath(rawSchemas []string) (string, []string) {
	if len(rawSchemas) == 0 {
		return "", nil
	}
	userSchemas := make([]string, 0, len(rawSchemas))
	for _, raw := range rawSchemas {
		if isKingbaseSystemCatalogSchema(raw) {
			continue
		}
		userSchemas = append(userSchemas, raw)
	}
	searchPath, normalized := buildKingbaseSearchPathCommon(userSchemas)
	if searchPath == "" {
		return `"public", "sys_catalog"`, []string{"public", kingbaseSysCatalogSchema}
	}
	return searchPath + `, "sys_catalog"`, append(normalized, kingbaseSysCatalogSchema)
}

func kingbaseExcludedSystemSchemasPredicate(column string) string {
	return column + ` NOT IN ('pg_catalog', 'information_schema', 'sys_catalog', 'sys_toast')` +
		` AND ` + column + ` NOT LIKE 'pg|_%' ESCAPE '|'` +
		` AND ` + column + ` NOT LIKE 'sys|_temp%' ESCAPE '|'` +
		` AND ` + column + ` NOT LIKE 'sys|_toast%' ESCAPE '|'`
}

func kingbaseSearchPathContainsSchema(searchPath, target string) bool {
	for _, item := range splitKingbaseSearchPathEntries(searchPath) {
		if strings.EqualFold(unquoteKingbaseSearchPathEntry(item), target) {
			return true
		}
	}
	return false
}

func splitKingbaseSearchPathEntries(searchPath string) []string {
	var entries []string
	var cur strings.Builder
	inQuote := false
	for i := 0; i < len(searchPath); i++ {
		ch := searchPath[i]
		if ch == '"' {
			cur.WriteByte(ch)
			if inQuote && i+1 < len(searchPath) && searchPath[i+1] == '"' {
				cur.WriteByte(searchPath[i+1])
				i++
				continue
			}
			inQuote = !inQuote
			continue
		}
		if ch == ',' && !inQuote {
			if part := strings.TrimSpace(cur.String()); part != "" {
				entries = append(entries, part)
			}
			cur.Reset()
			continue
		}
		cur.WriteByte(ch)
	}
	if part := strings.TrimSpace(cur.String()); part != "" {
		entries = append(entries, part)
	}
	return entries
}

func unquoteKingbaseSearchPathEntry(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) >= 2 && trimmed[0] == '"' && trimmed[len(trimmed)-1] == '"' {
		return strings.ReplaceAll(trimmed[1:len(trimmed)-1], `""`, `"`)
	}
	return trimmed
}
