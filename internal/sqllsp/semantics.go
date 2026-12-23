package sqllsp

import (
	"fmt"
	"strings"
)

type catalogIndex struct {
	profile          DialectProfile
	currentDB        string
	currentSchema    string
	tablesLoaded     bool
	visibleDBs       map[string]struct{}
	visibleSchemas   map[string]struct{}
	byFullKey        map[string]*CatalogTable // db\x00schema\x00table
	byDBTable        map[string]*CatalogTable // db\x00table
	byBareTable      map[string]*CatalogTable // table (current DB preferred)
	tablesInCurScope []*CatalogTable
}

var pseudoRecordQualifiers = keywordSet("excluded", "inserted", "deleted", "new", "old")

func buildCatalogIndex(catalog CatalogSnapshot, profile DialectProfile) *catalogIndex {
	idx := &catalogIndex{
		profile:        profile,
		currentDB:      strings.ToLower(strings.TrimSpace(catalog.CurrentDatabase)),
		currentSchema:  strings.ToLower(strings.TrimSpace(catalog.CurrentSchema)),
		tablesLoaded:   catalog.TablesLoaded,
		visibleDBs:     make(map[string]struct{}, len(catalog.VisibleDBs)+1),
		visibleSchemas: make(map[string]struct{}, 8),
		byFullKey:      make(map[string]*CatalogTable, len(catalog.Tables)),
		byDBTable:      make(map[string]*CatalogTable, len(catalog.Tables)),
		byBareTable:    make(map[string]*CatalogTable, len(catalog.Tables)),
	}
	for _, db := range catalog.VisibleDBs {
		if n := strings.ToLower(strings.TrimSpace(db)); n != "" {
			idx.visibleDBs[n] = struct{}{}
		}
	}
	if idx.currentDB != "" {
		idx.visibleDBs[idx.currentDB] = struct{}{}
	}
	if idx.currentSchema != "" {
		idx.visibleSchemas[idx.currentSchema] = struct{}{}
	}

	for i := range catalog.Tables {
		tbl := &catalog.Tables[i]
		dbKey := strings.ToLower(strings.TrimSpace(tbl.Database))
		schKey := strings.ToLower(strings.TrimSpace(tbl.Schema))
		nameKey := strings.ToLower(strings.TrimSpace(tbl.Name))
		if schKey == "" && strings.Contains(nameKey, ".") {
			parts := strings.SplitN(nameKey, ".", 2)
			schKey = strings.TrimSpace(parts[0])
			nameKey = strings.TrimSpace(parts[1])
		}
		if nameKey == "" {
			continue
		}
		if schKey != "" {
			idx.visibleSchemas[schKey] = struct{}{}
		}
		fullKey := dbKey + "\x00" + schKey + "\x00" + nameKey
		idx.byFullKey[fullKey] = mergeCatalogTableEntry(idx.byFullKey[fullKey], tbl)

		dbTblKey := dbKey + "\x00" + nameKey
		if existing, ok := idx.byDBTable[dbTblKey]; !ok || (schKey == idx.currentSchema && existing.Schema != tbl.Schema) || (!existing.ColumnsLoaded && tbl.ColumnsLoaded) {
			idx.byDBTable[dbTblKey] = mergeCatalogTableEntry(existing, tbl)
		}

		isCurDB := idx.currentDB == "" || dbKey == "" || dbKey == idx.currentDB
		if isCurDB {
			if existing, ok := idx.byBareTable[nameKey]; !ok || (schKey == idx.currentSchema) || (!existing.ColumnsLoaded && tbl.ColumnsLoaded) {
				idx.byBareTable[nameKey] = mergeCatalogTableEntry(existing, tbl)
			}
			idx.tablesInCurScope = append(idx.tablesInCurScope, tbl)
		} else if _, ok := idx.byBareTable[nameKey]; !ok {
			idx.byBareTable[nameKey] = tbl
		}
	}
	return idx
}

func mergeCatalogTableEntry(existing, incoming *CatalogTable) *CatalogTable {
	if existing == nil {
		return incoming
	}
	if !existing.ColumnsLoaded && incoming.ColumnsLoaded {
		return incoming
	}
	return existing
}

