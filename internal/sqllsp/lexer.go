package sqllsp

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

// TokenKind classifies tokens produced by Lex.
type TokenKind int

const (
	TokenIdent TokenKind = iota
	TokenQuotedIdent
	TokenString
	TokenNumber
	TokenLParen
	TokenRParen
	TokenComma
	TokenDot
	TokenSemicolon
	TokenStar
	TokenOperator
	TokenParam
	TokenSlash // Standalone '/' line delimiter in Oracle PL/SQL or division operator
)

// Token is one lexical unit with both byte offsets and 1-based UTF-16 Monaco coordinates.
type Token struct {
	Kind        TokenKind
	Raw         string
	Value       string // Unquoted identifier value or raw text
	Lower       string // Lowercased value for unquoted keyword/ident checks
	StartOffset int
	EndOffset   int
	Range       Range
}

// LexResult holds the scanned tokens and any lexical diagnostics (unclosed quotes/comments).
type LexResult struct {
	Tokens      []Token
	Diagnostics []Diagnostic
}

type lexerState struct {
	src     string
	profile DialectProfile
	pos     int
	line    int
	col     int // 1-based UTF-16 column
	tokens  []Token
	diags   []Diagnostic
}

// Lex scans SQL into tokens with 1-based UTF-16 positions matching Monaco.
func Lex(sql string, profile DialectProfile) LexResult {
	l := &lexerState{
		src:     sql,
		profile: profile,
		line:    1,
		col:     1,
		tokens:  make([]Token, 0, min(len(sql)/4+8, 16384)),
	}
	l.scanAll()
	return LexResult{Tokens: l.tokens, Diagnostics: l.diags}
}

func (l *lexerState) eof() bool { return l.pos >= len(l.src) }

func (l *lexerState) peekByte(offset int) byte {
	idx := l.pos + offset
	if idx < 0 || idx >= len(l.src) {
		return 0
	}
	return l.src[idx]
}

func (l *lexerState) advanceRune() (rune, int) {
	if l.pos >= len(l.src) {
		return 0, 0
	}
	r, size := utf8.DecodeRuneInString(l.src[l.pos:])
	l.pos += size
	if r == '\n' {
		l.line++
		l.col = 1
	} else if r == '\r' {
		if l.pos < len(l.src) && l.src[l.pos] == '\n' {
			l.pos++
		}
		l.line++
		l.col = 1
	} else if r > 0xFFFF {
		l.col += 2
	} else {
		l.col++
	}
	return r, size
}

func (l *lexerState) scanAll() {
	for !l.eof() {
		b := l.src[l.pos]
		if b == ' ' || b == '\t' || b == '\r' || b == '\n' || b == '\f' || b == '\v' {
			l.advanceRune()
			continue
		}
		if l.tryScanComment() {
			continue
		}
		if l.tryScanOracleAltQuote() {
			continue
		}
		if l.tryScanDollarQuote() {
			continue
		}
		if l.tryScanPrefixedString() {
			continue
		}
		if b == '\'' {
			l.scanSingleQuotedString(l.pos, l.line, l.col)
			continue
		}
		if b == '`' && l.profile.BacktickQuotes {
			l.scanDelimitedIdent('`', '`')
			continue
		}
		if b == '"' {
			if l.profile.DoubleQuotesIdent {
				l.scanDelimitedIdent('"', '"')
			} else {
				l.scanDoubleQuotedString()
			}
			continue
		}
		if b == '[' && l.profile.BracketQuotes {
			l.scanDelimitedIdent('[', ']')
			continue
		}
		if b >= '0' && b <= '9' {
			l.scanNumber()
			continue
		}
		if l.isIdentStart() {
			l.scanIdentifier()
			continue
		}
		l.scanPunctuationOrOperator()
	}
}

func (l *lexerState) tryScanComment() bool {
	b := l.src[l.pos]
	// Line comment: --
	if b == '-' && l.peekByte(1) == '-' {
		for !l.eof() && l.src[l.pos] != '\n' && l.src[l.pos] != '\r' {
			l.advanceRune()
		}
		return true
	}
	// Hash line comment (# in MySQL / ClickHouse / TDengine)
	if b == '#' && l.profile.HashLineComment {
		for !l.eof() && l.src[l.pos] != '\n' && l.src[l.pos] != '\r' {
			l.advanceRune()
		}
		return true
	}
	// Block comment: /* ... */
	if b == '/' && l.peekByte(1) == '*' {
		startLine, startCol := l.line, l.col
		l.advanceRune()
		l.advanceRune()
		depth := 1
		for !l.eof() && depth > 0 {
			if l.profile.NestedBlockComments && l.src[l.pos] == '/' && l.peekByte(1) == '*' {
				depth++
				l.advanceRune()
				l.advanceRune()
				continue
			}
			if l.src[l.pos] == '*' && l.peekByte(1) == '/' {
				depth--
				l.advanceRune()
				l.advanceRune()
				continue
			}
			l.advanceRune()
		}
		if depth > 0 {
			l.diags = append(l.diags, Diagnostic{
				Range:    Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: max(l.col, startCol+2)},
				Severity: SeverityError,
				Code:     "unclosed_comment",
				Source:   "gonavi-sql",
				Message:  "Unclosed block comment",
			})
		}
		return true
	}
	return false
}

