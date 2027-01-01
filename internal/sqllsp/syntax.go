package sqllsp

import (
	"fmt"
	"strconv"
	"strings"
)

// clauseKeywordTypos maps common SQL keyword typos to their canonical spelling.
var clauseKeywordTypos = map[string]string{
	"selec":   "SELECT",
	"slect":   "SELECT",
	"selct":   "SELECT",
	"seelct":  "SELECT",
	"selet":   "SELECT",
	"selcet":  "SELECT",
	"fomr":    "FROM",
	"form":    "FROM",
	"frmo":    "FROM",
	"wher":    "WHERE",
	"wehre":   "WHERE",
	"whre":    "WHERE",
	"gruop":   "GROUP",
	"gorup":   "GROUP",
	"odrer":   "ORDER",
	"ordr":    "ORDER",
	"jion":    "JOIN",
	"jon":     "JOIN",
	"havng":   "HAVING",
	"hvaing":  "HAVING",
	"limti":   "LIMIT",
	"lmit":    "LIMIT",
	"udpate":  "UPDATE",
	"updtae":  "UPDATE",
	"upadte":  "UPDATE",
	"deleet":  "DELETE",
	"delte":   "DELETE",
	"delet":   "DELETE",
	"insret":  "INSERT",
	"isert":   "INSERT",
	"inser":   "INSERT",
	"creat":   "CREATE",
	"craete":  "CREATE",
	"distnct": "DISTINCT",
	"disinct": "DISTINCT",
	"betwen":  "BETWEEN",
	"betwee":  "BETWEEN",
	"unoin":   "UNION",
	"vaules":  "VALUES",
	"valuse":  "VALUES",
}

// ValidateStatementSyntax runs zero-dependency, dialect-aware SQL syntax validation
// across all GoNavi SQL families with strict anti-false-positive guards.
func ValidateStatementSyntax(stmt Statement, scope *Scope, profile DialectProfile) []Diagnostic {
	if len(stmt.Tokens) == 0 {
		return nil
	}
	var diags []Diagnostic

	// 1) Balanced parentheses check across all dialects.
	parenDiags := checkBalancedParens(stmt.Tokens)
	diags = append(diags, parenDiags...)

	// 2) Duplicate alias detection inside the same FROM/JOIN scope.
	diags = append(diags, collectDuplicateAliasDiags(scope)...)

	// 3) Keyword typo detection with one-click Quick Fixes (e.g. `selec` -> `SELECT`).
	diags = append(diags, checkKeywordTypos(stmt.Tokens)...)

	// Skip deeper clause/DML checks on procedural blocks (PL/SQL, CREATE PROCEDURE/TRIGGER) or broken parens.
	if stmt.IsProcedural || len(parenDiags) > 0 {
		return diags
	}

	// 4) Balanced CASE...END check.
	diags = append(diags, checkBalancedCaseEnd(stmt.Tokens)...)

	// 5) Clause structure, operator, comma, and qualifier validation.
	diags = append(diags, validateClauseStructure(stmt.Tokens, profile)...)

	// 6) DML-specific checks (UPDATE missing SET, INSERT column/value count mismatch).
	diags = append(diags, validateDMLStructure(stmt.Tokens, profile)...)

	return diags
}

func checkBalancedParens(tokens []Token) []Diagnostic {
	var stack []Token
	var diags []Diagnostic
	for _, tok := range tokens {
		if tok.Kind == TokenLParen {
			stack = append(stack, tok)
		} else if tok.Kind == TokenRParen {
			if len(stack) == 0 {
				diags = append(diags, Diagnostic{
					Range:    tok.Range,
					Severity: SeverityError,
					Code:     "unmatched_rparen",
					Source:   "gonavi-sql",
					Message:  "Unexpected closing parenthesis ')'",
				})
			} else {
				stack = stack[:len(stack)-1]
			}
		}
	}
	for _, openTok := range stack {
		diags = append(diags, Diagnostic{
			Range:    openTok.Range,
			Severity: SeverityError,
			Code:     "unmatched_lparen",
			Source:   "gonavi-sql",
			Message:  "Unclosed parenthesis '('",
		})
	}
	return diags
}

