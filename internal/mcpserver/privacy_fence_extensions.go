package mcpserver

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/ai"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/plugin"
	"GoNavi-Wails/internal/sqlaudit"
)

var (
	_ sourceInspectBackend  = (*privacyFenceBackend)(nil)
	_ erSnapshotBackend     = (*privacyFenceBackend)(nil)
	_ tableInfoBackend      = (*privacyFenceBackend)(nil)
	_ sessionInspectBackend = (*privacyFenceBackend)(nil)
	_ sqlAuditBackend       = (*privacyFenceBackend)(nil)
	_ savedQueriesBackend   = (*privacyFenceBackend)(nil)
	_ exportDirBackend      = (*privacyFenceBackend)(nil)
	_ pluginManagerBackend  = (*privacyFenceBackend)(nil)
)

func (b *privacyFenceBackend) InspectSource(ctx context.Context, cfg connection.ConnectionConfig, query appcore.SourceInspectQuery) connection.QueryResult {
	fence, err := b.checkConfigAccess(ctx, cfg)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	if fence.Mode == ai.FenceModeSchemaOnly && strings.EqualFold(strings.TrimSpace(query.Kind), "get_entry") {
		return connection.QueryResult{Success: false, Message: "连接已启用 AI 隐私围栏「仅结构模式」，禁止读取键值或配置正文"}
	}
	if ext, ok := b.inner.(sourceInspectBackend); ok {
		return ext.InspectSource(ctx, cfg, query)
	}
	return connection.QueryResult{Success: false, Message: "当前后端不支持非 SQL 数据源探查"}
}

func (b *privacyFenceBackend) DBGetDatabaseErSnapshot(ctx context.Context, cfg connection.ConnectionConfig, dbName string, schemaName string, tableNames []string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	if ext, ok := b.inner.(erSnapshotBackend); ok {
		return ext.DBGetDatabaseErSnapshot(ctx, cfg, dbName, schemaName, tableNames)
	}
	return connection.QueryResult{Success: false, Message: "ER snapshot backend unavailable"}
}

func (b *privacyFenceBackend) DBGetTableInfo(ctx context.Context, cfg connection.ConnectionConfig, dbName string, schemaName string, tableName string) connection.QueryResult {
	if _, err := b.checkConfigAccess(ctx, cfg); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	if ext, ok := b.inner.(tableInfoBackend); ok {
		return ext.DBGetTableInfo(ctx, cfg, dbName, schemaName, tableName)
	}
	return connection.QueryResult{Success: false, Message: "table info backend unavailable"}
}

func (b *privacyFenceBackend) DBListSessions(ctx context.Context, cfg connection.ConnectionConfig, dbName string) connection.QueryResult {
	fence, err := b.checkConfigAccess(ctx, cfg)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	if fence.Mode == ai.FenceModeSchemaOnly {
		return connection.QueryResult{Success: false, Message: "连接已启用 AI 隐私围栏「仅结构模式」，禁止查看实时会话查询"}
	}
	if ext, ok := b.inner.(sessionInspectBackend); ok {
		return ext.DBListSessions(ctx, cfg, dbName)
	}
	return connection.QueryResult{Success: false, Message: "session inspect backend unavailable"}
}

func (b *privacyFenceBackend) DBListLockWaits(ctx context.Context, cfg connection.ConnectionConfig, dbName string) connection.QueryResult {
	fence, err := b.checkConfigAccess(ctx, cfg)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	if fence.Mode == ai.FenceModeSchemaOnly {
		return connection.QueryResult{Success: false, Message: "连接已启用 AI 隐私围栏「仅结构模式」，禁止查看实时锁等待会话"}
	}
	if ext, ok := b.inner.(sessionInspectBackend); ok {
		return ext.DBListLockWaits(ctx, cfg, dbName)
	}
	return connection.QueryResult{Success: false, Message: "lock wait backend unavailable"}
}

func (b *privacyFenceBackend) permittedConnectionFences(ctx context.Context) (map[string]ai.EffectiveConnectionFence, error) {
	views, err := b.GetSavedConnectionsContext(ctx)
	if err != nil {
		return nil, err
	}
	settings, fenceErr := b.GetAIFenceSettings()
	if fenceErr != nil {
		return nil, fenceErr
	}
	allowed := make(map[string]ai.EffectiveConnectionFence, len(views))
	for _, view := range views {
		allowed[view.ID] = ai.ResolveEffectiveConnectionFence(settings, view.ID, view.EnvironmentType)
	}
	return allowed, nil
}

