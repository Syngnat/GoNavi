package mcpserver

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"GoNavi-Wails/internal/connection"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	defaultERMaxTables = 60
	maxERMaxTables     = 150
	defaultJoinMaxHops = 4
	maxJoinMaxHops     = 8
)

type getERGraphArgs struct {
	ConnectionID    string   `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName          string   `json:"dbName,omitempty" jsonschema:"可选数据库/Schema 名称"`
	SchemaName      string   `json:"schemaName,omitempty" jsonschema:"可选 Schema 过滤（PostgreSQL/Oracle/SQL Server 等多 Schema 库）"`
	TableNames      []string `json:"tableNames,omitempty" jsonschema:"可选指定表名列表；为空时自动扫描前 maxTables 张表"`
	MaxTables       int      `json:"maxTables,omitempty" jsonschema:"最大扫描表数，默认 60，上限 150"`
	IncludeInferred bool     `json:"includeInferred,omitempty" jsonschema:"是否附带按 *_id 命名规则推断的弱关联边，默认 false"`
}

type erGraphNode struct {
	Table       string   `json:"table"`
	Comment     string   `json:"comment,omitempty"`
	PrimaryKeys []string `json:"primaryKeys,omitempty"`
	ColumnCount int      `json:"columnCount"`
}

type erGraphEdge struct {
	FromTable  string `json:"fromTable"`
	FromColumn string `json:"fromColumn"`
	ToTable    string `json:"toTable"`
	ToColumn   string `json:"toColumn"`
	Constraint string `json:"constraint,omitempty"`
	Inferred   bool   `json:"inferred,omitempty"`
}

type getERGraphResult struct {
	ConnectionID string        `json:"connectionId"`
	DBName       string        `json:"dbName,omitempty"`
	SchemaName   string        `json:"schemaName,omitempty"`
	NodeCount    int           `json:"nodeCount"`
	EdgeCount    int           `json:"edgeCount"`
	Truncated    bool          `json:"truncated,omitempty"`
	Warnings     []string      `json:"warnings,omitempty"`
	Nodes        []erGraphNode `json:"nodes"`
	Edges        []erGraphEdge `json:"edges"`
}

type findJoinPathArgs struct {
	ConnectionID    string `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName          string `json:"dbName,omitempty" jsonschema:"可选数据库/Schema 名称"`
	SchemaName      string `json:"schemaName,omitempty" jsonschema:"可选 Schema 名称"`
	FromTable       string `json:"fromTable" jsonschema:"起始表名"`
	ToTable         string `json:"toTable" jsonschema:"目标表名"`
	MaxHops         int    `json:"maxHops,omitempty" jsonschema:"最大关联跳数，默认 4，上限 8"`
	IncludeInferred *bool  `json:"includeInferred,omitempty" jsonschema:"无显式外键时是否允许按 *_id 命名推断关联，默认 true"`
}

type joinPathStep struct {
	LeftTable   string `json:"leftTable"`
	LeftColumn  string `json:"leftColumn"`
	RightTable  string `json:"rightTable"`
	RightColumn string `json:"rightColumn"`
	Inferred    bool   `json:"inferred,omitempty"`
}

type findJoinPathResult struct {
	ConnectionID string         `json:"connectionId"`
	DBName       string         `json:"dbName,omitempty"`
	FromTable    string         `json:"fromTable"`
	ToTable      string         `json:"toTable"`
	Found        bool           `json:"found"`
	UsedInferred bool           `json:"usedInferred,omitempty"`
	Hops         int            `json:"hops"`
	Steps        []joinPathStep `json:"steps"`
	JoinSQL      string         `json:"joinSql,omitempty"`
	Message      string         `json:"message,omitempty"`
}

