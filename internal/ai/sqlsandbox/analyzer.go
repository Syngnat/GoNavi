// Package sqlsandbox provides zero-lock SQL mutation dry-run planning,
// row-level Before/After diff calculation, compensating Undo SQL generation,
// and dialect-aware DDL/DML lock-table risk analysis.
package sqlsandbox

import (
	"fmt"
	"regexp"
	"strings"
)

// RiskSeverity classifies the operational blast radius of a SQL statement.
type RiskSeverity string

const (
	// RiskLow indicates metadata-only or narrow indexed statements.
	RiskLow RiskSeverity = "low"
	// RiskMedium indicates bounded mutations or online-capable schema changes.
	RiskMedium RiskSeverity = "medium"
	// RiskHigh indicates table-rebuild DDL, non-concurrent index creation, or large batch writes.
	RiskHigh RiskSeverity = "high"
	// RiskCritical indicates unbounded UPDATE/DELETE without WHERE or destructive DROP/TRUNCATE.
	RiskCritical RiskSeverity = "critical"
)

// RiskFinding describes a single lock, performance, or data-loss hazard.
type RiskFinding struct {
	Code           string       `json:"code"`
	Severity       RiskSeverity `json:"severity"`
	Title          string       `json:"title"`
	Detail         string       `json:"detail"`
	LockImpact     string       `json:"lockImpact,omitempty"`
	SafeSuggestion string       `json:"safeSuggestion,omitempty"`
}

// RiskReport summarizes static and row-count-aware hazards for a SQL statement.
type RiskReport struct {
	Dialect       string        `json:"dialect"`
	StatementKind string        `json:"statementKind"`
	TargetTable   string        `json:"targetTable,omitempty"`
	Severity      RiskSeverity  `json:"severity"`
	EstimatedRows int64         `json:"estimatedRows,omitempty"`
	Findings      []RiskFinding `json:"findings"`
}

// AssignmentExpr represents one SET column = expression clause in an UPDATE statement.
type AssignmentExpr struct {
	Column     string `json:"column"`
	Expression string `json:"expression"`
}

// DMLPreviewPlan holds the pure read-only SQL queries synthesized to estimate
// blast radius and project Before/After row diffs without acquiring row X-locks.
type DMLPreviewPlan struct {
	StatementKind string           `json:"statementKind"`
	TableName     string           `json:"tableName"`
	TableAlias    string           `json:"tableAlias,omitempty"`
	WhereClause   string           `json:"whereClause,omitempty"`
	HasWhere      bool             `json:"hasWhere"`
	Assignments   []AssignmentExpr `json:"assignments,omitempty"`
	CountSQL      string           `json:"countSql"`
	PreviewSQL    string           `json:"previewSql"`
}

// FieldDiff captures one changed column value in a previewed row.
type FieldDiff struct {
	Column string `json:"column"`
	Before any    `json:"before"`
	After  any    `json:"after"`
}

// RowMutationDiff captures the primary key identity and per-field changes for one sample row.
type RowMutationDiff struct {
	RowIndex int            `json:"rowIndex"`
	Action   string         `json:"action"`
	Identity map[string]any `json:"identity,omitempty"`
	Changes  []FieldDiff    `json:"changes,omitempty"`
	Deleted  map[string]any `json:"deleted,omitempty"`
}

const afterColumnPrefix = "__gn_after_"

var (
	reLeadingBlockComment = regexp.MustCompile(`(?s)^\s*/\*.*?\*/\s*`)
	reLeadingLineComment  = regexp.MustCompile(`^\s*--[^\r\n]*[\r\n]*`)
	reDeleteFrom          = regexp.MustCompile(`(?is)^DELETE\s+FROM\s+(?:ONLY\s+)?([^\s,;()]+)(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?\s*(?:WHERE\s+(.+))?$`)
	reAlterTableTarget    = regexp.MustCompile(`(?is)^ALTER\s+TABLE\s+(?:ONLY\s+)?([^\s,;()]+)`)
	reDropOrTruncate      = regexp.MustCompile(`(?is)^(?:DROP|TRUNCATE)\s+(?:TABLE\s+)?(?:IF\s+EXISTS\s+)?([^\s,;()]+)`)
	reCreateIndexTarget   = regexp.MustCompile(`(?is)^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?[^\s()]+\s+ON\s+([^\s(]+)`)
)

