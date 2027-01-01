package sync

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
)

const optionalDefinerPattern = `(?:DEFINER\s*=\s*(?:` + "`(?:[^`]|``)+`" + `|'(?:[^']|'')+'|"(?:[^"]|"")+"|[^\s@()]+(?:\(\))?)(?:@(?:` + "`(?:[^`]|``)+`" + `|'(?:[^']|'')+'|"(?:[^"]|"")+"|[^\s]+))?\s+)?`

var (
	mysqlDefinerClausePattern     = regexp.MustCompile("(?i)\\bDEFINER\\s*=\\s*(?:`(?:[^`]|``)+`|'(?:[^']|'')+'|\"(?:[^\"]|\"\")+\"|[^\\s@()]+(?:\\(\\))?)(?:@(?:`(?:[^`]|``)+`|'(?:[^']|'')+'|\"(?:[^\"]|\"\")+\"|[^\\s]+))?\\s*")
	mysqlAlgorithmViewPrefix      = regexp.MustCompile(`(?i)^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:ALGORITHM\s*=\s*\w+\s+)?` + optionalDefinerPattern + `(?:SQL\s+SECURITY\s+(?:DEFINER|INVOKER)\s+)?VIEW\s+`)
	createViewHeaderPattern       = regexp.MustCompile(`(?i)^\s*CREATE\s+(?:OR\s+REPLACE\s+|OR\s+ALTER\s+)?(?:ALGORITHM\s*=\s*\w+\s+)?` + optionalDefinerPattern + `(?:SQL\s+SECURITY\s+(?:DEFINER|INVOKER)\s+)?(?:FORCE\s+|NOFORCE\s+)?(?:EDITIONING\s+|EDITIONABLE\s+|NONEDITIONABLE\s+)?VIEW\s+`)
	createMatViewHeader           = regexp.MustCompile(`(?i)^\s*CREATE\s+(?:OR\s+REPLACE\s+)?MATERIALIZED\s+VIEW\s+`)
	createFuncHeaderPattern       = regexp.MustCompile(`(?i)^\s*CREATE\s+(?:OR\s+REPLACE\s+|OR\s+ALTER\s+)?` + optionalDefinerPattern + `(?:EDITIONABLE\s+|NONEDITIONABLE\s+)?(?:AGGREGATE\s+)?(?:FUNCTION|MACRO)\s+`)
	createProcHeaderPattern       = regexp.MustCompile(`(?i)^\s*CREATE\s+(?:OR\s+REPLACE\s+|OR\s+ALTER\s+)?` + optionalDefinerPattern + `(?:EDITIONABLE\s+|NONEDITIONABLE\s+)?PROC(?:EDURE)?\s+`)
	createTrigHeaderPattern       = regexp.MustCompile(`(?i)^\s*CREATE\s+(?:OR\s+REPLACE\s+|OR\s+ALTER\s+)?` + optionalDefinerPattern + `(?:EDITIONABLE\s+|NONEDITIONABLE\s+)?(?:CONSTRAINT\s+)?TRIGGER\s+`)
	createOrReplaceAlreadyPattern = regexp.MustCompile(`(?i)^CREATE\s+OR\s+(?:REPLACE|ALTER)\b`)
	collapseSpacesPattern         = regexp.MustCompile(`\s+`)
)

type programmableRewriteInput struct {
	Object         ProgrammableObjectMeta
	RawDDL         string
	SourceDialect  string
	TargetDialect  string
	SourceSchema   string
	TargetSchema   string
	ConflictPolicy string
	StripDefiner   bool
	TargetExists   bool
	TableRenames   map[string]string // lower(sourceTable) -> targetTable
}

func stripMySQLDefinerClause(ddl string) string {
	return strings.TrimSpace(mysqlDefinerClausePattern.ReplaceAllString(ddl, ""))
}

