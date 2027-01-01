package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	"GoNavi-Wails/internal/ai"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/requesttrace"
)

// aiFenceSettingsBackend is an optional Backend extension supplying persisted
// connection-level AI privacy fence settings.
type aiFenceSettingsBackend interface {
	GetAIFenceSettings() (ai.AIFenceSettings, error)
}

type contextAwareConnectionBackend interface {
	GetSavedConnectionsContext(ctx context.Context) ([]connection.SavedConnectionView, error)
	GetEditableSavedConnectionContext(ctx context.Context, id string) (connection.SavedConnectionView, error)
}

type agentProviderLocalityKey struct{}

func withAgentProviderLocality(ctx context.Context, isLocal bool) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithValue(ctx, agentProviderLocalityKey{}, isLocal)
}

func agentProviderLocalityFromContext(ctx context.Context) (isLocal bool, ok bool) {
	if ctx == nil {
		return false, false
	}
	val, exists := ctx.Value(agentProviderLocalityKey{}).(bool)
	return val, exists
}

func wrapPrivacyFenceBackend(backend Backend, externalMCP bool) Backend {
	if backend == nil {
		return nil
	}
	return &privacyFenceBackend{
		inner:             backend,
		externalMCP:       externalMCP,
		allowedScriptRuns: make(map[string]bool),
	}
}

type privacyFenceBackend struct {
	inner             Backend
	externalMCP       bool
	scriptRunMu       sync.RWMutex
	allowedScriptRuns map[string]bool
}

var (
	_ Backend                       = (*privacyFenceBackend)(nil)
	_ executionAuthorizingBackend   = (*privacyFenceBackend)(nil)
	_ aiFenceSettingsBackend        = (*privacyFenceBackend)(nil)
	_ contextAwareConnectionBackend = (*privacyFenceBackend)(nil)
)

func (b *privacyFenceBackend) RequestTraceStore() *requesttrace.Store {
	if traced, ok := b.inner.(interface {
		RequestTraceStore() *requesttrace.Store
	}); ok {
		return traced.RequestTraceStore()
	}
	return nil
}

func (b *privacyFenceBackend) GetAIFenceSettings() (ai.AIFenceSettings, error) {
	if provider, ok := b.inner.(aiFenceSettingsBackend); ok {
		return provider.GetAIFenceSettings()
	}
	return ai.AIFenceSettings{}, nil
}

func (b *privacyFenceBackend) fenceForView(view connection.SavedConnectionView) (ai.EffectiveConnectionFence, error) {
	settings, err := b.GetAIFenceSettings()
	if err != nil {
		return ai.EffectiveConnectionFence{}, err
	}
	return ai.ResolveEffectiveConnectionFence(settings, view.ID, view.EnvironmentType), nil
}

func (b *privacyFenceBackend) checkViewAccess(view connection.SavedConnectionView) (ai.EffectiveConnectionFence, error) {
	return b.checkViewAccessContext(context.Background(), view)
}

func (b *privacyFenceBackend) checkViewAccessContext(ctx context.Context, view connection.SavedConnectionView) (ai.EffectiveConnectionFence, error) {
	fence, err := b.fenceForView(view)
	if err != nil {
		return fence, fmt.Errorf("读取 AI 隐私围栏配置失败: %w", err)
	}
	if fence.Mode == ai.FenceModeDisabled {
		return fence, fmt.Errorf("连接 %q 已启用 AI 隐私围栏（完全禁用 AI/MCP 访问）", view.Name)
	}
	if b.externalMCP && (fence.BlockExternalMCP || fence.Mode == ai.FenceModeLocalOnly) {
		return fence, fmt.Errorf("连接 %q 的 AI 隐私围栏已禁止外部 MCP 客户端访问", view.Name)
	}
	if !b.externalMCP && fence.Mode == ai.FenceModeLocalOnly {
		if isLocal, hasLocality := agentProviderLocalityFromContext(ctx); hasLocality && !isLocal {
			return fence, fmt.Errorf("连接 %q 已启用 AI 隐私围栏「仅本地回环模型」，当前云端模型无权访问", view.Name)
		}
	}
	return fence, nil
}

func (b *privacyFenceBackend) checkConfigAccess(ctx context.Context, cfg connection.ConnectionConfig) (ai.EffectiveConnectionFence, error) {
	connID := strings.TrimSpace(cfg.ID)
	if connID == "" {
		return ai.EffectiveConnectionFence{}, nil
	}
	view, err := b.inner.GetEditableSavedConnection(connID)
	if err != nil {
		return ai.EffectiveConnectionFence{}, err
	}
	return b.checkViewAccessContext(ctx, view)
}

func (b *privacyFenceBackend) Close(ctx context.Context) error { return b.inner.Close(ctx) }