// StripLeadingComments removes leading SQL comments and trailing semicolons.
func StripLeadingComments(sqlText string) string {
	s := strings.TrimSpace(sqlText)
	for {
		if next := reLeadingBlockComment.ReplaceAllString(s, ""); next != s {
			s = strings.TrimSpace(next)
			continue
		}
		if next := reLeadingLineComment.ReplaceAllString(s, ""); next != s {
			s = strings.TrimSpace(next)
			continue
		}
		break
	}
	return strings.TrimSpace(strings.TrimRight(s, "; \t\r\n"))
}

// AnalyzeSQLRisk evaluates DDL metadata-lock hazards and DML blast-radius risks.
func AnalyzeSQLRisk(dialect, sqlText string, estimatedRows int64) RiskReport {
	clean := StripLeadingComments(sqlText)
	normDialect := strings.ToLower(strings.TrimSpace(dialect))
	upper := strings.ToUpper(clean)
	fields := strings.Fields(upper)
	kind := "UNKNOWN"
	if len(fields) > 0 {
		kind = fields[0]
	}

	report := RiskReport{
		Dialect:       normDialect,
		StatementKind: kind,
		Severity:      RiskLow,
		EstimatedRows: estimatedRows,
		Findings:      make([]RiskFinding, 0, 4),
	}
	addFinding := func(f RiskFinding) {
		report.Findings = append(report.Findings, f)
		if severityRank(f.Severity) > severityRank(report.Severity) {
			report.Severity = f.Severity
		}
	}

	switch kind {
	case "DROP", "TRUNCATE":
		if m := reDropOrTruncate.FindStringSubmatch(clean); len(m) > 1 {
			report.TargetTable = trimQuotes(m[1])
		}
		addFinding(RiskFinding{
			Code:           "DESTRUCTIVE_DDL",
			Severity:       RiskCritical,
			Title:          "不可逆表数据销毁操作",
			Detail:         fmt.Sprintf("%s 会立即销毁目标对象或清空全表数据且无法通过普通事务回滚恢复。", kind),
			LockImpact:     "表级排他锁 (Exclusive Metadata Lock)",
			SafeSuggestion: "执行前请先使用 export_query_to_file 归档备份，或先重命名为 _deprecated 观察一个业务周期后再清理。",
		})
	case "ALTER":
		if m := reAlterTableTarget.FindStringSubmatch(clean); len(m) > 1 {
			report.TargetTable = trimQuotes(m[1])
		}
		analyzeAlterTableRisk(normDialect, upper, estimatedRows, addFinding)
	case "CREATE":
		if strings.HasPrefix(upper, "CREATE INDEX") || strings.HasPrefix(upper, "CREATE UNIQUE INDEX") {
			if m := reCreateIndexTarget.FindStringSubmatch(clean); len(m) > 1 {
				report.TargetTable = trimQuotes(m[1])
			}
			analyzeCreateIndexRisk(normDialect, upper, estimatedRows, addFinding)
		}
	case "UPDATE", "DELETE":
		plan, err := ParseDMLPreviewPlan(normDialect, clean, 10)
		if err == nil {
			report.TargetTable = trimQuotes(plan.TableName)
			if !plan.HasWhere {
				addFinding(RiskFinding{
					Code:           "MISSING_WHERE_CLAUSE",
					Severity:       RiskCritical,
					Title:          fmt.Sprintf("%s 语句缺少 WHERE 过滤条件", kind),
					Detail:         "未带 WHERE 条件将直接修改或删除全表所有记录，并持有全表行锁导致线上阻塞。",
					LockImpact:     "全表行级排他锁 / 表锁升级风险",
					SafeSuggestion: "补充精确主键或索引列 WHERE 条件，并控制单批次影响行数 <= 1000。",
				})
			} else if containsAlwaysTruePredicate(plan.WhereClause) {
				addFinding(RiskFinding{
					Code:           "TAUTOLOGY_WHERE_CLAUSE",
					Severity:       RiskCritical,
					Title:          "WHERE 条件包含恒真表达式",
					Detail:         "检测到类似 1=1 / OR TRUE 的恒真条件，等效于全表扫描更新或删除。",
					LockImpact:     "全表扫描与全表行级排他锁",
					SafeSuggestion: "移除恒真分支并用 preview_mutation 核验预计影响行数。",
				})
			}
		}
		if estimatedRows > 50000 {
			addFinding(RiskFinding{
				Code:           "LARGE_BATCH_MUTATION",
				Severity:       RiskHigh,
				Title:          fmt.Sprintf("预计单次变更行数过大 (%d 行)", estimatedRows),
				Detail:         "大事务单次更新/删除数万行会引发主从延迟激增、Undo Log 膨胀及长时锁等待。",
				LockImpact:     "大范围记录锁与间隙锁 (Record + Gap Locks)",
				SafeSuggestion: "建议改用 GoNavi 脚本工作台 (run_script) 按主键分批（每批 500~1000 行）限速提交。",
			})
		} else if estimatedRows > 1000 {
			addFinding(RiskFinding{
				Code:           "MEDIUM_BATCH_MUTATION",
				Severity:       RiskMedium,
				Title:          fmt.Sprintf("中等规模批量写入 (%d 行)", estimatedRows),
				Detail:         "建议确认 WHERE 条件命中索引，避免未走索引退化为全表扫描锁表。",
				LockImpact:     "命中索引范围行级排他锁",
				SafeSuggestion: "执行前可配合 explain_sql 确认索引命中，并保存补偿 Undo SQL。",
			})
		}
	}

	if len(report.Findings) == 0 {
		report.Findings = append(report.Findings, RiskFinding{
			Code:       "LOW_RISK_STATEMENT",
			Severity:   RiskLow,
			Title:      "未检出高危锁表或全表扫描特征",
			Detail:     "语句结构具备明确边界，仍建议核对下方预演样本行与 Undo SQL 后再正式执行。",
			LockImpact: "常规语句级锁开销",
		})
	}
	return report
}

