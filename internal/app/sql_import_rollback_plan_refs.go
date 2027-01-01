package app

import "strings"

func parseSQLImportTableRefList(segment, dbType string) ([]sqlImportTableRef, bool) {
	pos := 0
	var refs []sqlImportTableRef
	for {
		pos = skipSQLTrivia(segment, pos)
		if pos >= len(segment) {
			break
		}
		factorRefs, nextPos, ok := parseSQLImportTableFactor(segment, pos, dbType)
		if !ok {
			return nil, false
		}
		refs = append(refs, factorRefs...)
		pos = nextPos

		for {
			pos = skipSQLTrivia(segment, pos)
			if pos >= len(segment) {
				return refs, len(refs) > 0
			}
			if segment[pos] == ',' {
				pos++
				break
			}
			if nextJoinPos, matched := skipSQLImportJoinOperator(segment, pos); matched {
				pos = nextJoinPos
				break
			}
			kw, kwEnd := nextSQLKeyword(segment, pos)
			switch kw {
			case "on":
				pos = skipSQLImportJoinCondition(segment, kwEnd, dbType)
			case "using":
				openParen := skipSQLTrivia(segment, kwEnd)
				if openParen >= len(segment) || segment[openParen] != '(' {
					return nil, false
				}
				closeParen := skipBalancedSQLParens(segment, openParen, dbType)
				if closeParen < 0 {
					return nil, false
				}
				pos = closeParen
			default:
				return nil, false
			}
		}
	}
	return refs, len(refs) > 0
}

func parseSQLImportTableFactor(segment string, pos int, dbType string) ([]sqlImportTableRef, int, bool) {
	pos = skipSQLTrivia(segment, pos)
	if pos >= len(segment) {
		return nil, pos, false
	}
	if kw, kwEnd := nextSQLKeyword(segment, pos); kw == "lateral" {
		pos = skipSQLTrivia(segment, kwEnd)
		if pos >= len(segment) || segment[pos] != '(' {
			return nil, pos, false
		}
	} else if kw == "only" {
		pos = skipSQLTrivia(segment, kwEnd)
	}

	if pos < len(segment) && segment[pos] == '(' {
		end := skipBalancedSQLParens(segment, pos, dbType)
		if end < 0 {
			return nil, pos, false
		}
		inner := segment[pos+1 : end-1]
		innerKW, _ := nextSQLKeyword(inner, 0)
		if innerKW == "select" || innerKW == "with" || innerKW == "values" {
			alias, afterAlias := readOptionalSQLImportAlias(segment, end, dbType)
			return []sqlImportTableRef{{alias: alias, derived: true}}, afterAlias, true
		}
		nested, ok := parseSQLImportTableRefList(inner, dbType)
		if !ok {
			return nil, pos, false
		}
		return nested, end, true
	}

	tableName, end, ok := readSQLImportTableName(segment, pos, dbType)
	if !ok || tableName == "" {
		return nil, pos, false
	}
	pos = skipOptionalSQLImportPartition(segment, end, dbType)
	alias, pos := readOptionalSQLImportAlias(segment, pos, dbType)
	pos = skipOptionalSQLImportIndexHints(segment, pos, dbType)

	pureName := tableName
	if dot := strings.LastIndexByte(tableName, '.'); dot >= 0 && dot+1 < len(tableName) {
		pureName = tableName[dot+1:]
	}
	return []sqlImportTableRef{{
		tableName: tableName,
		pureName:  pureName,
		alias:     alias,
	}}, pos, true
}

func readOptionalSQLImportAlias(segment string, pos int, dbType string) (string, int) {
	pos = skipSQLTrivia(segment, pos)
	if pos >= len(segment) {
		return "", pos
	}
	if kw, kwEnd := nextSQLKeyword(segment, pos); kw == "as" {
		alias, aliasEnd, ok := readSQLIdentifierName(segment, kwEnd, dbType)
		if !ok {
			return "", pos
		}
		return alias, aliasEnd
	} else if isSQLImportTableClauseKeyword(kw) {
		return "", pos
	}
	alias, aliasEnd, ok := readSQLIdentifierName(segment, pos, dbType)
	if !ok {
		return "", pos
	}
	return alias, aliasEnd
}

func skipOptionalSQLImportPartition(segment string, pos int, dbType string) int {
	pos = skipSQLTrivia(segment, pos)
	if kw, kwEnd := nextSQLKeyword(segment, pos); kw == "partition" {
		openParen := skipSQLTrivia(segment, kwEnd)
		if openParen < len(segment) && segment[openParen] == '(' {
			if closeParen := skipBalancedSQLParens(segment, openParen, dbType); closeParen >= 0 {
				return closeParen
			}
		}
	}
	return pos
}

