package app

import "strings"

type sqlImportTableRef struct {
	tableName string
	pureName  string
	alias     string
	derived   bool
}

type sqlImportAliasResolveStatus int

const (
	sqlImportAliasUnmatched sqlImportAliasResolveStatus = iota
	sqlImportAliasMatchedBase
	sqlImportAliasMatchedDerived
	sqlImportAliasAmbiguous
)

func expandSQLExecutableBlockComments(statement, dbType string) (string, bool, bool) {
	var out strings.Builder
	changed := false
	lastCopy := 0
	for pos := 0; pos < len(statement); {
		ch := statement[pos]
		if ch == '/' && pos+1 < len(statement) && statement[pos+1] == '*' {
			remaining := statement[pos:]
			if supportsSQLExecutableBlockComment(dbType, remaining) {
				closeStart, ok := findSQLExecutableBlockCommentEnd(statement, pos, dbType)
				if !ok {
					return "", false, false
				}
				prefixLen := 3
				if len(remaining) >= 4 && strings.EqualFold(remaining[:4], "/*m!") {
					prefixLen = 4
				}
				body := statement[pos+prefixLen : closeStart]
				digitEnd := 0
				for digitEnd < len(body) && body[digitEnd] >= '0' && body[digitEnd] <= '9' {
					digitEnd++
				}
				inner := strings.TrimSpace(body[digitEnd:])
				out.WriteString(statement[lastCopy:pos])
				out.WriteByte(' ')
				out.WriteString(inner)
				out.WriteByte(' ')
				pos = closeStart + 2
				lastCopy = pos
				changed = true
				continue
			}
		}
		if next, ok := skipSQLQuotedOrComment(statement, pos, dbType); ok {
			pos = next
			continue
		}
		pos++
	}
	if !changed {
		return statement, false, true
	}
	out.WriteString(statement[lastCopy:])
	return out.String(), true, true
}

func findSQLExecutableBlockCommentEnd(statement string, start int, dbType string) (int, bool) {
	pos := start + 2
	for pos < len(statement) {
		if statement[pos] == '*' && pos+1 < len(statement) && statement[pos+1] == '/' {
			return pos, true
		}
		switch statement[pos] {
		case '\'', '"', '`':
			pos = skipSQLDelimited(statement, pos, statement[pos])
		case '[':
			if supportsSQLBracketIdentifier(dbType) {
				pos = skipSQLBracketIdentifier(statement, pos)
			} else {
				pos++
			}
		default:
			pos++
		}
	}
	return -1, false
}

func addSQLImportInsertRollbackPlan(plan *sqlImportRollbackPlan, statement string, position int, dbType string) error {
	position = skipSQLImportModifiers(statement, position, "low_priority", "delayed", "high_priority", "ignore")
	next, end := nextSQLKeyword(statement, position)
	switch next {
	case "or":
		action, actionEnd := nextSQLKeyword(statement, end)
		switch action {
		case "abort", "fail", "ignore", "replace", "rollback":
			position = actionEnd
		default:
			return errSQLImportRollbackPlanWholeDatabase
		}
	case "overwrite":
		position = end
		if maybeTable, tableEnd := nextSQLKeyword(statement, position); maybeTable == "table" {
			position = tableEnd
		}
	}
	next, end = nextSQLKeyword(statement, position)
	if next == "into" || next == "table" {
		return addSQLImportRollbackTable(plan, statement, end, dbType)
	}
	// Fail closed when an unrecognized modifier precedes INTO/TABLE (avoid treating the modifier as a table name).
	if next != "" {
		afterNext, _ := nextSQLKeyword(statement, end)
		if afterNext == "into" || afterNext == "table" {
			return errSQLImportRollbackPlanWholeDatabase
		}
	}
	return addSQLImportRollbackTable(plan, statement, position, dbType)
}