func (b *privacyFenceBackend) GetRecentSQLAuditEvents(ctx context.Context, limit int, connectionID string) connection.QueryResult {
	ext, ok := b.inner.(sqlAuditBackend)
	if !ok {
		return connection.QueryResult{Success: false, Message: "SQL audit backend unavailable"}
	}
	allowed, err := b.permittedConnectionFences(ctx)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	trimmedID := strings.TrimSpace(connectionID)
	if trimmedID != "" {
		fence, exists := allowed[trimmedID]
		if !exists || fence.Mode == ai.FenceModeSchemaOnly {
			return connection.QueryResult{Success: false, Message: fmt.Sprintf("连接 %s 受 AI 隐私围栏限制，禁止读取 SQL 审计历史", trimmedID)}
		}
	}
	res := ext.GetRecentSQLAuditEvents(ctx, limit, trimmedID)
	if !res.Success {
		return res
	}
	var page sqlaudit.Page
	if err := remarshal(res.Data, &page); err != nil {
		return connection.QueryResult{Success: false, Message: "解析 SQL 审计事件失败"}
	}
	globalMask, _ := b.GetResultMaskingSettings()
	filtered := make([]sqlaudit.Event, 0, len(page.Items))
	for _, ev := range page.Items {
		cid := strings.TrimSpace(ev.ConnectionID)
		fence, ok := allowed[cid]
		if !ok || fence.Mode == ai.FenceModeSchemaOnly {
			continue
		}
		if fence.ForceValueMasking || (globalMask.Enabled && globalMask.ValuePIIDetection) {
			consistent := fence.ForceValueMasking || globalMask.ConsistentPseudonyms
			ev.SQLText, _ = ai.ScrubTextPII(ev.SQLText, consistent, ai.DefaultPIIPseudonymVault())
			if ev.Error != "" {
				ev.Error, _ = ai.ScrubTextPII(ev.Error, consistent, ai.DefaultPIIPseudonymVault())
			}
		}
		filtered = append(filtered, ev)
	}
	page.Items = filtered
	page.Total = int64(len(filtered))
	res.Data = page
	return res
}

func (b *privacyFenceBackend) GetSavedQueries(ctx context.Context) ([]connection.SavedQuery, error) {
	ext, ok := b.inner.(savedQueriesBackend)
	if !ok {
		return nil, nil
	}
	allowed, err := b.permittedConnectionFences(ctx)
	if err != nil {
		return nil, err
	}
	items, err := ext.GetSavedQueries(ctx)
	if err != nil {
		return nil, err
	}
	globalMask, _ := b.GetResultMaskingSettings()
	filtered := make([]connection.SavedQuery, 0, len(items))
	for _, item := range items {
		cid := strings.TrimSpace(item.ConnectionID)
		if cid == "" {
			cid = strings.TrimSpace(item.OriginalConnectionID)
		}
		var forceMask bool
		if cid != "" {
			fence, ok := allowed[cid]
			if !ok {
				continue
			}
			forceMask = fence.ForceValueMasking
		}
		if forceMask || (globalMask.Enabled && globalMask.ValuePIIDetection) {
			consistent := forceMask || globalMask.ConsistentPseudonyms
			item.SQL, _ = ai.ScrubTextPII(item.SQL, consistent, ai.DefaultPIIPseudonymVault())
		}
		filtered = append(filtered, item)
	}
	return filtered, nil
}

func (b *privacyFenceBackend) MCPExportRootDir() string {
	if ext, ok := b.inner.(exportDirBackend); ok {
		return ext.MCPExportRootDir()
	}
	return ""
}

func (b *privacyFenceBackend) PluginManager(ctx context.Context) (*plugin.Manager, error) {
	if ext, ok := b.inner.(pluginManagerBackend); ok {
		return ext.PluginManager(ctx)
	}
	return nil, fmt.Errorf("plugin manager unavailable")
}

func (b *privacyFenceBackend) PluginSkillManager(ctx context.Context) (*plugin.Manager, error) {
	if ext, ok := b.inner.(pluginManagerBackend); ok {
		return ext.PluginSkillManager(ctx)
	}
	return nil, fmt.Errorf("plugin skill manager unavailable")
}