// GetERGraph returns table nodes and foreign-key (plus optional inferred) edges.
func (s *Service) GetERGraph(ctx context.Context, req *mcp.CallToolRequest, args getERGraphArgs) (*mcp.CallToolResult, getERGraphResult, error) {
	_ = req
	view, errResult := s.resolveConnection(args.ConnectionID)
	if errResult != nil {
		return errResult, getERGraphResult{}, nil
	}
	dbName := effectiveDBName(args.DBName, view.Config)
	maxTables := args.MaxTables
	if maxTables <= 0 {
		maxTables = defaultERMaxTables
	}
	if maxTables > maxERMaxTables {
		maxTables = maxERMaxTables
	}

	snapshot, truncated, errMsg := s.loadERSnapshot(ctx, view.Config, dbName, strings.TrimSpace(args.SchemaName), args.TableNames, maxTables)
	if errMsg != "" {
		return toolError("构建 ER 图失败: %s", errMsg), getERGraphResult{}, nil
	}

	nodes, edges := buildERGraphFromSnapshot(snapshot, args.IncludeInferred)
	return successResult(), getERGraphResult{
		ConnectionID: view.ID,
		DBName:       dbName,
		SchemaName:   strings.TrimSpace(args.SchemaName),
		NodeCount:    len(nodes),
		EdgeCount:    len(edges),
		Truncated:    truncated,
		Warnings:     snapshot.Warnings,
		Nodes:        nodes,
		Edges:        edges,
	}, nil
}

// FindJoinPath computes the shortest join path between two tables using FK edges (with optional *_id inference).
func (s *Service) FindJoinPath(ctx context.Context, req *mcp.CallToolRequest, args findJoinPathArgs) (*mcp.CallToolResult, findJoinPathResult, error) {
	_ = req
	view, errResult := s.resolveConnection(args.ConnectionID)
	if errResult != nil {
		return errResult, findJoinPathResult{}, nil
	}
	fromTable := strings.TrimSpace(args.FromTable)
	toTable := strings.TrimSpace(args.ToTable)
	if fromTable == "" || toTable == "" {
		return toolError("fromTable 和 toTable 不能为空"), findJoinPathResult{}, nil
	}
	dbName := effectiveDBName(args.DBName, view.Config)
	maxHops := args.MaxHops
	if maxHops <= 0 {
		maxHops = defaultJoinMaxHops
	}
	if maxHops > maxJoinMaxHops {
		maxHops = maxJoinMaxHops
	}
	allowInferred := args.IncludeInferred == nil || *args.IncludeInferred

	snapshot, _, errMsg := s.loadERSnapshot(ctx, view.Config, dbName, strings.TrimSpace(args.SchemaName), nil, maxERMaxTables)
	if errMsg != "" {
		return toolError("读取表关联关系失败: %s", errMsg), findJoinPathResult{}, nil
	}

	_, explicitEdges := buildERGraphFromSnapshot(snapshot, false)
	steps := bfsJoinPath(explicitEdges, fromTable, toTable, maxHops)
	usedInferred := false
	if len(steps) == 0 && allowInferred {
		_, allEdges := buildERGraphFromSnapshot(snapshot, true)
		steps = bfsJoinPath(allEdges, fromTable, toTable, maxHops)
		for _, step := range steps {
			if step.Inferred {
				usedInferred = true
				break
			}
		}
	}

	if len(steps) == 0 {
		return successResult(), findJoinPathResult{
			ConnectionID: view.ID,
			DBName:       dbName,
			FromTable:    fromTable,
			ToTable:      toTable,
			Found:        false,
			Steps:        []joinPathStep{},
			Message:      fmt.Sprintf("在 %d 跳内未找到 %s 与 %s 的关联路径", maxHops, fromTable, toTable),
		}, nil
	}

	return successResult(), findJoinPathResult{
		ConnectionID: view.ID,
		DBName:       dbName,
		FromTable:    fromTable,
		ToTable:      toTable,
		Found:        true,
		UsedInferred: usedInferred,
		Hops:         len(steps),
		Steps:        steps,
		JoinSQL:      renderJoinPathSQL(fromTable, steps),
	}, nil
}