func checkBalancedCaseEnd(tokens []Token) []Diagnostic {
	var stack []Token
	var diags []Diagnostic
	for i, tok := range tokens {
		if tok.Kind != TokenIdent {
			continue
		}
		// Skip identifiers after `.` or `AS` (e.g. `t.case`, `t.end`, `AS end`).
		if i > 0 && (tokens[i-1].Kind == TokenDot || (tokens[i-1].Kind == TokenIdent && tokens[i-1].Lower == "as")) {
			continue
		}
		if tok.Lower == "case" {
			stack = append(stack, tok)
		} else if tok.Lower == "end" {
			if len(stack) == 0 {
				diags = append(diags, Diagnostic{
					Range:    tok.Range,
					Severity: SeverityError,
					Code:     "unmatched_end",
					Source:   "gonavi-sql",
					Message:  "Unexpected 'END' without matching 'CASE'",
				})
			} else {
				stack = stack[:len(stack)-1]
			}
		}
	}
	for _, openCase := range stack {
		diags = append(diags, Diagnostic{
			Range:    openCase.Range,
			Severity: SeverityError,
			Code:     "unclosed_case",
			Source:   "gonavi-sql",
			Message:  "Unclosed 'CASE' expression (missing 'END')",
		})
	}
	return diags
}

func collectDuplicateAliasDiags(scope *Scope) []Diagnostic {
	if scope == nil {
		return nil
	}
	var diags []Diagnostic
	for _, dup := range scope.DuplicateAliases {
		diags = append(diags, Diagnostic{
			Range:    dup.Range,
			Severity: SeverityError,
			Code:     "duplicate_alias",
			Source:   "gonavi-sql",
			Message:  fmt.Sprintf("Duplicate table alias '%s' in the same query scope", dup.Alias),
			Params:   map[string]string{"alias": dup.Alias},
		})
	}
	for _, child := range scope.Children {
		diags = append(diags, collectDuplicateAliasDiags(child)...)
	}
	return diags
}

func statementHasDepthZeroFrom(tokens []Token) bool {
	depth := 0
	for i, tok := range tokens {
		switch tok.Kind {
		case TokenLParen:
			depth++
		case TokenRParen:
			if depth > 0 {
				depth--
			}
		case TokenIdent:
			if depth == 0 && tok.Lower == "from" && (i == 0 || tokens[i-1].Kind != TokenDot) {
				return true
			}
		}
	}
	return false
}

func checkKeywordTypos(tokens []Token) []Diagnostic {
	hasFrom := statementHasDepthZeroFrom(tokens)
	var diags []Diagnostic
	for i, tok := range tokens {
		if tok.Kind != TokenIdent {
			continue
		}
		suggested, ok := clauseKeywordTypos[tok.Lower]
		if !ok {
			continue
		}
		// Never flag a real column/table named `form` after `.`, `AS`, `FROM`, `JOIN`, `INTO`, or `UPDATE`.
		if i > 0 && (tokens[i-1].Kind == TokenDot || (tokens[i-1].Kind == TokenIdent && (tokens[i-1].Lower == "as" || tokens[i-1].Lower == "from" || tokens[i-1].Lower == "join" || tokens[i-1].Lower == "into" || tokens[i-1].Lower == "update"))) {
			continue
		}
		isLikelyKeywordPos := i == 0 ||
			(tok.Lower != "form" && (tokens[i-1].Range.EndLine < tok.Range.StartLine || tokens[i-1].Kind == TokenRParen || (tokens[i-1].Kind == TokenIdent && tokens[i-1].Lower != "as"))) ||
			(tok.Lower == "form" && !hasFrom && i > 0 && tokens[0].Lower == "select" && i+1 < len(tokens) &&
				(tokens[i+1].Kind == TokenIdent || tokens[i+1].Kind == TokenQuotedIdent) &&
				!isClauseOrLogicalWord(tokens[i+1].Lower) &&
				tokens[i-1].Kind != TokenComma && tokens[i-1].Kind != TokenOperator)
		if !isLikelyKeywordPos {
			continue
		}
		replacement := suggested
		if tok.Raw == tok.Lower {
			replacement = strings.ToLower(suggested)
		}
		diags = append(diags, Diagnostic{
			Range:    tok.Range,
			Severity: SeverityError,
			Code:     "keyword_typo",
			Source:   "gonavi-sql",
			Message:  fmt.Sprintf("Unknown SQL keyword '%s', did you mean '%s'?", tok.Raw, suggested),
			Params:   map[string]string{"actual": tok.Raw, "expected": suggested},
			QuickFixes: []QuickFix{{
				Title:     fmt.Sprintf("Replace '%s' with '%s'", tok.Raw, replacement),
				TitleCode: "sql_lsp.fix.replace_with",
				Params:    map[string]string{"actual": tok.Raw, "expected": replacement},
				Edits:     []TextEdit{{Range: tok.Range, NewText: replacement}},
			}},
		})
	}
	return diags
}

