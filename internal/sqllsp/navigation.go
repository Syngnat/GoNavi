package sqllsp

import (
	"fmt"
	"strings"
)

// FindDefinition resolves Go-to-Definition for an alias or CTE strictly within its enclosing statement.
func FindDefinition(req PositionRequest, profile DialectProfile) DefinitionResponse {
	if !profile.IsSQL {
		return DefinitionResponse{}
	}
	offset := PositionToByteOffset(req.SQL, req.Line, req.Column)
	lexed := Lex(req.SQL, profile)
	stmts := SplitStatements(req.SQL, lexed.Tokens, profile)
	stmt, ok := statementAtOffset(stmts, offset, req.Line)
	if !ok {
		return DefinitionResponse{}
	}
	tok, foundTok := tokenAtOffset(stmt.Tokens, offset)
	if !foundTok || (tok.Kind != TokenIdent && tok.Kind != TokenQuotedIdent) {
		return DefinitionResponse{}
	}

	rootScope := BuildStatementScope(stmt, profile)
	activeScope := rootScope.ScopeAtOffset(offset)
	binding, found := activeScope.LookupBinding(tok.Value, tok.Kind == TokenQuotedIdent, profile)
	if !found {
		return DefinitionResponse{}
	}

	targetRange := binding.AliasRange
	kind := "alias"
	if binding.Kind == "cte" {
		if cte, ok := activeScope.lookupCTE(binding.Table, binding.TableQuoted, profile); ok {
			targetRange = cte.AliasRange
		} else {
			targetRange = binding.TableRange
		}
		kind = "cte"
	} else if targetRange.StartLine == 0 {
		targetRange = binding.TableRange
		kind = binding.Kind
	}
	if targetRange.StartLine == 0 {
		return DefinitionResponse{}
	}

	targetTable := binding.Table
	if binding.Database != "" {
		targetTable = binding.Database + "." + binding.Table
	} else if binding.Schema != "" {
		targetTable = binding.Schema + "." + binding.Table
	}

	return DefinitionResponse{
		Found:       true,
		Kind:        kind,
		Name:        binding.LookupName(),
		TargetTable: targetTable,
		TargetRange: targetRange,
	}
}

// ResolveHover returns scope-aware hover metadata for an alias, CTE, or derived table at cursor.
func ResolveHover(req PositionRequest, profile DialectProfile) HoverResponse {
	if !profile.IsSQL {
		return HoverResponse{}
	}
	offset := PositionToByteOffset(req.SQL, req.Line, req.Column)
	lexed := Lex(req.SQL, profile)
	stmts := SplitStatements(req.SQL, lexed.Tokens, profile)
	stmt, ok := statementAtOffset(stmts, offset, req.Line)
	if !ok {
		return HoverResponse{}
	}
	tok, foundTok := tokenAtOffset(stmt.Tokens, offset)
	if !foundTok || (tok.Kind != TokenIdent && tok.Kind != TokenQuotedIdent) {
		return HoverResponse{}
	}

	rootScope := BuildStatementScope(stmt, profile)
	activeScope := rootScope.ScopeAtOffset(offset)
	binding, found := activeScope.LookupBinding(tok.Value, tok.Kind == TokenQuotedIdent, profile)
	if !found {
		return HoverResponse{}
	}
	// Only return hover for aliases, CTEs, and derived tables (physical table hover is handled by metadata/DDL provider).
	if binding.Kind == "table" && binding.Alias == "" {
		return HoverResponse{}
	}

	catalog := buildCatalogIndex(req.Catalog, profile)
	cols, _ := resolveBindingColumns(binding, catalog, profile, 0)
	colNames := make([]string, 0, min(len(cols), 24))
	for i := 0; i < len(cols) && i < 24; i++ {
		colNames = append(colNames, cols[i].Name)
	}

	targetTable := binding.Table
	if binding.Database != "" {
		targetTable = binding.Database + "." + binding.Table
	} else if binding.Schema != "" {
		targetTable = binding.Schema + "." + binding.Table
	}

	kind := binding.Kind
	if binding.Kind == "table" && binding.Alias != "" {
		kind = "alias"
	}
	title := fmt.Sprintf("%s → %s", binding.LookupName(), targetTable)
	if kind == "cte" {
		title = fmt.Sprintf("CTE %s", binding.Table)
	} else if kind == "derived" {
		title = fmt.Sprintf("Subquery %s", binding.Alias)
	}

	return HoverResponse{
		Found:       true,
		Range:       tok.Range,
		Kind:        kind,
		Name:        binding.LookupName(),
		Title:       title,
		TargetTable: targetTable,
		Columns:     colNames,
		Statement:   stmt.Index + 1,
	}
}