func skipOptionalSQLImportIndexHints(segment string, pos int, dbType string) int {
	for {
		cur := skipSQLTrivia(segment, pos)
		kw, kwEnd := nextSQLKeyword(segment, cur)
		if kw != "use" && kw != "force" && kw != "ignore" {
			return pos
		}
		target, targetEnd := nextSQLKeyword(segment, kwEnd)
		if target != "index" && target != "key" {
			return pos
		}
		next := skipSQLTrivia(segment, targetEnd)
		if forKW, forEnd := nextSQLKeyword(segment, next); forKW == "for" {
			scopeKW, scopeEnd := nextSQLKeyword(segment, forEnd)
			next = scopeEnd
			if scopeKW == "order" || scopeKW == "group" {
				if byKW, byEnd := nextSQLKeyword(segment, next); byKW == "by" {
					next = byEnd
				}
			}
		}
		next = skipSQLTrivia(segment, next)
		if next >= len(segment) || segment[next] != '(' {
			return pos
		}
		closeParen := skipBalancedSQLParens(segment, next, dbType)
		if closeParen < 0 {
			return pos
		}
		pos = closeParen
	}
}

func skipSQLImportJoinOperator(segment string, pos int) (int, bool) {
	cur := skipSQLTrivia(segment, pos)
	kw, end := nextSQLKeyword(segment, cur)
	switch kw {
	case "join", "straight_join":
		return end, true
	case "inner", "cross":
		nextKW, nextEnd := nextSQLKeyword(segment, end)
		if nextKW == "join" {
			return nextEnd, true
		}
		return pos, false
	case "left", "right", "full":
		nextKW, nextEnd := nextSQLKeyword(segment, end)
		if nextKW == "outer" {
			nextKW, nextEnd = nextSQLKeyword(segment, nextEnd)
		}
		if nextKW == "join" {
			return nextEnd, true
		}
		return pos, false
	case "natural":
		nextKW, nextEnd := nextSQLKeyword(segment, end)
		if nextKW == "inner" || nextKW == "left" || nextKW == "right" {
			nextKW, nextEnd = nextSQLKeyword(segment, nextEnd)
			if nextKW == "outer" {
				nextKW, nextEnd = nextSQLKeyword(segment, nextEnd)
			}
		}
		if nextKW == "join" {
			return nextEnd, true
		}
		return pos, false
	default:
		return pos, false
	}
}

func skipSQLImportJoinCondition(segment string, start int, dbType string) int {
	depth := 0
	for pos := start; pos < len(segment); {
		if next, ok := skipSQLQuotedOrComment(segment, pos, dbType); ok {
			pos = next
			continue
		}
		switch segment[pos] {
		case '(':
			depth++
			pos++
		case ')':
			if depth > 0 {
				depth--
			}
			pos++
		case ',':
			if depth == 0 {
				return pos
			}
			pos++
		default:
			if depth == 0 && isSQLKeywordByte(segment[pos]) {
				if _, isJoin := skipSQLImportJoinOperator(segment, pos); isJoin {
					return pos
				}
				end := pos + 1
				for end < len(segment) && isSQLKeywordByte(segment[end]) {
					end++
				}
				pos = end
				continue
			}
			pos++
		}
	}
	return len(segment)
}

func resolveSQLImportUpdateTargets(refs []sqlImportTableRef, setSegment, dbType string) ([]string, bool) {
	baseRefs := filterSQLImportBaseTableRefs(refs)
	if len(baseRefs) == 0 {
		return nil, false
	}
	if len(baseRefs) == 1 {
		return []string{baseRefs[0].tableName}, true
	}

	allBaseNames := make([]string, 0, len(baseRefs))
	for _, ref := range baseRefs {
		allBaseNames = append(allBaseNames, ref.tableName)
	}

	assignments := splitTopLevelSQLByComma(setSegment, dbType)
	if len(assignments) == 0 {
		return allBaseNames, true
	}
	written := make([]string, 0, len(baseRefs))
	seen := map[string]struct{}{}
	for _, assignment := range assignments {
		parts, ok := readSQLImportAssignmentTargetParts(assignment, dbType)
		if !ok || len(parts) < 2 {
			return allBaseNames, true
		}
		qualifier := parts[0]
		if len(parts) >= 3 {
			qualifier = parts[0] + "." + parts[1]
		}
		tableName, status := resolveSQLImportTargetAlias(refs, qualifier)
		if status != sqlImportAliasMatchedBase {
			return allBaseNames, true
		}
		key := strings.ToLower(tableName)
		if _, exists := seen[key]; !exists {
			seen[key] = struct{}{}
			written = append(written, tableName)
		}
	}
	if len(written) == 0 {
		return allBaseNames, true
	}
	return written, true
}

