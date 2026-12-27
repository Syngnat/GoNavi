package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/plugin"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const pluginCatalogDiscoveryTimeout = 500 * time.Millisecond

type workspaceSavedQueriesArgs struct {
	Keyword    string `json:"keyword,omitempty" jsonschema:"可选按查询名称或 SQL 内容过滤关键词"`
	Limit      int    `json:"limit,omitempty" jsonschema:"最大返回条数，默认 20，上限 100"`
	IncludeSQL *bool  `json:"includeSql,omitempty" jsonschema:"是否包含完整 SQL 文本，默认 true"`
}

type workspaceSavedQueriesResult struct {
	Total   int                     `json:"total"`
	Queries []connection.SavedQuery `json:"queries"`
}

// registerOptInGatewayCapabilities exposes workspace context and enabled plugin tools/skills
// ONLY when explicitly opted in via ServerOptions (both default false).
func registerOptInGatewayCapabilities(server *mcp.Server, service *Service, options ServerOptions) {
	readOnlyEnforced := func() bool {
		return isSessionReadOnlyOrSchemaOnly(service.backend, options)
	}
	if options.ExposeWorkspaceContext {
		scopedSnapshotProvider := wrapScopedWorkspaceSnapshotProvider(
			options.WorkspaceSnapshotProvider,
			options.AllowedConnectionIDs,
		)
		registerOptInWorkspaceGateway(server, service, scopedSnapshotProvider, readOnlyEnforced)
	}
	if options.ExposePluginTools {
		registerOptInPluginGateway(server, service.backend, options, readOnlyEnforced)
	}
}

func isSessionReadOnlyOrSchemaOnly(backend Backend, options ServerOptions) bool {
	if effectiveSchemaOnly(options) {
		return true
	}
	if backend == nil {
		return true
	}
	return backend.GetSQLSafetyLevel() == ai.PermissionReadOnly
}

func isReadOnlyHarnessEffect(effect runharness.ToolEffect) bool {
	return effect == runharness.ToolEffectReadOnly || effect == runharness.ToolEffectPure
}

func registerOptInWorkspaceGateway(
	server *mcp.Server,
	service *Service,
	snapshotProvider func(context.Context) (*runharness.WorkspaceSnapshot, error),
	readOnlyEnforced func() bool,
) {
	mcp.AddTool(server, &mcp.Tool{
		Name:        "get_saved_queries",
		Description: "[Opt-in Workspace] 读取当前 GoNavi 已保存的 SQL 查询列表（受连接白名单约束）。",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, args workspaceSavedQueriesArgs) (*mcp.CallToolResult, workspaceSavedQueriesResult, error) {
		return handleGetSavedQueriesTool(ctx, service, args)
	})

	server.AddResource(&mcp.Resource{
		URI:         resourceSavedQueriesURI,
		Name:        "gonavi_workspace_saved_queries",
		Title:       "GoNavi Saved Queries (Opt-in Workspace)",
		Description: "已保存的 SQL 查询清单（仅在开启 ExposeWorkspaceContext 时暴露）。",
		MIMEType:    "application/json",
	}, func(ctx context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		sqBackend, ok := service.backend.(savedQueriesBackend)
		if !ok {
			return jsonResourceResult(req.Params.URI, []connection.SavedQuery{})
		}
		items, err := sqBackend.GetSavedQueries(ctx)
		if err != nil {
			return nil, err
		}
		return jsonResourceResult(req.Params.URI, items)
	})

	if snapshotProvider != nil {
		catalog := NewWorkspaceSnapshotToolCatalog()
		registerCatalogToolsOnMCPServer(server, catalog, snapshotProvider, readOnlyEnforced)
	}
}

