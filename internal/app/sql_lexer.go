package app

import (
	"strings"

	"GoNavi-Wails/internal/sqlparam"
)

func skipSQLQuotedOrComment(text string, start int, dbTypes ...string) (int, bool) {
	return skipSQLQuotedOrCommentMode(text, start, optionalSQLDialect(dbTypes), false)
}

func skipSQLQuotedOrCommentMode(text string, start int, dbType string, backslashEscapes bool) (int, bool) {
	if start >= len(text) {
		return start, false
	}
	switch {
	case strings.HasPrefix(text[start:], "--"):
		next := strings.IndexByte(text[start:], '\n')
		if next < 0 {
			return len(text), true
		}
		return start + next + 1, true
	case strings.HasPrefix(text[start:], "#") && supportsSQLHashLineComment(dbType):
		next := strings.IndexByte(text[start:], '\n')
		if next < 0 {
			return len(text), true
		}
		return start + next + 1, true
	case strings.HasPrefix(text[start:], "/*"):
		end := strings.Index(text[start+2:], "*/")
		if end < 0 {
			return len(text), true
		}
		return start + end + 4, true
	case isPostgresEscapeStringStart(dbType, text, start):
		return skipSQLDelimitedWithBackslash(text, start+1, '\''), true
	case text[start] == '\'':
		if backslashEscapes {
			return skipSQLDelimitedWithBackslash(text, start, '\''), true
		}
		return skipSQLDelimited(text, start, '\''), true
	case text[start] == '"':
		if backslashEscapes {
			return skipSQLDelimitedWithBackslash(text, start, '"'), true
		}
		return skipSQLDelimited(text, start, '"'), true
	case text[start] == '`':
		return skipSQLDelimited(text, start, '`'), true
	case text[start] == '[' && supportsSQLBracketIdentifier(dbType):
		return skipSQLBracketIdentifier(text, start), true
	case isOracleLikeDBType(dbType) &&
		(text[start] == 'q' || text[start] == 'Q' || text[start] == 'n' || text[start] == 'N'):
		// Oracle 替代引号 q'X...X'：内容整体是字面量，其中的撇号不是字符串
		// 边界。不认它会让 q'[it's]' 之后的 DELETE 进入幻影字符串被漏判
		// （只读守卫放行）。找不到闭合时按普通词法继续，不吞后续文本。
		if end, ok := sqlparam.OracleAlternativeQuoteEnd(text, start); ok {
			return end, true
		}
		return start, false
	default:
		if tag, ok := sqlDollarQuoteTag(text, start); ok {
			end := strings.Index(text[start+len(tag):], tag)
			if end < 0 {
				return len(text), true
			}
			return start + len(tag) + end + len(tag), true
		}
		return start, false
	}
}

func isPostgresEscapeStringStart(dbType, text string, start int) bool {
	if start < 0 || start+1 >= len(text) || (text[start] != 'e' && text[start] != 'E') || text[start+1] != '\'' {
		return false
	}
	if start > 0 && isSQLKeywordByte(text[start-1]) {
		return false
	}
	switch normalizeSQLClassifierDBType(dbType) {
	case "", "postgres", "opengauss", "gaussdb", "kingbase", "highgo", "vastbase", "cockroachdb", "kwdb", "gbase8c":
		return true
	default:
		return false
	}
}

func skipSQLDelimited(text string, start int, delimiter byte) int {
	pos := start + 1
	for pos < len(text) {
		if text[pos] == delimiter {
			if pos+1 < len(text) && text[pos+1] == delimiter {
				pos += 2
				continue
			}
			return pos + 1
		}
		pos++
	}
	return len(text)
}

func skipSQLDelimitedWithBackslash(text string, start int, delimiter byte) int {
	pos := start + 1
	for pos < len(text) {
		if text[pos] == '\\' && pos+1 < len(text) {
			pos += 2
			continue
		}
		if text[pos] == delimiter {
			if pos+1 < len(text) && text[pos+1] == delimiter {
				pos += 2
				continue
			}
			return pos + 1
		}
		pos++
	}
	return len(text)
}

func sqlDollarQuoteTag(text string, start int) (string, bool) {
	if start >= len(text) || text[start] != '$' {
		return "", false
	}
	end := start + 1
	for end < len(text) && (isSQLKeywordByte(text[end]) || text[end] == '-') {
		end++
	}
	if end < len(text) && text[end] == '$' {
		return text[start : end+1], true
	}
	return "", false
}

// parseSQLDollarTag 解析 PostgreSQL/Kingbase 的 dollar-quoting 标签。
func parseSQLDollarTag(s string) string {
	if len(s) < 2 || s[0] != '$' {
		return ""
	}
	for i := 1; i < len(s); i++ {
		c := s[i]
		if c == '$' {
			return s[:i+1]
		}
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_') {
			return ""
		}
	}
	return ""
}

func parseSQLDollarTagAt(text string, start int) string {
	if start < 0 || start >= len(text) || text[start] != '$' {
		return ""
	}
	if start > 0 && isSQLIdentifierPart(text[start-1]) {
		return ""
	}
	if start+1 >= len(text) {
		return ""
	}
	if text[start+1] == '$' {
		return "$$"
	}
	if !isSQLIdentifierStart(text[start+1]) {
		return ""
	}
	for end := start + 2; end < len(text); end++ {
		if text[end] == '$' {
			return text[start : end+1]
		}
		if !isSQLIdentifierPart(text[end]) || text[end] == '$' || text[end] == '#' {
			return ""
		}
	}
	return ""
}
