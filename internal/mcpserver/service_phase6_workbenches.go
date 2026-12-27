package mcpserver

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"GoNavi-Wails/internal/ai"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type diagnoseLockRootArgs struct {
	ConnectionID string `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName       string `json:"dbName,omitempty" jsonschema:"可选数据库名称"`
}

type lockBlockerTreeItem struct {
	RootSessionID          string   `json:"rootSessionId"`
	User                   string   `json:"user,omitempty"`
	ClientHost             string   `json:"clientHost,omitempty"`
	State                  string   `json:"state,omitempty"`
	DurationMs             int64    `json:"durationMs,omitempty"`
	Statement              string   `json:"statement,omitempty"`
	DirectWaitingSessions  []string `json:"directWaitingSessions"`
	CascadeBlockedCount    int      `json:"cascadeBlockedCount"`
	MaxWaitDurationMs      int64    `json:"maxWaitDurationMs,omitempty"`
	SafeCancelPlaybookSQL  string   `json:"safeCancelPlaybookSql,omitempty"`
	ForceTerminateHintSQL  string   `json:"forceTerminateHintSql,omitempty"`
}

type diagnoseLockRootResult struct {
	ConnectionID    string                `json:"connectionId"`
	DBName          string                `json:"dbName,omitempty"`
	Engine          string                `json:"engine"`
	ActiveBlockers  int                   `json:"activeBlockers"`
	TotalWaitEdges  int                   `json:"totalWaitEdges"`
	RootBlockerTree []lockBlockerTreeItem `json:"rootBlockerTree"`
	Warnings        []string              `json:"warnings,omitempty"`
}

// DiagnoseLockRoot constructs the multi-hop blocking tree from active sessions and
// lock waits, surfacing root blockers and dialect-safe cancellation playbooks.
func (s *Service) DiagnoseLockRoot(
	ctx context.Context,
	_ *mcp.CallToolRequest,
	args diagnoseLockRootArgs,
) (*mcp.CallToolResult, diagnoseLockRootResult, error) {
	view, errRes := s.resolveConnectionContext(ctx, args.ConnectionID)
	if errRes != nil {
		return errRes, diagnoseLockRootResult{}, nil
	}
	maskSettings, fence, fenceErr := s.effectiveResultMaskingForConnection(view)
	if fenceErr != nil {
		return toolError("加载脱敏与隐私围栏配置失败: %v", fenceErr), diagnoseLockRootResult{}, nil
	}
	if s.schemaOnlyServer || fence.Mode == ai.FenceModeSchemaOnly {
		return toolError("连接 %q 已启用「仅结构模式」，禁止查看实时锁等待与会话语句", view.Name), diagnoseLockRootResult{}, nil
	}
	si, ok := s.backend.(sessionInspectBackend)
	if !ok {
		return toolError("当前后端不支持会话与锁等待监控"), diagnoseLockRootResult{}, nil
	}
	dbName := effectiveDBName(args.DBName, view.Config)
	sessRes := si.DBListSessions(ctx, view.Config, dbName)
	if !sessRes.Success {
		return toolError("读取会话列表失败: %s", strings.TrimSpace(sessRes.Message)), diagnoseLockRootResult{}, nil
	}
	var sessPayload connection.SessionListPayload
	if err := remarshal(sessRes.Data, &sessPayload); err != nil {
		return toolError("解析会话列表失败: %v", err), diagnoseLockRootResult{}, nil
	}
	waits, rootIDs, warnings := collectLockWaitAnalysis(ctx, si, view.Config, dbName, true)

	bySessionID := make(map[string]connection.DatabaseSession, len(sessPayload.Sessions))
	for _, sess := range sessPayload.Sessions {
		id := strings.TrimSpace(sess.SessionID)
		if id == "" {
			id = strings.TrimSpace(sess.Key)
		}
		if id != "" {
			bySessionID[id] = sess
		}
	}

	childrenMap := make(map[string][]string)
	maxWaitByBlocker := make(map[string]int64)
	for _, w := range waits {
		bID := strings.TrimSpace(w.BlockingSessionID)
		wID := strings.TrimSpace(w.WaitingSessionID)
		if bID == "" || wID == "" {
			continue
		}
		childrenMap[bID] = appendUniqueStrings(childrenMap[bID], wID)
		if w.WaitDurationMs > maxWaitByBlocker[bID] {
			maxWaitByBlocker[bID] = w.WaitDurationMs
		}
	}

	tree := make([]lockBlockerTreeItem, 0, len(rootIDs))
	for _, rootID := range rootIDs {
		sess := bySessionID[rootID]
		stmt := sess.Statement
		if maskSettings.Enabled && maskSettings.ValuePIIDetection && stmt != "" {
			stmt, _ = ai.ScrubTextPII(stmt, maskSettings.ConsistentPseudonyms, ai.DefaultPIIPseudonymVault())
		}
		cascade := countCascadeWaiters(rootID, childrenMap)
		cancelSQL, killSQL := buildCancelPlaybookSQL(view.Config.Type, rootID, sess.SerialNumber)
		tree = append(tree, lockBlockerTreeItem{
			RootSessionID:         rootID,
			User:                  sess.User,
			ClientHost:            sess.ClientHost,
			State:                 sess.State,
			DurationMs:            sess.DurationMs,
			Statement:             stmt,
			DirectWaitingSessions: childrenMap[rootID],
			CascadeBlockedCount:   cascade,
			MaxWaitDurationMs:     maxWaitByBlocker[rootID],
			SafeCancelPlaybookSQL: cancelSQL,
			ForceTerminateHintSQL: killSQL,
		})
	}
	sort.Slice(tree, func(i, j int) bool {
		if tree[i].CascadeBlockedCount != tree[j].CascadeBlockedCount {
			return tree[i].CascadeBlockedCount > tree[j].CascadeBlockedCount
		}
		return tree[i].MaxWaitDurationMs > tree[j].MaxWaitDurationMs
	})

	out := diagnoseLockRootResult{
		ConnectionID:    view.ID,
		DBName:          dbName,
		Engine:          view.Config.Type,
		ActiveBlockers:  len(tree),
		TotalWaitEdges:  len(waits),
		RootBlockerTree: tree,
		Warnings:        warnings,
	}
	summary := fmt.Sprintf("锁阻塞根因诊断 [%s]：检出 %d 个根阻塞会话、%d 条锁等待边", view.Name, out.ActiveBlockers, out.TotalWaitEdges)
	return textResult(summary), out, nil
}

func countCascadeWaiters(root string, children map[string][]string) int {
	visited := map[string]struct{}{root: {}}
	queue := append([]string(nil), children[root]...)
	count := 0
	for len(queue) > 0 {
		curr := queue[0]
		queue = queue[1:]
		if _, seen := visited[curr]; seen {
			continue
		}
		visited[curr] = struct{}{}
		count++
		queue = append(queue, children[curr]...)
	}
	return count
}

func buildCancelPlaybookSQL(dbType, sessionID, serial string) (cancelSQL, terminateSQL string) {
	norm := strings.ToLower(strings.TrimSpace(dbType))
	switch {
	case strings.Contains(norm, "postgres") || strings.Contains(norm, "kingbase"):
		return fmt.Sprintf("SELECT pg_cancel_backend(%s);", sessionID), fmt.Sprintf("SELECT pg_terminate_backend(%s);", sessionID)
	case strings.Contains(norm, "oracle"):
		target := sessionID
		if strings.TrimSpace(serial) != "" {
			target = sessionID + "," + strings.TrimSpace(serial)
		}
		return fmt.Sprintf("ALTER SYSTEM CANCEL SQL '%s';", target), fmt.Sprintf("ALTER SYSTEM KILL SESSION '%s' IMMEDIATE;", target)
	case strings.Contains(norm, "sqlserver") || strings.Contains(norm, "mssql"):
		return fmt.Sprintf("-- SQL Server 仅支持终止会话:\nKILL %s;", sessionID), fmt.Sprintf("KILL %s;", sessionID)
	default:
		return fmt.Sprintf("KILL QUERY %s;", sessionID), fmt.Sprintf("KILL %s;", sessionID)
	}
}

type suggestTypeMappingArgs struct {
	SourceConnectionID string `json:"sourceConnectionId" jsonschema:"源库连接 ID"`
	SourceDBName       string `json:"sourceDbName,omitempty" jsonschema:"可选源数据库名称"`
	SourceTable        string `json:"sourceTable" jsonschema:"源表名称"`
	TargetDialect      string `json:"targetDialect,omitempty" jsonschema:"目标数据库方言（如 postgres、mysql、clickhouse、duckdb、oracle、sqlserver）"`
	TargetConnectionID string `json:"targetConnectionId,omitempty" jsonschema:"可选目标库连接 ID（传入后自动读取目标库方言）"`
}

type columnMappingItem struct {
	ColumnName string `json:"columnName"`
	SourceType string `json:"sourceType"`
	TargetType string `json:"targetType"`
	Nullable   bool   `json:"nullable"`
	PrimaryKey bool   `json:"primaryKey"`
	Note       string `json:"note,omitempty"`
}

type suggestTypeMappingResult struct {
	SourceDialect string              `json:"sourceDialect"`
	TargetDialect string              `json:"targetDialect"`
	SourceTable   string              `json:"sourceTable"`
	Mappings      []columnMappingItem `json:"mappings"`
	TargetDDL     string              `json:"targetDdl"`
	Warnings      []string            `json:"warnings,omitempty"`
}

// SuggestTypeMapping generates heterogeneous DataSync column type mappings and target CREATE TABLE DDL.
func (s *Service) SuggestTypeMapping(
	ctx context.Context,
	_ *mcp.CallToolRequest,
	args suggestTypeMappingArgs,
) (*mcp.CallToolResult, suggestTypeMappingResult, error) {
	srcView, errRes := s.resolveConnectionContext(ctx, args.SourceConnectionID)
	if errRes != nil {
		return errRes, suggestTypeMappingResult{}, nil
	}
	tableName := strings.TrimSpace(args.SourceTable)
	if tableName == "" {
		return toolError("sourceTable 不能为空"), suggestTypeMappingResult{}, nil
	}
	targetDialect := strings.ToLower(strings.TrimSpace(args.TargetDialect))
	if tgtID := strings.TrimSpace(args.TargetConnectionID); tgtID != "" {
		tgtView, tgtErr := s.resolveConnectionContext(ctx, tgtID)
		if tgtErr != nil {
			return tgtErr, suggestTypeMappingResult{}, nil
		}
		targetDialect = strings.ToLower(strings.TrimSpace(tgtView.Config.Type))
	}
	if targetDialect == "" {
		return toolError("请提供 targetDialect 或 targetConnectionId"), suggestTypeMappingResult{}, nil
	}

	srcDB := effectiveDBName(args.SourceDBName, srcView.Config)
	colRes := s.backend.DBGetColumns(ctx, srcView.Config, srcDB, tableName)
	if !colRes.Success {
		return toolError("读取源表字段失败: %s", strings.TrimSpace(colRes.Message)), suggestTypeMappingResult{}, nil
	}
	cols, err := decodeColumns(colRes.Data)
	if err != nil {
		return toolError("解析源表字段失败: %v", err), suggestTypeMappingResult{}, nil
	}

	mappings, ddl, warnings := buildHeterogeneousTableMapping(srcView.Config.Type, targetDialect, tableName, cols)
	out := suggestTypeMappingResult{
		SourceDialect: srcView.Config.Type,
		TargetDialect: targetDialect,
		SourceTable:   tableName,
		Mappings:      mappings,
		TargetDDL:     ddl,
		Warnings:      warnings,
	}
	summary := fmt.Sprintf("异构类型映射 [%s → %s]：表 %s 共映射 %d 列", out.SourceDialect, out.TargetDialect, tableName, len(mappings))
	return textResult(summary), out, nil
}

type clusterERDomainsArgs struct {
	ConnectionID string `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName       string `json:"dbName,omitempty" jsonschema:"可选数据库名称"`
	SchemaName   string `json:"schemaName,omitempty" jsonschema:"可选 Schema 名称"`
	MaxTables    int    `json:"maxTables,omitempty" jsonschema:"最大分析表数量，默认 120，上限 300"`
}