func (c *catalogIndex) lookupTable(dbName, schemaName, tableName string) (*CatalogTable, bool) {
	dbKey := strings.ToLower(strings.TrimSpace(dbName))
	schKey := strings.ToLower(strings.TrimSpace(schemaName))
	tblKey := strings.ToLower(strings.TrimSpace(tableName))
	if tblKey == "" {
		return nil, false
	}
	// Strip schema prefix embedded in tableName (e.g. `public.users`).
	if schKey == "" && strings.Contains(tblKey, ".") {
		parts := strings.SplitN(tblKey, ".", 2)
		schKey = strings.TrimSpace(parts[0])
		tblKey = strings.TrimSpace(parts[1])
	}
	if dbKey == "" {
		dbKey = c.currentDB
	}
	if schKey != "" {
		if t, ok := c.byFullKey[dbKey+"\x00"+schKey+"\x00"+tblKey]; ok {
			return t, true
		}
		if t, ok := c.byFullKey["\x00"+schKey+"\x00"+tblKey]; ok {
			return t, true
		}
	}
	if c.currentSchema != "" {
		if t, ok := c.byFullKey[dbKey+"\x00"+c.currentSchema+"\x00"+tblKey]; ok {
			return t, true
		}
	}
	if dbKey != "" {
		if t, ok := c.byDBTable[dbKey+"\x00"+tblKey]; ok {
			return t, true
		}
	}
	if t, ok := c.byBareTable[tblKey]; ok {
		return t, true
	}
	return nil, false
}

func (c *catalogIndex) isDBOrSchema(name string) bool {
	key := strings.ToLower(strings.TrimSpace(name))
	if key == "" {
		return false
	}
	if _, ok := c.visibleDBs[key]; ok {
		return true
	}
	if _, ok := c.visibleSchemas[key]; ok {
		return true
	}
	if _, ok := commonSystemSchemas[key]; ok {
		return true
	}
	return false
}

// ValidateStatementSemantics performs schema-aware semantic diagnostics on one statement.
func ValidateStatementSemantics(stmt Statement, scope *Scope, catalog *catalogIndex, profile DialectProfile) []Diagnostic {
	if scope == nil || len(stmt.Tokens) == 0 {
		return nil
	}
	var diags []Diagnostic

	// 1) Safety lint: UPDATE / DELETE without WHERE clause.
	if !stmt.IsProcedural {
		if d, ok := checkDangerousDMLWithoutWhere(stmt.Tokens); ok {
			diags = append(diags, d)
		}
	}

	// 2) Walk scopes recursively for table/qualifier/column/ambiguity checks.
	validateScopeSemantics(scope, catalog, profile, &diags)
	return diags
}

func checkDangerousDMLWithoutWhere(tokens []Token) (Diagnostic, bool) {
	if len(tokens) < 2 || tokens[0].Kind != TokenIdent {
		return Diagnostic{}, false
	}
	first := tokens[0].Lower
	if first != "update" && first != "delete" {
		return Diagnostic{}, false
	}
	depth := 0
	for i := 1; i < len(tokens); i++ {
		switch tokens[i].Kind {
		case TokenLParen:
			depth++
		case TokenRParen:
			if depth > 0 {
				depth--
			}
		case TokenIdent:
			if depth == 0 && (tokens[i].Lower == "where" || tokens[i].Lower == "limit") {
				return Diagnostic{}, false
			}
		}
	}
	op := strings.ToUpper(first)
	return Diagnostic{
		Range:    tokens[0].Range,
		Severity: SeverityWarning,
		Code:     "dml_without_where",
		Source:   "gonavi-sql",
		Message:  fmt.Sprintf("%s statement has no WHERE clause and may affect all rows", op),
		Params:   map[string]string{"operation": op},
	}, true
}

func validateScopeSemantics(scope *Scope, catalog *catalogIndex, profile DialectProfile, diags *[]Diagnostic) {
	visibleBindings := scope.VisibleBindings(profile)
	validateUnknownTables(scope, catalog, profile, diags)
	validateQualifierRefs(scope, visibleBindings, catalog, profile, diags)
	validateAmbiguousColumns(scope, catalog, profile, diags)
	for _, child := range scope.Children {
		validateScopeSemantics(child, catalog, profile, diags)
	}
}