// buildProgrammableApplyStatements rewrites source DDL for the target database/schema
// and returns the ordered SQL statements to execute on the target.
func buildProgrammableApplyStatements(in programmableRewriteInput) ([]string, []string, error) {
	ddl := strings.TrimSpace(in.RawDDL)
	if ddl == "" {
		return nil, nil, fmt.Errorf("empty DDL for %s %s", in.Object.Kind, in.Object.DisplayName())
	}
	policy := strings.ToLower(strings.TrimSpace(in.ConflictPolicy))
	switch policy {
	case "", ProgrammableConflictReplace:
		policy = ProgrammableConflictReplace
	case ProgrammableConflictSkipExisting, ProgrammableConflictDropRecreate:
	default:
		return nil, nil, fmt.Errorf("unsupported programmable object conflict policy %q", in.ConflictPolicy)
	}
	var warnings []string

	srcSupport := resolveDialectProgrammableSupport(in.SourceDialect)
	if srcSupport.family == "" && in.SourceDialect != "" && !isKnownUnsupportedProgrammableDialect(in.SourceDialect) {
		srcSupport.family = in.SourceDialect
	}
	tgtSupport := resolveDialectProgrammableSupport(in.TargetDialect)
	if tgtSupport.family == "" && in.TargetDialect != "" && !isKnownUnsupportedProgrammableDialect(in.TargetDialect) {
		tgtSupport.family = in.TargetDialect
	}
	crossDialect := srcSupport.family != "" && tgtSupport.family != "" &&
		!familiesShareProceduralDialect(srcSupport.family, tgtSupport.family) &&
		!familiesShareViewDialect(srcSupport.family, tgtSupport.family)

	if in.StripDefiner {
		ddl = stripMySQLDefinerClause(ddl)
	}

	targetSchema := strings.TrimSpace(in.TargetSchema)
	sourceSchema := strings.TrimSpace(in.SourceSchema)
	if sourceSchema == "" {
		sourceSchema = strings.TrimSpace(in.Object.Schema)
	}

	targetTableName := strings.TrimSpace(in.Object.TableName)
	if targetTableName != "" && len(in.TableRenames) > 0 {
		if renamed, ok := in.TableRenames[strings.ToLower(targetTableName)]; ok && strings.TrimSpace(renamed) != "" {
			targetTableName = strings.TrimSpace(renamed)
		}
	}

	if crossDialect {
		if in.Object.Kind != ProgrammableKindView {
			return nil, nil, fmt.Errorf("cross-dialect %s sync (%s -> %s) is not supported", in.Object.Kind, in.SourceDialect, in.TargetDialect)
		}
		translated, err := translateCrossDialectViewDDL(ddl, in.SourceDialect, in.TargetDialect, sourceSchema, targetSchema, in.Object.Name)
		if err != nil {
			return nil, nil, err
		}
		ddl = translated
		warnings = append(warnings, fmt.Sprintf("cross-dialect view %s translated from %s to %s; verify dialect-specific SQL functions", in.Object.Name, in.SourceDialect, in.TargetDialect))
	} else {
		if !startsWithCreateDDL(ddl) {
			return nil, nil, fmt.Errorf("refusing to apply non-CREATE DDL for %s %s", in.Object.Kind, in.Object.DisplayName())
		}
		if sourceSchema != "" && targetSchema != "" && !strings.EqualFold(sourceSchema, targetSchema) {
			allowDollarStrings := in.Object.Kind == ProgrammableKindView || in.Object.Kind == ProgrammableKindMaterializedView
			ddl = rewriteSchemaQualifierOutsideStrings(ddl, sourceSchema, targetSchema, in.SourceDialect, in.TargetDialect, allowDollarStrings)
		}
		ddl = rewriteObjectCreateHeaderTarget(ddl, in.Object.Kind, in.TargetDialect, targetSchema, in.Object.Name)
		if in.Object.Kind == ProgrammableKindTrigger && targetTableName != "" {
			ddl = rewriteTriggerOnTableClause(ddl, in.SourceDialect, in.TargetDialect, targetSchema, in.Object.TableName, targetTableName)
		}
	}

	if !startsWithCreateDDL(ddl) {
		return nil, nil, fmt.Errorf("refusing to apply non-CREATE DDL for %s %s", in.Object.Kind, in.Object.DisplayName())
	}

	supportsReplace := dialectSupportsCreateOrReplace(in.TargetDialect, in.Object.Kind, in.Object.NativeKey)
	var stmts []string
	needDrop := policy == ProgrammableConflictDropRecreate || (policy == ProgrammableConflictReplace && !supportsReplace)
	if needDrop {
		if dropSQL := buildDropProgrammableStatement(in.TargetDialect, in.Object, targetSchema, targetTableName); dropSQL != "" {
			stmts = append(stmts, dropSQL)
		}
	}
	if policy == ProgrammableConflictReplace && supportsReplace {
		ddl = ensureCreateOrReplacePrefix(ddl, in.TargetDialect, in.Object.Kind)
	}

	ddl = finalizeExecutableDDL(ddl, in.TargetDialect, in.Object.Kind)
	stmts = append(stmts, ddl)
	return stmts, warnings, nil
}