type erBusinessDomain struct {
	DomainKey  string   `json:"domainKey"`
	Tables     []string `json:"tables"`
	TableCount int      `json:"tableCount"`
	HubTable   string   `json:"hubTable,omitempty"`
}

type clusterERDomainsResult struct {
	ConnectionID   string             `json:"connectionId"`
	DBName         string             `json:"dbName,omitempty"`
	TotalTables    int                `json:"totalTables"`
	Domains        []erBusinessDomain `json:"domains"`
	CoreHubTables  []string           `json:"coreHubTables,omitempty"`
	IsolatedTables []string           `json:"isolatedTables,omitempty"`
	Truncated      bool               `json:"truncated,omitempty"`
}

// ClusterERDomains groups database tables into cohesive business domains using
// naming prefixes and foreign-key / implicit-join graph centrality.
func (s *Service) ClusterERDomains(
	ctx context.Context,
	_ *mcp.CallToolRequest,
	args clusterERDomainsArgs,
) (*mcp.CallToolResult, clusterERDomainsResult, error) {
	view, errRes := s.resolveConnectionContext(ctx, args.ConnectionID)
	if errRes != nil {
		return errRes, clusterERDomainsResult{}, nil
	}
	maxTables := args.MaxTables
	if maxTables <= 0 {
		maxTables = 120
	}
	if maxTables > 300 {
		maxTables = 300
	}
	dbName := effectiveDBName(args.DBName, view.Config)
	snap, truncated, loadErr := s.loadERSnapshot(ctx, view.Config, dbName, strings.TrimSpace(args.SchemaName), nil, maxTables)
	if loadErr != "" {
		return toolError("%s", loadErr), clusterERDomainsResult{}, nil
	}

	domains, hubs, isolated := computeERDomainClusters(snap)
	out := clusterERDomainsResult{
		ConnectionID:   view.ID,
		DBName:         dbName,
		TotalTables:    len(snap.Tables),
		Domains:        domains,
		CoreHubTables:  hubs,
		IsolatedTables: isolated,
		Truncated:      truncated,
	}
	summary := fmt.Sprintf("ER 业务域聚类 [%s]：%d 张表划分为 %d 个业务子域，识别核心枢纽表 %d 张", view.Name, out.TotalTables, len(domains), len(hubs))
	return textResult(summary), out, nil
}