func (b *privacyFenceBackend) GetSavedConnections() ([]connection.SavedConnectionView, error) {
	return b.GetSavedConnectionsContext(context.Background())
}

func (b *privacyFenceBackend) GetSavedConnectionsContext(ctx context.Context) ([]connection.SavedConnectionView, error) {
	views, err := b.inner.GetSavedConnections()
	if err != nil {
		return nil, err
	}
	settings, fenceErr := b.GetAIFenceSettings()
	if fenceErr != nil {
		return nil, fmt.Errorf("读取 AI 隐私围栏配置失败: %w", fenceErr)
	}
	isLocal, hasLocality := agentProviderLocalityFromContext(ctx)
	filtered := make([]connection.SavedConnectionView, 0, len(views))
	for _, view := range views {
		fence := ai.ResolveEffectiveConnectionFence(settings, view.ID, view.EnvironmentType)
		if fence.Mode == ai.FenceModeDisabled {
			continue
		}
		if b.externalMCP && (fence.BlockExternalMCP || fence.Mode == ai.FenceModeLocalOnly) {
			continue
		}
		if !b.externalMCP && fence.Mode == ai.FenceModeLocalOnly && hasLocality && !isLocal {
			continue
		}
		filtered = append(filtered, view)
	}
	return filtered, nil
}

func (b *privacyFenceBackend) GetEditableSavedConnection(id string) (connection.SavedConnectionView, error) {
	return b.GetEditableSavedConnectionContext(context.Background(), id)
}

func (b *privacyFenceBackend) GetEditableSavedConnectionContext(ctx context.Context, id string) (connection.SavedConnectionView, error) {
	view, err := b.inner.GetEditableSavedConnection(id)
	if err != nil {
		return connection.SavedConnectionView{}, err
	}
	if _, fenceErr := b.checkViewAccessContext(ctx, view); fenceErr != nil {
		return connection.SavedConnectionView{}, fenceErr
	}
	return view, nil
}

func (b *privacyFenceBackend) DBGetDatabases(ctx context.Context, cfg connection.ConnectionConfig) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBGetDatabases(ctx, cfg)
}

func (b *privacyFenceBackend) DBGetTables(ctx context.Context, cfg connection.ConnectionConfig, db string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBGetTables(ctx, cfg, db)
}

func (b *privacyFenceBackend) DBGetViews(ctx context.Context, cfg connection.ConnectionConfig, db string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBGetViews(ctx, cfg, db)
}

func (b *privacyFenceBackend) DBGetObjects(ctx context.Context, cfg connection.ConnectionConfig, db string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBGetObjects(ctx, cfg, db)
}

func (b *privacyFenceBackend) DBGetAllColumns(ctx context.Context, cfg connection.ConnectionConfig, db string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBGetAllColumns(ctx, cfg, db)
}

func (b *privacyFenceBackend) DBGetColumns(ctx context.Context, cfg connection.ConnectionConfig, db, table string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBGetColumns(ctx, cfg, db, table)
}

func (b *privacyFenceBackend) DBGetIndexes(ctx context.Context, cfg connection.ConnectionConfig, db, table string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBGetIndexes(ctx, cfg, db, table)
}

func (b *privacyFenceBackend) DBGetForeignKeys(ctx context.Context, cfg connection.ConnectionConfig, db, table string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBGetForeignKeys(ctx, cfg, db, table)
}

func (b *privacyFenceBackend) DBGetTriggers(ctx context.Context, cfg connection.ConnectionConfig, db, table string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBGetTriggers(ctx, cfg, db, table)
}

func (b *privacyFenceBackend) DBShowCreateTable(ctx context.Context, cfg connection.ConnectionConfig, db, table string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBShowCreateTable(ctx, cfg, db, table)
}

func (b *privacyFenceBackend) DBGetServerVersion(ctx context.Context, cfg connection.ConnectionConfig) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return b.inner.DBGetServerVersion(ctx, cfg)
}

func (b *privacyFenceBackend) ExecuteSQLFromMCP(ctx context.Context, cfg connection.ConnectionConfig, db, sqlText string, maxRows int) connection.QueryResult {
	fence, err := b.checkConfigAccess(ctx, cfg)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	if fence.Mode == ai.FenceModeSchemaOnly {
		return connection.QueryResult{Success: false, Message: "连接已启用 AI 隐私围栏「仅结构模式」，禁止执行表数据查询"}
	}
	if fence.ForceReadOnly && !b.inner.InspectSQL(cfg.Type, sqlText).ReadOnly {
		return connection.QueryResult{Success: false, Message: "连接已受生产环境/隐私围栏只读保护，禁止执行写操作或 DDL"}
	}
	return b.inner.ExecuteSQLFromMCP(ctx, cfg, db, sqlText, maxRows)
}

