package sqllsp

import "context"

const (
	// MaxAnalyzeBytes caps full-document diagnostics so multi-megabyte SQL dumps
	// never stall the Go heap or Monaco markers.
	MaxAnalyzeBytes = 256 * 1024
	// MaxDiagnosticsPerDocument caps reported markers to keep Monaco responsive.
	MaxDiagnosticsPerDocument = 100
)

// Service is the thread-safe, stateless embedded SQL Language Service.
// Stateless execution ensures zero per-tab memory retention and predictable GC.
type Service struct{}

// NewService constructs a GoNavi SQL Language Service instance.
func NewService() *Service {
	return &Service{}
}

// Analyze performs lexical, multi-statement, syntax, and metadata-aware semantic diagnostics.
func (s *Service) Analyze(ctx context.Context, req AnalyzeRequest) AnalyzeResponse {
	profile := ResolveDialect(req.Dialect, req.Driver, req.OceanBaseProtocol)
	resp := AnalyzeResponse{
		Dialect:     profile.Canonical,
		Family:      profile.Family,
		Supported:   profile.IsSQL,
		Diagnostics: []Diagnostic{},
	}
	if !profile.IsSQL || req.SQL == "" {
		return resp
	}
	if ctx != nil && ctx.Err() != nil {
		return resp
	}
	if len(req.SQL) > MaxAnalyzeBytes {
		resp.Truncated = true
		return resp
	}

	lexed := Lex(req.SQL, profile)
	diags := append([]Diagnostic(nil), lexed.Diagnostics...)

	stmts := SplitStatements(req.SQL, lexed.Tokens, profile)
	catalog := buildCatalogIndex(req.Catalog, profile)
	resp.Statements = make([]StatementSummary, 0, len(stmts))

	for _, stmt := range stmts {
		if ctx != nil && ctx.Err() != nil {
			break
		}
		scope := BuildStatementScope(stmt, profile)

		aliases := make([]string, 0, len(scope.Bindings))
		for _, b := range scope.Bindings {
			if name := b.LookupName(); name != "" {
				aliases = append(aliases, name)
			}
		}
		resp.Statements = append(resp.Statements, StatementSummary{
			Index:   stmt.Index,
			Range:   stmt.Range,
			Aliases: aliases,
		})

		diags = append(diags, ValidateStatementSyntax(stmt, scope, profile)...)
		diags = append(diags, ValidateStatementSemantics(stmt, scope, catalog, profile)...)
		if len(diags) >= MaxDiagnosticsPerDocument {
			diags = diags[:MaxDiagnosticsPerDocument]
			break
		}
	}

	resp.Diagnostics = deduplicateDiagnostics(diags)
	return resp
}

// Complete resolves strictly scope-isolated completions at cursor.
func (s *Service) Complete(ctx context.Context, req CompleteRequest) CompleteResponse {
	if ctx != nil && ctx.Err() != nil {
		return CompleteResponse{Context: "none"}
	}
	profile := ResolveDialect(req.Dialect, req.Driver, req.OceanBaseProtocol)
	return CompleteAt(req, profile)
}

// Definition resolves Go-to-Definition for aliases and CTEs inside the active statement.
func (s *Service) Definition(ctx context.Context, req PositionRequest) DefinitionResponse {
	if ctx != nil && ctx.Err() != nil {
		return DefinitionResponse{}
	}
	profile := ResolveDialect(req.Dialect, req.Driver, req.OceanBaseProtocol)
	return FindDefinition(req, profile)
}

// Hover returns scope-aware hover info for aliases, CTEs, and derived tables.
func (s *Service) Hover(ctx context.Context, req PositionRequest) HoverResponse {
	if ctx != nil && ctx.Err() != nil {
		return HoverResponse{}
	}
	profile := ResolveDialect(req.Dialect, req.Driver, req.OceanBaseProtocol)
	return ResolveHover(req, profile)
}

// Rename computes scope-isolated symbol rename edits for an alias or CTE.
func (s *Service) Rename(ctx context.Context, req RenameRequest) RenameResponse {
	if ctx != nil && ctx.Err() != nil {
		return RenameResponse{}
	}
	profile := ResolveDialect(req.Dialect, req.Driver, req.OceanBaseProtocol)
	return RenameSymbol(req, profile)
}

// SelectionRange computes nested semantic selection ranges (token -> brackets -> call -> statement -> document).
func (s *Service) SelectionRange(ctx context.Context, req SelectionRangeRequest) SelectionRangeResponse {
	if ctx != nil && ctx.Err() != nil {
		return SelectionRangeResponse{}
	}
	profile := ResolveDialect(req.Dialect, req.Driver, req.OceanBaseProtocol)
	return ComputeSelectionRanges(ctx, req, profile)
}

func deduplicateDiagnostics(in []Diagnostic) []Diagnostic {
	if len(in) <= 1 {
		return in
	}
	type diagKey struct {
		rng  Range
		code string
	}
	seen := make(map[diagKey]struct{}, len(in))
	out := make([]Diagnostic, 0, len(in))
	for _, d := range in {
		k := diagKey{rng: d.Range, code: d.Code}
		if _, dup := seen[k]; dup {
			continue
		}
		seen[k] = struct{}{}
		out = append(out, d)
	}
	return out
}
