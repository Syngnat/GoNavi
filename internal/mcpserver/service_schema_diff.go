package mcpserver

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"GoNavi-Wails/internal/connection"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const maxSchemaDiffTables = 80

type diffSchemaArgs struct {
	SourceConnectionID string   `json:"sourceConnectionId" jsonschema:"源数据库连接 ID"`
	SourceDBName       string   `json:"sourceDbName,omitempty" jsonschema:"可选源数据库/Schema 名称"`
	TargetConnectionID string   `json:"targetConnectionId" jsonschema:"目标数据库连接 ID"`
	TargetDBName       string   `json:"targetDbName,omitempty" jsonschema:"可选目标数据库/Schema 名称"`
	Tables             []string `json:"tables,omitempty" jsonschema:"可选指定对比表名列表；为空时对比两端前 80 张表"`
	IncludeDDL         *bool    `json:"includeDdl,omitempty" jsonschema:"是否生成目标端审阅用安全迁移 DDL（危险 DROP 默认注释），默认 true"`
}

type columnSchemaDiff struct {
	Column string `json:"column"`
	Kind   string `json:"kind"` // missing_in_target | extra_in_target | type | nullable | default
	Source string `json:"source,omitempty"`
	Target string `json:"target,omitempty"`
}

type indexSchemaDiff struct {
	Index  string `json:"index"`
	Kind   string `json:"kind"` // missing_in_target | extra_in_target | columns
	Source string `json:"source,omitempty"`
	Target string `json:"target,omitempty"`
}

type tableSchemaDiff struct {
	Table       string             `json:"table"`
	Status      string             `json:"status"` // missing_in_target | extra_in_target | changed
	ColumnDiffs []columnSchemaDiff `json:"columnDiffs,omitempty"`
	IndexDiffs  []indexSchemaDiff  `json:"indexDiffs,omitempty"`
	ReviewDDL   []string           `json:"reviewDdl,omitempty"`
}

type diffSchemaResult struct {
	SourceConnectionID string            `json:"sourceConnectionId"`
	SourceDBName       string            `json:"sourceDbName,omitempty"`
	TargetConnectionID string            `json:"targetConnectionId"`
	TargetDBName       string            `json:"targetDbName,omitempty"`
	ComparedTables     int               `json:"comparedTables"`
	IdenticalTables    int               `json:"identicalTables"`
	MissingInTarget    []string          `json:"missingInTarget"`
	ExtraInTarget      []string          `json:"extraInTarget"`
	ChangedTables      []tableSchemaDiff `json:"changedTables"`
	ReviewDDL          string            `json:"reviewDdl,omitempty"`
	Truncated          bool              `json:"truncated,omitempty"`
}

type diffTableIndex struct {
	exact map[string]string
	bare  map[string]string
}

func buildDiffTableIndex(names []string) diffTableIndex {
	exact := make(map[string]string, len(names))
	bareCounts := make(map[string]int, len(names))
	bareFirst := make(map[string]string, len(names))
	for _, raw := range names {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		exact[strings.ToLower(trimmed)] = trimmed
		b := strings.ToLower(bareTableName(trimmed))
		bareCounts[b]++
		if _, ok := bareFirst[b]; !ok {
			bareFirst[b] = trimmed
		}
	}
	bare := make(map[string]string, len(bareFirst))
	for b, count := range bareCounts {
		if count == 1 {
			bare[b] = bareFirst[b]
		}
	}
	return diffTableIndex{exact: exact, bare: bare}
}

func (idx diffTableIndex) resolve(key string) (string, bool) {
	lower := strings.ToLower(strings.TrimSpace(key))
	if name, ok := idx.exact[lower]; ok {
		return name, true
	}
	if !strings.Contains(lower, ".") {
		if name, ok := idx.bare[lower]; ok {
			return name, true
		}
	}
	if b := strings.ToLower(bareTableName(lower)); b != lower {
		if name, ok := idx.exact[b]; ok {
			return name, true
		}
	}
	return "", false
}

