package mcpserver

import (
	"context"
	"fmt"
	"strings"
	"sync"

	"GoNavi-Wails/internal/ai"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/requesttrace"
	"GoNavi-Wails/internal/scriptlib"
)

const (
	// AccessModeSchemaOnly restricts the MCP server to metadata/schema inspection tools only.
	AccessModeSchemaOnly = "schema-only"
	// AccessModeReadOnly caps SQL and script execution at read-only regardless of global settings.
	AccessModeReadOnly = "readonly"
	// AccessModeReadWrite caps SQL and script execution at read-write (no DDL).
	AccessModeReadWrite = "readwrite"
	// AccessModeFull follows GoNavi's global AI safety level without an extra cap.
	AccessModeFull = "full"
)

// NormalizeAccessMode normalizes an MCP access mode value.
// Empty string means inherit GoNavi's global AI safety setting.
func NormalizeAccessMode(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "default", "inherit":
		return "", nil
	case "schema-only", "schema_only", "schemaonly":
		return AccessModeSchemaOnly, nil
	case "readonly", "read-only", "read_only":
		return AccessModeReadOnly, nil
	case "readwrite", "read-write", "read_write":
		return AccessModeReadWrite, nil
	case "full":
		return AccessModeFull, nil
	default:
		return "", fmt.Errorf("不支持的 MCP 访问档位 %q（可选：schema-only、readonly、readwrite、full）", strings.TrimSpace(raw))
	}
}

// ParseAllowedConnectionIDs splits a comma-separated connection ID allowlist into
// deduplicated trimmed IDs.
func ParseAllowedConnectionIDs(raw string) []string {
	parts := strings.Split(raw, ",")
	return normalizeAllowedConnectionIDs(parts)
}

func normalizeAllowedConnectionIDs(ids []string) []string {
	if len(ids) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(ids))
	result := make([]string, 0, len(ids))
	for _, raw := range ids {
		id := strings.TrimSpace(raw)
		if id == "" {
			continue
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		result = append(result, id)
	}
	if len(result) == 0 {
		return nil
	}
	return result
}

func effectiveSchemaOnly(options ServerOptions) bool {
	if options.SchemaOnly {
		return true
	}
	mode, err := NormalizeAccessMode(options.AccessMode)
	return err == nil && mode == AccessModeSchemaOnly
}

func wrapScopedBackend(backend Backend, options ServerOptions) Backend {
	if backend == nil {
		return nil
	}
	mode, err := NormalizeAccessMode(options.AccessMode)
	if err != nil {
		// Fail closed to read-only if an unvalidated option somehow reaches NewServerWithOptions.
		mode = AccessModeReadOnly
	}
	if effectiveSchemaOnly(options) {
		mode = AccessModeSchemaOnly
	}
	allowed := normalizeAllowedConnectionIDs(options.AllowedConnectionIDs)
	if mode == "" && len(allowed) == 0 {
		return backend
	}
	allowedSet := make(map[string]struct{}, len(allowed))
	for _, id := range allowed {
		allowedSet[id] = struct{}{}
	}
	return &scopedBackend{
		inner:       backend,
		accessMode:  mode,
		allowedIDs:  allowedSet,
		allowedRuns: make(map[string]struct{}),
	}
}

type scopedBackend struct {
	inner       Backend
	accessMode  string
	allowedIDs  map[string]struct{}
	runMu       sync.RWMutex
	allowedRuns map[string]struct{}
}

var _ Backend = (*scopedBackend)(nil)
var _ executionAuthorizingBackend = (*scopedBackend)(nil)
var _ sourceInspectBackend = (*scopedBackend)(nil)
var _ aiFenceSettingsBackend = (*scopedBackend)(nil)
var _ contextAwareConnectionBackend = (*scopedBackend)(nil)