func translateCrossDialectViewDDL(ddl, sourceDialect, targetDialect, sourceSchema, targetSchema, viewName string) (string, error) {
	body := ddl
	if extracted, ok := extractViewSelectBody(ddl, sourceDialect); ok {
		body = extracted
	} else if !looksLikeSelectBody(ddl) {
		return "", fmt.Errorf("unable to extract SELECT body for cross-dialect view %s", viewName)
	}
	body = strings.TrimSuffix(strings.TrimSpace(body), ";")
	body = translateIdentifierQuotesOutsideStrings(body, sourceDialect, targetDialect)
	if sourceSchema != "" && targetSchema != "" && !strings.EqualFold(sourceSchema, targetSchema) {
		body = rewriteSchemaQualifierOutsideStrings(body, sourceSchema, targetSchema, sourceDialect, targetDialect, true)
	}
	targetRef := progQuoteQualified(targetDialect, targetSchema, viewName)
	if dialectSupportsCreateOrReplace(targetDialect, ProgrammableKindView, "") {
		return fmt.Sprintf("CREATE OR REPLACE VIEW %s AS\n%s", targetRef, body), nil
	}
	return fmt.Sprintf("CREATE VIEW %s AS\n%s", targetRef, body), nil
}

func dialectSupportsCreateOrReplace(dialect string, kind ProgrammableObjectKind, nativeKey string) bool {
	switch kind {
	case ProgrammableKindView:
		if dialect == "clickhouse" {
			switch strings.ToLower(strings.TrimSpace(nativeKey)) {
			case "liveview", "windowview":
				return false
			}
		}
		switch dialect {
		case "sqlite", "sqlserver", "gbase8s", "iris", "cache", "questdb":
			return false
		default:
			return true
		}
	case ProgrammableKindMaterializedView:
		return false
	case ProgrammableKindFunction, ProgrammableKindProcedure:
		switch dialect {
		case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "gbase8c", "cockroachdb", "timescaledb", "kwdb",
			"oracle", "oceanbase_oracle", "yashandb", "dameng", "duckdb", "clickhouse", "firebird", "mariadb":
			return true
		default:
			return false
		}
	case ProgrammableKindTrigger:
		switch dialect {
		case "oracle", "oceanbase_oracle", "yashandb", "dameng", "firebird":
			return true
		default:
			return false
		}
	default:
		return false
	}
}

func ensureCreateOrReplacePrefix(ddl, dialect string, kind ProgrammableObjectKind) string {
	trimmed := strings.TrimSpace(ddl)
	offset := leadingSQLCodeOffset(trimmed)
	leading := trimmed[:offset]
	body := trimmed[offset:]
	if createOrReplaceAlreadyPattern.MatchString(body) {
		return trimmed
	}
	upper := strings.ToUpper(body)
	keyword := "OR REPLACE"
	if dialect == "firebird" {
		keyword = "OR ALTER"
	}
	if len(upper) < 7 || !strings.HasPrefix(upper, "CREATE") || !unicode.IsSpace(rune(upper[6])) {
		return trimmed
	}
	switch kind {
	case ProgrammableKindView:
		if mysqlAlgorithmViewPrefix.MatchString(body) {
			return leading + mysqlAlgorithmViewPrefix.ReplaceAllString(body, "CREATE "+keyword+" VIEW ")
		}
		return leading + "CREATE " + keyword + body[len("CREATE"):]
	case ProgrammableKindFunction, ProgrammableKindProcedure, ProgrammableKindTrigger:
		return leading + "CREATE " + keyword + body[len("CREATE"):]
	default:
		return trimmed
	}
}

