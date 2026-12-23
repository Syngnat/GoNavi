package app

import "strings"

// sqlServerBatchMayReturnRows reports whether a SQL Server T-SQL batch or
// statement contains a top-level query or command that can return tabular rows
// or PRINT/notice messages (for example, semicolon-free T-SQL batches such as
// `WITH ... SELECT ... INTO #tmp SELECT ... TRUNCATE TABLE #tmp DROP TABLE #tmp`).
//
// It intentionally returns false for:
//   - DDL definitions (`CREATE/ALTER VIEW/PROCEDURE/PROC/FUNCTION/TRIGGER`),
//     including batches preceded by `SET NOCOUNT ON;` or `USE db;`
//   - Plain DML without client-returning OUTPUT (`UPDATE`, `DELETE`, `MERGE`,
//     `INSERT ... VALUES`, `INSERT ... SELECT`, `OUTPUT ... INTO @tbl`)
//   - Standalone `SELECT ... INTO`, permission DDL (`GRANT/REVOKE/DENY SELECT`),
//     `EXECUTE AS` context switches, and `DECLARE ... CURSOR FOR SELECT`
func sqlServerBatchMayReturnRows(query string) bool {
	if isSQLServerRoutineOrViewDDL(query) {
		return false
	}
	var state sqlServerBatchScanState
	scanner := sqlServerTopLevelScanner{query: query}
	for {
		token, pos, reset, ok := scanner.next()
		if !ok {
			return false
		}
		if reset {
			state.resetAll()
			continue
		}
		if returnsRows, stop := state.step(query, token, pos); stop {
			return returnsRows
		}
	}
}

type sqlServerBatchScanState struct {
	expectingInsertSelect bool
	inConsumedSelect      bool
	afterSetOp            bool
	inPermissionStmt      bool
	inCursorForSelect     bool
}

func (s *sqlServerBatchScanState) resetAll() {
	s.expectingInsertSelect = false
	s.inConsumedSelect = false
	s.afterSetOp = false
	s.inPermissionStmt = false
	s.inCursorForSelect = false
}

func (s *sqlServerBatchScanState) step(query string, token string, pos int) (returnsRows bool, stop bool) {
	switch token {
	case "create", "alter":
		if isSQLServerRoutineOrViewDDLFrom(query, pos) {
			return false, true
		}
		s.resetAll()
	case "grant", "deny", "revoke":
		s.resetAll()
		s.inPermissionStmt = true
	case "on", "to":
		s.inPermissionStmt = false
		s.afterSetOp = false
	case "cursor":
		s.inCursorForSelect = true
		s.afterSetOp = false
	case "select":
		return s.handleSelect(query, pos)
	case "exec", "execute":
		if s.inPermissionStmt || isSQLServerExecuteAsContextSwitch(query, pos) {
			s.afterSetOp = false
			return false, false
		}
		if s.expectingInsertSelect {
			s.expectingInsertSelect = false
			s.afterSetOp = false
			return false, false
		}
		return true, true
	case "dbcc":
		return true, true
	case "print":
		if isSQLServerAssignmentTarget(query, pos) {
			return false, false
		}
		return true, true
	case "output":
		if isSQLServerAssignmentTarget(query, pos) || sqlServerOutputHasTopLevelInto(query, pos) {
			return false, false
		}
		return true, true
	case "insert":
		if s.inPermissionStmt {
			s.afterSetOp = false
			return false, false
		}
		s.resetAll()
		s.expectingInsertSelect = true
	case "values":
		s.expectingInsertSelect = false
		s.afterSetOp = false
	case "union", "intersect", "except":
		s.afterSetOp = true
		s.expectingInsertSelect = false
	case "all", "distinct":
		// Preserve afterSetOp for `UNION ALL SELECT` / `UNION DISTINCT SELECT`.
	case "with":
		// `WITH (NOLOCK)` is a T-SQL table hint and does not start a new statement.
		if nextPos := skipSQLTrivia(query, pos); nextPos < len(query) && query[nextPos] == '(' {
			return false, false
		}
		s.resetAll()
	case "update", "delete":
		if s.inPermissionStmt {
			s.afterSetOp = false
			return false, false
		}
		s.resetAll()
	case "merge", "truncate", "drop",
		"declare", "set", "if", "else", "while", "begin", "end",
		"return", "raiserror", "throw":
		s.resetAll()
	default:
		s.afterSetOp = false
	}
	return false, false
}

func (s *sqlServerBatchScanState) handleSelect(query string, pos int) (returnsRows bool, stop bool) {
	if s.inPermissionStmt {
		s.afterSetOp = false
		return false, false
	}
	if s.inCursorForSelect || s.expectingInsertSelect {
		s.inCursorForSelect = false
		s.expectingInsertSelect = false
		s.inConsumedSelect = true
		s.afterSetOp = false
		return false, false
	}
	if s.afterSetOp && s.inConsumedSelect {
		s.afterSetOp = false
		return false, false
	}
	s.afterSetOp = false
	if sqlServerSelectHasTopLevelInto(query, pos) {
		s.inConsumedSelect = true
		return false, false
	}
	return true, true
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
	first, pos, reset, ok := scanner.next()
	for ok && reset {
		first, pos, reset, ok = scanner.next()
	}
	if !ok || (first != "create" && first != "alter") {
		return false
	}
	return isSQLServerRoutineOrViewDDLFrom(query, pos)
}

func isSQLServerRoutineOrViewDDLFrom(query string, afterCreateOrAlter int) bool {
	scanner := sqlServerTopLevelScanner{query: query, pos: afterCreateOrAlter}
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

func isSQLServerExecuteAsContextSwitch(query string, afterExec int) bool {
	scanner := sqlServerTopLevelScanner{query: query, pos: afterExec}
	next, _, reset, ok := scanner.next()
	return ok && !reset && next == "as"
}

func isSQLServerAssignmentTarget(query string, afterIdent int) bool {
	nextPos := skipSQLTrivia(query, afterIdent)
	if nextPos >= len(query) {
		return false
	}
	if query[nextPos] == '=' {
		return true
	}
	if nextPos+1 < len(query) && query[nextPos+1] == '=' {
		switch query[nextPos] {
		case '+', '-', '*', '/', '%', '&', '|', '^':
			return true
		}
	}
	return false
}

// hasSQLServerTopLevelOutputClause reports whether query contains a top-level
// T-SQL OUTPUT clause that returns rows to the client (excluding assignments
// like `SET output = 2` / `SET output += 1`, dot-qualified identifiers like
// `t.output`, and `OUTPUT ... INTO @tbl` targets).
func hasSQLServerTopLevelOutputClause(query string) bool {
	scanner := sqlServerTopLevelScanner{query: query}
	for {
		token, pos, _, ok := scanner.next()
		if !ok {
			return false
		}
		if token == "output" {
			if isSQLServerAssignmentTarget(query, pos) || sqlServerOutputHasTopLevelInto(query, pos) {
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
	return sqlServerClauseHasTopLevelInto(query, start, false)
}

// sqlServerOutputHasTopLevelInto reports whether a T-SQL OUTPUT clause directs
// its output into a table or table variable (`OUTPUT inserted.id INTO @t`),
// which does not return a result set to the client.
func sqlServerOutputHasTopLevelInto(query string, afterOutput int) bool {
	return sqlServerClauseHasTopLevelInto(query, afterOutput, true)
}

func sqlServerClauseHasTopLevelInto(query string, start int, stopOnWhereOrValues bool) bool {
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
		case "where", "values":
			if stopOnWhereOrValues && caseDepth == 0 {
				return false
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