type clauseScanState struct {
	depth            int
	seenWhereDepth0  bool
	seenFromDepth0   bool
	seenOrderDepth0  bool
	profile          DialectProfile
}

func validateClauseStructure(tokens []Token, profile DialectProfile) []Diagnostic {
	var diags []Diagnostic
	st := &clauseScanState{profile: profile}
	for i, tok := range tokens {
		switch tok.Kind {
		case TokenLParen:
			st.depth++
		case TokenRParen:
			if st.depth > 0 {
				st.depth--
			}
		case TokenDot:
			if d, ok := checkDotToken(tokens, i, profile); ok {
				diags = append(diags, d)
			}
		case TokenComma:
			if d, ok := checkCommaToken(tokens, i); ok {
				diags = append(diags, d)
			}
		case TokenOperator:
			if isBinaryComparisonOp(tok.Raw) && (i+1 >= len(tokens) || isMissingOperandAfterOp(tokens[i+1])) {
				diags = append(diags, Diagnostic{
					Range: tok.Range, Severity: SeverityError, Code: "trailing_operator", Source: "gonavi-sql",
					Message: fmt.Sprintf("Incomplete expression after operator '%s'", tok.Raw),
					Params:  map[string]string{"operator": tok.Raw},
				})
			}
		case TokenIdent:
			diags = append(diags, st.checkClauseKeyword(tokens, i)...)
		}
	}
	return diags
}

func checkDotToken(tokens []Token, i int, profile DialectProfile) (Diagnostic, bool) {
	tok := tokens[i]
	// Skip decimal numeric literals like `1.` or `.5`.
	if i > 0 && tokens[i-1].Kind == TokenNumber {
		return Diagnostic{}, false
	}
	if i+1 < len(tokens) && tokens[i+1].Kind == TokenNumber {
		return Diagnostic{}, false
	}
	if i == len(tokens)-1 {
		return Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "incomplete_qualifier", Source: "gonavi-sql", Message: "Expected column or object name after '.'"}, true
	}
	next := tokens[i+1]
	// SQL Server supports `db..table` and `server...table` (omitted default schema `dbo`).
	if profile.Family == FamilySQLServer && next.Kind == TokenDot && i > 0 &&
		(tokens[i-1].Kind == TokenIdent || tokens[i-1].Kind == TokenQuotedIdent || tokens[i-1].Kind == TokenDot) {
		look := i + 1
		for look < len(tokens) && look <= i+2 && tokens[look].Kind == TokenDot && tokens[look].Range.StartLine == tok.Range.EndLine {
			look++
		}
		if look < len(tokens) && (tokens[look].Kind == TokenIdent || tokens[look].Kind == TokenQuotedIdent) &&
			tokens[look].Range.StartLine == tok.Range.EndLine {
			return Diagnostic{}, false
		}
	}
	if next.Kind != TokenIdent && next.Kind != TokenQuotedIdent && next.Kind != TokenStar {
		return Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "incomplete_qualifier", Source: "gonavi-sql", Message: "Expected column or object name after '.'"}, true
	}
	if next.Kind == TokenIdent && isClauseOrLogicalWord(next.Lower) &&
		(next.Range.StartLine > tok.Range.EndLine || next.StartOffset > tok.EndOffset) {
		return Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "incomplete_qualifier", Source: "gonavi-sql", Message: "Expected column or object name after '.'"}, true
	}
	return Diagnostic{}, false
}