func validateUnknownTables(scope *Scope, catalog *catalogIndex, profile DialectProfile, diags *[]Diagnostic) {
	if !catalog.tablesLoaded {
		return
	}
	for _, b := range scope.Bindings {
		if b.Kind != "table" || b.Table == "" {
			continue
		}
		// SQL Server local/global temporary tables (`#temp`, `##temp`) are session-scoped and not in permanent catalog metadata.
		if profile.Family == FamilySQLServer && strings.HasPrefix(b.Table, "#") {
			continue
		}
		// T-SQL `UPDATE alias SET ... FROM real_table alias` puts the FROM alias after UPDATE.
		if b.Database == "" && b.Schema == "" && b.Alias == "" && isAliasDefinedInScope(scope, b.Table, b.TableQuoted, profile) {
			continue
		}
		if b.Database != "" && catalog.currentDB != "" && !strings.EqualFold(b.Database, catalog.currentDB) {
			continue
		}
		if profile.IsSystemSchemaOrTable(b.Schema, b.Table) || profile.IsSystemSchemaOrTable(b.Database, b.Table) {
			continue
		}
		if _, ok := catalog.lookupTable(b.Database, b.Schema, b.Table); ok {
			continue
		}
		d := Diagnostic{
			Range: b.TableRange, Severity: SeverityWarning, Code: "unknown_table", Source: "gonavi-sql",
			Message: fmt.Sprintf("Table or view '%s' not found in current database metadata", b.Table),
			Params:  map[string]string{"table": b.Table},
		}
		if closest := findClosestTableName(b.Table, catalog.tablesInCurScope); closest != "" {
			d.QuickFixes = []QuickFix{{
				Title: fmt.Sprintf("Replace '%s' with '%s'", b.Table, closest), TitleCode: "sql_lsp.fix.replace_with",
				Params: map[string]string{"actual": b.Table, "expected": closest},
				Edits:  []TextEdit{{Range: b.TableRange, NewText: closest}},
			}}
		}
		*diags = append(*diags, d)
	}
}

func isAliasDefinedInScope(scope *Scope, name string, quoted bool, profile DialectProfile) bool {
	target := profile.NormalizeIdentifier(name, quoted)
	if target == "" {
		return false
	}
	for _, other := range scope.Bindings {
		if other.Alias != "" && profile.NormalizeIdentifier(other.Alias, other.AliasQuoted) == target {
			return true
		}
	}
	return false
}

func validateQualifierRefs(scope *Scope, visibleBindings []TableBinding, catalog *catalogIndex, profile DialectProfile, diags *[]Diagnostic) {
	for _, ref := range scope.QualifierRefs {
		if ref.InTableSource {
			continue
		}
		binding, found := scope.LookupBinding(ref.Qualifier, ref.QualifierQuoted, profile)
		if !found {
			if len(visibleBindings) == 0 || catalog.isDBOrSchema(ref.Qualifier) || profile.IsSystemSchemaOrTable(ref.Qualifier, ref.Member) {
				continue
			}
			if _, ok := pseudoRecordQualifiers[strings.ToLower(ref.Qualifier)]; ok {
				continue
			}
			d := Diagnostic{
				Range: ref.QualifierRange, Severity: SeverityError, Code: "unknown_qualifier", Source: "gonavi-sql",
				Message: fmt.Sprintf("Unknown table or alias '%s' in the current SQL statement", ref.Qualifier),
				Params:  map[string]string{"qualifier": ref.Qualifier},
			}
			for _, candidate := range rankScopeAliasSuggestions(ref.Qualifier, visibleBindings, 3) {
				d.QuickFixes = append(d.QuickFixes, QuickFix{
					Title: fmt.Sprintf("Replace '%s' with '%s'", ref.Qualifier, candidate), TitleCode: "sql_lsp.fix.replace_with",
					Params: map[string]string{"actual": ref.Qualifier, "expected": candidate},
					Edits:  []TextEdit{{Range: ref.QualifierRange, NewText: candidate}},
				})
			}
			*diags = append(*diags, d)
			continue
		}
		if !ref.HasMember || ref.Member == "*" || ref.Member == "" {
			continue
		}
		if _, pseudo := profile.PseudoColumns[strings.ToLower(ref.Member)]; pseudo {
			continue
		}
		cols, complete := resolveBindingColumns(binding, catalog, profile, 0)
		if !complete || len(cols) == 0 || columnListContains(cols, ref.Member, ref.MemberQuoted, profile) {
			continue
		}
		d := Diagnostic{
			Range: ref.MemberRange, Severity: SeverityError, Code: "unknown_column", Source: "gonavi-sql",
			Message: fmt.Sprintf("Column '%s' does not exist on '%s'", ref.Member, binding.LookupName()),
			Params:  map[string]string{"column": ref.Member, "target": binding.LookupName()},
		}
		if closest := findClosestColumnName(ref.Member, cols); closest != "" {
			d.QuickFixes = []QuickFix{{
				Title: fmt.Sprintf("Replace '%s' with '%s'", ref.Member, closest), TitleCode: "sql_lsp.fix.replace_with",
				Params: map[string]string{"actual": ref.Member, "expected": closest},
				Edits:  []TextEdit{{Range: ref.MemberRange, NewText: closest}},
			}}
		}
		*diags = append(*diags, d)
	}
}