func buildDropProgrammableStatement(dialect string, obj ProgrammableObjectMeta, targetSchema, targetTable string) string {
	ref := progQuoteQualified(dialect, targetSchema, obj.Name)
	if dialect == "sqlite" || dialect == "firebird" || dialect == "questdb" || dialect == "gbase8s" ||
		(dialect == "clickhouse" && obj.Kind == ProgrammableKindFunction) {
		ref = progQuoteIdent(dialect, obj.Name)
	}
	switch obj.Kind {
	case ProgrammableKindView:
		if dialect == "sqlserver" {
			return fmt.Sprintf("IF OBJECT_ID(N'%s', N'V') IS NOT NULL DROP VIEW %s", progEscapeLiteral(ref), ref)
		}
		if dialect == "oracle" || dialect == "oceanbase_oracle" || dialect == "yashandb" || dialect == "dameng" || dialect == "firebird" {
			return "DROP VIEW " + ref
		}
		return "DROP VIEW IF EXISTS " + ref
	case ProgrammableKindMaterializedView:
		if dialect == "clickhouse" {
			return "DROP VIEW IF EXISTS " + ref
		}
		if dialect == "oracle" || dialect == "oceanbase_oracle" || dialect == "yashandb" || dialect == "dameng" {
			return "DROP MATERIALIZED VIEW " + ref
		}
		return "DROP MATERIALIZED VIEW IF EXISTS " + ref
	case ProgrammableKindFunction:
		switch dialect {
		case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "gbase8c", "cockroachdb", "timescaledb", "kwdb":
			return fmt.Sprintf("DROP FUNCTION IF EXISTS %s(%s)", ref, strings.TrimSpace(obj.IdentityArgs))
		case "sqlserver":
			return fmt.Sprintf("IF OBJECT_ID(N'%s') IS NOT NULL DROP FUNCTION %s", progEscapeLiteral(ref), ref)
		case "duckdb":
			if strings.EqualFold(strings.TrimSpace(obj.NativeKey), "table_macro") {
				return "DROP MACRO TABLE IF EXISTS " + ref
			}
			return "DROP MACRO IF EXISTS " + ref
		case "oracle", "oceanbase_oracle", "yashandb", "dameng", "firebird":
			return "DROP FUNCTION " + ref
		default:
			return "DROP FUNCTION IF EXISTS " + ref
		}
	case ProgrammableKindProcedure:
		switch dialect {
		case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "gbase8c", "timescaledb", "kwdb":
			return fmt.Sprintf("DROP PROCEDURE IF EXISTS %s(%s)", ref, strings.TrimSpace(obj.IdentityArgs))
		case "sqlserver":
			return fmt.Sprintf("IF OBJECT_ID(N'%s', N'P') IS NOT NULL DROP PROCEDURE %s", progEscapeLiteral(ref), ref)
		case "oracle", "oceanbase_oracle", "yashandb", "dameng", "firebird":
			return "DROP PROCEDURE " + ref
		default:
			return "DROP PROCEDURE IF EXISTS " + ref
		}
	case ProgrammableKindTrigger:
		switch dialect {
		case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "gbase8c", "timescaledb", "kwdb":
			tableRef := progQuoteQualified(dialect, targetSchema, targetTable)
			if tableRef == "" {
				return ""
			}
			return fmt.Sprintf("DROP TRIGGER IF EXISTS %s ON %s", progQuoteIdent(dialect, obj.Name), tableRef)
		case "sqlserver":
			return fmt.Sprintf("IF OBJECT_ID(N'%s', N'TR') IS NOT NULL DROP TRIGGER %s", progEscapeLiteral(ref), ref)
		case "oracle", "oceanbase_oracle", "yashandb", "dameng", "firebird":
			return "DROP TRIGGER " + ref
		default:
			return "DROP TRIGGER IF EXISTS " + ref
		}
	default:
		return ""
	}
}