// RenameSymbol computes all text edits to rename an alias or CTE strictly within its lexical scope.
func RenameSymbol(req RenameRequest, profile DialectProfile) RenameResponse {
	if !profile.IsSQL || strings.TrimSpace(req.NewName) == "" {
		return RenameResponse{}
	}
	offset := PositionToByteOffset(req.SQL, req.Line, req.Column)
	lexed := Lex(req.SQL, profile)
	stmts := SplitStatements(req.SQL, lexed.Tokens, profile)
	stmt, ok := statementAtOffset(stmts, offset, req.Line)
	if !ok {
		return RenameResponse{}
	}
	tok, foundTok := tokenAtOffset(stmt.Tokens, offset)
	if !foundTok || (tok.Kind != TokenIdent && tok.Kind != TokenQuotedIdent) {
		return RenameResponse{}
	}

	rootScope := BuildStatementScope(stmt, profile)
	activeScope := rootScope.ScopeAtOffset(offset)
	targetKey := profile.NormalizeIdentifier(tok.Value, tok.Kind == TokenQuotedIdent)

	// Locate the defining scope & binding for this alias or CTE.
	defScope, binding, kind, found := findDefiningScopeForSymbol(activeScope, targetKey, profile)
	if !found {
		return RenameResponse{}
	}

	var edits []TextEdit
	seenRange := make(map[Range]struct{})
	addEdit := func(rng Range) {
		if rng.StartLine == 0 {
			return
		}
		if _, dup := seenRange[rng]; dup {
			return
		}
		seenRange[rng] = struct{}{}
		edits = append(edits, TextEdit{Range: rng, NewText: req.NewName})
	}

	if kind == "cte" {
		addEdit(binding.AliasRange)
		collectCTERenameEdits(defScope, targetKey, profile, true, addEdit)
	} else {
		addEdit(binding.AliasRange)
		collectAliasRenameEdits(defScope, targetKey, profile, true, addEdit)
	}

	if len(edits) == 0 {
		return RenameResponse{}
	}
	return RenameResponse{
		Found:   true,
		Kind:    kind,
		OldName: binding.LookupName(),
		Edits:   edits,
	}
}

func findDefiningScopeForSymbol(active *Scope, targetKey string, profile DialectProfile) (*Scope, TableBinding, string, bool) {
	for cur := active; cur != nil; cur = cur.Parent {
		for _, b := range cur.Bindings {
			if b.Alias != "" && profile.NormalizeIdentifier(b.Alias, b.AliasQuoted) == targetKey {
				return cur, b, "alias", true
			}
		}
		for _, cte := range cur.CTEs {
			if profile.NormalizeIdentifier(cte.Table, cte.TableQuoted) == targetKey {
				return cur, cte, "cte", true
			}
		}
	}
	return nil, TableBinding{}, "", false
}

func collectAliasRenameEdits(scope *Scope, targetKey string, profile DialectProfile, isDefining bool, addEdit func(Range)) {
	// If a child scope declares its own alias with the same name, stop recursing into it (lexical shadowing).
	if !isDefining {
		for _, b := range scope.Bindings {
			if b.Alias != "" && profile.NormalizeIdentifier(b.Alias, b.AliasQuoted) == targetKey {
				return
			}
		}
	}
	for _, ref := range scope.QualifierRefs {
		if ref.InTableSource {
			continue
		}
		if profile.NormalizeIdentifier(ref.Qualifier, ref.QualifierQuoted) == targetKey {
			addEdit(ref.QualifierRange)
		}
	}
	for _, child := range scope.Children {
		collectAliasRenameEdits(child, targetKey, profile, false, addEdit)
	}
}

func collectCTERenameEdits(scope *Scope, targetKey string, profile DialectProfile, isDefining bool, addEdit func(Range)) {
	if !isDefining {
		for _, cte := range scope.CTEs {
			if profile.NormalizeIdentifier(cte.Table, cte.TableQuoted) == targetKey {
				return
			}
		}
	}
	for _, b := range scope.Bindings {
		if b.Kind == "cte" && profile.NormalizeIdentifier(b.Table, b.TableQuoted) == targetKey {
			addEdit(b.TableRange)
		}
	}
	for _, ref := range scope.QualifierRefs {
		if ref.InTableSource {
			continue
		}
		if profile.NormalizeIdentifier(ref.Qualifier, ref.QualifierQuoted) == targetKey {
			// Only rename `cte.col` if not shadowed by an explicit table alias of the same name.
			if b, ok := scope.LookupBinding(ref.Qualifier, ref.QualifierQuoted, profile); ok && b.Kind == "cte" && b.Alias == "" {
				addEdit(ref.QualifierRange)
			}
		}
	}
	for _, child := range scope.Children {
		collectCTERenameEdits(child, targetKey, profile, false, addEdit)
	}
}

func tokenAtOffset(tokens []Token, offset int) (Token, bool) {
	for _, tok := range tokens {
		if offset >= tok.StartOffset && offset <= tok.EndOffset {
			return tok, true
		}
	}
	return Token{}, false
}
