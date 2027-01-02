package mcpserver

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/sqlsandbox"
	"GoNavi-Wails/internal/connection"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type analyzeSQLRiskArgs struct {
	ConnectionID  string `json:"connectionId,omitempty" jsonschema:"可选 get_connections 返回的连接 ID，用于自动识别数据库方言"`
	Dialect       string `json:"dialect,omitempty" jsonschema:"可选数据库方言（如 mysql、postgres、oracle、sqlserver），未传 connectionId 时使用"`
	SQL           string `json:"sql" jsonschema:"待评估锁表风险与影响范围的 DDL 或 DML 语句"`
	EstimatedRows int64  `json:"estimatedRows,omitempty" jsonschema:"可选预估影响或目标表总行数"`
}

type previewMutationArgs struct {
	ConnectionID string `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName       string `json:"dbName,omitempty" jsonschema:"可选数据库/Schema 名称"`
	SQL          string `json:"sql" jsonschema:"待预演的单条 UPDATE 或 DELETE 语句（纯只读投影试算，不产生真实写入与排他行锁）"`
	SampleRows   int    `json:"sampleRows,omitempty" jsonschema:"预演对比样本行数，默认 10，上限 50"`
}

type previewMutationResult struct {
	ConnectionID   string                       `json:"connectionId"`
	DBName         string                       `json:"dbName,omitempty"`
	Dialect        string                       `json:"dialect"`
	StatementKind  string                       `json:"statementKind"`
	TargetTable    string                       `json:"targetTable"`
	EstimatedRows  int64                        `json:"estimatedRows"`
	SampledRows    int                          `json:"sampledRows"`
	SimulationMode string                       `json:"simulationMode"`
	PrimaryKeys    []string                     `json:"primaryKeys,omitempty"`
	Risk           sqlsandbox.RiskReport        `json:"risk"`
	Diffs          []sqlsandbox.RowMutationDiff `json:"diffs"`
	UndoSQL        []string                     `json:"undoSql,omitempty"`
	MaskingApplied bool                         `json:"maskingApplied,omitempty"`
	Warnings       []string                     `json:"warnings,omitempty"`
}

// AnalyzeSQLRisk performs zero-row-read static DDL lock-table & DML blast-radius evaluation.
func (s *Service) AnalyzeSQLRisk(
	ctx context.Context,
	_ *mcp.CallToolRequest,
	args analyzeSQLRiskArgs,
) (*mcp.CallToolResult, sqlsandbox.RiskReport, error) {
	sqlText := strings.TrimSpace(args.SQL)
	if sqlText == "" {
		return toolError("sql 不能为空"), sqlsandbox.RiskReport{}, nil
	}
	dialect := strings.TrimSpace(args.Dialect)
	if connID := strings.TrimSpace(args.ConnectionID); connID != "" {
		view, errRes := s.resolveConnectionContext(ctx, connID)
		if errRes != nil {
			return errRes, sqlsandbox.RiskReport{}, nil
		}
		dialect = view.Config.Type
	}
	if dialect == "" {
		dialect = "mysql"
	}
	report := sqlsandbox.AnalyzeSQLRisk(dialect, sqlText, args.EstimatedRows)
	return textResult(formatRiskReportMarkdown(report)), report, nil
}

// PreviewMutation simulates a single UPDATE or DELETE via read-only SELECT
// projection to estimate affected rows, compute Before/After field diffs, and
// synthesize compensating Undo SQL without taking row X-locks or writing data.
func (s *Service) PreviewMutation(
	ctx context.Context,
	req *mcp.CallToolRequest,
	args previewMutationArgs,
) (*mcp.CallToolResult, previewMutationResult, error) {
	ctx, _ = withSQLAuditContext(ctx, req)
	view, errRes := s.resolveConnectionContext(ctx, args.ConnectionID)
	if errRes != nil {
		return errRes, previewMutationResult{}, nil
	}
	maskSettings, fence, fenceErr := s.effectiveResultMaskingForConnection(view)
	if fenceErr != nil {
		return toolError("加载隐私围栏与脱敏配置失败: %v", fenceErr), previewMutationResult{}, nil
	}
	if s.schemaOnlyServer || fence.Mode == ai.FenceModeSchemaOnly {
		return toolError("连接 %q 处于仅结构模式，禁止采样预演行数据；请改用 analyze_sql_risk 评估 DDL/DML 锁风险", view.Name), previewMutationResult{}, nil
	}

	sampleLimit := args.SampleRows
	if sampleLimit <= 0 {
		sampleLimit = 10
	}
	if sampleLimit > 50 {
		sampleLimit = 50
	}
	plan, err := sqlsandbox.ParseDMLPreviewPlan(view.Config.Type, args.SQL, sampleLimit)
	if err != nil {
		return toolError("解析写操作预演计划失败: %v", err), previewMutationResult{}, nil
	}

	dbName := effectiveDBName(args.DBName, view.Config)
	pkCols := s.detectTablePrimaryKeys(ctx, view.Config, dbName, plan.TableName)
	var warnings []string

	estimatedRows, countWarn := s.queryEstimatedAffectedRows(ctx, view, dbName, plan.CountSQL)
	if countWarn != "" {
		warnings = append(warnings, countWarn)
	}
	risk := sqlsandbox.AnalyzeSQLRisk(view.Config.Type, args.SQL, estimatedRows)

	previewRows, previewWarn := s.queryProjectedPreviewRows(ctx, view, dbName, plan.PreviewSQL, plan.Assignments, sampleLimit, maskSettings)
	if previewWarn != "" {
		warnings = append(warnings, previewWarn)
	}

	diffs, undoStmts := sqlsandbox.BuildDiffAndUndoFromProjectedRows(view.Config.Type, plan, pkCols, previewRows)
	if maskSettings.Enabled && maskSettings.ValuePIIDetection && len(undoStmts) > 0 {
		vault := ai.DefaultPIIPseudonymVault()
		for i, stmt := range undoStmts {
			undoStmts[i], _ = ai.ScrubTextPII(stmt, maskSettings.ConsistentPseudonyms, vault)
		}
		warnings = append(warnings, "当前连接启用了数据脱敏，Undo SQL 中的敏感字面量已替换为脱敏标记，仅作回滚结构模板参考")
	}

	out := previewMutationResult{
		ConnectionID:   view.ID,
		DBName:         dbName,
		Dialect:        view.Config.Type,
		StatementKind:  plan.StatementKind,
		TargetTable:    plan.TableName,
		EstimatedRows:  estimatedRows,
		SampledRows:    len(diffs),
		SimulationMode: "readonly_select_projection",
		PrimaryKeys:    pkCols,
		Risk:           risk,
		Diffs:          normalizeRowMutationDiffsForJSON(diffs),
		UndoSQL:        undoStmts,
		MaskingApplied: maskSettings.Enabled,
		Warnings:       warnings,
	}
	return textResult(formatPreviewMutationMarkdown(out)), out, nil
}

func normalizeRowMutationDiffsForJSON(diffs []sqlsandbox.RowMutationDiff) []sqlsandbox.RowMutationDiff {
	if len(diffs) == 0 {
		return diffs
	}
	out := make([]sqlsandbox.RowMutationDiff, len(diffs))
	for index, diff := range diffs {
		normalized := diff
		normalized.Identity = normalizeAnyMapForJSON(diff.Identity)
		normalized.Deleted = normalizeAnyMapForJSON(diff.Deleted)
		if len(diff.Changes) > 0 {
			changes := make([]sqlsandbox.FieldDiff, len(diff.Changes))
			for changeIdx, change := range diff.Changes {
				changes[changeIdx] = sqlsandbox.FieldDiff{
					Column: change.Column,
					Before: connection.NormalizeJSONFloats(change.Before),
					After:  connection.NormalizeJSONFloats(change.After),
				}
			}
			normalized.Changes = changes
		}
		out[index] = normalized
	}
	return out
}

func (s *Service) detectTablePrimaryKeys(ctx context.Context, cfg connection.ConnectionConfig, dbName, tableName string) []string {
	colRes := s.backend.DBGetColumns(ctx, cfg, dbName, tableName)
	if !colRes.Success {
		if idx := strings.LastIndex(tableName, "."); idx >= 0 {
			colRes = s.backend.DBGetColumns(ctx, cfg, dbName, tableName[idx+1:])
		}
	}
	if !colRes.Success {
		return nil
	}
	cols, err := decodeColumns(colRes.Data)
	if err != nil {
		return nil
	}
	var pks []string
	for _, c := range cols {
		keyUpper := strings.ToUpper(strings.TrimSpace(c.Key))
		if keyUpper == "PRI" || keyUpper == "PK" || strings.Contains(keyUpper, "PRIMARY") {
			pks = append(pks, c.Name)
		}
	}
	return pks
}

func (s *Service) queryEstimatedAffectedRows(
	ctx context.Context,
	view connection.SavedConnectionView,
	dbName string,
	countSQL string,
) (int64, string) {
	res, _ := s.executeAuthorizedSQL(ctx, view, dbName, countSQL, false, 1)
	if !res.Success {
		return 0, "估算影响行数失败: " + strings.TrimSpace(res.Message)
	}
	sets, err := decodeResultSets(res.Data)
	if err != nil || len(sets) == 0 || len(sets[0].Rows) == 0 {
		return 0, ""
	}
	for _, v := range sets[0].Rows[0] {
		switch n := v.(type) {
		case int64:
			return n, ""
		case int:
			return int64(n), ""
		case float64:
			return int64(n), ""
		case string:
			if parsed, pErr := strconv.ParseInt(strings.TrimSpace(n), 10, 64); pErr == nil {
				return parsed, ""
			}
		}
	}
	return 0, ""
}

func (s *Service) queryProjectedPreviewRows(
	ctx context.Context,
	view connection.SavedConnectionView,
	dbName string,
	previewSQL string,
	assignments []sqlsandbox.AssignmentExpr,
	limit int,
	maskSettings ai.ResultMaskingSettings,
) ([]map[string]any, string) {
	res, dialect := s.executeAuthorizedSQL(ctx, view, dbName, previewSQL, false, limit)
	if !res.Success {
		return nil, "采样预演前后对比失败: " + strings.TrimSpace(res.Message)
	}
	sets, err := decodeResultSets(res.Data)
	if err != nil || len(sets) == 0 {
		return nil, ""
	}
	if maskSettings.Enabled {
		if strings.TrimSpace(dialect) == "" {
			dialect = view.Config.Type
		}
		sets = maskResultSets(maskSettings, dialect, previewSQL, sets)
		if len(sets) > 0 && len(assignments) > 0 {
			normMask := ai.NormalizeResultMaskingSettings(maskSettings)
			full := maskFieldSet(normMask.FullMaskFields)
			partial := maskFieldSet(normMask.PartialMaskFields)
			for _, row := range sets[0].Rows {
				for idx, assign := range assignments {
					alias := "__gn_after_" + strconv.Itoa(idx)
					for k, val := range row {
						if strings.EqualFold(k, alias) {
							row[k] = maskResultCell(normMask, assign.Column, []string{assign.Column}, full, partial, val)
						}
					}
				}
			}
		}
	}
	if len(sets) == 0 {
		return nil, ""
	}
	return sets[0].Rows, ""
}

func formatRiskReportMarkdown(rep sqlsandbox.RiskReport) string {
	var b strings.Builder
	fmt.Fprintf(&b, "SQL 风险评估 [%s] · 语句类型=%s · 综合等级=%s", rep.Dialect, rep.StatementKind, strings.ToUpper(string(rep.Severity)))
	if rep.TargetTable != "" {
		fmt.Fprintf(&b, " · 目标对象=%s", rep.TargetTable)
	}
	b.WriteString("\n")
	for _, f := range rep.Findings {
		fmt.Fprintf(&b, "- [%s] %s：%s", strings.ToUpper(string(f.Severity)), f.Title, f.Detail)
		if f.SafeSuggestion != "" {
			fmt.Fprintf(&b, "（建议：%s）", f.SafeSuggestion)
		}
		b.WriteString("\n")
	}
	return strings.TrimSpace(b.String())
}

func formatPreviewMutationMarkdown(out previewMutationResult) string {
	var b strings.Builder
	fmt.Fprintf(&b, "写操作零锁沙箱预演 [%s · %s]：预计影响 %d 行，已抽样 %d 行对比（风险等级：%s）\n",
		out.StatementKind, out.TargetTable, out.EstimatedRows, out.SampledRows, strings.ToUpper(string(out.Risk.Severity)))
	for _, f := range out.Risk.Findings {
		fmt.Fprintf(&b, "- [%s] %s\n", strings.ToUpper(string(f.Severity)), f.Title)
	}
	if len(out.UndoSQL) > 0 {
		fmt.Fprintf(&b, "已生成 %d 条补偿 Undo SQL（首条预览：%s）", len(out.UndoSQL), out.UndoSQL[0])
	}
	return strings.TrimSpace(b.String())
}