func (b *privacyFenceBackend) ExecuteAuthorizedSQLFromMCP(ctx context.Context, connID string, cfg connection.ConnectionConfig, db, sqlText string, allowMutating bool, maxRows int) (connection.QueryResult, string) {
	view, err := b.inner.GetEditableSavedConnection(connID)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}, cfg.Type
	}
	fence, fenceErr := b.checkViewAccessContext(ctx, view)
	if fenceErr != nil {
		return connection.QueryResult{Success: false, Message: fenceErr.Error()}, cfg.Type
	}
	if fence.Mode == ai.FenceModeSchemaOnly {
		return connection.QueryResult{
			Success: false,
			Message: fmt.Sprintf("连接 %q 已启用 AI 隐私围栏「仅结构模式」，禁止执行表数据查询", view.Name),
		}, cfg.Type
	}
	if fence.ForceReadOnly {
		inspection := b.inner.InspectSQL(cfg.Type, sqlText)
		if !inspection.ReadOnly {
			return connection.QueryResult{
				Success: false,
				Message: fmt.Sprintf("连接 %q 已受生产环境/隐私围栏只读保护，禁止执行写操作或 DDL", view.Name),
			}, cfg.Type
		}
		allowMutating = false
	}
	if auth, ok := b.inner.(executionAuthorizingBackend); ok {
		return auth.ExecuteAuthorizedSQLFromMCP(ctx, connID, cfg, db, sqlText, allowMutating, maxRows)
	}
	return b.inner.ExecuteSQLFromMCP(ctx, cfg, db, sqlText, maxRows), cfg.Type
}

func (b *privacyFenceBackend) InspectSQL(dbType, sql string) appcore.SQLInspection {
	return b.inner.InspectSQL(dbType, sql)
}

func (b *privacyFenceBackend) GetSQLSafetyLevel() ai.SQLPermissionLevel {
	return b.inner.GetSQLSafetyLevel()
}

func (b *privacyFenceBackend) GetResultMaskingSettings() (ai.ResultMaskingSettings, error) {
	return b.inner.GetResultMaskingSettings()
}

func (b *privacyFenceBackend) AuthorizeSQLConnection(cfg connection.ConnectionConfig, sql string) error {
	return b.inner.AuthorizeSQLConnection(cfg, sql)
}

func (s *Service) effectiveConnectionPrivacyFence(view connection.SavedConnectionView) (ai.EffectiveConnectionFence, error) {
	if provider, ok := s.backend.(aiFenceSettingsBackend); ok {
		settings, err := provider.GetAIFenceSettings()
		if err != nil {
			return ai.EffectiveConnectionFence{}, err
		}
		return ai.ResolveEffectiveConnectionFence(settings, view.ID, view.EnvironmentType), nil
	}
	return ai.EffectiveConnectionFence{ConnectionID: strings.TrimSpace(view.ID)}, nil
}

func (s *Service) effectiveResultMaskingForConnection(view connection.SavedConnectionView) (ai.ResultMaskingSettings, ai.EffectiveConnectionFence, error) {
	maskSettings, err := s.backend.GetResultMaskingSettings()
	if err != nil {
		return ai.ResultMaskingSettings{}, ai.EffectiveConnectionFence{}, err
	}
	fence, fenceErr := s.effectiveConnectionPrivacyFence(view)
	if fenceErr != nil {
		return ai.ResultMaskingSettings{}, ai.EffectiveConnectionFence{}, fenceErr
	}
	if fence.ForceValueMasking {
		maskSettings.Enabled = true
		maskSettings.ValuePIIDetection = true
		maskSettings.ConsistentPseudonyms = true
	}
	return ai.NormalizeResultMaskingSettings(maskSettings), fence, nil
}

func (c *AgentToolCatalog) enforceRequestConnectionFences(ctx context.Context, rawArgs json.RawMessage) error {
	if c == nil || c.service == nil || c.service.backend == nil || len(rawArgs) == 0 {
		return nil
	}
	var envelope struct {
		ConnectionID       string `json:"connectionId"`
		SourceConnectionID string `json:"sourceConnectionId"`
		TargetConnectionID string `json:"targetConnectionId"`
		Connections        []struct {
			ConnectionID string `json:"connectionId"`
		} `json:"connections"`
	}
	if json.Unmarshal(rawArgs, &envelope) != nil {
		return nil
	}
	ids := []string{envelope.ConnectionID, envelope.SourceConnectionID, envelope.TargetConnectionID}
	for _, item := range envelope.Connections {
		ids = append(ids, item.ConnectionID)
	}
	for _, id := range ids {
		trimmed := strings.TrimSpace(id)
		if trimmed == "" {
			continue
		}
		if _, errRes := c.service.resolveConnectionContext(ctx, trimmed); errRes != nil {
			return fmt.Errorf("%w: %s", ErrAgentToolPolicyDenied, agentToolResultMessage(errRes))
		}
	}
	return nil
}
