package mcpserver

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/connection"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	defaultProfileSampleRows = 5
	maxProfileSampleRows     = 20
	maxProfileStatColumns    = 10
	defaultSlowSessionMs     = 1000
)

type explainSQLArgs struct {
	ConnectionID string `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName       string `json:"dbName,omitempty" jsonschema:"可选数据库/Schema 名称"`
	SQL          string `json:"sql" jsonschema:"待分析的单条只读 SELECT/WITH 查询语句"`
	Analyze      bool   `json:"analyze,omitempty" jsonschema:"是否请求 EXPLAIN ANALYZE（仅 PostgreSQL/MySQL 8+/DuckDB 支持且需非只读档位，默认 false 仅做计划分析不实际执行）"`
}

type explainRiskSummary struct {
	FullTableScan  bool     `json:"fullTableScan"`
	Filesort       bool     `json:"filesort"`
	TemporaryTable bool     `json:"temporaryTable"`
	IndexesUsed    []string `json:"indexesUsed,omitempty"`
	Warnings       []string `json:"warnings,omitempty"`
}

type explainSQLResult struct {
	ConnectionID string                   `json:"connectionId"`
	DBName       string                   `json:"dbName,omitempty"`
	Dialect      string                   `json:"dialect"`
	ExplainSQL   string                   `json:"explainSql"`
	Summary      explainRiskSummary       `json:"summary"`
	Columns      []string                 `json:"columns"`
	Rows         []map[string]interface{} `json:"rows"`
}

type profileTableArgs struct {
	ConnectionID string `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName       string `json:"dbName,omitempty" jsonschema:"可选数据库/Schema 名称"`
	SchemaName   string `json:"schemaName,omitempty" jsonschema:"可选 Schema 名称"`
	TableName    string `json:"tableName" jsonschema:"目标表名"`
	SampleRows   *int   `json:"sampleRows,omitempty" jsonschema:"返回脱敏样本行数，默认 5，上限 20；显式传 0 可跳过样本采样"`
}

type columnProfileStat struct {
	Name          string  `json:"name"`
	Type          string  `json:"type"`
	Nullable      string  `json:"nullable,omitempty"`
	Key           string  `json:"key,omitempty"`
	NullCount     *int64  `json:"nullCount,omitempty"`
	NullRate      float64 `json:"nullRate,omitempty"`
	DistinctCount *int64  `json:"distinctCount,omitempty"`
}

type profileTableResult struct {
	ConnectionID string                   `json:"connectionId"`
	DBName       string                   `json:"dbName,omitempty"`
	TableName    string                   `json:"tableName"`
	RowCount     *int64                   `json:"rowCount,omitempty"`
	TableInfo    interface{}              `json:"tableInfo,omitempty"`
	IndexCount   int                      `json:"indexCount"`
	Columns      []columnProfileStat      `json:"columns"`
	SampleRows   []map[string]interface{} `json:"sampleRows,omitempty"`
	Warnings     []string                 `json:"warnings,omitempty"`
}