func addSQLImportTruncateTableList(plan *sqlImportRollbackPlan, statement string, position int, dbType string) error {
	added := 0
	for {
		position = skipSQLTrivia(statement, position)
		if position >= len(statement) {
			break
		}
		position = skipSQLImportModifiers(statement, position, "only")
		name, end, ok := readSQLImportTableName(statement, position, dbType)
		if !ok || name == "" {
			return errSQLImportRollbackPlanWholeDatabase
		}
		plan.addTable(name)
		added++
		position = skipSQLTrivia(statement, end)
		if position >= len(statement) {
			break
		}
		if statement[position] == ',' {
			position++
			continue
		}
		kw, _ := nextSQLKeyword(statement, position)
		switch kw {
		case "restart", "continue", "cascade", "restrict", "preserve", "purge", "reuse", "drop", "immediate":
			return nil
		default:
			return errSQLImportRollbackPlanWholeDatabase
		}
	}
	if added == 0 {
		return errSQLImportRollbackPlanWholeDatabase
	}
	return nil
}

func addSQLImportUpdateRollbackPlan(plan *sqlImportRollbackPlan, statement string, position int, dbType string) error {
	setStart, setEnd := findTopLevelSQLKeywordSpan(statement, position, "set", dbType)
	if setStart < 0 {
		return errSQLImportRollbackPlanWholeDatabase
	}
	refs, ok := parseSQLImportTableRefList(statement[position:setStart], dbType)
	if !ok {
		return errSQLImportRollbackPlanWholeDatabase
	}
	baseRefs := filterSQLImportBaseTableRefs(refs)
	if len(baseRefs) == 0 {
		return errSQLImportRollbackPlanWholeDatabase
	}

	clauseEnd, clauseKeyword, clauseKeywordEnd := findFirstTopLevelSQLClause(
		statement,
		setEnd,
		dbType,
		"from", "where", "order", "limit", "returning",
	)
	setSegment := statement[setEnd:clauseEnd]

	// SQL Server allows `UPDATE alias SET ... FROM real_table alias JOIN ...`.
	if len(baseRefs) == 1 && baseRefs[0].alias == "" && !strings.Contains(baseRefs[0].tableName, ".") && clauseKeyword == "from" {
		fromEnd, _, _ := findFirstTopLevelSQLClause(statement, clauseKeywordEnd, dbType, "where", "order", "limit", "returning", "option")
		if fromRefs, fromOK := parseSQLImportTableRefList(statement[clauseKeywordEnd:fromEnd], dbType); fromOK {
			resolved, status := resolveSQLImportTargetAlias(fromRefs, baseRefs[0].tableName)
			switch status {
			case sqlImportAliasMatchedBase:
				plan.addTable(resolved)
				return nil
			case sqlImportAliasMatchedDerived, sqlImportAliasAmbiguous:
				return errSQLImportRollbackPlanWholeDatabase
			}
		}
	}

	targets, ok := resolveSQLImportUpdateTargets(refs, setSegment, dbType)
	if !ok || len(targets) == 0 {
		return errSQLImportRollbackPlanWholeDatabase
	}
	for _, target := range targets {
		plan.addTable(target)
	}
	return nil
}