// DiffSchema compares two databases/tables across connections and produces safe review DDL without mutating either side.
func (s *Service) DiffSchema(ctx context.Context, req *mcp.CallToolRequest, args diffSchemaArgs) (*mcp.CallToolResult, diffSchemaResult, error) {
	_ = req
	sourceView, errRes := s.resolveConnection(args.SourceConnectionID)
	if errRes != nil {
		return errRes, diffSchemaResult{}, nil
	}
	targetView, errRes := s.resolveConnection(args.TargetConnectionID)
	if errRes != nil {
		return errRes, diffSchemaResult{}, nil
	}
	sourceDB := effectiveDBName(args.SourceDBName, sourceView.Config)
	targetDB := effectiveDBName(args.TargetDBName, targetView.Config)
	includeDDL := args.IncludeDDL == nil || *args.IncludeDDL

	sourceIdx, errMsg := s.fetchDiffTableIndex(ctx, sourceView.Config, sourceDB)
	if errMsg != "" {
		return toolError("读取源库表列表失败: %s", errMsg), diffSchemaResult{}, nil
	}
	targetIdx, errMsg := s.fetchDiffTableIndex(ctx, targetView.Config, targetDB)
	if errMsg != "" {
		return toolError("读取目标库表列表失败: %s", errMsg), diffSchemaResult{}, nil
	}

	scopeTables, truncated := buildSchemaDiffScope(args.Tables, sourceIdx, targetIdx)
	sameEngine := strings.EqualFold(strings.TrimSpace(sourceView.Config.Type), strings.TrimSpace(targetView.Config.Type))
	missingInTarget := make([]string, 0)
	extraInTarget := make([]string, 0)
	changedTables := make([]tableSchemaDiff, 0)
	allReviewDDL := make([]string, 0)
	identicalCount := 0

	for _, tableKey := range scopeTables {
		if ctx.Err() != nil {
			return toolError("结构比对被取消: %v", ctx.Err()), diffSchemaResult{}, nil
		}
		srcName, inSrc := sourceIdx.resolve(tableKey)
		tgtName, inTgt := targetIdx.resolve(tableKey)
		if inSrc && !inTgt {
			missingInTarget = append(missingInTarget, srcName)
			if includeDDL {
				if ddl := s.formatMissingTableReviewDDL(ctx, sourceView.Config, sourceDB, srcName, sameEngine); ddl != "" {
					allReviewDDL = append(allReviewDDL, ddl)
				}
			}
			continue
		}
		if !inSrc && inTgt {
			extraInTarget = append(extraInTarget, tgtName)
			if includeDDL {
				allReviewDDL = append(allReviewDDL, fmt.Sprintf("-- [REVIEW REQUIRED] Extra table in target: DROP TABLE %s;", quoteQualifiedDiffTable(tgtName, targetView.Config.Type)))
			}
			continue
		}
		diff, ok := s.diffOneTable(ctx, sourceView.Config, sourceDB, srcName, targetView.Config, targetDB, tgtName, includeDDL)
		if !ok {
			identicalCount++
			continue
		}
		changedTables = append(changedTables, diff)
		allReviewDDL = append(allReviewDDL, diff.ReviewDDL...)
	}

	return successResult(), diffSchemaResult{
		SourceConnectionID: sourceView.ID,
		SourceDBName:       sourceDB,
		TargetConnectionID: targetView.ID,
		TargetDBName:       targetDB,
		ComparedTables:     len(scopeTables),
		IdenticalTables:    identicalCount,
		MissingInTarget:    missingInTarget,
		ExtraInTarget:      extraInTarget,
		ChangedTables:      changedTables,
		ReviewDDL:          strings.Join(allReviewDDL, "\n\n"),
		Truncated:          truncated,
	}, nil
}

func (s *Service) formatMissingTableReviewDDL(
	ctx context.Context,
	srcCfg connection.ConnectionConfig,
	srcDB string,
	srcName string,
	sameEngine bool,
) string {
	ddl := s.fetchTableDDLText(ctx, srcCfg, srcDB, srcName)
	if ddl == "" {
		return fmt.Sprintf("-- [REVIEW] Table missing in target: %s", srcName)
	}
	trimmed := strings.TrimRight(ddl, "; \n")
	if !sameEngine {
		commented := "-- " + strings.ReplaceAll(trimmed, "\n", "\n-- ")
		return fmt.Sprintf("-- [CROSS-ENGINE REVIEW] Table missing in target: %s (source dialect=%s)\n%s", srcName, srcCfg.Type, commented)
	}
	return fmt.Sprintf("-- Table missing in target: %s\n%s;", srcName, trimmed)
}