func rewriteObjectCreateHeaderTarget(ddl string, kind ProgrammableObjectKind, targetDialect, targetSchema, objectName string) string {
	if targetSchema == "" || targetDialect == "sqlite" || targetDialect == "firebird" || targetDialect == "questdb" || targetDialect == "gbase8s" ||
		(targetDialect == "clickhouse" && kind == ProgrammableKindFunction) {
		return ddl
	}
	var pattern *regexp.Regexp
	switch kind {
	case ProgrammableKindView:
		pattern = createViewHeaderPattern
	case ProgrammableKindMaterializedView:
		pattern = createMatViewHeader
	case ProgrammableKindFunction:
		pattern = createFuncHeaderPattern
	case ProgrammableKindProcedure:
		pattern = createProcHeaderPattern
	case ProgrammableKindTrigger:
		pattern = createTrigHeaderPattern
	default:
		return ddl
	}
	offset := leadingSQLCodeOffset(ddl)
	body := ddl[offset:]
	loc := pattern.FindStringIndex(body)
	if loc == nil {
		return ddl
	}
	prefix := ddl[:offset] + body[:loc[1]]
	rest := body[loc[1]:]
	// Skip optional IF NOT EXISTS
	restTrimmed := rest
	if len(restTrimmed) >= 13 && strings.EqualFold(restTrimmed[:13], "IF NOT EXISTS") {
		after := restTrimmed[13:]
		if len(after) > 0 && unicode.IsSpace(rune(after[0])) {
			prefix += restTrimmed[:13] + " "
			rest = strings.TrimLeftFunc(after, unicode.IsSpace)
		}
	}
	identLen := scanQualifiedSQLIdentLen(rest, targetDialect == "sqlserver")
	if identLen <= 0 {
		return ddl
	}
	targetRef := progQuoteQualified(targetDialect, targetSchema, objectName)
	if isPostgresFamilyDialect(targetDialect) && kind == ProgrammableKindTrigger {
		// PostgreSQL CREATE TRIGGER <name> ON <schema>.<table> — trigger name itself is unqualified.
		targetRef = progQuoteIdent(targetDialect, objectName)
	}
	return prefix + targetRef + rest[identLen:]
}

func rewriteTriggerOnTableClause(ddl, sourceDialect, targetDialect, targetSchema, sourceTable, targetTable string) string {
	targetTable = strings.TrimSpace(targetTable)
	if targetTable == "" {
		return ddl
	}
	targetRef := progQuoteQualified(targetDialect, targetSchema, targetTable)
	if targetDialect == "sqlite" || targetDialect == "firebird" || targetDialect == "gbase8s" {
		targetRef = progQuoteIdent(targetDialect, targetTable)
	}
	opts := sqlLexOptionsForDialect(sourceDialect, false)
	allowBracket := opts.bracketIdent || targetDialect == "sqlserver"
	var out strings.Builder
	out.Grow(len(ddl) + 16)
	replaced := false
	for i := 0; i < len(ddl); {
		if next, ok := copySQLNonCodeSegment(ddl, i, opts, &out); ok {
			i = next
			continue
		}
		if !replaced {
			if identLen := scanSingleSQLIdentLen(ddl[i:], allowBracket); identLen > 0 {
				token := ddl[i : i+identLen]
				if strings.EqualFold(token, "ON") {
					afterOn := skipSQLWhitespaceAndComments(ddl, i+identLen)
					if afterOn > i+identLen {
						tableIdentLen := scanQualifiedSQLIdentLen(ddl[afterOn:], allowBracket)
						if tableIdentLen > 0 {
							matchedRef := ddl[afterOn : afterOn+tableIdentLen]
							bare := extractLastIdentPart(matchedRef)
							if sourceTable == "" || strings.EqualFold(bare, strings.TrimSpace(sourceTable)) || strings.EqualFold(bare, targetTable) {
								out.WriteString(ddl[i:afterOn])
								out.WriteString(targetRef)
								i = afterOn + tableIdentLen
								replaced = true
								continue
							}
						}
					}
				}
				out.WriteString(token)
				i += identLen
				continue
			}
		}
		out.WriteByte(ddl[i])
		i++
	}
	return out.String()
}

