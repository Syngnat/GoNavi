package app

import (
	"context"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/sqllsp"
)

var sharedSQLLSPService = sqllsp.NewService()

var sqlLSPWebRPCMethodNames = []string{
	"SQLAnalyze",
	"SQLComplete",
	"SQLDefinition",
	"SQLHover",
	"SQLRename",
	"SQLSelectionRange",
}

func withSQLLSPContextHandlers(a *App, handlers map[string]any) map[string]any {
	handlers["SQLAnalyze"] = func(ctx context.Context, req sqllsp.AnalyzeRequest) connection.QueryResult {
		return a.sqlAnalyzeContext(ctx, req)
	}
	handlers["SQLComplete"] = func(ctx context.Context, req sqllsp.CompleteRequest) connection.QueryResult {
		return a.sqlCompleteContext(ctx, req)
	}
	handlers["SQLDefinition"] = func(ctx context.Context, req sqllsp.PositionRequest) connection.QueryResult {
		return a.sqlDefinitionContext(ctx, req)
	}
	handlers["SQLHover"] = func(ctx context.Context, req sqllsp.PositionRequest) connection.QueryResult {
		return a.sqlHoverContext(ctx, req)
	}
	handlers["SQLRename"] = func(ctx context.Context, req sqllsp.RenameRequest) connection.QueryResult {
		return a.sqlRenameContext(ctx, req)
	}
	handlers["SQLSelectionRange"] = func(ctx context.Context, req sqllsp.SelectionRangeRequest) connection.QueryResult {
		return a.sqlSelectionRangeContext(ctx, req)
	}
	return handlers
}

// SQLAnalyze runs embedded multi-dialect SQL syntax & metadata-aware semantic diagnostics.
func (a *App) SQLAnalyze(req sqllsp.AnalyzeRequest) connection.QueryResult {
	return a.sqlAnalyzeContext(a.sqlLSPParentContext(), req)
}

func (a *App) sqlAnalyzeContext(ctx context.Context, req sqllsp.AnalyzeRequest) connection.QueryResult {
	resp := sharedSQLLSPService.Analyze(ctx, req)
	a.localizeSQLLSPDiagnostics(resp.Diagnostics)
	return connection.QueryResult{
		Success: true,
		Data:    resp,
	}
}

// SQLComplete resolves scope-isolated SQL completions (aliases, CTEs, derived tables, columns).
func (a *App) SQLComplete(req sqllsp.CompleteRequest) connection.QueryResult {
	return a.sqlCompleteContext(a.sqlLSPParentContext(), req)
}

func (a *App) sqlCompleteContext(ctx context.Context, req sqllsp.CompleteRequest) connection.QueryResult {
	resp := sharedSQLLSPService.Complete(ctx, req)
	return connection.QueryResult{
		Success: true,
		Data:    resp,
	}
}

// SQLDefinition resolves Go-to-Definition for SQL aliases and CTEs inside the active statement.
func (a *App) SQLDefinition(req sqllsp.PositionRequest) connection.QueryResult {
	return a.sqlDefinitionContext(a.sqlLSPParentContext(), req)
}

func (a *App) sqlDefinitionContext(ctx context.Context, req sqllsp.PositionRequest) connection.QueryResult {
	resp := sharedSQLLSPService.Definition(ctx, req)
	return connection.QueryResult{
		Success: true,
		Data:    resp,
	}
}

// SQLHover resolves scope-aware hover metadata for SQL aliases, CTEs, and derived tables.
func (a *App) SQLHover(req sqllsp.PositionRequest) connection.QueryResult {
	return a.sqlHoverContext(a.sqlLSPParentContext(), req)
}

func (a *App) sqlHoverContext(ctx context.Context, req sqllsp.PositionRequest) connection.QueryResult {
	resp := sharedSQLLSPService.Hover(ctx, req)
	return connection.QueryResult{
		Success: true,
		Data:    resp,
	}
}

// SQLRename computes statement-scoped rename edits for SQL aliases and CTEs.
func (a *App) SQLRename(req sqllsp.RenameRequest) connection.QueryResult {
	return a.sqlRenameContext(a.sqlLSPParentContext(), req)
}

func (a *App) sqlRenameContext(ctx context.Context, req sqllsp.RenameRequest) connection.QueryResult {
	resp := sharedSQLLSPService.Rename(ctx, req)
	return connection.QueryResult{
		Success: true,
		Data:    resp,
	}
}

// SQLSelectionRange resolves nested semantic selection ranges for Monaco Smart Select.
func (a *App) SQLSelectionRange(req sqllsp.SelectionRangeRequest) connection.QueryResult {
	return a.sqlSelectionRangeContext(a.sqlLSPParentContext(), req)
}

func (a *App) sqlSelectionRangeContext(ctx context.Context, req sqllsp.SelectionRangeRequest) connection.QueryResult {
	resp := sharedSQLLSPService.SelectionRange(ctx, req)
	return connection.QueryResult{
		Success: true,
		Data:    resp,
	}
}

func (a *App) sqlLSPParentContext() context.Context {
	if a != nil && a.ctx != nil {
		return a.ctx
	}
	return context.Background()
}

func (a *App) localizeSQLLSPDiagnostics(diags []sqllsp.Diagnostic) {
	if a == nil || len(diags) == 0 {
		return
	}
	for i := range diags {
		key := "sql_lsp.diag." + diags[i].Code
		if localized := a.appText(key, stringMapToAny(diags[i].Params)); localized != "" && localized != key {
			diags[i].Message = localized
		}
		for j := range diags[i].QuickFixes {
			fixKey := diags[i].QuickFixes[j].TitleCode
			if fixKey == "" {
				continue
			}
			if localized := a.appText(fixKey, stringMapToAny(diags[i].QuickFixes[j].Params)); localized != "" && localized != fixKey {
				diags[i].QuickFixes[j].Title = localized
			}
		}
	}
}

func stringMapToAny(in map[string]string) map[string]any {
	if len(in) == 0 {
		return nil
	}
	out := make(map[string]any, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}