func checkCommaToken(tokens []Token, i int) (Diagnostic, bool) {
	tok := tokens[i]
	if i+1 >= len(tokens) {
		return Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "trailing_comma_eof", Source: "gonavi-sql", Message: "Unexpected trailing comma ','"}, true
	}
	next := tokens[i+1]
	if next.Kind == TokenComma || next.Kind == TokenRParen || (next.Kind == TokenIdent && isClauseTerminatorAfterComma(next.Lower)) {
		return Diagnostic{
			Range: tok.Range, Severity: SeverityError, Code: "trailing_comma", Source: "gonavi-sql",
			Message: fmt.Sprintf("Unexpected comma before '%s'", next.Raw),
			Params:  map[string]string{"near": next.Raw},
		}, true
	}
	return Diagnostic{}, false
}

func (st *clauseScanState) checkClauseKeyword(tokens []Token, i int) []Diagnostic {
	tok := tokens[i]
	n := len(tokens)
	// Identifiers directly attached after `.` (e.g. `t.order`, `t.group`, `t.from`) or after `AS`
	// are column/alias names, not SQL clauses; whitespace-separated `r. FROM` still validates FROM.
	attachedAfterDot := i > 0 && tokens[i-1].Kind == TokenDot &&
		(tok.StartOffset == tokens[i-1].EndOffset || !isClauseOrLogicalWord(tok.Lower))
	if attachedAfterDot || (i > 0 && tokens[i-1].Kind == TokenIdent && tokens[i-1].Lower == "as") {
		return nil
	}
	if st.depth == 0 && (tok.Lower == "union" || tok.Lower == "intersect" || tok.Lower == "except" || tok.Lower == "minus") {
		st.seenWhereDepth0, st.seenFromDepth0, st.seenOrderDepth0 = false, false, false
		return nil
	}
	var diags []Diagnostic
	switch tok.Lower {
	case "select":
		if i+1 < n && tokens[i+1].Kind == TokenIdent && tokens[i+1].Lower == "from" {
			diags = append(diags, Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "empty_select_list", Source: "gonavi-sql", Message: "SELECT clause is missing column expressions before FROM"})
		}
	case "from":
		if st.depth == 0 && !isDeleteOrExtractFrom(tokens, i) {
			isTsqlDeleteFrom := st.profile.Family == FamilySQLServer && len(tokens) > 0 && tokens[0].Kind == TokenIdent && tokens[0].Lower == "delete"
			if st.seenFromDepth0 && !st.profile.AllowFromFirst && !isTsqlDeleteFrom {
				diags = append(diags, Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "duplicate_clause", Source: "gonavi-sql", Message: "Duplicate FROM clause in the same SELECT query", Params: map[string]string{"clause": "FROM"}})
			}
			st.seenFromDepth0 = true
		}
		if i+1 >= n || isMissingTableTarget(tokens[i+1]) {
			diags = append(diags, Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "missing_table_name", Source: "gonavi-sql", Message: "Expected table name after FROM", Params: map[string]string{"clause": "FROM"}})
		}
	case "join":
		if i+1 >= n || isMissingTableTarget(tokens[i+1]) {
			diags = append(diags, Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "missing_table_name", Source: "gonavi-sql", Message: "Expected table name after JOIN", Params: map[string]string{"clause": "JOIN"}})
		}
	case "where":
		if st.depth == 0 {
			if st.seenWhereDepth0 {
				diags = append(diags, Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "duplicate_clause", Source: "gonavi-sql", Message: "Duplicate WHERE clause in the same query", Params: map[string]string{"clause": "WHERE"}})
			} else if st.seenOrderDepth0 {
				diags = append(diags, Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "clause_order", Source: "gonavi-sql", Message: "WHERE clause cannot appear after ORDER BY", Params: map[string]string{"clause": "WHERE", "after": "ORDER BY"}})
			}
			st.seenWhereDepth0 = true
		}
		if i+1 >= n || (tokens[i+1].Kind == TokenIdent && isClauseBoundaryAfterWhere(tokens[i+1].Lower)) {
			diags = append(diags, Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "missing_expression", Source: "gonavi-sql", Message: "Expected condition expression after WHERE", Params: map[string]string{"clause": "WHERE"}})
		}
	case "group":
		if i > 0 && tokens[i-1].Kind == TokenIdent && tokens[i-1].Lower == "within" {
			return nil
		}
		if i+1 >= n || tokens[i+1].Kind != TokenIdent || tokens[i+1].Lower != "by" {
			diags = append(diags, Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "incomplete_clause", Source: "gonavi-sql", Message: "Incomplete clause: expected 'GROUP BY'", Params: map[string]string{"expected": "GROUP BY"}})
		} else if st.depth == 0 && st.seenOrderDepth0 {
			diags = append(diags, Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "clause_order", Source: "gonavi-sql", Message: "GROUP BY clause cannot appear after ORDER BY", Params: map[string]string{"clause": "GROUP BY", "after": "ORDER BY"}})
		}
	case "order":
		if i+1 >= n || tokens[i+1].Kind != TokenIdent || tokens[i+1].Lower != "by" {
			diags = append(diags, Diagnostic{Range: tok.Range, Severity: SeverityError, Code: "incomplete_clause", Source: "gonavi-sql", Message: "Incomplete clause: expected 'ORDER BY'", Params: map[string]string{"expected": "ORDER BY"}})
		} else if st.depth == 0 {
			st.seenOrderDepth0 = true
		}
	case "in":
		if i+2 < n && tokens[i+1].Kind == TokenLParen && tokens[i+2].Kind == TokenRParen {
			diags = append(diags, Diagnostic{
				Range:    Range{StartLine: tokens[i+1].Range.StartLine, StartColumn: tokens[i+1].Range.StartColumn, EndLine: tokens[i+2].Range.EndLine, EndColumn: tokens[i+2].Range.EndColumn},
				Severity: SeverityError, Code: "empty_in_list", Source: "gonavi-sql", Message: "IN (...) list cannot be empty",
			})
		}
	case "and", "or":
		if i+1 >= n || (tokens[i+1].Kind == TokenIdent && (isClauseBoundaryAfterWhere(tokens[i+1].Lower) || tokens[i+1].Lower == "and" || tokens[i+1].Lower == "or")) {
			diags = append(diags, Diagnostic{
				Range: tok.Range, Severity: SeverityError, Code: "trailing_operator", Source: "gonavi-sql",
				Message: fmt.Sprintf("Incomplete logical expression after '%s'", strings.ToUpper(tok.Lower)),
				Params:  map[string]string{"operator": strings.ToUpper(tok.Lower)},
			})
		}
	}
	return diags
}