func (s *Service) loadERSnapshot(
	ctx context.Context,
	config connection.ConnectionConfig,
	dbName string,
	schemaName string,
	requestedTables []string,
	maxTables int,
) (connection.ErDiagramDatabaseSnapshot, bool, string) {
	truncated := false
	tables := requestedTables
	var tablesLoadErr string
	if len(tables) == 0 {
		tblRes := s.backend.DBGetTables(ctx, config, dbName)
		if tblRes.Success {
			decoded, err := decodeNamedStringSlice(tblRes.Data, "Table", "table", "name")
			if err != nil {
				tablesLoadErr = err.Error()
			} else {
				if len(decoded) > maxTables {
					truncated = true
					decoded = decoded[:maxTables]
				}
				tables = decoded
			}
		} else {
			tablesLoadErr = strings.TrimSpace(tblRes.Message)
			if tablesLoadErr == "" {
				tablesLoadErr = "读取数据库表列表失败"
			}
		}
	} else if len(tables) > maxTables {
		truncated = true
		tables = tables[:maxTables]
	}

	if er, ok := s.backend.(erSnapshotBackend); ok {
		res := er.DBGetDatabaseErSnapshot(ctx, config, dbName, schemaName, tables)
		if res.Success {
			var snap connection.ErDiagramDatabaseSnapshot
			if err := remarshal(res.Data, &snap); err == nil {
				return snap, truncated, ""
			}
		} else if tablesLoadErr != "" {
			return connection.ErDiagramDatabaseSnapshot{}, false, tablesLoadErr
		}
	}
	if tablesLoadErr != "" {
		return connection.ErDiagramDatabaseSnapshot{}, false, tablesLoadErr
	}

	// Fallback using core Backend methods (also supports unit tests with fakeBackend).
	snap := connection.ErDiagramDatabaseSnapshot{
		Database:        dbName,
		Schema:          schemaName,
		Tables:          make([]connection.ErDiagramTableSnapshot, 0, len(tables)),
		TotalTableCount: len(tables),
	}
	for _, table := range tables {
		if ctx.Err() != nil {
			return snap, truncated, ctx.Err().Error()
		}
		var cols []connection.ColumnDefinition
		if colRes := s.backend.DBGetColumns(ctx, config, dbName, table); colRes.Success {
			if decoded, err := decodeColumns(colRes.Data); err == nil {
				cols = decoded
			}
		}
		var fks []connection.ForeignKeyDefinition
		if fkRes := s.backend.DBGetForeignKeys(ctx, config, dbName, table); fkRes.Success {
			_ = remarshal(fkRes.Data, &fks)
		}
		snap.Tables = append(snap.Tables, connection.ErDiagramTableSnapshot{
			TableName:   table,
			Columns:     cols,
			ForeignKeys: fks,
		})
	}
	return snap, truncated, ""
}

func buildERGraphFromSnapshot(snapshot connection.ErDiagramDatabaseSnapshot, includeInferred bool) ([]erGraphNode, []erGraphEdge) {
	nodes := make([]erGraphNode, 0, len(snapshot.Tables))
	edges := make([]erGraphEdge, 0)
	edgeKeys := make(map[string]struct{})
	pkByTable := make(map[string]string, len(snapshot.Tables))
	tableByLower, ambiguousBare := indexERTablesByLower(snapshot.Tables)

	for _, tbl := range snapshot.Tables {
		pks := extractPrimaryKeyNames(tbl.Columns)
		if len(pks) > 0 {
			pkByTable[strings.ToLower(tbl.TableName)] = pks[0]
		}
		nodes = append(nodes, erGraphNode{
			Table:       tbl.TableName,
			Comment:     tbl.Comment,
			PrimaryKeys: pks,
			ColumnCount: len(tbl.Columns),
		})
		for _, fk := range tbl.ForeignKeys {
			if strings.TrimSpace(fk.ColumnName) == "" || strings.TrimSpace(fk.RefTableName) == "" {
				continue
			}
			refCol := strings.TrimSpace(fk.RefColumnName)
			if refCol == "" {
				refCol = "id"
			}
			key := strings.ToLower(tbl.TableName + "." + fk.ColumnName + "->" + fk.RefTableName + "." + refCol)
			if _, exists := edgeKeys[key]; exists {
				continue
			}
			edgeKeys[key] = struct{}{}
			edges = append(edges, erGraphEdge{
				FromTable:  tbl.TableName,
				FromColumn: fk.ColumnName,
				ToTable:    fk.RefTableName,
				ToColumn:   refCol,
				Constraint: fk.ConstraintName,
			})
		}
	}

	if includeInferred {
		edges = appendInferredEREdges(snapshot.Tables, tableByLower, ambiguousBare, pkByTable, edgeKeys, edges)
	}

	sort.Slice(nodes, func(i, j int) bool { return nodes[i].Table < nodes[j].Table })
	return nodes, edges
}