func handleGetSavedQueriesTool(
	ctx context.Context,
	service *Service,
	args workspaceSavedQueriesArgs,
) (*mcp.CallToolResult, workspaceSavedQueriesResult, error) {
	sqBackend, ok := service.backend.(savedQueriesBackend)
	if !ok {
		return successResult(), workspaceSavedQueriesResult{Queries: []connection.SavedQuery{}}, nil
	}
	items, err := sqBackend.GetSavedQueries(ctx)
	if err != nil {
		return toolError("读取保存查询失败: %v", err), workspaceSavedQueriesResult{}, nil
	}
	needle := strings.ToLower(strings.TrimSpace(args.Keyword))
	limit := args.Limit
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	includeSQL := args.IncludeSQL == nil || *args.IncludeSQL
	filtered := make([]connection.SavedQuery, 0, len(items))
	for _, item := range items {
		if needle != "" &&
			!strings.Contains(strings.ToLower(item.Name), needle) &&
			!strings.Contains(strings.ToLower(item.SQL), needle) {
			continue
		}
		if !includeSQL {
			item.SQL = ""
		}
		filtered = append(filtered, item)
	}
	total := len(filtered)
	if len(filtered) > limit {
		filtered = filtered[:limit]
	}
	return successResult(), workspaceSavedQueriesResult{
		Total:   total,
		Queries: filtered,
	}, nil
}

func registerOptInPluginGateway(
	server *mcp.Server,
	backend Backend,
	options ServerOptions,
	readOnlyEnforced func() bool,
) {
	pmBackend, ok := backend.(pluginManagerBackend)
	if !ok {
		return
	}
	if !isSessionReadOnlyOrSchemaOnly(backend, options) {
		pluginCatalog := NewPluginToolCatalog(func(ctx context.Context) (*plugin.Manager, error) {
			return pmBackend.PluginManager(ctx)
		})
		registerCatalogToolsOnMCPServer(server, pluginCatalog, nil, readOnlyEnforced)
	}
	skillCatalog := NewPluginSkillCatalog(func(ctx context.Context) (*plugin.Manager, error) {
		return pmBackend.PluginSkillManager(ctx)
	})
	registerCatalogToolsOnMCPServer(server, skillCatalog, nil, readOnlyEnforced)
}

func registerCatalogToolsOnMCPServer(
	server *mcp.Server,
	catalog runharness.ToolCatalog,
	snapshotProvider func(context.Context) (*runharness.WorkspaceSnapshot, error),
	readOnlyEnforced func() bool,
) {
	listCtx, cancel := context.WithTimeout(context.Background(), pluginCatalogDiscoveryTimeout)
	descriptors, err := catalog.List(listCtx)
	cancel()
	if err != nil || len(descriptors) == 0 {
		return
	}
	onlyReadOnlyAtInit := readOnlyEnforced != nil && readOnlyEnforced()
	for _, descriptor := range descriptors {
		if onlyReadOnlyAtInit && !isReadOnlyHarnessEffect(descriptor.Effect) {
			continue
		}
		bindCatalogToolDescriptor(server, catalog, descriptor, snapshotProvider, readOnlyEnforced)
	}
}

func bindCatalogToolDescriptor(
	server *mcp.Server,
	catalog runharness.ToolCatalog,
	desc runharness.ToolDescriptor,
	snapshotProvider func(context.Context) (*runharness.WorkspaceSnapshot, error),
	readOnlyEnforced func() bool,
) {
	var inputSchema any
	if len(desc.InputSchema) > 0 {
		_ = json.Unmarshal(desc.InputSchema, &inputSchema)
	}
	server.AddTool(&mcp.Tool{
		Name:        desc.Name,
		Description: desc.Description,
		InputSchema: inputSchema,
	}, func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		resolvedDesc, executor, resolveErr := catalog.Resolve(ctx, desc.Name)
		if resolveErr != nil {
			return toolError("工具 %s 当前不可用: %v", desc.Name, resolveErr), nil
		}
		if readOnlyEnforced != nil && readOnlyEnforced() && !isReadOnlyHarnessEffect(resolvedDesc.Effect) {
			return toolError("当前只读/仅结构安全策略禁止执行非只读工具 %s (effect=%s)", resolvedDesc.Name, resolvedDesc.Effect), nil
		}
		rawArgs := json.RawMessage(`{}`)
		if req != nil && req.Params != nil && len(req.Params.Arguments) > 0 {
			rawArgs = req.Params.Arguments
		}
		var snapshot runharness.WorkspaceSnapshot
		if snapshotProvider != nil {
			if live, snapErr := snapshotProvider(ctx); snapErr == nil && live != nil {
				snapshot = *live
			}
		}
		execRes, execErr := executor.Execute(ctx, runharness.ToolExecutionRequest{
			ToolName:  resolvedDesc.Name,
			Effect:    resolvedDesc.Effect,
			Arguments: rawArgs,
			Context:   snapshot,
		})
		if execErr != nil {
			return toolError("执行工具 %s 失败: %v", desc.Name, execErr), nil
		}
		content := formatHarnessToolResultText(execRes)
		if execRes.Status == "failed" {
			if content == "" {
				content = fmt.Sprintf("工具 %s 执行失败 (%s)", desc.Name, execRes.ErrorCode)
			}
			return toolError("%s", content), nil
		}
		return textResult(content), nil
	})
}

