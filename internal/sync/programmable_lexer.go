package sync

import (
	"strings"
	"unicode"
)

type sqlLexOptions struct {
	escapesBackslash  bool
	oracleQQuote      bool
	dollarQuoteString bool
	bracketIdent      bool
}

func isPostgresFamilyDialect(dialect string) bool {
	switch strings.ToLower(strings.TrimSpace(dialect)) {
	case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "gbase8c", "cockroachdb", "timescaledb", "kwdb":
		return true
	default:
		return false
	}
}

func isOracleFamilyDialect(dialect string) bool {
	switch strings.ToLower(strings.TrimSpace(dialect)) {
	case "oracle", "oceanbase_oracle", "yashandb", "dameng":
		return true
	default:
		return false
	}
}

func sqlLexOptionsForDialect(dialect string, allowDollarQuoteStrings bool) sqlLexOptions {
	d := strings.ToLower(strings.TrimSpace(dialect))
	return sqlLexOptions{
		escapesBackslash:  dialectEscapesBackslashInStrings(d),
		oracleQQuote:      isOracleFamilyDialect(d),
		dollarQuoteString: allowDollarQuoteStrings && isPostgresFamilyDialect(d),
		bracketIdent:      d == "sqlserver",
	}
}

func scanDollarQuoteTag(sql string, i int) (string, bool) {
	if i >= len(sql) || sql[i] != '$' {
		return "", false
	}
	if i+1 < len(sql) && sql[i+1] == '$' {
		return "$$", true
	}
	if i+1 >= len(sql) || !isDollarTagStart(sql[i+1]) {
		return "", false
	}
	j := i + 2
	for j < len(sql) && isDollarTagPart(sql[j]) {
		j++
	}
	if j < len(sql) && sql[j] == '$' {
		return sql[i : j+1], true
	}
	return "", false
}

func isDollarTagStart(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || b == '_'
}

func isDollarTagPart(b byte) bool {
	return isDollarTagStart(b) || (b >= '0' && b <= '9')
}

func oracleQQuoteClosingDelimiter(open byte) byte {
	switch open {
	case '[':
		return ']'
	case '(':
		return ')'
	case '{':
		return '}'
	case '<':
		return '>'
	default:
		return open
	}
}

func copySQLNonCodeSegment(sql string, i int, opts sqlLexOptions, out *strings.Builder) (int, bool) {
	// Oracle alternative quoting: q'<delim>...<closing_delim>' / Q'...'
	if opts.oracleQQuote && (sql[i] == 'q' || sql[i] == 'Q') && i+2 < len(sql) && sql[i+1] == '\'' {
		prevIsIdent := i > 0 && isIdentPartByte(sql[i-1])
		if !prevIsIdent {
			start := i
			closeDelim := oracleQQuoteClosingDelimiter(sql[i+2])
			j := i + 3
			for j < len(sql) {
				if sql[j] == closeDelim && j+1 < len(sql) && sql[j+1] == '\'' {
					j += 2
					break
				}
				j++
			}
			out.WriteString(sql[start:j])
			return j, true
		}
	}
	// PostgreSQL dollar-quoted string literals (views / non-code contexts)
	if opts.dollarQuoteString && sql[i] == '$' {
		if tag, ok := scanDollarQuoteTag(sql, i); ok {
			start := i
			searchFrom := i + len(tag)
			endIdx := strings.Index(sql[searchFrom:], tag)
			if endIdx >= 0 {
				next := searchFrom + endIdx + len(tag)
				out.WriteString(sql[start:next])
				return next, true
			}
			out.WriteString(sql[start:])
			return len(sql), true
		}
	}
	if sql[i] == '\'' {
		start := i
		i++
		for i < len(sql) {
			if opts.escapesBackslash && sql[i] == '\\' && i+1 < len(sql) {
				i += 2
				continue
			}
			if sql[i] == '\'' {
				if i+1 < len(sql) && sql[i+1] == '\'' {
					i += 2
					continue
				}
				i++
				break
			}
			i++
		}
		out.WriteString(sql[start:i])
		return i, true
	}
	if i+1 < len(sql) && sql[i] == '-' && sql[i+1] == '-' {
		start := i
		for i < len(sql) && sql[i] != '\n' {
			i++
		}
		out.WriteString(sql[start:i])
		return i, true
	}
	if i+1 < len(sql) && sql[i] == '/' && sql[i+1] == '*' {
		start := i
		i += 2
		for i+1 < len(sql) && !(sql[i] == '*' && sql[i+1] == '/') {
			i++
		}
		if i+1 < len(sql) {
			i += 2
		}
		out.WriteString(sql[start:i])
		return i, true
	}
	return i, false
}

func skipSQLWhitespaceAndComments(sql string, i int) int {
	for i < len(sql) {
		for i < len(sql) && unicode.IsSpace(rune(sql[i])) {
			i++
		}
		if i+1 < len(sql) && sql[i] == '-' && sql[i+1] == '-' {
			i += 2
			for i < len(sql) && sql[i] != '\n' {
				i++
			}
			continue
		}
		if i+1 < len(sql) && sql[i] == '/' && sql[i+1] == '*' {
			i += 2
			for i+1 < len(sql) && !(sql[i] == '*' && sql[i+1] == '/') {
				i++
			}
			if i+1 < len(sql) {
				i += 2
			}
			continue
		}
		break
	}
	return i
}

func leadingSQLCodeOffset(sql string) int {
	return skipSQLWhitespaceAndComments(sql, 0)
}

func startsWithCreateDDL(sql string) bool {
	offset := leadingSQLCodeOffset(sql)
	rest := sql[offset:]
	if len(rest) < 7 {
		return false
	}
	return strings.EqualFold(rest[:6], "CREATE") && unicode.IsSpace(rune(rest[6]))
}

func looksLikeSelectBody(sql string) bool {
	offset := leadingSQLCodeOffset(sql)
	rest := sql[offset:]
	for strings.HasPrefix(rest, "(") {
		rest = rest[1:]
		rest = rest[skipSQLWhitespaceAndComments(rest, 0):]
	}
	if len(rest) == 0 {
		return false
	}
	for _, kw := range []string{"SELECT", "WITH", "VALUES", "TABLE"} {
		if len(rest) > len(kw) && strings.EqualFold(rest[:len(kw)], kw) && unicode.IsSpace(rune(rest[len(kw)])) {
			return true
		}
	}
	return false
}

// extractViewSelectBody locates the top-level AS <SELECT|WITH|VALUES|TABLE|(> clause
// outside SQL strings and comments.
func extractViewSelectBody(ddl, sourceDialect string) (string, bool) {
	opts := sqlLexOptionsForDialect(sourceDialect, true)
	var sink strings.Builder
	parenDepth := 0
	for i := 0; i < len(ddl); {
		if next, ok := copySQLNonCodeSegment(ddl, i, opts, &sink); ok {
			i = next
			continue
		}
		switch ddl[i] {
		case '(':
			parenDepth++
			i++
			continue
		case ')':
			if parenDepth > 0 {
				parenDepth--
			}
			i++
			continue
		}
		if identLen := scanSingleSQLIdentLen(ddl[i:], opts.bracketIdent); identLen > 0 {
			token := ddl[i : i+identLen]
			if parenDepth == 0 && strings.EqualFold(token, "AS") {
				after := skipSQLWhitespaceAndComments(ddl, i+identLen)
				if after < len(ddl) && looksLikeSelectBody(ddl[after:]) {
					return strings.TrimSpace(ddl[after:]), true
				}
			}
			i += identLen
			continue
		}
		i++
	}
	return "", false
}