type diagnoseNonSQLSourceArgs struct {
	ConnectionID string `json:"connectionId" jsonschema:"Redis / Nacos / 消息队列 / 向量库连接 ID"`
	Namespace    string `json:"namespace,omitempty" jsonschema:"可选命名空间或 Redis DB 编号"`
	Pattern      string `json:"pattern,omitempty" jsonschema:"可选键前缀或主题筛选模式"`
}

type prefixBucket struct {
	Prefix string `json:"prefix"`
	Count  int    `json:"count"`
}

type diagnoseNonSQLSourceResult struct {
	ConnectionID     string         `json:"connectionId"`
	Type             string         `json:"type"`
	Family           string         `json:"family"`
	NamespaceCount   int            `json:"namespaceCount"`
	SampleEntryCount int            `json:"sampleEntryCount"`
	TopPrefixes      []prefixBucket `json:"topPrefixes,omitempty"`
	Findings         []string       `json:"findings"`
}

// DiagnoseNonSQLSource inspects Redis/Nacos/MQ/Vector metadata structure without reading secret entry bodies.
func (s *Service) DiagnoseNonSQLSource(
	ctx context.Context,
	_ *mcp.CallToolRequest,
	args diagnoseNonSQLSourceArgs,
) (*mcp.CallToolResult, diagnoseNonSQLSourceResult, error) {
	view, errRes := s.resolveConnectionContext(ctx, args.ConnectionID)
	if errRes != nil {
		return errRes, diagnoseNonSQLSourceResult{}, nil
	}
	maskSettings, _, fenceErr := s.effectiveResultMaskingForConnection(view)
	if fenceErr != nil {
		return toolError("加载脱敏配置失败: %v", fenceErr), diagnoseNonSQLSourceResult{}, nil
	}
	inspector, ok := s.backend.(sourceInspectBackend)
	if !ok {
		return toolError("当前后端不支持非 SQL 数据源诊断"), diagnoseNonSQLSourceResult{}, nil
	}
	family := connection.NonSQLSourceFamily(view.Config.Type)
	if family == "" {
		return toolError("连接 %q (%s) 为 SQL 数据源，请使用 profile_table 或 inspect_sessions", view.Name, view.Config.Type), diagnoseNonSQLSourceResult{}, nil
	}

	nsRes := inspector.InspectSource(ctx, view.Config, appcore.SourceInspectQuery{Kind: "list_namespaces"})
	nsList, _ := decodeNamedStringSlice(nsRes.Data, "id", "name", "namespace", "db")

	entryRes := inspector.InspectSource(ctx, view.Config, appcore.SourceInspectQuery{
		Kind:      "list_entries",
		Namespace: strings.TrimSpace(args.Namespace),
		Pattern:   strings.TrimSpace(args.Pattern),
	})
	entries, _ := decodeNamedStringSlice(entryRes.Data, "name", "key", "dataId", "topic", "queue", "collection")
	if maskSettings.Enabled && maskSettings.ValuePIIDetection {
		vault := ai.DefaultPIIPseudonymVault()
		for i, item := range entries {
			entries[i], _ = ai.ScrubTextPII(item, maskSettings.ConsistentPseudonyms, vault)
		}
	}

	prefixes, findings := summarizeNonSQLEntries(family, len(nsList), entries)
	out := diagnoseNonSQLSourceResult{
		ConnectionID:     view.ID,
		Type:             view.Config.Type,
		Family:           family,
		NamespaceCount:   len(nsList),
		SampleEntryCount: len(entries),
		TopPrefixes:      prefixes,
		Findings:         findings,
	}
	summary := fmt.Sprintf("非 SQL 数据源专项诊断 [%s · %s]：命名空间 %d 个，采样条目 %d 个", view.Name, view.Config.Type, out.NamespaceCount, out.SampleEntryCount)
	return textResult(summary), out, nil
}
