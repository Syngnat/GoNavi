package app

import "strings"

// sqlServerBatchMayReturnRows reports whether a SQL Server T-SQL batch or
// statement contains a top-level query or command that can return tabular rows
// or PRINT/notice messages (for example, semicolon-free T-SQL batches such as
// `WITH ... SELECT ... INTO #tmp SELECT ... TRUNCATE TABLE #tmp DROP TABLE #tmp`).
//
// It intentionally returns false for:
//   - DDL definitions (`CREATE/ALTER VIEW/PROCEDURE/PROC/FUNCTION/TRIGGER`)
//   - Plain DML without OUTPUT (`UPDATE`, `DELETE`, `INSERT ... VALUES`, `INSERT ... SELECT`)
//   - Standalone `SELECT ... INTO` with no subsequent row-returning `SELECT`
func sqlServerBatchMayReturnRows(query string) bool {
	if isSQLServerRoutineOrViewDDL(query) {
		return false
	}

	var (
		expectingInsertSelect bool
		inConsumedSelect      bool
		afterSetOp            bool
	)
	scanner := sqlServerTopLevelScanner{query: query}
	for {
		token, pos, reset, ok := scanner.next()
		if !ok {
			return false
		}
		if reset {
			expectingInsertSelect = false
			inConsumedSelect = false
			afterSetOp = false
			continue
		}
		switch token {
		case "select":
			if expectingInsertSelect {
				expectingInsertSelect = false
				inConsumedSelect = true
				afterSetOp = false
				continue
			}
			if afterSetOp && inConsumedSelect {
				afterSetOp = false
				continue
			}
			afterSetOp = false
			if sqlServerSelectHasTopLevelInto(query, pos) {
				inConsumedSelect = true
				continue
			}
			return true
		case "exec", "execute":
			if expectingInsertSelect {
				expectingInsertSelect = false
				afterSetOp = false
				continue
			}
			return true
		case "dbcc":
			return true
		case "print", "output":
			if nextPos := skipSQLTrivia(query, pos); nextPos < len(query) && query[nextPos] == '=' {
				continue
			}
			return true
		case "insert":
			expectingInsertSelect = true
			inConsumedSelect = false
			afterSetOp = false
		case "values":
			expectingInsertSelect = false
			afterSetOp = false
		case "union", "intersect", "except":
			afterSetOp = true
			expectingInsertSelect = false
		case "all", "distinct":
			// Preserve afterSetOp for `UNION ALL SELECT` / `UNION DISTINCT SELECT`.
		case "with":
			// `WITH (NOLOCK)` is a T-SQL table hint and does not start a new statement.
			if nextPos := skipSQLTrivia(query, pos); nextPos < len(query) && query[nextPos] == '(' {
				continue
			}
			expectingInsertSelect = false
			inConsumedSelect = false
			afterSetOp = false
		case "update", "delete", "merge", "truncate", "drop", "create", "alter",
			"declare", "set", "if", "else", "while", "begin", "end",
			"return", "raiserror", "throw":
			expectingInsertSelect = false
			inConsumedSelect = false
			afterSetOp = false
		default:
			afterSetOp = false
		}
	}
}

type sqlServerTopLevelScanner struct {
	query   string
	pos     int
	depth   int
	prevDot bool
}

func (s *sqlServerTopLevelScanner) next() (token string, end int, reset bool, ok bool) {
	for s.pos < len(s.query) {
		if skipped, matched := skipSQLQuotedOrComment(s.query, s.pos, "sqlserver"); matched {
			s.pos = skipped
			s.prevDot = false
			continue
		}
		ch := s.query[s.pos]
		switch {
		case isSQLTriviaSpace(ch):
			s.pos++
			continue
		case ch == '(':
			s.depth++
			s.pos++
			s.prevDot = false
			continue
		case ch == ')':
			if s.depth > 0 {
				s.depth--
			}
			s.pos++
			s.prevDot = false
			continue
		case ch == ';':
			s.pos++
			s.prevDot = false
			if s.depth == 0 {
				return "", s.pos, true, true
			}
			continue
		case ch == '.':
			s.pos++
			s.prevDot = true
			continue
		case !isSQLKeywordByte(ch):
			s.pos++
			s.prevDot = false
			continue
		}

		tokenEnd := s.pos + 1
		for tokenEnd < len(s.query) && isSQLKeywordByte(s.query[tokenEnd]) {
			tokenEnd++
		}
		tok := strings.ToLower(s.query[s.pos:tokenEnd])
		wasDot := s.prevDot
		s.prevDot = false
		s.pos = tokenEnd

		if s.depth == 0 && !wasDot {
			return tok, s.pos, false, true
		}
	}
	return "", s.pos, false, false
}

func isSQLTriviaSpace(ch byte) bool {
	return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '\f'
}

func isSQLServerRoutineOrViewDDL(query string) bool {
	scanner := sqlServerTopLevelScanner{query: query}
	first, _, reset, ok := scanner.next()
	for ok && reset {
		first, _, reset, ok = scanner.next()
	}
	if !ok || (first != "create" && first != "alter") {
		return false
	}
	next, _, reset, ok := scanner.next()
	if !ok || reset {
		return false
	}
	if next == "or" {
		modifier, _, modReset, modOK := scanner.next()
		if !modOK || modReset {
			return false
		}
		if modifier == "alter" || modifier == "replace" {
			next, _, reset, ok = scanner.next()
			if !ok || reset {
				return false
			}
		}
	}
	switch next {
	case "view", "procedure", "proc", "function", "trigger":
		return true
	default:
		return false
	}
}

// hasSQLServerTopLevelOutputClause reports whether query contains a top-level
// T-SQL OUTPUT clause (excluding column assignments like `SET output = 2` and
// dot-qualified identifiers like `t.output`).
func hasSQLServerTopLevelOutputClause(query string) bool {
	scanner := sqlServerTopLevelScanner{query: query}
	for {
		token, pos, _, ok := scanner.next()
		if !ok {
			return false
		}
		if token == "output" {
			if nextPos := skipSQLTrivia(query, pos); nextPos < len(query) && query[nextPos] == '=' {
				continue
			}
			return true
		}
	}
}

// sqlServerSelectHasTopLevelInto scans the projection list starting right after
// a top-level `SELECT` keyword and reports whether it contains a top-level
// `INTO` clause before `FROM` or the next statement boundary.
func sqlServerSelectHasTopLevelInto(query string, start int) bool {
	scanner := sqlServerTopLevelScanner{query: query, pos: start}
	caseDepth := 0
	for {
		token, _, reset, ok := scanner.next()
		if !ok || reset {
			return false
		}
		switch token {
		case "case":
			caseDepth++
		case "else":
			if caseDepth > 0 {
				continue
			}
			return false
		case "end":
			if caseDepth > 0 {
				caseDepth--
				continue
			}
			return false
		case "into":
			if caseDepth == 0 {
				return true
			}
		case "from", "select", "insert", "update", "delete", "merge",
			"truncate", "drop", "create", "alter", "exec", "execute",
			"if", "while", "begin", "declare", "set",
			"return", "print", "dbcc", "union", "intersect", "except":
			if caseDepth == 0 {
				return false
			}
		}
	}
}