type inspectSessionsArgs struct {
	ConnectionID     string `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName           string `json:"dbName,omitempty" jsonschema:"可选数据库名称（PostgreSQL 系按库过滤）"`
	IncludeIdle      bool   `json:"includeIdle,omitempty" jsonschema:"是否包含空闲会话，默认 false 仅关注活跃/阻塞会话"`
	MinDurationMs    int64  `json:"minDurationMs,omitempty" jsonschema:"慢查询阈值（毫秒），默认 1000"`
	IncludeLockWaits *bool  `json:"includeLockWaits,omitempty" jsonschema:"是否附带锁等待与根阻塞者分析，默认 true"`
}

type inspectSessionsResult struct {
	ConnectionID   string                        `json:"connectionId"`
	DBName         string                        `json:"dbName,omitempty"`
	Engine         string                        `json:"engine"`
	Supported      bool                          `json:"supported"`
	TotalSessions  int                           `json:"totalSessions"`
	ActiveSessions int                           `json:"activeSessions"`
	SlowSessions   int                           `json:"slowSessions"`
	RootBlockers   []string                      `json:"rootBlockers,omitempty"`
	Sessions       []connection.DatabaseSession  `json:"sessions"`
	LockWaits      []connection.DatabaseLockWait `json:"lockWaits,omitempty"`
	Warnings       []string                      `json:"warnings,omitempty"`
}

// ExplainSQL builds a dialect-appropriate EXPLAIN statement for a single read-only SQL query and summarizes scan/sort risks.
func (s *Service) ExplainSQL(ctx context.Context, req *mcp.CallToolRequest, args explainSQLArgs) (*mcp.CallToolResult, explainSQLResult, error) {
	ctx, _ = withSQLAuditContext(ctx, req)
	view, errRes := s.resolveConnectionContext(ctx, args.ConnectionID)
	if errRes != nil {
		return errRes, explainSQLResult{}, nil
	}
	sqlText := strings.TrimSpace(args.SQL)
	if sqlText == "" {
		return toolError("sql 不能为空"), explainSQLResult{}, nil
	}
	maskSettings, fence, fenceErr := s.effectiveResultMaskingForConnection(view)
	if fenceErr != nil {
		return toolError("加载脱敏与隐私围栏配置失败: %v", fenceErr), explainSQLResult{}, nil
	}
	if fence.Mode == ai.FenceModeSchemaOnly {
		return toolError("连接 %q 已启用 AI 隐私围栏「仅结构模式」，禁止执行 EXPLAIN 查询", view.Name), explainSQLResult{}, nil
	}
	if args.Analyze && (s.backend.GetSQLSafetyLevel() == ai.PermissionReadOnly || view.Config.ReadOnly || fence.ForceReadOnly) {
		return toolError("当前处于只读安全模式、只读连接或生产隐私围栏只读保护，禁止执行 EXPLAIN ANALYZE（会真实执行查询语句），请改用 analyze=false"), explainSQLResult{}, nil
	}
	inspection := s.backend.InspectSQL(view.Config.Type, sqlText)
	if inspection.StatementCount != 1 || !inspection.ReadOnly {
		return toolError("explain_sql 仅支持单条只读查询语句（SELECT/WITH），禁止传入写语句或多语句"), explainSQLResult{}, nil
	}
	if err := s.backend.AuthorizeSQLConnection(view.Config, sqlText); err != nil {
		return toolError("连接安全策略拒绝执行 EXPLAIN: %s", strings.TrimSpace(err.Error())), explainSQLResult{}, nil
	}

	explainQuery, dialectErr := buildDialectExplainSQL(view.Config.Type, sqlText, args.Analyze)
	if dialectErr != nil {
		return toolError("%s", dialectErr.Error()), explainSQLResult{}, nil
	}

	dbName := effectiveDBName(args.DBName, view.Config)
	queryRes, effectiveDialect := s.executeAuthorizedSQL(ctx, view, dbName, explainQuery, false, maxRowsPerResultLimit)
	if !queryRes.Success {
		return toolError("执行 EXPLAIN 失败: %s", strings.TrimSpace(queryRes.Message)), explainSQLResult{}, nil
	}
	resultSets, err := decodeResultSets(queryRes.Data)
	if err != nil {
		return toolError("解析 EXPLAIN 结果失败: %v", err), explainSQLResult{}, nil
	}
	var cols []string
	var rows []map[string]interface{}
	if len(resultSets) > 0 {
		cols = resultSets[0].Columns
		rows = resultSets[0].Rows
	}
	if strings.TrimSpace(effectiveDialect) == "" {
		effectiveDialect = view.Config.Type
	}
	if len(resultSets) > 0 && maskSettings.Enabled {
		maskedSets := maskResultSets(maskSettings, effectiveDialect, explainQuery, resultSets)
		if len(maskedSets) > 0 {
			rows = maskedSets[0].Rows
		}
	}
	return successResult(), explainSQLResult{
		ConnectionID: view.ID,
		DBName:       dbName,
		Dialect:      effectiveDialect,
		ExplainSQL:   explainQuery,
		Summary:      summarizeExplainPlan(rows),
		Columns:      ensureNonNilStrings(cols),
		Rows:         normalizeRowsForJSON(rows),
	}, nil
}

func buildDialectExplainSQL(dialect string, sqlText string, analyze bool) (string, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(sqlText), ";")
	upper := strings.ToUpper(trimmed)
	if strings.HasPrefix(upper, "EXPLAIN ") {
		if !analyze && strings.Contains(upper, "ANALYZE") {
			return "", fmt.Errorf("当 analyze=false 时禁止直接传入 EXPLAIN ANALYZE 语句")
		}
		return trimmed, nil
	}
	switch strings.ToLower(strings.TrimSpace(dialect)) {
	case "postgres", "postgresql", "kingbase", "highgo", "vastbase", "gaussdb", "opengauss":
		if analyze {
			return "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + trimmed, nil
		}
		return "EXPLAIN (FORMAT JSON) " + trimmed, nil
	case "duckdb":
		if analyze {
			return "EXPLAIN ANALYZE " + trimmed, nil
		}
		return "EXPLAIN " + trimmed, nil
	case "sqlite":
		if analyze {
			return "", fmt.Errorf("SQLite 不支持 EXPLAIN ANALYZE，请改用 analyze=false 获取 EXPLAIN QUERY PLAN")
		}
		return "EXPLAIN QUERY PLAN " + trimmed, nil
	case "mysql", "mariadb", "tidb":
		if analyze {
			return "EXPLAIN ANALYZE " + trimmed, nil
		}
		return "EXPLAIN " + trimmed, nil
	case "clickhouse", "starrocks", "doris":
		if analyze {
			return "", fmt.Errorf("%s 方言不支持 EXPLAIN ANALYZE，请使用 analyze=false", dialect)
		}
		return "EXPLAIN " + trimmed, nil
	case "sqlserver", "mssql":
		return "", fmt.Errorf("SQL Server 不支持单条 EXPLAIN 前缀语法（需在会话中使用 SET SHOWPLAN_ALL ON 或查看客户端执行计划）")
	case "oracle":
		return "", fmt.Errorf("Oracle 不支持直接返回结果集的 EXPLAIN SELECT（需执行 EXPLAIN PLAN FOR 并通过 DBMS_XPLAN.DISPLAY 读取）")
	default:
		if analyze {
			return "", fmt.Errorf("当前数据库方言 %s 不支持 EXPLAIN ANALYZE，请使用 analyze=false", dialect)
		}
		return "EXPLAIN " + trimmed, nil
	}
}

func summarizeExplainPlan(rows []map[string]interface{}) explainRiskSummary {
	var summary explainRiskSummary
	indexSet := make(map[string]struct{})
	var blob strings.Builder
	for _, row := range rows {
		for k, v := range row {
			lk := strings.ToLower(strings.TrimSpace(k))
			val := strings.TrimSpace(fmt.Sprint(v))
			if val == "" || val == "<nil>" {
				continue
			}
			blob.WriteString(strings.ToLower(val))
			blob.WriteByte('\n')
			if lk == "key" || lk == "index_name" || lk == "index" {
				indexSet[val] = struct{}{}
			}
			if lk == "type" && strings.EqualFold(val, "ALL") {
				summary.FullTableScan = true
			}
		}
	}
	text := blob.String()
	if strings.Contains(text, "seq scan") || strings.Contains(text, "scan table") || strings.Contains(text, "table access full") {
		summary.FullTableScan = true
	}
	if strings.Contains(text, "using filesort") || strings.Contains(text, `"node type": "sort"`) || strings.Contains(text, "sort key") {
		summary.Filesort = true
	}
	if strings.Contains(text, "using temporary") || strings.Contains(text, "temp b-tree") {
		summary.TemporaryTable = true
	}
	for idx := range indexSet {
		summary.IndexesUsed = append(summary.IndexesUsed, idx)
	}
	sort.Strings(summary.IndexesUsed)
	if summary.FullTableScan {
		summary.Warnings = append(summary.Warnings, "检测到全表扫描（Full Table Scan / Seq Scan），建议检查过滤条件与索引覆盖")
	}
	if summary.Filesort {
		summary.Warnings = append(summary.Warnings, "执行计划包含额外排序（Filesort / Sort），大结果集可能存在内存/磁盘排序开销")
	}
	if summary.TemporaryTable {
		summary.Warnings = append(summary.Warnings, "执行计划使用了临时表（Using temporary / Temp B-Tree），建议检查 GROUP BY / DISTINCT 索引")
	}
	return summary
}

// ProfileTable gathers table metadata, row counts, null/distinct ratios for key columns, and masked sample rows.
func (s *Service) ProfileTable(ctx context.Context, req *mcp.CallToolRequest, args profileTableArgs) (*mcp.CallToolResult, profileTableResult, error) {
	ctx, _ = withSQLAuditContext(ctx, req)
	view, errRes := s.resolveConnectionContext(ctx, args.ConnectionID)
	if errRes != nil {
		return errRes, profileTableResult{}, nil
	}
	tableName := strings.TrimSpace(args.TableName)
	if tableName == "" {
		return toolError("tableName 不能为空"), profileTableResult{}, nil
	}
	dbName := effectiveDBName(args.DBName, view.Config)
	schemaName := strings.TrimSpace(args.SchemaName)
	sampleLimit := normalizeProfileSampleRows(args.SampleRows)

	var tableInfo interface{}
	if ti, ok := s.backend.(tableInfoBackend); ok {
		if infoRes := ti.DBGetTableInfo(ctx, view.Config, dbName, schemaName, tableName); infoRes.Success {
			tableInfo = infoRes.Data
		}
	}

	colRes := s.backend.DBGetColumns(ctx, view.Config, dbName, tableName)
	if !colRes.Success {
		return toolError("读取表列定义失败: %s", strings.TrimSpace(colRes.Message)), profileTableResult{}, nil
	}
	cols, err := decodeColumns(colRes.Data)
	if err != nil {
		return toolError("解析表列定义失败: %v", err), profileTableResult{}, nil
	}
	indexes := s.fetchIndexesForDiff(ctx, view.Config, dbName, tableName)
	profileCols := buildInitialProfileColumns(cols)

	fence, fenceErr := s.effectiveConnectionPrivacyFence(view)
	if fenceErr != nil {
		return toolError("加载隐私围栏配置失败: %v", fenceErr), profileTableResult{}, nil
	}
	if fence.Mode == ai.FenceModeSchemaOnly {
		return successResult(), profileTableResult{
			ConnectionID: view.ID,
			DBName:       dbName,
			TableName:    tableName,
			TableInfo:    connection.NormalizeJSONFloats(tableInfo),
			IndexCount:   len(indexes),
			Columns:      profileCols,
			Warnings:     []string{"该连接已开启 AI 隐私围栏「仅结构模式」，已跳过行数统计与样本采样"},
		}, nil
	}

	qualifiedTable := qualifyProfileTable(view.Config.Type, schemaName, tableName)
	rowCount, statWarnings := s.populateProfileColumnStats(ctx, view, dbName, qualifiedTable, profileCols)
	sampleRows, sampleWarnings := s.fetchMaskedProfileSampleRows(ctx, view, dbName, qualifiedTable, sampleLimit)
	warnings := append(statWarnings, sampleWarnings...)

	return successResult(), profileTableResult{
		ConnectionID: view.ID,
		DBName:       dbName,
		TableName:    tableName,
		RowCount:     rowCount,
		TableInfo:    connection.NormalizeJSONFloats(tableInfo),
		IndexCount:   len(indexes),
		Columns:      profileCols,
		SampleRows:   normalizeRowsForJSON(sampleRows),
		Warnings:     warnings,
	}, nil
}

func normalizeProfileSampleRows(raw *int) int {
	if raw == nil {
		return defaultProfileSampleRows
	}
	if *raw <= 0 {
		return 0
	}
	if *raw > maxProfileSampleRows {
		return maxProfileSampleRows
	}
	return *raw
}

func buildInitialProfileColumns(cols []connection.ColumnDefinition) []columnProfileStat {
	profileCols := make([]columnProfileStat, 0, len(cols))
	for _, col := range cols {
		profileCols = append(profileCols, columnProfileStat{
			Name:     col.Name,
			Type:     col.Type,
			Nullable: col.Nullable,
			Key:      col.Key,
		})
	}
	return profileCols
}

func supportsColumnDistinctCount(colType string) bool {
	lower := strings.ToLower(strings.TrimSpace(colType))
	if lower == "" {
		return true
	}
	if strings.HasSuffix(lower, "[]") {
		return false
	}
	for _, token := range []string{
		"blob", "clob", "text", "ntext", "image",
		"json", "xml", "bytea", "geometry", "geography",
		"point", "polygon", "linestring", "array", "map",
		"struct", "vector", "raw",
	} {
		if strings.Contains(lower, token) {
			return false
		}
	}
	return lower != "long"
}

func (s *Service) populateProfileColumnStats(
	ctx context.Context,
	view connection.SavedConnectionView,
	dbName string,
	qualifiedTable string,
	profileCols []columnProfileStat,
) (*int64, []string) {
	warnings := make([]string, 0)
	statCount := len(profileCols)
	if statCount > maxProfileStatColumns {
		statCount = maxProfileStatColumns
		warnings = append(warnings, fmt.Sprintf("表列数超过 %d，仅统计前 %d 列的空值率与基数", maxProfileStatColumns, maxProfileStatColumns))
	}
	aggParts := make([]string, 0, 1+statCount*2)
	aggParts = append(aggParts, "COUNT(*) AS __total_rows")
	distinctEnabled := make([]bool, statCount)
	for i := 0; i < statCount; i++ {
		qCol := quoteDiffIdent(profileCols[i].Name, view.Config.Type)
		aggParts = append(aggParts, fmt.Sprintf("SUM(CASE WHEN %s IS NULL THEN 1 ELSE 0 END) AS __null_%d", qCol, i))
		if supportsColumnDistinctCount(profileCols[i].Type) {
			distinctEnabled[i] = true
			aggParts = append(aggParts, fmt.Sprintf("COUNT(DISTINCT %s) AS __distinct_%d", qCol, i))
		}
	}

	aggSQL := fmt.Sprintf("SELECT %s FROM %s", strings.Join(aggParts, ", "), qualifiedTable)
	aggRes, _ := s.executeAuthorizedSQL(ctx, view, dbName, aggSQL, false, 1)
	if aggRes.Success {
		if total, ok := applyDecodedProfileStatsRow(aggRes.Data, profileCols, statCount, distinctEnabled); ok {
			return &total, warnings
		}
	} else if strings.TrimSpace(aggRes.Message) != "" {
		warnings = append(warnings, "列统计聚合跳过: "+strings.TrimSpace(aggRes.Message))
	}

	// Fallback: query total row count alone so rowCount remains populated even when column expressions fail.
	countSQL := fmt.Sprintf("SELECT COUNT(*) AS __total_rows FROM %s", qualifiedTable)
	if countRes, _ := s.executeAuthorizedSQL(ctx, view, dbName, countSQL, false, 1); countRes.Success {
		if sets, err := decodeResultSets(countRes.Data); err == nil && len(sets) > 0 && len(sets[0].Rows) > 0 {
			if total, ok := parseInt64FromRow(sets[0].Rows[0], "__total_rows"); ok {
				return &total, warnings
			}
		}
	}
	return nil, warnings
}

func applyDecodedProfileStatsRow(
	rawData any,
	profileCols []columnProfileStat,
	statCount int,
	distinctEnabled []bool,
) (int64, bool) {
	sets, err := decodeResultSets(rawData)
	if err != nil || len(sets) == 0 || len(sets[0].Rows) == 0 {
		return 0, false
	}
	row := sets[0].Rows[0]
	total, ok := parseInt64FromRow(row, "__total_rows")
	if !ok {
		return 0, false
	}
	for i := 0; i < statCount; i++ {
		if nulls, ok := parseInt64FromRow(row, fmt.Sprintf("__null_%d", i)); ok {
			n := nulls
			profileCols[i].NullCount = &n
			if total > 0 {
				profileCols[i].NullRate = float64(n) / float64(total)
			}
		}
		if distinctEnabled[i] {
			if distinct, ok := parseInt64FromRow(row, fmt.Sprintf("__distinct_%d", i)); ok {
				d := distinct
				profileCols[i].DistinctCount = &d
			}
		}
	}
	return total, true
}

func (s *Service) fetchMaskedProfileSampleRows(
	ctx context.Context,
	view connection.SavedConnectionView,
	dbName string,
	qualifiedTable string,
	sampleLimit int,
) ([]map[string]interface{}, []string) {
	if sampleLimit <= 0 {
		return nil, nil
	}
	sampleSQL := buildBoundedSampleSQL(view.Config.Type, qualifiedTable, sampleLimit)
	maskSettings, fence, err := s.effectiveResultMaskingForConnection(view)
	if err != nil {
		return nil, []string{"加载脱敏配置失败，样本数据已跳过: " + err.Error()}
	}
	if fence.Mode == ai.FenceModeSchemaOnly {
		return nil, []string{"该连接已开启 AI 隐私围栏「仅结构模式」，已自动隐藏样本行"}
	}
	sampleRes, dialect := s.executeAuthorizedSQL(ctx, view, dbName, sampleSQL, false, sampleLimit)
	if !sampleRes.Success {
		if msg := strings.TrimSpace(sampleRes.Message); msg != "" {
			return nil, []string{"样本数据读取跳过: " + msg}
		}
		return nil, nil
	}
	sets, decErr := decodeResultSets(sampleRes.Data)
	if decErr != nil || len(sets) == 0 {
		return nil, nil
	}
	if strings.TrimSpace(dialect) == "" {
		dialect = view.Config.Type
	}
	masked := maskResultSets(maskSettings, dialect, sampleSQL, sets)
	return masked[0].Rows, nil
}

func qualifyProfileTable(dialect string, schemaName string, tableName string) string {
	if strings.Contains(tableName, ".") {
		return quoteQualifiedDiffTable(tableName, dialect)
	}
	if schemaName != "" {
		return quoteDiffIdent(schemaName, dialect) + "." + quoteDiffIdent(tableName, dialect)
	}
	return quoteDiffIdent(tableName, dialect)
}

func buildBoundedSampleSQL(dialect string, qualifiedTable string, limit int) string {
	switch strings.ToLower(strings.TrimSpace(dialect)) {
	case "sqlserver", "mssql":
		return fmt.Sprintf("SELECT TOP %d * FROM %s", limit, qualifiedTable)
	case "oracle":
		return fmt.Sprintf("SELECT * FROM %s FETCH FIRST %d ROWS ONLY", qualifiedTable, limit)
	default:
		return fmt.Sprintf("SELECT * FROM %s LIMIT %d", qualifiedTable, limit)
	}
}

func parseInt64FromRow(row map[string]interface{}, key string) (int64, bool) {
	for k, v := range row {
		if !strings.EqualFold(strings.TrimSpace(k), key) || v == nil {
			continue
		}
		switch typed := v.(type) {
		case int64:
			return typed, true
		case int:
			return int64(typed), true
		case float64:
			return int64(typed), true
		default:
			var parsed int64
			if _, err := fmt.Sscanf(strings.TrimSpace(fmt.Sprint(v)), "%d", &parsed); err == nil {
				return parsed, true
			}
		}
	}
	return 0, false
}

// InspectSessions inspects live database sessions, slow queries, and lock-wait root blockers.
func (s *Service) InspectSessions(ctx context.Context, req *mcp.CallToolRequest, args inspectSessionsArgs) (*mcp.CallToolResult, inspectSessionsResult, error) {
	_ = req
	view, errRes := s.resolveConnectionContext(ctx, args.ConnectionID)
	if errRes != nil {
		return errRes, inspectSessionsResult{}, nil
	}
	maskSettings, fence, fenceErr := s.effectiveResultMaskingForConnection(view)
	if fenceErr != nil {
		return toolError("加载脱敏与隐私围栏配置失败: %v", fenceErr), inspectSessionsResult{}, nil
	}
	if fence.Mode == ai.FenceModeSchemaOnly {
		return toolError("连接 %q 已启用 AI 隐私围栏「仅结构模式」，禁止查看活跃会话实时 SQL", view.Name), inspectSessionsResult{}, nil
	}
	si, ok := s.backend.(sessionInspectBackend)
	if !ok {
		return toolError("当前后端不支持会话与锁等待监控"), inspectSessionsResult{}, nil
	}
	dbName := effectiveDBName(args.DBName, view.Config)
	minSlow := args.MinDurationMs
	if minSlow <= 0 {
		minSlow = defaultSlowSessionMs
	}
	includeLocks := args.IncludeLockWaits == nil || *args.IncludeLockWaits

	sessRes := si.DBListSessions(ctx, view.Config, dbName)
	if !sessRes.Success {
		return toolError("查询活跃会话失败: %s", strings.TrimSpace(sessRes.Message)), inspectSessionsResult{}, nil
	}
	var payload connection.SessionListPayload
	if err := remarshal(sessRes.Data, &payload); err != nil {
		return toolError("解析会话列表失败: %v", err), inspectSessionsResult{}, nil
	}

	filtered, activeCount, slowCount := filterDatabaseSessions(payload.Sessions, args.IncludeIdle, minSlow)
	waits, rootBlockers, warnings := collectLockWaitAnalysis(ctx, si, view.Config, dbName, includeLocks)
	if maskSettings.Enabled && maskSettings.ValuePIIDetection {
		if scrubbed, ok := scrubArbitraryDataPII(filtered, maskSettings).([]connection.DatabaseSession); ok {
			filtered = scrubbed
		} else {
			_ = remarshal(scrubArbitraryDataPII(filtered, maskSettings), &filtered)
		}
		if len(waits) > 0 {
			_ = remarshal(scrubArbitraryDataPII(waits, maskSettings), &waits)
		}
	}

	return successResult(), inspectSessionsResult{
		ConnectionID:   view.ID,
		DBName:         dbName,
		Engine:         payload.Engine,
		Supported:      payload.Capability.Supported,
		TotalSessions:  len(payload.Sessions),
		ActiveSessions: activeCount,
		SlowSessions:   slowCount,
		RootBlockers:   rootBlockers,
		Sessions:       filtered,
		LockWaits:      waits,
		Warnings:       warnings,
	}, nil
}

func filterDatabaseSessions(
	sessions []connection.DatabaseSession,
	includeIdle bool,
	minSlow int64,
) ([]connection.DatabaseSession, int, int) {
	filtered := make([]connection.DatabaseSession, 0, len(sessions))
	activeCount := 0
	slowCount := 0
	for _, sess := range sessions {
		stateLower := strings.ToLower(strings.TrimSpace(sess.State))
		isIdle := stateLower == "idle" || stateLower == "sleep" || stateLower == "sleeping"
		if !isIdle {
			activeCount++
		}
		if sess.DurationMs >= minSlow && !isIdle {
			slowCount++
		}
		if !includeIdle && isIdle {
			continue
		}
		filtered = append(filtered, sess)
	}
	return filtered, activeCount, slowCount
}

func collectLockWaitAnalysis(
	ctx context.Context,
	si sessionInspectBackend,
	cfg connection.ConnectionConfig,
	dbName string,
	includeLocks bool,
) ([]connection.DatabaseLockWait, []string, []string) {
	if !includeLocks {
		return nil, nil, nil
	}
	lockRes := si.DBListLockWaits(ctx, cfg, dbName)
	if !lockRes.Success {
		if msg := strings.TrimSpace(lockRes.Message); msg != "" {
			return nil, nil, []string{"锁等待查询失败: " + msg}
		}
		return nil, nil, nil
	}
	var lockPayload connection.LockWaitPayload
	if err := remarshal(lockRes.Data, &lockPayload); err != nil {
		return nil, nil, nil
	}
	return lockPayload.Waits, computeRootBlockerIDs(lockPayload.Waits), nil
}

func computeRootBlockerIDs(waits []connection.DatabaseLockWait) []string {
	if len(waits) == 0 {
		return nil
	}
	waitingSet := make(map[string]struct{}, len(waits))
	blockerSet := make(map[string]struct{}, len(waits))
	for _, w := range waits {
		if id := strings.TrimSpace(w.WaitingSessionID); id != "" {
			waitingSet[id] = struct{}{}
		}
		if id := strings.TrimSpace(w.BlockingSessionID); id != "" {
			blockerSet[id] = struct{}{}
		}
	}
	roots := make([]string, 0)
	for id := range blockerSet {
		if _, alsoWaiting := waitingSet[id]; !alsoWaiting {
			roots = append(roots, id)
		}
	}
	sort.Strings(roots)
	return roots
}
