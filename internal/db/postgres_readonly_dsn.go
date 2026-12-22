package db

import (
	"net/url"
	"strings"

	"GoNavi-Wails/internal/connection"
)

func postgresSupportsDefaultReadOnlyParam(config connection.ConnectionConfig) bool {
	return strings.ToLower(strings.TrimSpace(config.Type)) != "questdb"
}

// enforcePostgresReadOnlyDSNParams enforces default_transaction_read_only=on on
// PostgreSQL-family read-only connections and strips any conflicting
// default_transaction_read_only override carried inside the libpq `options`
// startup parameter.
func enforcePostgresReadOnlyDSNParams(params url.Values, config connection.ConnectionConfig) {
	if !config.ReadOnly || !postgresSupportsDefaultReadOnlyParam(config) {
		return
	}
	if rawOptions := params.Get("options"); strings.TrimSpace(rawOptions) != "" {
		sanitized := stripPostgresOptionsReadOnlyOverride(rawOptions)
		if sanitized == "" {
			params.Del("options")
		} else {
			params.Set("options", sanitized)
		}
	}
	params.Set("default_transaction_read_only", "on")
}

func stripPostgresOptionsReadOnlyOverride(raw string) string {
	tokens := splitPostgresStartupOptions(raw)
	kept := make([]string, 0, len(tokens))
	for i := 0; i < len(tokens); i++ {
		tok := tokens[i]
		lower := strings.ToLower(tok)
		if (lower == "-c" || lower == "--set") && i+1 < len(tokens) {
			if isPostgresReadOnlyOptionAssignment(tokens[i+1]) {
				i++
				continue
			}
		}
		if strings.HasPrefix(lower, "-c") && len(tok) > 2 && isPostgresReadOnlyOptionAssignment(tok[2:]) {
			continue
		}
		if strings.HasPrefix(lower, "--") && isPostgresReadOnlyOptionAssignment(tok[2:]) {
			continue
		}
		kept = append(kept, tok)
	}
	result := strings.Join(kept, " ")
	normalized := strings.ReplaceAll(strings.ToLower(result), "-", "_")
	if strings.Contains(normalized, "default_transaction_read_only") {
		return ""
	}
	return result
}

func isPostgresReadOnlyOptionAssignment(expr string) bool {
	trimmed := strings.TrimSpace(expr)
	key := trimmed
	if idx := strings.IndexByte(trimmed, '='); idx >= 0 {
		key = strings.TrimSpace(trimmed[:idx])
	}
	key = strings.ReplaceAll(strings.ToLower(key), "-", "_")
	return key == "default_transaction_read_only"
}

func splitPostgresStartupOptions(raw string) []string {
	var tokens []string
	var cur strings.Builder
	inToken := false
	for i := 0; i < len(raw); i++ {
		ch := raw[i]
		if ch == '\\' && i+1 < len(raw) {
			cur.WriteByte(ch)
			i++
			cur.WriteByte(raw[i])
			inToken = true
			continue
		}
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' {
			if inToken {
				tokens = append(tokens, cur.String())
				cur.Reset()
				inToken = false
			}
			continue
		}
		cur.WriteByte(ch)
		inToken = true
	}
	if inToken {
		tokens = append(tokens, cur.String())
	}
	return tokens
}