func validateDMLStructure(tokens []Token, profile DialectProfile) []Diagnostic {
	if len(tokens) < 2 || tokens[0].Kind != TokenIdent {
		return nil
	}
	var diags []Diagnostic
	switch tokens[0].Lower {
	case "update":
		// Verify depth-0 SET keyword exists.
		hasSet := false
		depth := 0
		for i := 1; i < len(tokens); i++ {
			if tokens[i].Kind == TokenLParen {
				depth++
			} else if tokens[i].Kind == TokenRParen && depth > 0 {
				depth--
			} else if depth == 0 && tokens[i].Kind == TokenIdent && tokens[i].Lower == "set" {
				hasSet = true
				break
			}
		}
		if !hasSet {
			diags = append(diags, Diagnostic{
				Range:    tokens[0].Range,
				Severity: SeverityError,
				Code:     "update_missing_set",
				Source:   "gonavi-sql",
				Message:  "UPDATE statement is missing a SET clause",
			})
		}
	case "insert", "replace":
		diags = append(diags, validateInsertValuesCount(tokens, profile)...)
	}
	return diags
}

func validateInsertValuesCount(tokens []Token, profile DialectProfile) []Diagnostic {
	// Look for `INSERT [IGNORE] [INTO] tbl (c1, c2, ...) VALUES (v1, v2, ...)`
	n := len(tokens)
	i := 1
	for i < n && tokens[i].Kind == TokenIdent && (tokens[i].Lower == "ignore" || tokens[i].Lower == "or" || tokens[i].Lower == "replace" || tokens[i].Lower == "abort" || tokens[i].Lower == "fail" || tokens[i].Lower == "rollback" || tokens[i].Lower == "into" || tokens[i].Lower == "overwrite" || tokens[i].Lower == "table") {
		i++
	}
	if i >= n || (tokens[i].Kind != TokenIdent && tokens[i].Kind != TokenQuotedIdent) {
		return nil
	}
	// Advance past qualified table name `[db.][schema.]table`.
	_, pathEnd := readQualifiedPath(tokens, i, n, profile)
	i = pathEnd + 1
	if i >= n || tokens[i].Kind != TokenLParen {
		return nil
	}
	colClose := findMatchingRParen(tokens, i, n)
	if colClose >= n {
		return nil
	}
	colCount := countTupleElements(tokens, i+1, colClose)
	if colCount <= 0 {
		return nil
	}
	// Expect `VALUES` immediately after column list.
	valIdx := colClose + 1
	if valIdx >= n || tokens[valIdx].Kind != TokenIdent || (tokens[valIdx].Lower != "values" && tokens[valIdx].Lower != "value") {
		return nil
	}
	var diags []Diagnostic
	cur := valIdx + 1
	for cur < n && tokens[cur].Kind == TokenLParen {
		tupleClose := findMatchingRParen(tokens, cur, n)
		if tupleClose >= n {
			break
		}
		valCount := countTupleElements(tokens, cur+1, tupleClose)
		if valCount != colCount {
			diags = append(diags, Diagnostic{
				Range: Range{
					StartLine:   tokens[cur].Range.StartLine,
					StartColumn: tokens[cur].Range.StartColumn,
					EndLine:     tokens[tupleClose].Range.EndLine,
					EndColumn:   tokens[tupleClose].Range.EndColumn,
				},
				Severity: SeverityError,
				Code:     "insert_column_value_mismatch",
				Source:   "gonavi-sql",
				Message:  fmt.Sprintf("INSERT column count (%d) does not match VALUES count (%d)", colCount, valCount),
				Params:   map[string]string{"columns": strconv.Itoa(colCount), "values": strconv.Itoa(valCount)},
			})
		}
		cur = tupleClose + 1
		if cur < n && tokens[cur].Kind == TokenComma {
			cur++
			continue
		}
		break
	}
	return diags
}