func (b *scopedBackend) GetSavedConnectionsContext(ctx context.Context) ([]connection.SavedConnectionView, error) {
	var items []connection.SavedConnectionView
	var err error
	if ca, ok := b.inner.(contextAwareConnectionBackend); ok {
		items, err = ca.GetSavedConnectionsContext(ctx)
	} else {
		items, err = b.inner.GetSavedConnections()
	}
	if err != nil || len(b.allowedIDs) == 0 {
		return items, err
	}
	filtered := make([]connection.SavedConnectionView, 0, len(items))
	for _, item := range items {
		if b.isConnectionAllowed(item.ID) {
			filtered = append(filtered, item)
		}
	}
	return filtered, nil
}

func (b *scopedBackend) GetEditableSavedConnectionContext(ctx context.Context, id string) (connection.SavedConnectionView, error) {
	if !b.isConnectionAllowed(id) {
		return connection.SavedConnectionView{}, fmt.Errorf("连接 %s 不在当前 MCP 允许的连接范围内", strings.TrimSpace(id))
	}
	if ca, ok := b.inner.(contextAwareConnectionBackend); ok {
		return ca.GetEditableSavedConnectionContext(ctx, id)
	}
	return b.inner.GetEditableSavedConnection(id)
}

func (b *scopedBackend) GetAIFenceSettings() (ai.AIFenceSettings, error) {
	if provider, ok := b.inner.(aiFenceSettingsBackend); ok {
		return provider.GetAIFenceSettings()
	}
	return ai.AIFenceSettings{}, nil
}

func (b *scopedBackend) RequestTraceStore() *requesttrace.Store {
	if traced, ok := b.inner.(interface {
		RequestTraceStore() *requesttrace.Store
	}); ok {
		return traced.RequestTraceStore()
	}
	return nil
}

func (b *scopedBackend) isConnectionAllowed(id string) bool {
	if len(b.allowedIDs) == 0 {
		return true
	}
	_, ok := b.allowedIDs[strings.TrimSpace(id)]
	return ok
}

func (b *scopedBackend) deniedConnectionResult(id string) connection.QueryResult {
	return connection.QueryResult{
		Success: false,
		Message: fmt.Sprintf("连接 %s 不在当前 MCP 允许的连接范围内", strings.TrimSpace(id)),
	}
}

func (b *scopedBackend) recordAllowedRun(runID string) {
	trimmed := strings.TrimSpace(runID)
	if trimmed == "" {
		return
	}
	b.runMu.Lock()
	b.allowedRuns[trimmed] = struct{}{}
	b.runMu.Unlock()
}

func (b *scopedBackend) isRunAllowed(runID string) bool {
	trimmed := strings.TrimSpace(runID)
	if trimmed == "" {
		return false
	}
	b.runMu.RLock()
	_, ok := b.allowedRuns[trimmed]
	b.runMu.RUnlock()
	return ok
}

func (b *scopedBackend) deniedRunResult(runID string) connection.QueryResult {
	return connection.QueryResult{
		Success: false,
		Message: fmt.Sprintf("脚本运行 %s 不在当前 MCP 会话允许的范围内", strings.TrimSpace(runID)),
	}
}

func (b *scopedBackend) Close(ctx context.Context) error {
	return b.inner.Close(ctx)
}

func (b *scopedBackend) GetSavedConnections() ([]connection.SavedConnectionView, error) {
	items, err := b.inner.GetSavedConnections()
	if err != nil || len(b.allowedIDs) == 0 {
		return items, err
	}
	filtered := make([]connection.SavedConnectionView, 0, len(items))
	for _, item := range items {
		if b.isConnectionAllowed(item.ID) {
			filtered = append(filtered, item)
		}
	}
	return filtered, nil
}

func (b *scopedBackend) GetEditableSavedConnection(id string) (connection.SavedConnectionView, error) {
	if !b.isConnectionAllowed(id) {
		return connection.SavedConnectionView{}, fmt.Errorf("连接 %s 不在当前 MCP 允许的连接范围内", strings.TrimSpace(id))
	}
	view, err := b.inner.GetEditableSavedConnection(id)
	if err == nil && strings.TrimSpace(view.Config.ID) == "" {
		view.Config.ID = strings.TrimSpace(id)
	}
	return view, err
}