func (s *Service) fetchDiffTableIndex(ctx context.Context, cfg connection.ConnectionConfig, dbName string) (diffTableIndex, string) {
	res := s.backend.DBGetTables(ctx, cfg, dbName)
	if !res.Success {
		return diffTableIndex{}, strings.TrimSpace(res.Message)
	}
	names, err := decodeNamedStringSlice(res.Data, "Table", "table", "name")
	if err != nil {
		return diffTableIndex{}, err.Error()
	}
	return buildDiffTableIndex(names), ""
}

func buildSchemaDiffScope(requested []string, sourceIdx diffTableIndex, targetIdx diffTableIndex) ([]string, bool) {
	keys := make([]string, 0)
	seen := make(map[string]struct{})
	canonicalKey := func(raw string) string {
		lower := strings.ToLower(strings.TrimSpace(raw))
		if lower == "" {
			return ""
		}
		if _, ok := sourceIdx.exact[lower]; ok {
			return lower
		}
		if _, ok := targetIdx.exact[lower]; ok {
			return lower
		}
		b := strings.ToLower(bareTableName(lower))
		if srcMatch, ok := sourceIdx.bare[b]; ok {
			if tgtMatch, tOk := targetIdx.bare[b]; tOk && (strings.EqualFold(srcMatch, b) || strings.EqualFold(tgtMatch, b)) {
				return b
			}
		}
		return lower
	}
	add := func(raw string) {
		key := canonicalKey(raw)
		if key == "" {
			return
		}
		if _, ok := seen[key]; ok {
			return
		}
		seen[key] = struct{}{}
		keys = append(keys, key)
	}
	if len(requested) > 0 {
		for _, table := range requested {
			add(table)
		}
	} else {
		for k := range sourceIdx.exact {
			add(k)
		}
		for k := range targetIdx.exact {
			add(k)
		}
		sort.Strings(keys)
	}
	truncated := len(keys) > maxSchemaDiffTables
	if truncated {
		keys = keys[:maxSchemaDiffTables]
	}
	return keys, truncated
}

func (s *Service) diffOneTable(
	ctx context.Context,
	srcCfg connection.ConnectionConfig, srcDB string, srcTable string,
	tgtCfg connection.ConnectionConfig, tgtDB string, tgtTable string,
	includeDDL bool,
) (tableSchemaDiff, bool) {
	srcCols := s.fetchColumnsForDiff(ctx, srcCfg, srcDB, srcTable)
	tgtCols := s.fetchColumnsForDiff(ctx, tgtCfg, tgtDB, tgtTable)
	srcIdx := s.fetchIndexesForDiff(ctx, srcCfg, srcDB, srcTable)
	tgtIdx := s.fetchIndexesForDiff(ctx, tgtCfg, tgtDB, tgtTable)

	sameEngine := strings.EqualFold(strings.TrimSpace(srcCfg.Type), strings.TrimSpace(tgtCfg.Type))
	colDiffs, ddlLines := compareColumnsForMCPDiff(tgtTable, tgtCfg.Type, srcCols, tgtCols, sameEngine, includeDDL)
	idxDiffs := compareIndexesForMCPDiff(srcIdx, tgtIdx)

	if len(colDiffs) == 0 && len(idxDiffs) == 0 {
		return tableSchemaDiff{}, false
	}
	return tableSchemaDiff{
		Table:       srcTable,
		Status:      "changed",
		ColumnDiffs: colDiffs,
		IndexDiffs:  idxDiffs,
		ReviewDDL:   ddlLines,
	}, true
}

func (s *Service) fetchColumnsForDiff(ctx context.Context, cfg connection.ConnectionConfig, dbName string, table string) []connection.ColumnDefinition {
	res := s.backend.DBGetColumns(ctx, cfg, dbName, table)
	if !res.Success {
		return nil
	}
	cols, _ := decodeColumns(res.Data)
	return cols
}