func extractPrimaryKeyNames(cols []connection.ColumnDefinition) []string {
	pks := make([]string, 0, 2)
	for _, col := range cols {
		if strings.EqualFold(strings.TrimSpace(col.Key), "PRI") || strings.EqualFold(strings.TrimSpace(col.Key), "PRIMARY") {
			pks = append(pks, col.Name)
		}
	}
	return pks
}

func indexERTablesByLower(tables []connection.ErDiagramTableSnapshot) (map[string]string, map[string]bool) {
	tableByLower := make(map[string]string, len(tables)*2)
	bareCounts := make(map[string]int, len(tables))
	for _, tbl := range tables {
		fullLower := strings.ToLower(strings.TrimSpace(tbl.TableName))
		if fullLower != "" {
			tableByLower[fullLower] = tbl.TableName
		}
		bareLower := strings.ToLower(bareTableName(tbl.TableName))
		if bareLower != "" {
			bareCounts[bareLower]++
		}
	}
	ambiguousBare := make(map[string]bool)
	for _, tbl := range tables {
		bareLower := strings.ToLower(bareTableName(tbl.TableName))
		if bareCounts[bareLower] > 1 {
			ambiguousBare[bareLower] = true
			continue
		}
		if _, exists := tableByLower[bareLower]; !exists {
			tableByLower[bareLower] = tbl.TableName
		}
	}
	return tableByLower, ambiguousBare
}

func appendInferredEREdges(
	tables []connection.ErDiagramTableSnapshot,
	tableByLower map[string]string,
	ambiguousBare map[string]bool,
	pkByTable map[string]string,
	edgeKeys map[string]struct{},
	edges []erGraphEdge,
) []erGraphEdge {
	for _, tbl := range tables {
		tblSchema := tableSchemaPrefix(tbl.TableName)
		for _, col := range tbl.Columns {
			lowerCol := strings.ToLower(strings.TrimSpace(col.Name))
			if !strings.HasSuffix(lowerCol, "_id") || len(lowerCol) <= 3 {
				continue
			}
			stem := strings.TrimSuffix(lowerCol, "_id")
			targetTable, found := matchInferredTargetTable(stem, tblSchema, tableByLower, ambiguousBare)
			if !found || strings.EqualFold(targetTable, tbl.TableName) {
				continue
			}
			targetPK := pkByTable[strings.ToLower(targetTable)]
			if targetPK == "" {
				targetPK = "id"
			}
			key := strings.ToLower(tbl.TableName + "." + col.Name + "->" + targetTable + "." + targetPK)
			if _, exists := edgeKeys[key]; exists {
				continue
			}
			edgeKeys[key] = struct{}{}
			edges = append(edges, erGraphEdge{
				FromTable:  tbl.TableName,
				FromColumn: col.Name,
				ToTable:    targetTable,
				ToColumn:   targetPK,
				Inferred:   true,
			})
		}
	}
	return edges
}

func tableSchemaPrefix(name string) string {
	trimmed := strings.TrimSpace(name)
	if idx := strings.LastIndexByte(trimmed, '.'); idx > 0 {
		return strings.ToLower(trimmed[:idx])
	}
	return ""
}

func bareTableName(name string) string {
	trimmed := strings.TrimSpace(name)
	if idx := strings.LastIndexByte(trimmed, '.'); idx >= 0 && idx+1 < len(trimmed) {
		return trimmed[idx+1:]
	}
	return trimmed
}

func matchInferredTargetTable(
	stem string,
	sameSchema string,
	tableByLower map[string]string,
	ambiguousBare map[string]bool,
) (string, bool) {
	candidates := []string{stem, stem + "s", stem + "es"}
	if strings.HasSuffix(stem, "y") && len(stem) > 1 {
		candidates = append(candidates, stem[:len(stem)-1]+"ies")
	}
	if sameSchema != "" {
		for _, cand := range candidates {
			if target, ok := tableByLower[sameSchema+"."+cand]; ok {
				return target, true
			}
		}
	}
	for _, cand := range candidates {
		if ambiguousBare[cand] {
			continue
		}
		if target, ok := tableByLower[cand]; ok {
			return target, true
		}
	}
	return "", false
}