func analyzeAlterTableRisk(dialect, upper string, estimatedRows int64, add func(RiskFinding)) {
	isMySQLFamily := dialect == "" || strings.Contains(dialect, "mysql") || strings.Contains(dialect, "mariadb") || strings.Contains(dialect, "tidb") || strings.Contains(dialect, "oceanbase")
	isPGFamily := strings.Contains(dialect, "postgres") || strings.Contains(dialect, "kingbase") || strings.Contains(dialect, "gauss")

	if strings.Contains(upper, "MODIFY ") || strings.Contains(upper, "CHANGE ") || strings.Contains(upper, "ALTER COLUMN") && strings.Contains(upper, "TYPE") {
		add(RiskFinding{
			Code:           "COLUMN_TYPE_REBUILD",
			Severity:       RiskHigh,
			Title:          "修改列类型通常触发整表重建 (Table Rebuild)",
			Detail:         "变更列数据类型或字符集在多数引擎下需要拷贝整张表并在切换瞬间抢占元数据排他锁 (MDL)。",
			LockImpact:     "整表拷贝 IO + 切换期 Metadata Exclusive Lock",
			SafeSuggestion: "大表建议采用影子列扩缩容或在线变更工具（如 gh-ost / pt-online-schema-change）在低峰期执行。",
		})
	}
	if isMySQLFamily && strings.Contains(upper, "ADD ") && !strings.Contains(upper, "ALGORITHM=") {
		sev := RiskMedium
		if estimatedRows > 100000 {
			sev = RiskHigh
		}
		add(RiskFinding{
			Code:           "MYSQL_ONLINE_DDL_UNSPECIFIED",
			Severity:       sev,
			Title:          "MySQL ALTER TABLE 未显式声明在线 DDL 算法",
			Detail:         "未指定 ALGORITHM 与 LOCK 子句时，若操作不满足 Instant/Inplace 条件会静默退化为 COPY 锁表。",
			LockImpact:     "可能退化为表拷贝共享锁 (LOCK=SHARED)",
			SafeSuggestion: "建议追加 ALGORITHM=INSTANT 或 ALGORITHM=INPLACE, LOCK=NONE，若不支持可立即失败回退而非静默锁表。",
		})
	}
	if isPGFamily && strings.Contains(upper, "ADD CONSTRAINT") && !strings.Contains(upper, "NOT VALID") {
		add(RiskFinding{
			Code:           "PG_VALIDATE_CONSTRAINT_LOCK",
			Severity:       RiskHigh,
			Title:          "PostgreSQL 新增约束未带 NOT VALID 将全表扫描持锁",
			Detail:         "直接 ADD CONSTRAINT 会持有 SHARE ROW EXCLUSIVE 锁并扫描全表校验历史数据，阻塞并发写入。",
			LockImpact:     "SHARE ROW EXCLUSIVE 锁阻塞并发 DML",
			SafeSuggestion: "分两步执行：先 ALTER TABLE ... ADD CONSTRAINT ... NOT VALID，再 ALTER TABLE ... VALIDATE CONSTRAINT ...。",
		})
	}
}

