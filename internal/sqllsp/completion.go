package sqllsp

import (
	"cmp"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"
)

// CompleteAt resolves strictly scope-isolated completions at a 1-based UTF-16 (line, col) cursor.
// When typing `b.` inside Statement 2, it resolves ONLY `b` within Statement 2's lexical scope
// (ignoring Statement 1's `b`) and sets StopFallthrough=true so unmatched qualifiers never
// leak global Oracle SYS synonyms or unrelated keywords.
func CompleteAt(req CompleteRequest, profile DialectProfile) CompleteResponse {
	if !profile.IsSQL {
		return CompleteResponse{Context: "none"}
	}
	offset := PositionToByteOffset(req.SQL, req.Line, req.Column)
	lexed := Lex(req.SQL, profile)
	stmts := SplitStatements(req.SQL, lexed.Tokens, profile)
	stmt, foundStmt := statementAtOffset(stmts, offset, req.Line)
	if !foundStmt {
		return CompleteResponse{Context: "none"}
	}

	rootScope := BuildStatementScope(stmt, profile)
	activeScope := rootScope.ScopeAtOffset(offset)
	catalog := buildCatalogIndex(req.Catalog, profile)

	// Extract current line text up to cursor to detect `qualifier.prefix` or `db.table.prefix`.
	lineStart := strings.LastIndexByte(req.SQL[:offset], '\n') + 1
	linePrefix := req.SQL[lineStart:offset]
	inTableSource := isCursorExpectingTableSource(stmt.Tokens, offset)

	// 1) Three-part `db.table.col` completion.
	if dbPart, tblPart, colPrefix, ok := parseThreePartQualifier(linePrefix); ok {
		resp := CompleteResponse{
			Handled:         true,
			StopFallthrough: true,
			Context:         "qualifier",
			Qualifier:       dbPart + "." + tblPart,
			Prefix:          colPrefix,
			StatementIndex:  stmt.Index,
		}
		if tbl, found := catalog.lookupTable(dbPart, "", tblPart); found && tbl.ColumnsLoaded {
			resp.Items = buildColumnCompletionItems(tbl.Columns, tbl.Name, tbl.Database, colPrefix)
		} else {
			resp.NeedsColumns = []ColumnNeed{{Database: dbPart, Table: tblPart}}
		}
		return resp
	}

	// 2) Two-part `qualifier.prefix` completion (e.g. `b.` or `b.id` or `schema.tbl`).
	if qualifier, qualQuoted, memberPrefix, ok := parseTwoPartQualifier(linePrefix); ok {
		return completeTwoPartQualifier(activeScope, catalog, profile, stmt.Index, qualifier, qualQuoted, memberPrefix, inTableSource)
	}

	// 3) Non-qualifier context: provide active-scope CTEs / aliases / derived columns to enrich frontend completion.
	return completeUnqualifiedScope(activeScope, catalog, profile, stmt.Index, extractTrailingWord(linePrefix), inTableSource)
}

func completeTwoPartQualifier(
	activeScope *Scope,
	catalog *catalogIndex,
	profile DialectProfile,
	stmtIndex int,
	qualifier string,
	qualQuoted bool,
	memberPrefix string,
	inTableSource bool,
) CompleteResponse {
	resp := CompleteResponse{
		Handled:         true,
		StopFallthrough: true,
		Context:         "qualifier",
		Qualifier:       qualifier,
		Prefix:          memberPrefix,
		StatementIndex:  stmtIndex,
	}
	if inTableSource {
		resp.Items = matchQualifiedCatalogObjects(catalog, qualifier, memberPrefix)
		return resp
	}
	// Strictly resolve `qualifier` in the ACTIVE lexical scope first!
	if binding, ok := activeScope.LookupBinding(qualifier, qualQuoted, profile); ok {
		cols, complete := resolveBindingColumns(binding, catalog, profile, 0)
		if len(cols) > 0 {
			resp.Items = buildColumnCompletionItems(cols, binding.Table, binding.Database, memberPrefix)
		}
		if !complete {
			resp.NeedsColumns = collectMissingColumnNeeds(binding, catalog, profile, 0)
		}
		return resp
	}
	if catalog.isDBOrSchema(qualifier) {
		resp.Items = matchQualifiedCatalogObjects(catalog, qualifier, memberPrefix)
		return resp
	}
	// Unmatched `b.` -> STOP fallthrough cleanly so Monaco never dumps global SYS synonyms!
	return resp
}