func addSQLImportDeleteRollbackPlan(plan *sqlImportRollbackPlan, statement string, position int, dbType string) error {
	position = skipSQLImportModifiers(statement, position, "low_priority", "quick", "ignore")
	next, end := nextSQLKeyword(statement, position)
	if next == "from" {
		usingStart, usingEnd := findTopLevelSQLKeywordSpan(statement, end, "using", dbType)
		if usingStart >= 0 && !isPgLikeRollbackDBType(dbType) {
			targets, ok := parseSQLImportDeleteTargetNames(statement[end:usingStart], dbType)
			if !ok || len(targets) == 0 {
				return errSQLImportRollbackPlanWholeDatabase
			}
			refEnd, _, _ := findFirstTopLevelSQLClause(statement, usingEnd, dbType, "where", "order", "limit", "returning")
			refs, ok := parseSQLImportTableRefList(statement[usingEnd:refEnd], dbType)
			if !ok {
				return errSQLImportRollbackPlanWholeDatabase
			}
			return addResolvedSQLImportDeleteTargets(plan, refs, targets)
		}
		targetPos := end
		if maybeOnly, afterOnly := nextSQLKeyword(statement, targetPos); maybeOnly == "only" {
			targetPos = afterOnly
		}
		targetName, targetEnd, ok := readSQLImportTableName(statement, targetPos, dbType)
		if !ok || targetName == "" {
			return errSQLImportRollbackPlanWholeDatabase
		}
		// SQL Server allows `DELETE FROM alias FROM real_table alias ...`.
		if secondFromStart, secondFromEnd := findTopLevelSQLKeywordSpan(statement, targetEnd, "from", dbType); secondFromStart >= 0 {
			refEnd, _, _ := findFirstTopLevelSQLClause(statement, secondFromEnd, dbType, "where", "order", "limit", "returning", "option")
			fromRefs, fromOK := parseSQLImportTableRefList(statement[secondFromEnd:refEnd], dbType)
			if !fromOK {
				return errSQLImportRollbackPlanWholeDatabase
			}
			resolved, status := resolveSQLImportTargetAlias(fromRefs, targetName)
			switch status {
			case sqlImportAliasMatchedBase:
				plan.addTable(resolved)
				return nil
			case sqlImportAliasMatchedDerived, sqlImportAliasAmbiguous:
				return errSQLImportRollbackPlanWholeDatabase
			}
		}
		plan.addTable(targetName)
		return nil
	}

	fromStart, fromEnd := findTopLevelSQLKeywordSpan(statement, position, "from", dbType)
	if fromStart < 0 {
		return errSQLImportRollbackPlanWholeDatabase
	}
	targets, ok := parseSQLImportDeleteTargetNames(statement[position:fromStart], dbType)
	if !ok || len(targets) == 0 {
		return errSQLImportRollbackPlanWholeDatabase
	}
	refEnd, _, _ := findFirstTopLevelSQLClause(statement, fromEnd, dbType, "where", "order", "limit", "returning")
	refs, ok := parseSQLImportTableRefList(statement[fromEnd:refEnd], dbType)
	if !ok {
		return errSQLImportRollbackPlanWholeDatabase
	}
	return addResolvedSQLImportDeleteTargets(plan, refs, targets)
}

func addResolvedSQLImportDeleteTargets(plan *sqlImportRollbackPlan, refs []sqlImportTableRef, targets []string) error {
	for _, target := range targets {
		resolved, status := resolveSQLImportTargetAlias(refs, target)
		if status != sqlImportAliasMatchedBase {
			return errSQLImportRollbackPlanWholeDatabase
		}
		plan.addTable(resolved)
	}
	return nil
}

func parseSQLImportDeleteTargetNames(segment, dbType string) ([]string, bool) {
	pos := 0
	var targets []string
	for {
		pos = skipSQLTrivia(segment, pos)
		if pos >= len(segment) {
			break
		}
		name, end, ok := readSQLImportTableName(segment, pos, dbType)
		if !ok || name == "" {
			return nil, false
		}
		pos = skipSQLTrivia(segment, end)
		// Strip MySQL target wildcard suffix `alias.*` or `db.table.*`.
		if pos < len(segment) && segment[pos] == '.' {
			afterDot := skipSQLTrivia(segment, pos+1)
			if afterDot < len(segment) && segment[afterDot] == '*' {
				pos = skipSQLTrivia(segment, afterDot+1)
			} else {
				return nil, false
			}
		}
		targets = append(targets, name)
		if pos >= len(segment) {
			break
		}
		if segment[pos] != ',' {
			return nil, false
		}
		pos++
	}
	return targets, len(targets) > 0
}