func countTupleElements(tokens []Token, start, end int) int {
	if start >= end {
		return 0
	}
	count := 1
	depth := 0
	for i := start; i < end; i++ {
		if tokens[i].Kind == TokenLParen {
			depth++
		} else if tokens[i].Kind == TokenRParen && depth > 0 {
			depth--
		} else if depth == 0 && tokens[i].Kind == TokenComma {
			count++
		}
	}
	return count
}

func isBinaryComparisonOp(raw string) bool {
	switch raw {
	case "=", "<>", "!=", "<=", ">=", "<", ">":
		return true
	}
	return false
}

func isMissingOperandAfterOp(next Token) bool {
	if next.Kind == TokenRParen || next.Kind == TokenComma || next.Kind == TokenSemicolon {
		return true
	}
	if next.Kind == TokenOperator && isBinaryComparisonOp(next.Raw) {
		return true
	}
	if next.Kind == TokenIdent {
		switch next.Lower {
		case "and", "or", "where", "from", "group", "order", "having", "limit", "offset", "union", "intersect", "except", "minus", "set":
			return true
		}
	}
	return false
}

func isDeleteOrExtractFrom(tokens []Token, fromIdx int) bool {
	if fromIdx > 0 && tokens[fromIdx-1].Kind == TokenIdent {
		prev := tokens[fromIdx-1].Lower
		if prev == "delete" || prev == "trim" || prev == "extract" || prev == "substring" {
			return true
		}
	}
	return false
}

func isMissingTableTarget(next Token) bool {
	if next.Kind == TokenIdent {
		switch next.Lower {
		case "where", "group", "order", "having", "limit", "offset", "union", "intersect", "except", "minus", "join", "set", "values":
			return true
		}
	}
	return next.Kind == TokenRParen || next.Kind == TokenSemicolon || next.Kind == TokenComma
}

func isClauseTerminatorAfterComma(lower string) bool {
	switch lower {
	case "from", "where", "group", "order", "having", "limit", "offset", "union", "intersect", "except", "minus", "into":
		return true
	}
	return false
}

func isClauseBoundaryAfterWhere(lower string) bool {
	switch lower {
	case "group", "order", "having", "limit", "offset", "fetch", "union", "intersect", "except", "minus", "returning", "for", "settings", "format":
		return true
	}
	return false
}

func isClauseOrLogicalWord(lower string) bool {
	switch lower {
	case "and", "or", "where", "from", "group", "order", "having", "limit", "offset", "union", "select", "join", "left", "right", "inner", "on", "set":
		return true
	}
	return false
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