func (l *lexerState) tryScanOracleAltQuote() bool {
	if !l.profile.OracleAltQuotes {
		return false
	}
	b := l.src[l.pos]
	var prefixLen int
	if (b == 'q' || b == 'Q') && l.peekByte(1) == '\'' {
		prefixLen = 2
	} else if (b == 'n' || b == 'N') && (l.peekByte(1) == 'q' || l.peekByte(1) == 'Q') && l.peekByte(2) == '\'' {
		prefixLen = 3
	} else {
		return false
	}
	delim := l.peekByte(prefixLen)
	if delim == 0 || delim == ' ' || delim == '\t' || delim == '\n' || delim == '\r' {
		return false
	}
	closeDelim := matchingOracleQuoteDelim(delim)
	startPos, startLine, startCol := l.pos, l.line, l.col
	for i := 0; i <= prefixLen; i++ {
		l.advanceRune()
	}
	closed := false
	for !l.eof() {
		if l.src[l.pos] == closeDelim && l.peekByte(1) == '\'' {
			l.advanceRune()
			l.advanceRune()
			closed = true
			break
		}
		l.advanceRune()
	}
	raw := l.src[startPos:l.pos]
	rng := Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: l.col}
	if !closed {
		l.diags = append(l.diags, Diagnostic{
			Range:    rng,
			Severity: SeverityError,
			Code:     "unclosed_string",
			Source:   "gonavi-sql",
			Message:  "Unclosed Oracle alternative-quoted string literal",
		})
	}
	l.tokens = append(l.tokens, Token{Kind: TokenString, Raw: raw, Value: raw, StartOffset: startPos, EndOffset: l.pos, Range: rng})
	return true
}

func matchingOracleQuoteDelim(open byte) byte {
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

func (l *lexerState) tryScanDollarQuote() bool {
	if !l.profile.DollarQuotes || l.src[l.pos] != '$' {
		return false
	}
	endTag := l.pos + 1
	if endTag < len(l.src) && l.src[endTag] != '$' {
		// Tag must start with letter or underscore (not digit like $1 param).
		first := l.src[endTag]
		if !((first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z') || first == '_') {
			return false
		}
		for endTag < len(l.src) {
			ch := l.src[endTag]
			if ch == '$' {
				break
			}
			if !((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '_') {
				return false
			}
			endTag++
		}
	}
	if endTag >= len(l.src) || l.src[endTag] != '$' {
		return false
	}
	tag := l.src[l.pos : endTag+1]
	startPos, startLine, startCol := l.pos, l.line, l.col
	for i := 0; i < len(tag); i++ {
		l.advanceRune()
	}
	closed := false
	for !l.eof() {
		if strings.HasPrefix(l.src[l.pos:], tag) {
			for i := 0; i < len(tag); i++ {
				l.advanceRune()
			}
			closed = true
			break
		}
		l.advanceRune()
	}
	raw := l.src[startPos:l.pos]
	rng := Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: l.col}
	if !closed {
		l.diags = append(l.diags, Diagnostic{
			Range:    rng,
			Severity: SeverityError,
			Code:     "unclosed_string",
			Source:   "gonavi-sql",
			Message:  "Unclosed dollar-quoted string literal",
		})
	}
	l.tokens = append(l.tokens, Token{Kind: TokenString, Raw: raw, Value: raw, StartOffset: startPos, EndOffset: l.pos, Range: rng})
	return true
}

func (l *lexerState) tryScanPrefixedString() bool {
	b := l.src[l.pos]
	if (b == 'n' || b == 'N' || b == 'e' || b == 'E' || b == 'b' || b == 'B' || b == 'x' || b == 'X') && l.peekByte(1) == '\'' {
		startPos, startLine, startCol := l.pos, l.line, l.col
		l.advanceRune()
		l.scanSingleQuotedString(startPos, startLine, startCol)
		return true
	}
	if (b == 'u' || b == 'U') && l.peekByte(1) == '&' && l.peekByte(2) == '\'' {
		startPos, startLine, startCol := l.pos, l.line, l.col
		l.advanceRune()
		l.advanceRune()
		l.scanSingleQuotedString(startPos, startLine, startCol)
		return true
	}
	return false
}

func (l *lexerState) scanSingleQuotedString(startPos, startLine, startCol int) {
	l.advanceRune() // consume opening '
	closed := false
	for !l.eof() {
		ch := l.src[l.pos]
		if ch == '\\' && l.profile.BackslashStringEscape {
			l.advanceRune()
			if !l.eof() {
				l.advanceRune()
			}
			continue
		}
		if ch == '\'' {
			l.advanceRune()
			if !l.eof() && l.src[l.pos] == '\'' {
				l.advanceRune()
				continue
			}
			closed = true
			break
		}
		l.advanceRune()
	}
	raw := l.src[startPos:l.pos]
	rng := Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: l.col}
	if !closed {
		l.diags = append(l.diags, Diagnostic{
			Range:    rng,
			Severity: SeverityError,
			Code:     "unclosed_string",
			Source:   "gonavi-sql",
			Message:  "Unclosed string literal",
		})
	}
	l.tokens = append(l.tokens, Token{Kind: TokenString, Raw: raw, Value: raw, StartOffset: startPos, EndOffset: l.pos, Range: rng})
}

func (l *lexerState) scanDoubleQuotedString() {
	startPos, startLine, startCol := l.pos, l.line, l.col
	l.advanceRune() // consume opening "
	closed := false
	for !l.eof() {
		ch := l.src[l.pos]
		if ch == '\\' && l.profile.BackslashStringEscape {
			l.advanceRune()
			if !l.eof() {
				l.advanceRune()
			}
			continue
		}
		if ch == '"' {
			l.advanceRune()
			if !l.eof() && l.src[l.pos] == '"' {
				l.advanceRune()
				continue
			}
			closed = true
			break
		}
		l.advanceRune()
	}
	raw := l.src[startPos:l.pos]
	rng := Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: l.col}
	if !closed {
		l.diags = append(l.diags, Diagnostic{
			Range:    rng,
			Severity: SeverityError,
			Code:     "unclosed_string",
			Source:   "gonavi-sql",
			Message:  "Unclosed string literal",
		})
	}
	l.tokens = append(l.tokens, Token{Kind: TokenString, Raw: raw, Value: raw, StartOffset: startPos, EndOffset: l.pos, Range: rng})
}

