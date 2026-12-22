package app

import (
	"regexp"
	"strings"
)

// Read-only SQL can still lock rows or call functions with server-side effects.
// The shared classifier rejects known side-effect functions via
// sqlHasSideEffectFunctionCall; the page bridge additionally rejects lock
// clauses that plugins have no legitimate reason to use in v1. This is
// deliberately conservative: a rejected statement only loses the capability
// call, never data.
var pluginPageSQLLockPatterns = []*regexp.Regexp{
	regexp.MustCompile(`\bfor\s+(?:no\s+key\s+)?update\b`),
	regexp.MustCompile(`\bfor\s+(?:key\s+)?share\b`),
	regexp.MustCompile(`\block\s+in\s+share\s+mode\b`),
	regexp.MustCompile(`\bupdlock\b`),
	regexp.MustCompile(`\bholdlock\b`),
}

// pluginPageSQLHasSideEffects tokenizes away literals and comments, then looks
// for lock clauses and high-risk function calls. Quoted identifiers keep their
// content so a quoted function name cannot slip through; this can reject a
// column literally named like a lock clause, which is the intended trade-off.
func pluginPageSQLHasSideEffects(query, dbType string) bool {
	if sqlHasSideEffectFunctionCall(query, dbType) {
		return true
	}
	if pluginPageSQLHasLockClause(query, dbType, false) {
		return true
	}
	if strings.ContainsRune(query, '\\') && pluginPageSQLHasLockClause(query, dbType, true) {
		return true
	}
	return false
}

func pluginPageSQLHasLockClause(query, dbType string, backslashEscapes bool) bool {
	tokens, malformed := sqlIdentifierTokensForSideEffectScanMode(query, dbType, backslashEscapes)
	if malformed {
		return true
	}
	normalized := strings.ToLower(tokens)
	for _, pattern := range pluginPageSQLLockPatterns {
		if pattern.MatchString(normalized) {
			return true
		}
	}
	return false
}