func wrapScopedWorkspaceSnapshotProvider(
	provider func(context.Context) (*runharness.WorkspaceSnapshot, error),
	allowedIDs []string,
) func(context.Context) (*runharness.WorkspaceSnapshot, error) {
	if provider == nil {
		return nil
	}
	normalizedAllowed := normalizeAllowedConnectionSet(allowedIDs)
	if len(normalizedAllowed) == 0 {
		return provider
	}
	return func(ctx context.Context) (*runharness.WorkspaceSnapshot, error) {
		snap, err := provider(ctx)
		if err != nil || snap == nil {
			return snap, err
		}
		return filterWorkspaceSnapshotByAllowedSet(snap, normalizedAllowed), nil
	}
}

func normalizeAllowedConnectionSet(allowedIDs []string) map[string]struct{} {
	set := make(map[string]struct{}, len(allowedIDs))
	for _, raw := range allowedIDs {
		for _, part := range strings.Split(raw, ",") {
			if id := strings.TrimSpace(part); id != "" {
				set[id] = struct{}{}
			}
		}
	}
	return set
}

func filterWorkspaceSnapshotByAllowedSet(
	snap *runharness.WorkspaceSnapshot,
	allowed map[string]struct{},
) *runharness.WorkspaceSnapshot {
	if snap == nil || len(allowed) == 0 {
		return snap
	}
	isAllowed := func(connID string) bool {
		trimmed := strings.TrimSpace(connID)
		if trimmed == "" {
			return false
		}
		_, ok := allowed[trimmed]
		return ok
	}
	filtered := *snap
	tabs := make([]runharness.WorkspaceTab, 0, len(snap.Tabs))
	activeTabAllowed := false
	for _, tab := range snap.Tabs {
		if !isAllowed(tab.ConnectionID) {
			continue
		}
		tabs = append(tabs, tab)
		if tab.ID != "" && tab.ID == snap.ActiveTabID {
			activeTabAllowed = true
		}
	}
	filtered.Tabs = tabs
	if !activeTabAllowed {
		filtered.ActiveTabID = ""
	}
	if !mapConnectionAllowed(snap.ActiveContext, isAllowed) {
		filtered.ActiveContext = nil
	}
	if !mapConnectionAllowed(snap.TransactionState, isAllowed) {
		filtered.TransactionState = nil
	}
	if snap.CLIContext != nil && !isAllowed(snap.CLIContext.ConnectionID) {
		filtered.CLIContext = nil
	}
	// Strip connection-unattributed slices/maps when a connection allowlist is active.
	filtered.SQLActivity = nil
	filtered.SavedQueries = nil
	filtered.Snippets = nil
	filtered.ExternalSQLDirectories = nil
	filtered.Diagnostics = nil
	return &filtered
}

func mapConnectionAllowed(m map[string]any, isAllowed func(string) bool) bool {
	if len(m) == 0 {
		return false
	}
	if connID, ok := m["connectionId"].(string); ok {
		return isAllowed(connID)
	}
	return false
}

func formatHarnessToolResultText(res runharness.ToolExecutionResult) string {
	if len(res.ResultJSON) > 0 {
		return strings.TrimSpace(string(res.ResultJSON))
	}
	if res.Value == nil {
		return ""
	}
	if s, ok := res.Value.(string); ok {
		return strings.TrimSpace(s)
	}
	data, err := json.MarshalIndent(res.Value, "", "  ")
	if err != nil {
		return strings.TrimSpace(fmt.Sprint(res.Value))
	}
	return string(data)
}