func extractLastIdentPart(qualified string) string {
	parts := strings.Split(qualified, ".")
	last := strings.TrimSpace(parts[len(parts)-1])
	return strings.Trim(last, "`\"[]")
}

func scanQualifiedSQLIdentLen(s string, allowBracket bool) int {
	first := scanSingleSQLIdentLen(s, allowBracket)
	if first <= 0 {
		return 0
	}
	pos := first
	for pos < len(s) {
		ws := pos
		for ws < len(s) && unicode.IsSpace(rune(s[ws])) {
			ws++
		}
		if ws >= len(s) || s[ws] != '.' {
			break
		}
		afterDot := ws + 1
		for afterDot < len(s) && unicode.IsSpace(rune(s[afterDot])) {
			afterDot++
		}
		next := scanSingleSQLIdentLen(s[afterDot:], allowBracket)
		if next <= 0 {
			break
		}
		pos = afterDot + next
	}
	return pos
}

func scanSingleSQLIdentLen(s string, allowBracket bool) int {
	if len(s) == 0 {
		return 0
	}
	switch s[0] {
	case '`', '"':
		quote := s[0]
		for i := 1; i < len(s); i++ {
			if s[i] == quote {
				if i+1 < len(s) && s[i+1] == quote {
					i++
					continue
				}
				return i + 1
			}
		}
		return len(s)
	case '[':
		if !allowBracket {
			return 0
		}
		for i := 1; i < len(s); i++ {
			if s[i] == ']' {
				if i+1 < len(s) && s[i+1] == ']' {
					i++
					continue
				}
				return i + 1
			}
		}
		return len(s)
	default:
		if !isIdentStartByte(s[0]) {
			return 0
		}
		i := 1
		for i < len(s) && isIdentPartByte(s[i]) {
			i++
		}
		return i
	}
}

func isIdentStartByte(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || b == '_' || b == '$'
}

func isIdentPartByte(b byte) bool {
	return isIdentStartByte(b) || (b >= '0' && b <= '9') || b == '#'
}

// rewriteSchemaQualifierOutsideStrings replaces `<sourceSchema>.` occurrences
// (quoted or bare) outside SQL string literals and comments.
func rewriteSchemaQualifierOutsideStrings(sql, sourceSchema, targetSchema, sourceDialect, targetDialect string, allowDollarQuoteStrings bool) string {
	src := strings.TrimSpace(sourceSchema)
	tgt := strings.TrimSpace(targetSchema)
	if src == "" || tgt == "" || strings.EqualFold(src, tgt) {
		return sql
	}
	opts := sqlLexOptionsForDialect(sourceDialect, allowDollarQuoteStrings)
	allowBracket := opts.bracketIdent || strings.EqualFold(strings.TrimSpace(targetDialect), "sqlserver")
	quotedTarget := progQuoteIdent(targetDialect, tgt)
	var out strings.Builder
	out.Grow(len(sql) + 32)
	for i := 0; i < len(sql); {
		if next, ok := copySQLNonCodeSegment(sql, i, opts, &out); ok {
			i = next
			continue
		}
		if identLen := scanSingleSQLIdentLen(sql[i:], allowBracket); identLen > 0 {
			token := sql[i : i+identLen]
			unquoted := unquoteSingleSQLIdent(token)
			after := i + identLen
			for after < len(sql) && (sql[after] == ' ' || sql[after] == '\t') {
				after++
			}
			prevIsDot := i > 0 && sql[i-1] == '.'
			if !prevIsDot && after < len(sql) && sql[after] == '.' && strings.EqualFold(unquoted, src) {
				out.WriteString(quotedTarget)
				out.WriteByte('.')
				i = after + 1
				continue
			}
			out.WriteString(token)
			i += identLen
			continue
		}
		out.WriteByte(sql[i])
		i++
	}
	return out.String()
}