func (s *Service) fetchIndexesForDiff(ctx context.Context, cfg connection.ConnectionConfig, dbName string, table string) []connection.IndexDefinition {
	res := s.backend.DBGetIndexes(ctx, cfg, dbName, table)
	if !res.Success {
		return nil
	}
	var indexes []connection.IndexDefinition
	_ = remarshal(res.Data, &indexes)
	return indexes
}

func (s *Service) fetchTableDDLText(ctx context.Context, cfg connection.ConnectionConfig, dbName string, table string) string {
	res := s.backend.DBShowCreateTable(ctx, cfg, dbName, table)
	if !res.Success {
		return ""
	}
	if text, ok := res.Data.(string); ok {
		return strings.TrimSpace(text)
	}
	return strings.TrimSpace(fmt.Sprint(res.Data))
}

func compareColumnsForMCPDiff(
	table string,
	targetDialect string,
	srcCols []connection.ColumnDefinition,
	tgtCols []connection.ColumnDefinition,
	sameEngine bool,
	includeDDL bool,
) ([]columnSchemaDiff, []string) {
	srcMap := make(map[string]connection.ColumnDefinition, len(srcCols))
	for _, c := range srcCols {
		srcMap[strings.ToLower(strings.TrimSpace(c.Name))] = c
	}
	tgtMap := make(map[string]connection.ColumnDefinition, len(tgtCols))
	for _, c := range tgtCols {
		tgtMap[strings.ToLower(strings.TrimSpace(c.Name))] = c
	}

	diffs := make([]columnSchemaDiff, 0)
	ddl := make([]string, 0)
	qTable := quoteQualifiedDiffTable(table, targetDialect)

	for _, sc := range srcCols {
		key := strings.ToLower(strings.TrimSpace(sc.Name))
		tc, exists := tgtMap[key]
		if !exists {
			diffs = append(diffs, columnSchemaDiff{Column: sc.Name, Kind: "missing_in_target", Source: sc.Type})
			if includeDDL {
				ddl = append(ddl, formatAddColumnReviewDDL(qTable, sc, targetDialect, sameEngine))
			}
			continue
		}
		if sameEngine && !strings.EqualFold(strings.TrimSpace(sc.Type), strings.TrimSpace(tc.Type)) {
			diffs = append(diffs, columnSchemaDiff{Column: sc.Name, Kind: "type", Source: sc.Type, Target: tc.Type})
			if includeDDL {
				ddl = append(ddl, fmt.Sprintf("-- [REVIEW] %s.%s type differs: source=%s target=%s", table, sc.Name, sc.Type, tc.Type))
			}
		}
		if !strings.EqualFold(strings.TrimSpace(sc.Nullable), strings.TrimSpace(tc.Nullable)) {
			diffs = append(diffs, columnSchemaDiff{Column: sc.Name, Kind: "nullable", Source: sc.Nullable, Target: tc.Nullable})
		}
	}
	for _, tc := range tgtCols {
		key := strings.ToLower(strings.TrimSpace(tc.Name))
		if _, exists := srcMap[key]; !exists {
			diffs = append(diffs, columnSchemaDiff{Column: tc.Name, Kind: "extra_in_target", Target: tc.Type})
			if includeDDL {
				ddl = append(ddl, fmt.Sprintf("-- [REVIEW REQUIRED] ALTER TABLE %s DROP COLUMN %s;", qTable, quoteDiffIdent(tc.Name, targetDialect)))
			}
		}
	}
	return diffs, ddl
}

func formatAddColumnReviewDDL(
	qTable string,
	col connection.ColumnDefinition,
	targetDialect string,
	sameEngine bool,
) string {
	qCol := quoteDiffIdent(col.Name, targetDialect)
	nullClause := "NULL"
	if strings.EqualFold(strings.TrimSpace(col.Nullable), "NO") {
		nullClause = "NOT NULL"
	}
	if !sameEngine {
		return fmt.Sprintf("-- [CROSS-ENGINE REVIEW] Map source type %q to %s: ALTER TABLE %s ADD %s <target_type> %s;", col.Type, targetDialect, qTable, qCol, nullClause)
	}
	switch strings.ToLower(strings.TrimSpace(targetDialect)) {
	case "sqlserver", "mssql", "oracle", "dameng":
		return fmt.Sprintf("ALTER TABLE %s ADD %s %s %s;", qTable, qCol, col.Type, nullClause)
	case "clickhouse":
		colType := strings.TrimSpace(col.Type)
		if nullClause == "NULL" && !strings.HasPrefix(strings.ToLower(colType), "nullable(") {
			colType = fmt.Sprintf("Nullable(%s)", colType)
		}
		return fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s;", qTable, qCol, colType)
	default:
		return fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s %s;", qTable, qCol, col.Type, nullClause)
	}
}