func (l *lexerState) scanDelimitedIdent(open, closeCh byte) {
	startPos, startLine, startCol := l.pos, l.line, l.col
	l.advanceRune() // consume opening quote
	var sb strings.Builder
	closed := false
	for !l.eof() {
		ch := l.src[l.pos]
		if ch == closeCh {
			l.advanceRune()
			if !l.eof() && l.src[l.pos] == closeCh {
				sb.WriteByte(closeCh)
				l.advanceRune()
				continue
			}
			closed = true
			break
		}
		r, _ := l.advanceRune()
		sb.WriteRune(r)
	}
	raw := l.src[startPos:l.pos]
	val := sb.String()
	rng := Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: l.col}
	if !closed {
		l.diags = append(l.diags, Diagnostic{
			Range:    rng,
			Severity: SeverityError,
			Code:     "unclosed_identifier",
			Source:   "gonavi-sql",
			Message:  "Unclosed quoted identifier",
			Params:   map[string]string{"quote": string(open)},
		})
	}
	l.tokens = append(l.tokens, Token{
		Kind:        TokenQuotedIdent,
		Raw:         raw,
		Value:       val,
		Lower:       strings.ToLower(val),
		StartOffset: startPos,
		EndOffset:   l.pos,
		Range:       rng,
	})
}

func (l *lexerState) scanNumber() {
	startPos, startLine, startCol := l.pos, l.line, l.col
	if l.src[l.pos] == '0' && (l.peekByte(1) == 'x' || l.peekByte(1) == 'X') {
		l.advanceRune()
		l.advanceRune()
		for !l.eof() && isHexByte(l.src[l.pos]) {
			l.advanceRune()
		}
	} else {
		for !l.eof() && (l.src[l.pos] >= '0' && l.src[l.pos] <= '9') {
			l.advanceRune()
		}
		if !l.eof() && l.src[l.pos] == '.' && l.peekByte(1) >= '0' && l.peekByte(1) <= '9' {
			l.advanceRune()
			for !l.eof() && (l.src[l.pos] >= '0' && l.src[l.pos] <= '9') {
				l.advanceRune()
			}
		}
		if !l.eof() && (l.src[l.pos] == 'e' || l.src[l.pos] == 'E') {
			next := l.peekByte(1)
			if (next >= '0' && next <= '9') || ((next == '+' || next == '-') && l.peekByte(2) >= '0' && l.peekByte(2) <= '9') {
				l.advanceRune()
				if l.src[l.pos] == '+' || l.src[l.pos] == '-' {
					l.advanceRune()
				}
				for !l.eof() && (l.src[l.pos] >= '0' && l.src[l.pos] <= '9') {
					l.advanceRune()
				}
			}
		}
	}
	raw := l.src[startPos:l.pos]
	l.tokens = append(l.tokens, Token{
		Kind:        TokenNumber,
		Raw:         raw,
		Value:       raw,
		Lower:       strings.ToLower(raw),
		StartOffset: startPos,
		EndOffset:   l.pos,
		Range:       Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: l.col},
	})
}

