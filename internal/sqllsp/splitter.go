package sqllsp

import "strings"

// Statement represents one isolated SQL statement extracted from a multi-statement script.
type Statement struct {
	Index         int
	Tokens        []Token
	RawSQL        string
	StartOffset   int
	EndOffset     int
	Range         Range
	IsProcedural  bool
	HasSemicolon  bool
}

// knownStatementTypoMap maps common typos of top-level SQL keywords to their intended keyword.
var knownStatementTypoMap = map[string]string{
	"selec":  "SELECT",
	"slect":  "SELECT",
	"selct":  "SELECT",
	"seelct": "SELECT",
	"selet":  "SELECT",
	"selcet": "SELECT",
	"udpate": "UPDATE",
	"updtae": "UPDATE",
	"upadte": "UPDATE",
	"deleet": "DELETE",
	"delte":  "DELETE",
	"delet":  "DELETE",
	"insret": "INSERT",
	"isert":  "INSERT",
	"inser":  "INSERT",
	"creat":  "CREATE",
	"craete": "CREATE",
}

var topLevelStarters = map[string]struct{}{
	"select": {}, "with": {}, "insert": {}, "update": {}, "delete": {},
	"replace": {}, "merge": {}, "create": {}, "alter": {}, "drop": {},
	"truncate": {}, "show": {}, "explain": {}, "describe": {}, "desc": {},
	"use": {}, "set": {}, "call": {}, "exec": {}, "execute": {},
	"pragma": {}, "grant": {}, "revoke": {}, "begin": {}, "declare": {},
	"commit": {}, "rollback": {}, "savepoint": {}, "analyze": {}, "vacuum": {},
	"copy": {}, "attach": {}, "detach": {}, "summarize": {}, "values": {},
}

var bodyClausesSignalingStartedStmt = map[string]struct{}{
	"from": {}, "where": {}, "group": {}, "order": {}, "having": {},
	"limit": {}, "offset": {}, "fetch": {}, "values": {}, "set": {},
	"returning": {}, "into": {}, "table": {}, "database": {}, "index": {},
	"view": {}, "trigger": {}, "procedure": {}, "function": {}, "schema": {},
}

var continuationBeforeStarter = map[string]struct{}{
	"union": {}, "all": {}, "distinct": {}, "intersect": {}, "except": {}, "minus": {},
	"as": {}, "into": {}, "values": {}, "returning": {}, "explain": {}, "analyze": {},
	"do": {}, "then": {}, "else": {}, "begin": {}, "declare": {}, "return": {},
	"create": {}, "or": {}, "replace": {}, "view": {}, "materialized": {}, "table": {},
	"temp": {}, "temporary": {}, "with": {}, "recursive": {}, "on": {}, "using": {},
	"over": {}, "for": {}, "format": {},
}