func validateAmbiguousColumns(scope *Scope, catalog *catalogIndex, profile DialectProfile, diags *[]Diagnostic) {
	if len(scope.Bindings) < 2 || len(scope.BareColumnRefs) == 0 {
		return
	}
	type bindingCols struct {
		name string
		cols []CatalogColumn
	}
	var loaded []bindingCols
	for _, b := range scope.Bindings {
		if cols, ok := resolveBindingColumns(b, catalog, profile, 0); ok && len(cols) > 0 {
			loaded = append(loaded, bindingCols{name: b.LookupName(), cols: cols})
		}
	}
	if len(loaded) < 2 {
		return
	}
	for _, bare := range scope.BareColumnRefs {
		var owners []string
		for _, bc := range loaded {
			if columnListContains(bc.cols, bare.Name, bare.Quoted, profile) {
				owners = append(owners, bc.name)
			}
		}
		if len(owners) < 2 {
			continue
		}
		d := Diagnostic{
			Range: bare.Range, Severity: SeverityWarning, Code: "ambiguous_column", Source: "gonavi-sql",
			Message: fmt.Sprintf("Column '%s' is ambiguous across %s", bare.Name, strings.Join(owners, ", ")),
			Params:  map[string]string{"column": bare.Name, "targets": strings.Join(owners, ", ")},
		}
		for _, owner := range owners[:min(len(owners), 3)] {
			qualified := owner + "." + bare.Name
			d.QuickFixes = append(d.QuickFixes, QuickFix{
				Title: fmt.Sprintf("Qualify as '%s'", qualified), TitleCode: "sql_lsp.fix.qualify_column",
				Params: map[string]string{"qualified": qualified},
				Edits:  []TextEdit{{Range: bare.Range, NewText: qualified}},
			})
		}
		*diags = append(*diags, d)
	}
}

func resolveBindingColumns(binding TableBinding, catalog *catalogIndex, profile DialectProfile, depth int) ([]CatalogColumn, bool) {
	if depth > 4 {
		return nil, false
	}
	if binding.Kind == "table" {
		tbl, ok := catalog.lookupTable(binding.Database, binding.Schema, binding.Table)
		if !ok || !tbl.ColumnsLoaded {
			return nil, false
		}
		return tbl.Columns, true
	}

	// CTE or derived table: collect explicitly inferred columns + expand any `SELECT a.*` star sources.
	var cols []CatalogColumn
	seen := make(map[string]struct{})
	addCol := func(c CatalogColumn) {
		key := strings.ToLower(strings.TrimSpace(c.Name))
		if key == "" {
			return
		}
		if _, dup := seen[key]; dup {
			return
		}
		seen[key] = struct{}{}
		cols = append(cols, c)
	}
	for _, name := range binding.DerivedColumns {
		addCol(CatalogColumn{Name: name})
	}
	complete := true
	if len(binding.StarAliases) > 0 && binding.SourceScope != nil {
		for _, star := range binding.StarAliases {
			if star == "*" {
				if len(binding.SourceScope.Bindings) == 0 {
					complete = false
					continue
				}
				for _, inner := range binding.SourceScope.Bindings {
					innerCols, ok := resolveBindingColumns(inner, catalog, profile, depth+1)
					if !ok {
						complete = false
						continue
					}
					for _, c := range innerCols {
						addCol(c)
					}
				}
			} else if inner, ok := binding.SourceScope.LookupBinding(star, false, profile); ok {
				innerCols, loaded := resolveBindingColumns(inner, catalog, profile, depth+1)
				if !loaded {
					complete = false
					continue
				}
				for _, c := range innerCols {
					addCol(c)
				}
			} else {
				complete = false
			}
		}
	}
	if len(cols) == 0 {
		return nil, false
	}
	return cols, complete
}