func analyzeCreateIndexRisk(dialect, upper string, estimatedRows int64, add func(RiskFinding)) {
	isPGFamily := strings.Contains(dialect, "postgres") || strings.Contains(dialect, "kingbase") || strings.Contains(dialect, "gauss")
	if isPGFamily && !strings.Contains(upper, "CONCURRENTLY") {
		sev := RiskMedium
		if estimatedRows >= 0 {
			sev = RiskHigh
		}
		add(RiskFinding{
			Code:           "PG_INDEX_NOT_CONCURRENT",
			Severity:       sev,
			Title:          "PostgreSQL 创建索引未使用 CONCURRENTLY",
			Detail:         "普通 CREATE INDEX 会持有 SHARE 锁直至索引构建完成，期间阻塞该表一切 INSERT/UPDATE/DELETE。",
			LockImpact:     "表级 SHARE 锁（全程阻塞写入）",
			SafeSuggestion: "改为在事务块外执行 CREATE INDEX CONCURRENTLY ...。",
		})
	}
}

// ParseDMLPreviewPlan parses a single-statement UPDATE or DELETE into pure
// read-only COUNT and Before/After sample projection SELECT queries.
func ParseDMLPreviewPlan(dialect, sqlText string, sampleLimit int) (DMLPreviewPlan, error) {
	clean := StripLeadingComments(sqlText)
	if clean == "" {
		return DMLPreviewPlan{}, fmt.Errorf("SQL statement is empty")
	}
	if containsTopLevelSemicolon(clean) {
		return DMLPreviewPlan{}, fmt.Errorf("preview_mutation requires a single SQL statement")
	}
	if sampleLimit <= 0 {
		sampleLimit = 10
	}
	if sampleLimit > 50 {
		sampleLimit = 50
	}

	upper := strings.ToUpper(clean)
	switch {
	case hasSQLVerbPrefix(upper, "DELETE"):
		return parseDeletePlan(dialect, clean, sampleLimit)
	case hasSQLVerbPrefix(upper, "UPDATE"):
		return parseUpdatePlan(dialect, clean, sampleLimit)
	default:
		return DMLPreviewPlan{}, fmt.Errorf("preview_mutation supports single-table UPDATE or DELETE statements")
	}
}

func parseDeletePlan(dialect, clean string, sampleLimit int) (DMLPreviewPlan, error) {
	stripped := clean
	if findTopLevelKeyword(clean, "WHERE") < 0 {
		stripped = stripTrailingDMLModifiers(clean)
	}
	m := reDeleteFrom.FindStringSubmatch(stripped)
	if len(m) == 0 {
		return DMLPreviewPlan{}, fmt.Errorf("unable to parse DELETE FROM target table")
	}
	table := strings.TrimSpace(m[1])
	alias := strings.TrimSpace(m[2])
	if strings.EqualFold(alias, "WHERE") || strings.EqualFold(alias, "ORDER") ||
		strings.EqualFold(alias, "LIMIT") || strings.EqualFold(alias, "RETURNING") {
		alias = ""
	}
	whereClause := stripTrailingDMLModifiers(strings.TrimSpace(m[3]))
	fromRef := table
	if alias != "" {
		fromRef = table + " " + alias
	}
	whereSQL := ""
	if whereClause != "" {
		whereSQL = " WHERE " + whereClause
	}
	countSQL := fmt.Sprintf("SELECT COUNT(*) AS affected_estimate FROM %s%s", fromRef, whereSQL)
	previewSQL := buildLimitedSelect(dialect, "*", fromRef, whereSQL, sampleLimit)
	return DMLPreviewPlan{
		StatementKind: "DELETE",
		TableName:     trimQuotes(table),
		TableAlias:    alias,
		WhereClause:   whereClause,
		HasWhere:      whereClause != "",
		CountSQL:      countSQL,
		PreviewSQL:    previewSQL,
	}, nil
}