func translateIdentifierQuotesOutsideStrings(sql, sourceDialect, targetDialect string) string {
	opts := sqlLexOptionsForDialect(sourceDialect, true)
	var out strings.Builder
	out.Grow(len(sql))
	for i := 0; i < len(sql); {
		if next, ok := copySQLNonCodeSegment(sql, i, opts, &out); ok {
			i = next
			continue
		}
		if sql[i] == '`' || sql[i] == '"' || (sql[i] == '[' && opts.bracketIdent) {
			if identLen := scanSingleSQLIdentLen(sql[i:], opts.bracketIdent); identLen > 0 {
				raw := unquoteSingleSQLIdent(sql[i : i+identLen])
				out.WriteString(progQuoteIdent(targetDialect, raw))
				i += identLen
				continue
			}
		}
		out.WriteByte(sql[i])
		i++
	}
	return out.String()
}

func unquoteSingleSQLIdent(token string) string {
	if len(token) >= 2 {
		switch {
		case token[0] == '`' && token[len(token)-1] == '`':
			return strings.ReplaceAll(token[1:len(token)-1], "``", "`")
		case token[0] == '"' && token[len(token)-1] == '"':
			return strings.ReplaceAll(token[1:len(token)-1], `""`, `"`)
		case token[0] == '[' && token[len(token)-1] == ']':
			return strings.ReplaceAll(token[1:len(token)-1], "]]", "]")
		}
	}
	return token
}

func finalizeExecutableDDL(ddl, dialect string, kind ProgrammableObjectKind) string {
	trimmed := strings.TrimSpace(ddl)
	trimmed = strings.TrimRight(trimmed, "\r\n\t ")
	if dialect == "oracle" || dialect == "oceanbase_oracle" || dialect == "yashandb" || dialect == "dameng" {
		if strings.HasSuffix(trimmed, "\n/") || strings.HasSuffix(trimmed, "\r\n/") {
			trimmed = strings.TrimSpace(strings.TrimSuffix(trimmed, "/"))
		}
		if kind == ProgrammableKindView || kind == ProgrammableKindMaterializedView {
			trimmed = strings.TrimRight(trimmed, "; \t\r\n")
		}
		return trimmed
	}
	if kind == ProgrammableKindView || kind == ProgrammableKindMaterializedView {
		trimmed = strings.TrimRight(trimmed, "; \t\r\n")
	}
	return trimmed
}

// normalizeProgrammableDDLForCompare canonicalizes DDL text for equality checks during Analyze.
func normalizeProgrammableDDLForCompare(ddl string, stripDefiner bool) string {
	text := strings.TrimSpace(ddl)
	if stripDefiner {
		text = stripMySQLDefinerClause(text)
	}
	text = strings.TrimRight(text, "; \t\r\n")
	text = strings.ToLower(collapseSpacesPattern.ReplaceAllString(text, " "))
	text = strings.ReplaceAll(text, "create or replace ", "create ")
	text = strings.ReplaceAll(text, "create or alter ", "create ")
	return strings.TrimSpace(text)
}

// extractReferencedObjectNames finds bare identifier tokens in a DDL body for
// view/routine dependency topological ordering.
func extractReferencedObjectNames(ddl string, selfName string, dialect string, kind ProgrammableObjectKind) map[string]struct{} {
	refs := make(map[string]struct{})
	selfLower := strings.ToLower(strings.TrimSpace(selfName))
	allowDollarStrings := kind == ProgrammableKindView || kind == ProgrammableKindMaterializedView
	opts := sqlLexOptionsForDialect(dialect, allowDollarStrings)
	var sink strings.Builder
	for i := 0; i < len(ddl); {
		if next, ok := copySQLNonCodeSegment(ddl, i, opts, &sink); ok {
			i = next
			continue
		}
		if identLen := scanSingleSQLIdentLen(ddl[i:], opts.bracketIdent); identLen > 0 {
			name := strings.ToLower(strings.TrimSpace(unquoteSingleSQLIdent(ddl[i : i+identLen])))
			if name != "" && name != selfLower {
				refs[name] = struct{}{}
			}
			i += identLen
			continue
		}
		i++
	}
	return refs
}