func readSQLImportAssignmentTargetParts(assignment, dbType string) ([]string, bool) {
	pos := skipSQLTrivia(assignment, 0)
	if pos >= len(assignment) {
		return nil, false
	}
	first, end, ok := readSQLIdentifierName(assignment, pos, dbType)
	if !ok || first == "" {
		return nil, false
	}
	parts := []string{first}
	pos = skipSQLTrivia(assignment, end)
	for pos < len(assignment) && assignment[pos] == '.' && len(parts) < 3 {
		part, nextEnd, ok := readSQLIdentifierName(assignment, pos+1, dbType)
		if !ok || part == "" {
			return nil, false
		}
		parts = append(parts, part)
		pos = skipSQLTrivia(assignment, nextEnd)
	}
	if pos >= len(assignment) || assignment[pos] != '=' {
		return nil, false
	}
	return parts, true
}

func splitTopLevelSQLByComma(segment, dbType string) []string {
	var parts []string
	depth := 0
	start := 0
	for pos := 0; pos < len(segment); {
		if next, ok := skipSQLQuotedOrComment(segment, pos, dbType); ok {
			pos = next
			continue
		}
		switch segment[pos] {
		case '(':
			depth++
			pos++
		case ')':
			if depth > 0 {
				depth--
			}
			pos++
		case ',':
			if depth == 0 {
				if trimmed := strings.TrimSpace(segment[start:pos]); trimmed != "" {
					parts = append(parts, trimmed)
				}
				start = pos + 1
			}
			pos++
		default:
			pos++
		}
	}
	if trimmed := strings.TrimSpace(segment[start:]); trimmed != "" {
		parts = append(parts, trimmed)
	}
	return parts
}

func filterSQLImportBaseTableRefs(refs []sqlImportTableRef) []sqlImportTableRef {
	result := make([]sqlImportTableRef, 0, len(refs))
	for _, ref := range refs {
		if !ref.derived && ref.tableName != "" {
			result = append(result, ref)
		}
	}
	return result
}

func resolveSQLImportTargetAlias(refs []sqlImportTableRef, target string) (string, sqlImportAliasResolveStatus) {
	target = strings.ToLower(strings.TrimSpace(target))
	if target == "" {
		return "", sqlImportAliasUnmatched
	}
	var matched string
	count := 0
	for _, ref := range refs {
		if ref.alias != "" {
			if strings.EqualFold(ref.alias, target) {
				if ref.derived {
					return "", sqlImportAliasMatchedDerived
				}
				matched = ref.tableName
				count++
			}
			continue
		}
		if ref.derived {
			continue
		}
		if strings.EqualFold(ref.tableName, target) || strings.EqualFold(ref.pureName, target) {
			matched = ref.tableName
			count++
		}
	}
	if count == 1 {
		return matched, sqlImportAliasMatchedBase
	}
	if count > 1 {
		return "", sqlImportAliasAmbiguous
	}
	return "", sqlImportAliasUnmatched
}

func findTopLevelSQLKeywordSpan(text string, start int, want, dbType string) (int, int) {
	depth := 0
	for pos := start; pos < len(text); {
		if next, ok := skipSQLQuotedOrComment(text, pos, dbType); ok {
			pos = next
			continue
		}
		switch text[pos] {
		case '(':
			depth++
			pos++
		case ')':
			if depth > 0 {
				depth--
			}
			pos++
		default:
			if depth == 0 && isSQLKeywordByte(text[pos]) {
				end := pos + 1
				for end < len(text) && isSQLKeywordByte(text[end]) {
					end++
				}
				if strings.EqualFold(text[pos:end], want) {
					return pos, end
				}
				pos = end
				continue
			}
			pos++
		}
	}
	return -1, -1
}

func findFirstTopLevelSQLClause(text string, start int, dbType string, keywords ...string) (int, string, int) {
	depth := 0
	for pos := start; pos < len(text); {
		if next, ok := skipSQLQuotedOrComment(text, pos, dbType); ok {
			pos = next
			continue
		}
		switch text[pos] {
		case '(':
			depth++
			pos++
		case ')':
			if depth > 0 {
				depth--
			}
			pos++
		default:
			if depth == 0 && isSQLKeywordByte(text[pos]) {
				end := pos + 1
				for end < len(text) && isSQLKeywordByte(text[end]) {
					end++
				}
				word := strings.ToLower(text[pos:end])
				for _, target := range keywords {
					if word == target {
						return pos, word, end
					}
				}
				pos = end
				continue
			}
			pos++
		}
	}
	return len(text), "", len(text)
}

func isPgLikeRollbackDBType(dbType string) bool {
	switch normalizeSQLClassifierDBType(dbType) {
	case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "cockroachdb":
		return true
	default:
		return false
	}
}

func isSQLImportTableClauseKeyword(keyword string) bool {
	switch keyword {
	case "", "set", "where", "from", "on", "using", "join", "straight_join",
		"inner", "left", "right", "full", "cross", "natural", "outer",
		"order", "group", "limit", "having", "returning", "union",
		"use", "force", "ignore", "index", "key", "for", "partition":
		return true
	default:
		return false
	}
}