// SplitStatements isolates individual SQL statements inside a query tab.
// Besides hard delimiters (`;`, SQL Server `GO`, Oracle `/`), it also splits
// adjacent statements that omit semicolons (whether separated by blank lines or
// consecutive top-level DML starters) while respecting parentheses, CTEs,
// UNION chains, and procedural BEGIN...END blocks.
func SplitStatements(sql string, tokens []Token, profile DialectProfile) []Statement {
	if len(tokens) == 0 {
		return nil
	}
	var stmts []Statement
	curStart := 0
	depth := 0
	procDepth := 0
	caseDepth := 0
	isProc := false
	hasBodyClause := false
	inCTEDef := false

	flush := func(endIdx int, hasSemi bool) {
		if endIdx <= curStart {
			return
		}
		slice := tokens[curStart:endIdx]
		first, last := slice[0], slice[len(slice)-1]
		stmts = append(stmts, Statement{
			Index:        len(stmts),
			Tokens:       slice,
			RawSQL:       strings.TrimSpace(sql[first.StartOffset:last.EndOffset]),
			StartOffset:  first.StartOffset,
			EndOffset:    last.EndOffset,
			Range:        Range{StartLine: first.Range.StartLine, StartColumn: first.Range.StartColumn, EndLine: last.Range.EndLine, EndColumn: last.Range.EndColumn},
			IsProcedural: isProc,
			HasSemicolon: hasSemi,
		})
	}

	resetState := func(nextStart int) {
		curStart = nextStart
		depth = 0
		procDepth = 0
		caseDepth = 0
		isProc = false
		hasBodyClause = false
		inCTEDef = false
	}

	for i := 0; i < len(tokens); i++ {
		tok := tokens[i]
		if (profile.GoBatchSeparator && depth == 0 && tok.Kind == TokenIdent && tok.Lower == "go" && isStandaloneLineToken(tokens, i)) ||
			(profile.SlashBlockDelimiter && depth == 0 && tok.Kind == TokenSlash && isStandaloneLineToken(tokens, i)) ||
			(tok.Kind == TokenSemicolon && depth == 0 && procDepth == 0) {
			flush(i, true)
			resetState(i + 1)
			continue
		}
		if i > curStart && depth == 0 && procDepth == 0 && caseDepth == 0 {
			var nextTok *Token
			if i+1 < len(tokens) {
				nextTok = &tokens[i+1]
			}
			if shouldSplitWithoutSemicolon(tokens[i-1], tok, nextTok, tokens[curStart:i], hasBodyClause, inCTEDef, profile) {
				flush(i, false)
				resetState(i)
			}
		}
		advanceSplitterState(tok, i, curStart, tokens, &depth, &procDepth, &caseDepth, &isProc, &hasBodyClause, &inCTEDef)
	}

	if curStart < len(tokens) {
		flush(len(tokens), false)
	}
	return stmts
}

func advanceSplitterState(
	tok Token,
	i, curStart int,
	tokens []Token,
	depth, procDepth, caseDepth *int,
	isProc, hasBodyClause, inCTEDef *bool,
) {
	switch tok.Kind {
	case TokenLParen:
		*depth++
	case TokenRParen:
		if *depth > 0 {
			*depth--
		}
	case TokenIdent:
		if *depth != 0 {
			return
		}
		switch tok.Lower {
		case "begin":
			var nextTok *Token
			if i+1 < len(tokens) {
				nextTok = &tokens[i+1]
			}
			if (i == curStart && !isTransactionBegin(tokens, i)) || (i > curStart && isProceduralBegin(tokens[curStart:i], nextTok)) {
				*procDepth++
				*isProc = true
			}
		case "declare":
			if i == curStart {
				*isProc = true
			}
		case "case":
			*caseDepth++
		case "end":
			if *caseDepth > 0 {
				*caseDepth--
			} else if *procDepth > 0 {
				*procDepth--
			}
		case "procedure", "function", "trigger", "package":
			if i > curStart && tokens[curStart].Lower == "create" {
				*isProc = true
			}
		case "with":
			if i == curStart {
				*inCTEDef = true
			}
		case "select", "insert", "update", "delete", "merge":
			if *inCTEDef {
				*inCTEDef = false
			}
		}
		if _, ok := bodyClausesSignalingStartedStmt[tok.Lower]; ok {
			*hasBodyClause = true
		}
	}
}

func isStandaloneLineToken(tokens []Token, idx int) bool {
	tok := tokens[idx]
	if idx > 0 && tokens[idx-1].Range.EndLine == tok.Range.StartLine {
		return false
	}
	if idx+1 < len(tokens) && tokens[idx+1].Range.StartLine == tok.Range.EndLine {
		return false
	}
	return true
}

func isTransactionBegin(tokens []Token, idx int) bool {
	if idx+1 >= len(tokens) {
		return true
	}
	next := tokens[idx+1]
	if next.Kind == TokenSemicolon {
		return true
	}
	if next.Kind == TokenIdent {
		switch next.Lower {
		case "transaction", "tran", "work", "deferred", "immediate", "exclusive",
			"isolation", "read", "write", "distributed":
			return true
		}
	}
	return false
}

func isProceduralBegin(prefix []Token, next *Token) bool {
	if len(prefix) == 0 {
		return true
	}
	if next != nil && next.Kind == TokenIdent && (next.Lower == "try" || next.Lower == "catch") {
		return true
	}
	last := prefix[len(prefix)-1]
	if last.Kind == TokenIdent {
		switch last.Lower {
		case "as", "is", "then", "else", "loop", "declare":
			return true
		}
	}
	// CREATE PROCEDURE/FUNCTION/TRIGGER ... BEGIN, or T-SQL IF/WHILE/ELSE ... BEGIN ... END
	if prefix[0].Kind == TokenIdent {
		switch prefix[0].Lower {
		case "create", "declare", "if", "while", "else":
			return true
		}
	}
	return false
}