func (b *scopedBackend) DBGetDatabases(ctx context.Context, config connection.ConnectionConfig) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBGetDatabases(ctx, config)
}

func (b *scopedBackend) DBGetTables(ctx context.Context, config connection.ConnectionConfig, dbName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBGetTables(ctx, config, dbName)
}

func (b *scopedBackend) DBGetViews(ctx context.Context, config connection.ConnectionConfig, dbName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBGetViews(ctx, config, dbName)
}

func (b *scopedBackend) DBGetObjects(ctx context.Context, config connection.ConnectionConfig, dbName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBGetObjects(ctx, config, dbName)
}

func (b *scopedBackend) DBGetAllColumns(ctx context.Context, config connection.ConnectionConfig, dbName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBGetAllColumns(ctx, config, dbName)
}

func (b *scopedBackend) DBGetColumns(ctx context.Context, config connection.ConnectionConfig, dbName string, tableName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBGetColumns(ctx, config, dbName, tableName)
}

func (b *scopedBackend) DBGetIndexes(ctx context.Context, config connection.ConnectionConfig, dbName string, tableName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBGetIndexes(ctx, config, dbName, tableName)
}

func (b *scopedBackend) DBGetForeignKeys(ctx context.Context, config connection.ConnectionConfig, dbName string, tableName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBGetForeignKeys(ctx, config, dbName, tableName)
}

func (b *scopedBackend) DBGetTriggers(ctx context.Context, config connection.ConnectionConfig, dbName string, tableName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBGetTriggers(ctx, config, dbName, tableName)
}

func (b *scopedBackend) DBShowCreateTable(ctx context.Context, config connection.ConnectionConfig, dbName string, tableName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBShowCreateTable(ctx, config, dbName, tableName)
}

func (b *scopedBackend) DBGetServerVersion(ctx context.Context, config connection.ConnectionConfig) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.DBGetServerVersion(ctx, config)
}

func (b *scopedBackend) ExecuteSQLFromMCP(ctx context.Context, config connection.ConnectionConfig, dbName string, query string, maxRowsPerResult int) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	return b.inner.ExecuteSQLFromMCP(ctx, config, dbName, query, maxRowsPerResult)
}

func (b *scopedBackend) ExecuteAuthorizedSQLFromMCP(ctx context.Context, connectionID string, config connection.ConnectionConfig, dbName string, query string, allowMutating bool, maxRowsPerResult int) (connection.QueryResult, string) {
	if !b.isConnectionAllowed(connectionID) {
		return b.deniedConnectionResult(connectionID), ""
	}
	if auth, ok := b.inner.(executionAuthorizingBackend); ok {
		return auth.ExecuteAuthorizedSQLFromMCP(ctx, connectionID, config, dbName, query, allowMutating, maxRowsPerResult)
	}
	return b.inner.ExecuteSQLFromMCP(ctx, config, dbName, query, maxRowsPerResult), config.Type
}

func (b *scopedBackend) InspectSource(ctx context.Context, config connection.ConnectionConfig, query appcore.SourceInspectQuery) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	inspector, ok := b.inner.(sourceInspectBackend)
	if !ok {
		return connection.QueryResult{Success: false, Message: "当前后端不能查看 Nacos、Redis、向量库或消息连接"}
	}
	return inspector.InspectSource(ctx, config, query)
}

func (b *scopedBackend) InspectSQL(dbType string, sql string) appcore.SQLInspection {
	return b.inner.InspectSQL(dbType, sql)
}

func (b *scopedBackend) GetSQLSafetyLevel() ai.SQLPermissionLevel {
	global := normalizeSQLSafetyLevel(b.inner.GetSQLSafetyLevel())
	return capSQLSafetyLevel(global, b.accessMode)
}

func (b *scopedBackend) GetResultMaskingSettings() (ai.ResultMaskingSettings, error) {
	return b.inner.GetResultMaskingSettings()
}

func (b *scopedBackend) AuthorizeSQLConnection(config connection.ConnectionConfig, sql string) error {
	if !b.isConnectionAllowed(config.ID) {
		return fmt.Errorf("连接 %s 不在当前 MCP 允许的连接范围内", strings.TrimSpace(config.ID))
	}
	return b.inner.AuthorizeSQLConnection(config, sql)
}