func completeUnqualifiedScope(
	activeScope *Scope,
	catalog *catalogIndex,
	profile DialectProfile,
	stmtIndex int,
	wordPrefix string,
	inTableSource bool,
) CompleteResponse {
	if inTableSource {
		var items []CompletionItem
		for _, cte := range activeScope.VisibleCTEs(profile) {
			if matchesPrefix(cte.Table, wordPrefix) {
				items = append(items, CompletionItem{
					Label: cte.Table, Kind: CompletionKindCTE, Detail: "CTE",
					InsertText: cte.Table, SortText: "00" + cte.Table,
				})
			}
		}
		return CompleteResponse{Handled: false, Context: "table", Prefix: wordPrefix, StatementIndex: stmtIndex, Items: items}
	}

	var items []CompletionItem
	var needs []ColumnNeed
	seen := make(map[string]struct{})
	for _, b := range activeScope.VisibleBindings(profile) {
		if b.Alias != "" && matchesPrefix(b.Alias, wordPrefix) {
			key := "alias:" + strings.ToLower(b.Alias)
			if _, dup := seen[key]; !dup {
				seen[key] = struct{}{}
				detail := b.Table
				if b.Kind == "cte" {
					detail = "CTE"
				} else if b.Kind == "derived" {
					detail = "Subquery"
				}
				items = append(items, CompletionItem{
					Label: b.Alias, Kind: CompletionKindAlias, Detail: detail,
					InsertText: b.Alias, SortText: "01" + b.Alias, TableName: b.Table,
				})
			}
		}
		if b.Kind == "cte" || b.Kind == "derived" {
			cols, complete := resolveBindingColumns(b, catalog, profile, 0)
			for _, col := range cols {
				if !matchesPrefix(col.Name, wordPrefix) {
					continue
				}
				key := "col:" + strings.ToLower(col.Name)
				if _, dup := seen[key]; dup {
					continue
				}
				seen[key] = struct{}{}
				items = append(items, CompletionItem{
					Label: col.Name, Kind: CompletionKindColumn, Detail: fmt.Sprintf("%s (%s)", b.LookupName(), b.Kind),
					InsertText: col.Name, SortText: "02" + col.Name, TableName: b.LookupName(),
				})
			}
			if !complete {
				needs = append(needs, collectMissingColumnNeeds(b, catalog, profile, 0)...)
			}
		}
	}
	return CompleteResponse{Handled: false, Context: "expression", Prefix: wordPrefix, StatementIndex: stmtIndex, Items: items, NeedsColumns: needs}
}

func collectMissingColumnNeeds(binding TableBinding, catalog *catalogIndex, profile DialectProfile, depth int) []ColumnNeed {
	if depth > 4 {
		return nil
	}
	if binding.Kind == "table" {
		if tbl, ok := catalog.lookupTable(binding.Database, binding.Schema, binding.Table); ok && tbl.ColumnsLoaded {
			return nil
		}
		dbName := binding.Database
		if dbName == "" {
			dbName = catalog.currentDB
		}
		return []ColumnNeed{{
			Database: dbName,
			Schema:   binding.Schema,
			Table:    binding.Table,
			Alias:    binding.Alias,
		}}
	}
	var needs []ColumnNeed
	if binding.SourceScope != nil {
		for _, star := range binding.StarAliases {
			if star == "*" {
				for _, inner := range binding.SourceScope.Bindings {
					needs = append(needs, collectMissingColumnNeeds(inner, catalog, profile, depth+1)...)
				}
			} else if inner, ok := binding.SourceScope.LookupBinding(star, false, profile); ok {
				needs = append(needs, collectMissingColumnNeeds(inner, catalog, profile, depth+1)...)
			}
		}
	}
	return needs
}

func buildColumnCompletionItems(cols []CatalogColumn, tableName, dbName, prefix string) []CompletionItem {
	items := make([]CompletionItem, 0, len(cols))
	for _, col := range cols {
		if !matchesPrefix(col.Name, prefix) {
			continue
		}
		detail := col.Type
		if col.Comment != "" {
			if detail != "" {
				detail = detail + " · " + col.Comment
			} else {
				detail = col.Comment
			}
		}
		items = append(items, CompletionItem{
			Label:         col.Name,
			Kind:          CompletionKindColumn,
			Detail:        detail,
			Documentation: col.Comment,
			InsertText:    col.Name,
			SortText:      completionRankPrefix(col.Name, prefix) + col.Name,
			TableName:     tableName,
			DatabaseName:  dbName,
		})
	}
	return items
}