func columnListContains(cols []CatalogColumn, name string, quoted bool, profile DialectProfile) bool {
	target := profile.NormalizeIdentifier(name, quoted)
	for _, c := range cols {
		if profile.CaseSensitiveQuotedIdent && quoted {
			if c.Name == name {
				return true
			}
		}
		if strings.ToLower(strings.TrimSpace(c.Name)) == strings.ToLower(target) {
			return true
		}
	}
	return false
}

func findClosestColumnName(actual string, cols []CatalogColumn) string {
	target := strings.ToLower(strings.TrimSpace(actual))
	if target == "" {
		return ""
	}
	bestName := ""
	bestDist := maxFuzzyDistance(len(target)) + 1
	for _, c := range cols {
		cand := strings.ToLower(c.Name)
		if cand == "" {
			continue
		}
		if d := levenshtein(target, cand); d < bestDist {
			bestDist = d
			bestName = c.Name
		}
	}
	return bestName
}

func findClosestTableName(actual string, tables []*CatalogTable) string {
	target := strings.ToLower(strings.TrimSpace(actual))
	if target == "" {
		return ""
	}
	bestName := ""
	bestDist := maxFuzzyDistance(len(target)) + 1
	for _, t := range tables {
		if strings.HasPrefix(t.Name, "/") {
			continue
		}
		if d := levenshtein(target, strings.ToLower(t.Name)); d < bestDist {
			bestDist = d
			bestName = t.Name
		}
	}
	return bestName
}

func rankScopeAliasSuggestions(actual string, bindings []TableBinding, limit int) []string {
	target := strings.ToLower(strings.TrimSpace(actual))
	type scored struct {
		name string
		dist int
	}
	var list []scored
	seen := make(map[string]struct{})
	for _, b := range bindings {
		name := b.LookupName()
		if name == "" {
			continue
		}
		key := strings.ToLower(name)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		list = append(list, scored{name: name, dist: levenshtein(target, key)})
	}
	// Simple insertion sort (typically < 10 bindings per statement).
	for i := 1; i < len(list); i++ {
		for j := i; j > 0 && list[j].dist < list[j-1].dist; j-- {
			list[j], list[j-1] = list[j-1], list[j]
		}
	}
	out := make([]string, 0, min(limit, len(list)))
	for i := 0; i < len(list) && i < limit; i++ {
		out = append(out, list[i].name)
	}
	return out
}

func maxFuzzyDistance(wordLen int) int {
	if wordLen <= 2 {
		return 1
	}
	if wordLen <= 6 {
		return 2
	}
	return 3
}

func levenshtein(a, b string) int {
	ra, rb := []rune(a), []rune(b)
	if len(ra) == 0 {
		return len(rb)
	}
	if len(rb) == 0 {
		return len(ra)
	}
	if absInt(len(ra)-len(rb)) > 4 {
		return 99
	}
	prev := make([]int, len(rb)+1)
	curr := make([]int, len(rb)+1)
	for j := range prev {
		prev[j] = j
	}
	for i := 1; i <= len(ra); i++ {
		curr[0] = i
		for j := 1; j <= len(rb); j++ {
			cost := 1
			if ra[i-1] == rb[j-1] {
				cost = 0
			}
			curr[j] = min(prev[j]+1, min(curr[j-1]+1, prev[j-1]+cost))
		}
		prev, curr = curr, prev
	}
	return prev[len(rb)]
}