func (b *scopedBackend) scriptConnectionsAllowed(connections []scriptlib.ConnectionBinding) (string, bool) {
	for _, conn := range connections {
		if id := strings.TrimSpace(conn.ConnectionID); id != "" && !b.isConnectionAllowed(id) {
			return id, false
		}
	}
	return "", true
}

func (b *scopedBackend) GetScriptLibrarySnapshot(ctx context.Context) connection.QueryResult {
	res := b.inner.GetScriptLibrarySnapshot(ctx)
	if !res.Success {
		return res
	}
	readOnly := b.GetSQLSafetyLevel() == ai.PermissionReadOnly
	if len(b.allowedIDs) == 0 && !readOnly {
		return res
	}
	snapshot, ok := scriptLibrarySnapshotFromResult(res.Data)
	if !ok {
		return connection.QueryResult{Success: false, Message: "脚本库快照格式无效，无法校验连接范围"}
	}
	if readOnly {
		snapshot.CanWrite = false
		snapshot.ReadOnly = true
	}
	if len(b.allowedIDs) > 0 {
		filtered := make([]scriptlib.Script, 0, len(snapshot.Scripts))
		for _, script := range snapshot.Scripts {
			if _, ok := b.scriptConnectionsAllowed(script.Connections); ok {
				filtered = append(filtered, script)
			}
		}
		snapshot.Scripts = filtered
	}
	res.Data = snapshot
	return res
}

func (b *scopedBackend) SaveScriptLibraryScript(ctx context.Context, input scriptlib.SaveScriptInput) connection.QueryResult {
	if b.GetSQLSafetyLevel() == ai.PermissionReadOnly {
		return connection.QueryResult{
			Success: false,
			Message: "当前 MCP 访问档位为只读，禁止保存或修改脚本",
		}
	}
	if len(b.allowedIDs) > 0 {
		if deniedID, ok := b.scriptConnectionsAllowed(input.Connections); !ok {
			return b.deniedConnectionResult(deniedID)
		}
		if existingID := strings.TrimSpace(input.ID); existingID != "" {
			if denied, blocked := b.validateSavedScriptIDAllowed(ctx, existingID, false); blocked {
				return denied
			}
		}
	}
	return b.inner.SaveScriptLibraryScript(ctx, input)
}

func (b *scopedBackend) PrepareScriptWorkbenchWrite(ctx context.Context, request appcore.ScriptWorkbenchRunRequest) connection.QueryResult {
	if denied, ok := b.validateScriptScope(ctx, request); ok {
		return denied
	}
	return b.inner.PrepareScriptWorkbenchWrite(ctx, b.withScopedScriptPolicy(request))
}

func (b *scopedBackend) RunScriptWorkbench(ctx context.Context, request appcore.ScriptWorkbenchRunRequest) connection.QueryResult {
	if denied, ok := b.validateScriptScope(ctx, request); ok {
		return denied
	}
	res := b.inner.RunScriptWorkbench(ctx, b.withScopedScriptPolicy(request))
	if res.Success {
		if snapshot, ok := scriptRunSnapshotFromResult(res.Data); ok {
			b.recordAllowedRun(snapshot.RunID)
		}
	}
	return res
}

func (b *scopedBackend) GetScriptWorkbenchRun(ctx context.Context, runID string) connection.QueryResult {
	if !b.isRunAllowed(runID) {
		return b.deniedRunResult(runID)
	}
	return b.inner.GetScriptWorkbenchRun(ctx, runID)
}

func (b *scopedBackend) GetScriptWorkbenchOutput(ctx context.Context, runID string, outputIndex int, page int, pageSize int) connection.QueryResult {
	if !b.isRunAllowed(runID) {
		return b.deniedRunResult(runID)
	}
	return b.inner.GetScriptWorkbenchOutput(ctx, runID, outputIndex, page, pageSize)
}