func (l *lexerState) isIdentStart() bool {
	b := l.src[l.pos]
	if (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || b == '_' {
		return true
	}
	// SQL Server #temp / ##temp and @var, IRIS %ID
	if (b == '#' && l.profile.Family == FamilySQLServer) || (b == '%' && l.profile.Family == FamilyIRIS && isASCIIIdentCont(l.peekByte(1))) {
		return true
	}
	if b >= utf8.RuneSelf {
		r, _ := utf8.DecodeRuneInString(l.src[l.pos:])
		return unicode.IsLetter(r) || r == '_'
	}
	return false
}

func (l *lexerState) scanIdentifier() {
	startPos, startLine, startCol := l.pos, l.line, l.col
	l.advanceRune()
	for !l.eof() {
		b := l.src[l.pos]
		if isASCIIIdentCont(b) || b == '$' || (b == '#' && l.profile.Family != FamilyMySQL) {
			l.advanceRune()
			continue
		}
		if b >= utf8.RuneSelf {
			r, _ := utf8.DecodeRuneInString(l.src[l.pos:])
			if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
				l.advanceRune()
				continue
			}
		}
		break
	}
	raw := l.src[startPos:l.pos]
	l.tokens = append(l.tokens, Token{
		Kind:        TokenIdent,
		Raw:         raw,
		Value:       raw,
		Lower:       strings.ToLower(raw),
		StartOffset: startPos,
		EndOffset:   l.pos,
		Range:       Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: l.col},
	})
}

func (l *lexerState) scanPunctuationOrOperator() {
	startPos, startLine, startCol := l.pos, l.line, l.col
	b := l.src[l.pos]
	next := l.peekByte(1)

	// Bind parameters: :name (not ::), $1, @var, ?
	if (b == ':' && next != ':' && next != '=' && isASCIIIdentStart(next)) ||
		(b == '$' && next >= '0' && next <= '9') ||
		(b == '@' && (isASCIIIdentStart(next) || next == '@')) {
		l.advanceRune()
		if b == '@' && !l.eof() && l.src[l.pos] == '@' {
			l.advanceRune()
		}
		for !l.eof() && (isASCIIIdentCont(l.src[l.pos]) || l.src[l.pos] == '$') {
			l.advanceRune()
		}
		raw := l.src[startPos:l.pos]
		l.tokens = append(l.tokens, Token{
			Kind: TokenParam, Raw: raw, Value: raw, Lower: strings.ToLower(raw),
			StartOffset: startPos, EndOffset: l.pos,
			Range: Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: l.col},
		})
		return
	}

	// Multi-char operators
	two := string([]byte{b, next})
	if two == "::" || two == "<>" || two == "!=" || two == "<=" || two == ">=" || two == "||" || two == ":=" || two == "->" || two == "#>" || two == "<<" || two == ">>" || two == "@>" || two == "<@" {
		l.advanceRune()
		l.advanceRune()
		if (two == "->" || two == "#>") && !l.eof() && l.src[l.pos] == '>' {
			l.advanceRune()
		}
		raw := l.src[startPos:l.pos]
		l.tokens = append(l.tokens, Token{
			Kind: TokenOperator, Raw: raw, Value: raw, Lower: raw,
			StartOffset: startPos, EndOffset: l.pos,
			Range: Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: l.col},
		})
		return
	}

	l.advanceRune()
	raw := l.src[startPos:l.pos]
	kind := TokenOperator
	switch b {
	case '(':
		kind = TokenLParen
	case ')':
		kind = TokenRParen
	case ',':
		kind = TokenComma
	case '.':
		kind = TokenDot
	case ';':
		kind = TokenSemicolon
	case '*':
		kind = TokenStar
	case '/':
		kind = TokenSlash
	case '?':
		kind = TokenParam
	}
	l.tokens = append(l.tokens, Token{
		Kind: kind, Raw: raw, Value: raw, Lower: raw,
		StartOffset: startPos, EndOffset: l.pos,
		Range: Range{StartLine: startLine, StartColumn: startCol, EndLine: l.line, EndColumn: l.col},
	})
}

func isASCIIIdentStart(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || b == '_'
}

func isASCIIIdentCont(b byte) bool {
	return isASCIIIdentStart(b) || (b >= '0' && b <= '9')
}

func isHexByte(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'a' && b <= 'f') || (b >= 'A' && b <= 'F')
}