func shouldSplitWithoutSemicolon(prev, curr Token, next *Token, curTokens []Token, hasBodyClause, inCTEDef bool, profile DialectProfile) bool {
	if curr.Kind != TokenIdent {
		return false
	}
	// SQL Server table/query hints (`FROM tbl t1\nWITH (NOLOCK)`) start with `WITH (` and must never split the query.
	if curr.Lower == "with" && next != nil && next.Kind == TokenLParen {
		return false
	}
	// Must start on a new line.
	if curr.Range.StartLine <= prev.Range.EndLine {
		return false
	}
	_, isStarter := topLevelStarters[curr.Lower]
	_, isTypoStarter := knownStatementTypoMap[curr.Lower]
	if !isStarter && profile.Family == FamilySQLServer && (curr.Lower == "if" || curr.Lower == "while" || curr.Lower == "print") {
		isStarter = true
	}
	if !isStarter && !isTypoStarter {
		// DuckDB FROM-first query separated by a blank line.
		if profile.AllowFromFirst && curr.Lower == "from" && curr.Range.StartLine-prev.Range.EndLine >= 2 && hasBodyClause {
			return true
		}
		return false
	}
	// CTE header (`WITH cte AS (...) SELECT ...`) must stay in the same statement.
	if inCTEDef && (curr.Lower == "select" || curr.Lower == "insert" || curr.Lower == "update" || curr.Lower == "delete" || curr.Lower == "merge" || curr.Lower == "values") {
		return false
	}
	// Never split after punctuation or continuation keyword (`UNION SELECT`, `CREATE VIEW v AS SELECT`, `INSERT INTO t SELECT`).
	if prev.Kind == TokenComma || prev.Kind == TokenLParen || prev.Kind == TokenOperator || prev.Kind == TokenDot {
		return false
	}
	if prev.Kind == TokenIdent {
		if _, cont := continuationBeforeStarter[prev.Lower]; cont {
			return false
		}
	}
	// `INSERT INTO tbl (a, b)\nSELECT ...` is a single statement.
	if curr.Lower == "select" && len(curTokens) > 0 && curTokens[0].Kind == TokenIdent &&
		(curTokens[0].Lower == "insert" || curTokens[0].Lower == "replace" || curTokens[0].Lower == "create") {
		return false
	}
	// `ALTER TABLE ... ADD / DROP` or `CREATE TABLE ...` followed by `DROP`? `hasBodyClause` is true for DDL too,
	// so `ALTER TABLE t1\nDROP COLUMN c` shouldn't split on `DROP` inside `ALTER`!
	if len(curTokens) > 0 && curTokens[0].Kind == TokenIdent && curTokens[0].Lower == "alter" &&
		(curr.Lower == "drop" || curr.Lower == "set" || curr.Lower == "alter") {
		return false
	}
	// `UPDATE t\nSET a = 1` must never split on `SET`!
	if curr.Lower == "set" && len(curTokens) > 0 && curTokens[0].Kind == TokenIdent &&
		(curTokens[0].Lower == "update" || curTokens[0].Lower == "merge" || curTokens[0].Lower == "alter") {
		return false
	}
	// `ORDER BY a\nDESC` must never split on `DESC`!
	if curr.Lower == "desc" && hasBodyClause {
		return false
	}
	// Blank line separation always cleanly starts a new top-level statement.
	if curr.Range.StartLine-prev.Range.EndLine >= 2 {
		return true
	}
	// Consecutive line without semicolon: split once previous statement already reached its body (FROM/WHERE/etc.)
	// or was a single-line command (SHOW/USE/DESCRIBE/COMMIT/ROLLBACK).
	if hasBodyClause {
		return true
	}
	if len(curTokens) > 0 && curTokens[0].Kind == TokenIdent {
		switch curTokens[0].Lower {
		case "show", "use", "describe", "desc", "pragma", "commit", "rollback", "set":
			return true
		}
	}
	return false
}