func (b *scopedBackend) CancelScriptWorkbenchRun(ctx context.Context, runID string) connection.QueryResult {
	if !b.isRunAllowed(runID) {
		return b.deniedRunResult(runID)
	}
	return b.inner.CancelScriptWorkbenchRun(ctx, runID)
}

func (b *scopedBackend) ListScriptInputSheets(ctx context.Context, input appcore.ScriptWorkbenchInput) connection.QueryResult {
	return b.inner.ListScriptInputSheets(ctx, input)
}

func (b *scopedBackend) validateSavedScriptIDAllowed(ctx context.Context, scriptID string, requireExists bool) (connection.QueryResult, bool) {
	snapshotResult := b.inner.GetScriptLibrarySnapshot(ctx)
	if !snapshotResult.Success {
		return connection.QueryResult{
			Success: false,
			Message: "无法校验脚本连接范围，已拒绝该操作",
		}, true
	}
	snapshot, ok := scriptLibrarySnapshotFromResult(snapshotResult.Data)
	if !ok {
		return connection.QueryResult{
			Success: false,
			Message: "脚本库快照格式无效，无法校验连接范围",
		}, true
	}
	for _, script := range snapshot.Scripts {
		if script.ID != scriptID {
			continue
		}
		if deniedID, allowed := b.scriptConnectionsAllowed(script.Connections); !allowed {
			return connection.QueryResult{
				Success: false,
				Message: fmt.Sprintf("脚本绑定的连接 %s 不在当前 MCP 允许的连接范围内", deniedID),
			}, true
		}
		return connection.QueryResult{}, false
	}
	if requireExists {
		return connection.QueryResult{
			Success: false,
			Message: fmt.Sprintf("脚本 %s 不存在或不在当前 MCP 允许的范围内", scriptID),
		}, true
	}
	return connection.QueryResult{}, false
}

func (b *scopedBackend) validateScriptScope(ctx context.Context, request appcore.ScriptWorkbenchRunRequest) (connection.QueryResult, bool) {
	level := b.GetSQLSafetyLevel()
	if request.AllowWrite && level == ai.PermissionReadOnly {
		return connection.QueryResult{
			Success: false,
			Message: "当前 MCP 访问档位为只读，禁止运行带写入权限的脚本",
		}, true
	}
	if len(b.allowedIDs) == 0 {
		return connection.QueryResult{}, false
	}
	for _, conn := range request.Connections {
		if id := strings.TrimSpace(conn.ConnectionID); id != "" && !b.isConnectionAllowed(id) {
			return b.deniedConnectionResult(id), true
		}
	}
	if scriptID := strings.TrimSpace(request.ScriptID); scriptID != "" {
		if denied, blocked := b.validateSavedScriptIDAllowed(ctx, scriptID, true); blocked {
			return denied, true
		}
	}
	return connection.QueryResult{}, false
}

func (b *scopedBackend) withScopedScriptPolicy(request appcore.ScriptWorkbenchRunRequest) appcore.ScriptWorkbenchRunRequest {
	level := b.GetSQLSafetyLevel()
	policy := appcore.ScriptWorkbenchExecutionPolicy{
		AllowWrites: level == ai.PermissionReadWrite || level == ai.PermissionFull,
		AllowDDL:    level == ai.PermissionFull,
	}
	if request.ExecutionPolicy != nil {
		policy.AllowWrites = policy.AllowWrites && request.ExecutionPolicy.AllowWrites
		policy.AllowDDL = policy.AllowDDL && request.ExecutionPolicy.AllowDDL
	}
	request.ExecutionPolicy = &policy
	return request
}

func capSQLSafetyLevel(global ai.SQLPermissionLevel, accessMode string) ai.SQLPermissionLevel {
	switch accessMode {
	case "", AccessModeFull:
		return global
	case AccessModeSchemaOnly, AccessModeReadOnly:
		return ai.PermissionReadOnly
	case AccessModeReadWrite:
		if global == ai.PermissionReadOnly {
			return ai.PermissionReadOnly
		}
		return ai.PermissionReadWrite
	default:
		return ai.PermissionReadOnly
	}
}