func compareIndexesForMCPDiff(srcIdx []connection.IndexDefinition, tgtIdx []connection.IndexDefinition) []indexSchemaDiff {
	group := func(items []connection.IndexDefinition) map[string][]string {
		m := make(map[string][]connection.IndexDefinition)
		for _, item := range items {
			key := strings.ToLower(strings.TrimSpace(item.Name))
			if key == "" {
				continue
			}
			m[key] = append(m[key], item)
		}
		out := make(map[string][]string, len(m))
		for k, list := range m {
			sort.Slice(list, func(i, j int) bool { return list[i].SeqInIndex < list[j].SeqInIndex })
			cols := make([]string, 0, len(list))
			predicate := ""
			unique := true
			for _, it := range list {
				if it.NonUnique != 0 {
					unique = false
				}
				entry := strings.ToLower(strings.TrimSpace(it.ColumnName))
				if sortOrder := strings.ToLower(strings.TrimSpace(it.SortOrder)); sortOrder != "" {
					entry += " " + sortOrder
				}
				cols = append(cols, entry)
				if predicate == "" && strings.TrimSpace(it.FilterPredicate) != "" {
					predicate = strings.ToLower(strings.TrimSpace(it.FilterPredicate))
				}
			}
			if unique && len(cols) > 0 {
				cols[0] = "unique " + cols[0]
			}
			if predicate != "" && len(cols) > 0 {
				cols[len(cols)-1] += " where " + predicate
			}
			out[k] = cols
		}
		return out
	}

	srcMap := group(srcIdx)
	tgtMap := group(tgtIdx)
	diffs := make([]indexSchemaDiff, 0)
	for name, sCols := range srcMap {
		tCols, ok := tgtMap[name]
		if !ok {
			diffs = append(diffs, indexSchemaDiff{Index: name, Kind: "missing_in_target", Source: strings.Join(sCols, ", ")})
		} else if strings.Join(sCols, ",") != strings.Join(tCols, ",") {
			diffs = append(diffs, indexSchemaDiff{Index: name, Kind: "columns", Source: strings.Join(sCols, ", "), Target: strings.Join(tCols, ", ")})
		}
	}
	for name, tCols := range tgtMap {
		if _, ok := srcMap[name]; !ok {
			diffs = append(diffs, indexSchemaDiff{Index: name, Kind: "extra_in_target", Target: strings.Join(tCols, ", ")})
		}
	}
	sort.Slice(diffs, func(i, j int) bool { return diffs[i].Index < diffs[j].Index })
	return diffs
}

func quoteQualifiedDiffTable(table string, dialect string) string {
	trimmed := strings.TrimSpace(table)
	if !strings.Contains(trimmed, ".") {
		return quoteDiffIdent(trimmed, dialect)
	}
	parts := strings.Split(trimmed, ".")
	quoted := make([]string, 0, len(parts))
	for _, part := range parts {
		if p := strings.TrimSpace(part); p != "" {
			quoted = append(quoted, quoteDiffIdent(p, dialect))
		}
	}
	if len(quoted) == 0 {
		return quoteDiffIdent(trimmed, dialect)
	}
	return strings.Join(quoted, ".")
}

func quoteDiffIdent(ident string, dialect string) string {
	clean := strings.TrimSpace(ident)
	switch strings.ToLower(strings.TrimSpace(dialect)) {
	case "mysql", "mariadb", "tidb", "starrocks", "doris", "clickhouse":
		return "`" + strings.ReplaceAll(clean, "`", "``") + "`"
	case "sqlserver", "mssql":
		return "[" + strings.ReplaceAll(clean, "]", "]]") + "]"
	default:
		return `"` + strings.ReplaceAll(clean, `"`, `""`) + `"`
	}
}