func matchQualifiedCatalogObjects(catalog *catalogIndex, qualifier, prefix string) []CompletionItem {
	qLower := strings.ToLower(strings.TrimSpace(qualifier))
	allowSlashInternal := strings.HasPrefix(strings.TrimSpace(prefix), "/") || qLower == "sys" || qLower == "ordsys"
	var items []CompletionItem
	seen := make(map[string]struct{})
	for _, tbl := range catalog.byFullKey {
		dbLower := strings.ToLower(strings.TrimSpace(tbl.Database))
		schLower := strings.ToLower(strings.TrimSpace(tbl.Schema))
		if dbLower != qLower && schLower != qLower {
			continue
		}
		// Filter Oracle JVM internal synonyms like `/1000323d_...` unless explicitly requested.
		if !allowSlashInternal && strings.HasPrefix(tbl.Name, "/") {
			continue
		}
		if !matchesPrefix(tbl.Name, prefix) {
			continue
		}
		key := strings.ToLower(tbl.Name)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		items = append(items, CompletionItem{
			Label:         tbl.Name,
			Kind:          CompletionKindTable,
			Detail:        tbl.Comment,
			Documentation: tbl.Comment,
			InsertText:    tbl.Name,
			SortText:      completionRankPrefix(tbl.Name, prefix) + tbl.Name,
			TableName:     tbl.Name,
			DatabaseName:  tbl.Database,
		})
	}
	slices.SortFunc(items, func(a, b CompletionItem) int {
		if c := cmp.Compare(strings.ToLower(a.SortText), strings.ToLower(b.SortText)); c != 0 {
			return c
		}
		return cmp.Compare(strings.ToLower(a.Label), strings.ToLower(b.Label))
	})
	return items
}

func statementAtOffset(stmts []Statement, offset, line int) (Statement, bool) {
	if len(stmts) == 0 {
		return Statement{}, false
	}
	for _, s := range stmts {
		if offset >= s.StartOffset && offset <= s.EndOffset {
			return s, true
		}
	}
	// Cursor right after trailing whitespace/dot of the preceding statement (unless separated by semicolon).
	var candidate *Statement
	for i := range stmts {
		if stmts[i].StartOffset <= offset {
			candidate = &stmts[i]
		}
	}
	if candidate != nil && !candidate.HasSemicolon && line-candidate.Range.EndLine <= 1 {
		return *candidate, true
	}
	return Statement{}, false
}

func isCursorExpectingTableSource(tokens []Token, offset int) bool {
	type frame struct {
		inFromList    bool
		expectsSource bool
		seenFrom      bool
	}
	stack := []frame{{}}
	top := func() *frame { return &stack[len(stack)-1] }

	for i, tok := range tokens {
		if tok.StartOffset >= offset {
			break
		}
		switch tok.Kind {
		case TokenLParen:
			top().expectsSource = false
			stack = append(stack, frame{})
		case TokenRParen:
			if len(stack) > 1 {
				stack = stack[:len(stack)-1]
			}
		case TokenComma:
			if top().inFromList {
				top().expectsSource = true
			}
		case TokenDot:
			// Continuing a qualified path (`db.tbl`) preserves expectsSource.
		case TokenIdent, TokenQuotedIdent:
			kw := ""
			if tok.Kind == TokenIdent && (i == 0 || tokens[i-1].Kind != TokenDot) {
				kw = tok.Lower
			}
			switch kw {
			case "from":
				top().inFromList, top().expectsSource, top().seenFrom = true, true, true
			case "join", "apply":
				top().inFromList, top().expectsSource = true, true
			case "straight_join":
				if top().seenFrom {
					top().inFromList, top().expectsSource = true, true
				}
			case "update", "into":
				top().inFromList, top().expectsSource = false, true
			case "where", "on", "select", "set", "having", "group", "order", "limit", "offset", "fetch", "values", "qualify", "prewhere", "returning":
				top().inFromList, top().expectsSource = false, false
			default:
				if kw != "" {
					if _, mod := tableSourceModifiers[kw]; mod {
						continue
					}
				}
				// Stay in expectsSource while still typing the qualified target (`FROM db.` or `FROM db.tbl`).
				if top().expectsSource {
					isContinuedByDot := i+1 < len(tokens) && tokens[i+1].Kind == TokenDot && tokens[i+1].StartOffset < offset
					precededByDot := i > 0 && tokens[i-1].Kind == TokenDot
					isTouchingCursor := tok.EndOffset >= offset
					if !isContinuedByDot && !precededByDot && !isTouchingCursor {
						top().expectsSource = false
					}
				}
			}
		}
	}
	return top().expectsSource
}