func parseUpdatePlan(dialect, clean string, sampleLimit int) (DMLPreviewPlan, error) {
	setIdx := findTopLevelKeyword(clean, "SET")
	if setIdx < 0 {
		return DMLPreviewPlan{}, fmt.Errorf("UPDATE statement missing SET clause")
	}
	header := strings.TrimSpace(clean[len("UPDATE"):setIdx])
	if header == "" || strings.Contains(header, ",") || findTopLevelKeyword(header, "JOIN") >= 0 {
		return DMLPreviewPlan{}, fmt.Errorf("preview_mutation currently supports single-table UPDATE statements")
	}
	headerParts := strings.Fields(header)
	if len(headerParts) > 1 && strings.EqualFold(headerParts[0], "ONLY") {
		headerParts = headerParts[1:]
	}
	table := headerParts[0]
	alias := ""
	if len(headerParts) == 2 && !strings.EqualFold(headerParts[1], "SET") {
		alias = headerParts[1]
	} else if len(headerParts) == 3 && strings.EqualFold(headerParts[1], "AS") {
		alias = headerParts[2]
	}

	afterSet := strings.TrimSpace(clean[setIdx+len("SET"):])
	whereIdx := findTopLevelKeyword(afterSet, "WHERE")
	setPart := afterSet
	whereClause := ""
	if whereIdx >= 0 {
		setPart = strings.TrimSpace(afterSet[:whereIdx])
		whereClause = stripTrailingDMLModifiers(strings.TrimSpace(afterSet[whereIdx+len("WHERE"):]))
	} else {
		setPart = stripTrailingDMLModifiers(setPart)
	}
	assignments, err := splitAssignments(setPart)
	if err != nil {
		return DMLPreviewPlan{}, err
	}

	fromRef := table
	starSelect := table + ".*"
	if alias != "" {
		fromRef = table + " " + alias
		starSelect = alias + ".*"
	}
	projParts := make([]string, 0, len(assignments)+1)
	projParts = append(projParts, starSelect)
	for i, assign := range assignments {
		projParts = append(projParts, fmt.Sprintf("(%s) AS %s%d", assign.Expression, afterColumnPrefix, i))
	}
	whereSQL := ""
	if whereClause != "" {
		whereSQL = " WHERE " + whereClause
	}
	countSQL := fmt.Sprintf("SELECT COUNT(*) AS affected_estimate FROM %s%s", fromRef, whereSQL)
	previewSQL := buildLimitedSelect(dialect, strings.Join(projParts, ", "), fromRef, whereSQL, sampleLimit)
	return DMLPreviewPlan{
		StatementKind: "UPDATE",
		TableName:     trimQuotes(table),
		TableAlias:    alias,
		WhereClause:   whereClause,
		HasWhere:      whereClause != "",
		Assignments:   assignments,
		CountSQL:      countSQL,
		PreviewSQL:    previewSQL,
	}, nil
}

// BuildDiffAndUndoFromProjectedRows converts projected preview rows into
// structured Before/After diffs and compensating Undo SQL statements.
func BuildDiffAndUndoFromProjectedRows(
	dialect string,
	plan DMLPreviewPlan,
	pkColumns []string,
	rows []map[string]any,
) ([]RowMutationDiff, []string) {
	diffs := make([]RowMutationDiff, 0, len(rows))
	undoStmts := make([]string, 0, len(rows))

	for idx, row := range rows {
		baseCols := make(map[string]any, len(row))
		for k, v := range row {
			if !strings.HasPrefix(strings.ToLower(k), afterColumnPrefix) {
				baseCols[k] = v
			}
		}
		identity := extractRowIdentity(baseCols, pkColumns)

		if plan.StatementKind == "DELETE" {
			diffs = append(diffs, RowMutationDiff{
				RowIndex: idx + 1,
				Action:   "DELETE",
				Identity: identity,
				Deleted:  baseCols,
			})
			undoStmts = append(undoStmts, buildInsertUndoSQL(dialect, plan.TableName, baseCols))
			continue
		}

		changes := make([]FieldDiff, 0, len(plan.Assignments))
		undoAssigns := make([]string, 0, len(plan.Assignments))
		for aIdx, assign := range plan.Assignments {
			colKey := resolveMatchingColumnKey(baseCols, assign.Column)
			beforeVal := baseCols[colKey]
			afterVal := lookupProjectedAfterValue(row, aIdx)
			if !sqlValuesEqual(beforeVal, afterVal) {
				changes = append(changes, FieldDiff{
					Column: colKey,
					Before: beforeVal,
					After:  afterVal,
				})
			}
			undoAssigns = append(undoAssigns, fmt.Sprintf("%s = %s", quoteIdentifier(dialect, colKey), formatSQLLiteral(dialect, beforeVal)))
		}
		diffs = append(diffs, RowMutationDiff{
			RowIndex: idx + 1,
			Action:   "UPDATE",
			Identity: identity,
			Changes:  changes,
		})
		if len(undoAssigns) > 0 && len(identity) > 0 {
			undoStmts = append(undoStmts, fmt.Sprintf(
				"UPDATE %s SET %s WHERE %s;",
				quoteTableRef(dialect, plan.TableName),
				strings.Join(undoAssigns, ", "),
				buildIdentityWhere(dialect, identity),
			))
		}
	}
	return diffs, undoStmts
}