func resolveGraphNodeKey(raw string, knownExact map[string]struct{}, bareToExact map[string]string) string {
	lower := strings.ToLower(strings.TrimSpace(raw))
	if _, ok := knownExact[lower]; ok {
		return lower
	}
	b := strings.ToLower(bareTableName(lower))
	if exact, ok := bareToExact[b]; ok {
		return exact
	}
	return b
}

func bfsJoinPath(edges []erGraphEdge, fromTable string, toTable string, maxHops int) []joinPathStep {
	knownExact := make(map[string]struct{}, len(edges)*2)
	bareCounts := make(map[string]int, len(edges)*2)
	bareFirst := make(map[string]string, len(edges)*2)
	registerNode := func(t string) {
		exact := strings.ToLower(strings.TrimSpace(t))
		if exact == "" {
			return
		}
		if _, seen := knownExact[exact]; seen {
			return
		}
		knownExact[exact] = struct{}{}
		b := strings.ToLower(bareTableName(exact))
		bareCounts[b]++
		bareFirst[b] = exact
	}
	for _, edge := range edges {
		registerNode(edge.FromTable)
		registerNode(edge.ToTable)
	}
	bareToExact := make(map[string]string, len(bareFirst))
	for b, count := range bareCounts {
		if count == 1 {
			bareToExact[b] = bareFirst[b]
		}
	}

	startKey := resolveGraphNodeKey(fromTable, knownExact, bareToExact)
	goalKey := resolveGraphNodeKey(toTable, knownExact, bareToExact)
	if startKey == "" || startKey == goalKey {
		return nil
	}

	adj := make(map[string][]joinPathStep)
	for _, edge := range edges {
		aKey := resolveGraphNodeKey(edge.FromTable, knownExact, bareToExact)
		bKey := resolveGraphNodeKey(edge.ToTable, knownExact, bareToExact)
		adj[aKey] = append(adj[aKey], joinPathStep{
			LeftTable:   edge.FromTable,
			LeftColumn:  edge.FromColumn,
			RightTable:  edge.ToTable,
			RightColumn: edge.ToColumn,
			Inferred:    edge.Inferred,
		})
		adj[bKey] = append(adj[bKey], joinPathStep{
			LeftTable:   edge.ToTable,
			LeftColumn:  edge.ToColumn,
			RightTable:  edge.FromTable,
			RightColumn: edge.FromColumn,
			Inferred:    edge.Inferred,
		})
	}

	type queueItem struct {
		tableKey string
		path     []joinPathStep
	}
	queue := []queueItem{{tableKey: startKey}}
	visited := map[string]bool{startKey: true}

	for len(queue) > 0 {
		curr := queue[0]
		queue = queue[1:]
		if len(curr.path) >= maxHops {
			continue
		}
		for _, step := range adj[curr.tableKey] {
			nextKey := resolveGraphNodeKey(step.RightTable, knownExact, bareToExact)
			nextPath := append(append([]joinPathStep(nil), curr.path...), step)
			if nextKey == goalKey {
				return nextPath
			}
			if visited[nextKey] {
				continue
			}
			visited[nextKey] = true
			queue = append(queue, queueItem{tableKey: nextKey, path: nextPath})
		}
	}
	return nil
}

func renderJoinPathSQL(fromTable string, steps []joinPathStep) string {
	baseFrom := strings.TrimSpace(fromTable)
	if len(steps) > 0 && strings.TrimSpace(steps[0].LeftTable) != "" {
		baseFrom = steps[0].LeftTable
	}
	var b strings.Builder
	fmt.Fprintf(&b, "FROM %s", baseFrom)
	for _, step := range steps {
		fmt.Fprintf(&b, "\nJOIN %s ON %s.%s = %s.%s", step.RightTable, step.LeftTable, step.LeftColumn, step.RightTable, step.RightColumn)
	}
	return b.String()
}