func parseThreePartQualifier(linePrefix string) (db, tbl, colPrefix string, ok bool) {
	seg3, rest3, ok3 := popTrailingIdentOrEmpty(linePrefix)
	if !ok3 || !strings.HasSuffix(rest3, ".") {
		return "", "", "", false
	}
	seg2, _, rest2, ok2 := popTrailingIdent(strings.TrimSuffix(rest3, "."))
	if !ok2 || !strings.HasSuffix(rest2, ".") {
		return "", "", "", false
	}
	seg1, _, _, ok1 := popTrailingIdent(strings.TrimSuffix(rest2, "."))
	if !ok1 {
		return "", "", "", false
	}
	return seg1, seg2, seg3, true
}

func parseTwoPartQualifier(linePrefix string) (qualifier string, quoted bool, memberPrefix string, ok bool) {
	member, rest, okM := popTrailingIdentOrEmpty(linePrefix)
	if !okM || !strings.HasSuffix(rest, ".") {
		return "", false, "", false
	}
	beforeDot := strings.TrimSuffix(rest, ".")
	// Avoid matching numeric decimals like `12.`
	if len(beforeDot) > 0 && beforeDot[len(beforeDot)-1] >= '0' && beforeDot[len(beforeDot)-1] <= '9' {
		allDigits := true
		for i := len(beforeDot) - 1; i >= 0; i-- {
			ch := beforeDot[i]
			if ch >= '0' && ch <= '9' {
				continue
			}
			if isIdentRune(rune(ch)) {
				allDigits = false
			}
			break
		}
		if allDigits {
			return "", false, "", false
		}
	}
	qual, q, _, okQ := popTrailingIdent(beforeDot)
	if !okQ {
		return "", false, "", false
	}
	return qual, q, member, true
}

func popTrailingIdentOrEmpty(s string) (ident, rest string, ok bool) {
	i := len(s)
	for i > 0 {
		r, size := utf8.DecodeLastRuneInString(s[:i])
		if isIdentRune(r) || r == '$' || r == '#' {
			i -= size
			continue
		}
		break
	}
	return s[i:], s[:i], true
}

func popTrailingIdent(s string) (ident string, quoted bool, rest string, ok bool) {
	if len(s) == 0 {
		return "", false, s, false
	}
	last := s[len(s)-1]
	if last == '`' || last == '"' || last == ']' {
		open := last
		if last == ']' {
			open = '['
		}
		idx := strings.LastIndexByte(s[:len(s)-1], open)
		if idx < 0 {
			return "", false, s, false
		}
		val := strings.TrimSpace(s[idx+1 : len(s)-1])
		if val == "" {
			return "", false, s, false
		}
		return val, true, s[:idx], true
	}
	i := len(s)
	for i > 0 {
		r, size := utf8.DecodeLastRuneInString(s[:i])
		if isIdentRune(r) || r == '$' || r == '#' {
			i -= size
			continue
		}
		break
	}
	val := s[i:]
	if val == "" {
		return "", false, s, false
	}
	return val, false, s[:i], true
}

func extractTrailingWord(s string) string {
	w, _, _ := popTrailingIdentOrEmpty(s)
	return w
}

func isIdentRune(r rune) bool {
	return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r >= utf8.RuneSelf
}

func matchesPrefix(candidate, prefix string) bool {
	p := strings.ToLower(strings.TrimSpace(prefix))
	if p == "" {
		return true
	}
	return strings.Contains(strings.ToLower(candidate), p)
}

func completionRankPrefix(candidate, prefix string) string {
	p := strings.ToLower(strings.TrimSpace(prefix))
	c := strings.ToLower(candidate)
	if p == "" {
		return "0"
	}
	if c == p {
		return "0"
	}
	if strings.HasPrefix(c, p) {
		return "1"
	}
	return "2"
}

// PositionToByteOffset converts a 1-based line and 1-based UTF-16 column to a byte offset in sql.
func PositionToByteOffset(sql string, line, column int) int {
	if line <= 1 && column <= 1 {
		return 0
	}
	curLine := 1
	curCol := 1
	pos := 0
	for pos < len(sql) {
		if curLine == line && curCol >= column {
			return pos
		}
		r, size := utf8.DecodeRuneInString(sql[pos:])
		if r == '\n' {
			if curLine == line {
				return pos
			}
			pos += size
			curLine++
			curCol = 1
			continue
		}
		if r == '\r' {
			if curLine == line {
				return pos
			}
			pos += size
			if pos < len(sql) && sql[pos] == '\n' {
				pos++
			}
			curLine++
			curCol = 1
			continue
		}
		pos += size
		if r > 0xFFFF {
			curCol += 2
		} else {
			curCol++
		}
	}
	return len(sql)
}
