package app

import (
	"regexp"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// sqlSideEffectFunctionPatterns matches SQL function invocations that mutate
// database/session state, alter server configuration, access server files,
// execute dynamic SQL strings, or open outbound write connections (such as
// dblink) even when wrapped inside a SELECT/WITH/VALUES statement. This is
// Layer 1 defense-in-depth alongside database-enforced read-only transactions
// (Layer 2), which also contain arbitrary user-defined functions that static
// analysis cannot identify.
var sqlSideEffectFunctionPatterns = []*regexp.Regexp{
	// Sequence mutations
	regexp.MustCompile(`\bnextval\s*\(`),
	regexp.MustCompile(`\bsetval\s*\(`),

	// PostgreSQL / PG-family session, config, backend, lock, and WAL/replication control
	regexp.MustCompile(`\bset_config\s*\(`),
	regexp.MustCompile(`\bpg_terminate_backend\s*\(`),
	regexp.MustCompile(`\bpg_cancel_backend\s*\(`),
	regexp.MustCompile(`\bpg_reload_conf\s*\(`),
	regexp.MustCompile(`\bpg_rotate_logfile\s*\(`),
	regexp.MustCompile(`\bpg_create_restore_point\s*\(`),
	regexp.MustCompile(`\bpg_switch_(?:wal|xlog)\s*\(`),
	regexp.MustCompile(`\bpg_(?:start_backup|stop_backup|backup_start|backup_stop)\s*\(`),
	regexp.MustCompile(`\bpg_promote\s*\(`),
	regexp.MustCompile(`\bpg_export_snapshot\s*\(`),
	regexp.MustCompile(`\bpg_log_backend_memory_contexts\s*\(`),
	regexp.MustCompile(`\bpg_stat_reset(?:_[a-z0-9_]+)?\s*\(`),
	regexp.MustCompile(`\bpg_notify\s*\(`),
	regexp.MustCompile(`\bpg_(?:try_)?advisory_(?:xact_)?(?:un)?lock(?:_[a-z0-9_]+)?\s*\(`),
	regexp.MustCompile(`\bpg_(?:create|drop)_(?:logical|physical)_replication_slot\s*\(`),
	regexp.MustCompile(`\bpg_replication_slot_advance\s*\(`),
	regexp.MustCompile(`\bpg_logical_slot_(?:get|peek)_[a-z0-9_]+\s*\(`),
	regexp.MustCompile(`\bpg_logical_emit_message\s*\(`),
	regexp.MustCompile(`\bpg_replication_origin_[a-z0-9_]+\s*\(`),
	regexp.MustCompile(`\bpg_import_system_collations\s*\(`),

	// PostgreSQL server filesystem, adminpack, and large objects
	regexp.MustCompile(`\bpg_read_(?:binary_)?file\s*\(`),
	regexp.MustCompile(`\bpg_file_(?:write|unlink|rename|sync)\s*\(`),
	regexp.MustCompile(`\bpg_ls_(?:dir|logdir|waldir|tmpdir|archive_statusdir|logicalmapdir|logicalsnapdir|replslotdir)\s*\(`),
	regexp.MustCompile(`\bpg_stat_file\s*\(`),
	regexp.MustCompile(`\blo_(?:create|creat|import|export|unlink|open|write|put|truncate64?|from_bytea)\s*\(`),

	// PostgreSQL dynamic SQL helpers (accept arbitrary SQL inside string literals
	// that static scanning otherwise skips, e.g. query_to_xml('SELECT dblink_exec(...)'))
	regexp.MustCompile(`\b(?:query|table|cursor)_to_xml(?:schema|_and_xmlschema)?\s*\(`),
	regexp.MustCompile(`\bcrosstab(?:[0-9]+)?\s*\(`),

	// PostgreSQL dblink (can open a separate read-write session even from a read-only transaction)
	regexp.MustCompile(`\bdblink(?:_[a-z0-9_]+)?\s*\(`),

	// MySQL / MariaDB server file, lock, and common command UDFs
	regexp.MustCompile(`\bload_file\s*\(`),
	regexp.MustCompile(`\b(?:get_lock|release_lock|release_all_locks)\s*\(`),
	regexp.MustCompile(`\bsys_(?:exec|eval)\s*\(`),

	// SQLite / DuckDB extension loading and file-write helpers
	regexp.MustCompile(`\bload_extension\s*\(`),
	regexp.MustCompile(`\bwritefile\s*\(`),
}

// sqlHasSideEffectFunctionCall reports whether query invokes a known
// side-effecting or server-privileged function outside literals and comments.
// When backslashes are present, it evaluates both SQL-standard and
// backslash-escape literal rules so dialect/session settings such as
// standard_conforming_strings or NO_BACKSLASH_ESCAPES cannot smuggle calls.
func sqlHasSideEffectFunctionCall(query, dbType string) bool {
	if sqlHasSideEffectFunctionCallMode(query, dbType, false) {
		return true
	}
	if strings.ContainsRune(query, '\\') && sqlHasSideEffectFunctionCallMode(query, dbType, true) {
		return true
	}
	return false
}

func sqlHasSideEffectFunctionCallMode(query, dbType string, backslashEscapes bool) bool {
	tokens, malformed := sqlIdentifierTokensForSideEffectScanMode(query, dbType, backslashEscapes)
	if malformed {
		return true
	}
	normalized := strings.ToLower(tokens)
	for _, pattern := range sqlSideEffectFunctionPatterns {
		if pattern.MatchString(normalized) {
			return true
		}
	}
	return false
}

// sqlIdentifierTokensForSideEffectScan strips string literals and comments as
// inert whitespace while preserving quoted identifier contents separated by
// spaces so constructs like SELECT"setval"(...) cannot evade word boundaries.
func sqlIdentifierTokensForSideEffectScan(query, dbType string) string {
	tokens, _ := sqlIdentifierTokensForSideEffectScanMode(query, dbType, false)
	return tokens
}

func sqlIdentifierTokensForSideEffectScanMode(query, dbType string, backslashEscapes bool) (string, bool) {
	var tokens strings.Builder
	tokens.Grow(len(query))
	for pos := 0; pos < len(query); {
		if decoded, nextPos, ok, malformed := decodePostgresUnicodeIdentifier(query, pos); ok {
			if malformed {
				return "", true
			}
			tokens.WriteByte(' ')
			tokens.WriteString(decoded)
			tokens.WriteByte(' ')
			pos = nextPos
			continue
		}
		if query[pos] == '"' || query[pos] == '`' {
			quote := query[pos]
			if end := skipSQLDelimited(query, pos, quote); end > pos+1 && query[end-1] == quote {
				inner := query[pos+1 : end-1]
				doubled := string([]byte{quote, quote})
				inner = strings.ReplaceAll(inner, doubled, string(quote))
				tokens.WriteByte(' ')
				tokens.WriteString(inner)
				tokens.WriteByte(' ')
				pos = end
				continue
			}
		}
		if query[pos] == '[' && supportsSQLBracketIdentifier(dbType) {
			if end := skipSQLBracketIdentifier(query, pos); end > pos+1 && query[end-1] == ']' {
				inner := strings.ReplaceAll(query[pos+1:end-1], "]]", "]")
				tokens.WriteByte(' ')
				tokens.WriteString(inner)
				tokens.WriteByte(' ')
				pos = end
				continue
			}
		}
		if next, ok := skipSQLQuotedOrCommentMode(query, pos, dbType, backslashEscapes); ok {
			tokens.WriteByte(' ')
			pos = next
			continue
		}
		tokens.WriteByte(query[pos])
		pos++
	}
	return tokens.String(), false
}

// decodePostgresUnicodeIdentifier decodes PostgreSQL U&"..." [UESCAPE 'x']
// quoted identifiers so Unicode escapes such as U&"\0064blink_exec"(...)
// cannot evade static side-effect function detection. Malformed U&"..."
// constructs fail closed.
func decodePostgresUnicodeIdentifier(query string, start int) (decoded string, nextPos int, matched bool, malformed bool) {
	if start+2 >= len(query) || (query[start] != 'u' && query[start] != 'U') || query[start+1] != '&' || query[start+2] != '"' {
		return "", start, false, false
	}
	if start > 0 && isSQLKeywordByte(query[start-1]) {
		return "", start, false, false
	}
	quoteStart := start + 2
	end := skipSQLDelimited(query, quoteStart, '"')
	if end <= quoteStart+1 || query[end-1] != '"' {
		return "", len(query), true, true
	}
	rawInner := strings.ReplaceAll(query[quoteStart+1:end-1], `""`, `"`)
	escapeChar := byte('\\')
	nextPos = end

	if kw, kwEnd := nextSQLKeyword(query, end); kw == "uescape" {
		escPos := skipSQLTrivia(query, kwEnd)
		if escPos >= len(query) || query[escPos] != '\'' {
			return "", len(query), true, true
		}
		escEnd := skipSQLDelimited(query, escPos, '\'')
		if escEnd <= escPos+1 || query[escEnd-1] != '\'' {
			return "", len(query), true, true
		}
		escRaw := strings.ReplaceAll(query[escPos+1:escEnd-1], "''", "'")
		if len(escRaw) != 1 || !isValidPostgresUEscapeChar(escRaw[0]) {
			return "", len(query), true, true
		}
		escapeChar = escRaw[0]
		nextPos = escEnd
	}

	out, ok := unescapePostgresUnicodeIdentBody(rawInner, escapeChar)
	if !ok {
		return "", nextPos, true, true
	}
	return out, nextPos, true, false
}

func isValidPostgresUEscapeChar(ch byte) bool {
	if ch == '\'' || ch == '"' || ch == '+' || ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '\f' {
		return false
	}
	if (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F') {
		return false
	}
	return ch < utf8.RuneSelf
}

func unescapePostgresUnicodeIdentBody(raw string, escapeChar byte) (string, bool) {
	var b strings.Builder
	b.Grow(len(raw))
	for i := 0; i < len(raw); {
		if raw[i] != escapeChar {
			b.WriteByte(raw[i])
			i++
			continue
		}
		if i+1 >= len(raw) {
			return "", false
		}
		if raw[i+1] == escapeChar {
			b.WriteByte(escapeChar)
			i += 2
			continue
		}
		if raw[i+1] == '+' {
			if i+8 > len(raw) {
				return "", false
			}
			val, err := strconv.ParseUint(raw[i+2:i+8], 16, 32)
			if err != nil {
				return "", false
			}
			r := rune(val)
			if r == 0 || !utf8.ValidRune(r) {
				return "", false
			}
			b.WriteRune(r)
			i += 8
			continue
		}
		if i+5 > len(raw) {
			return "", false
		}
		val, err := strconv.ParseUint(raw[i+1:i+5], 16, 32)
		if err != nil {
			return "", false
		}
		r := rune(val)
		if utf16.IsSurrogate(r) {
			if i+10 > len(raw) || raw[i+5] != escapeChar {
				return "", false
			}
			lowVal, lowErr := strconv.ParseUint(raw[i+6:i+10], 16, 32)
			if lowErr != nil {
				return "", false
			}
			decoded := utf16.DecodeRune(r, rune(lowVal))
			if decoded == unicodeReplacementRune || decoded == 0 {
				return "", false
			}
			b.WriteRune(decoded)
			i += 10
			continue
		}
		if r == 0 || !utf8.ValidRune(r) {
			return "", false
		}
		b.WriteRune(r)
		i += 5
	}
	return b.String(), true
}

const unicodeReplacementRune = '\uFFFD'
