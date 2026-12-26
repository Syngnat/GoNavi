package mcpserver

import (
	"context"
	"os"
	"path/filepath"
	"strings"

	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/plugin"
	"GoNavi-Wails/internal/sqlaudit"
)

// Optional Phase 2 backend extension interfaces (keep core Backend small per AGENTS.md §2.2).

type erSnapshotBackend interface {
	DBGetDatabaseErSnapshot(ctx context.Context, config connection.ConnectionConfig, dbName string, schemaName string, tableNames []string) connection.QueryResult
}

type tableInfoBackend interface {
	DBGetTableInfo(ctx context.Context, config connection.ConnectionConfig, dbName string, schemaName string, tableName string) connection.QueryResult
}

type sessionInspectBackend interface {
	DBListSessions(ctx context.Context, config connection.ConnectionConfig, dbName string) connection.QueryResult
	DBListLockWaits(ctx context.Context, config connection.ConnectionConfig, dbName string) connection.QueryResult
}

type sqlAuditBackend interface {
	GetRecentSQLAuditEvents(ctx context.Context, limit int, connectionID string) connection.QueryResult
}

type savedQueriesBackend interface {
	GetSavedQueries(ctx context.Context) ([]connection.SavedQuery, error)
}

type exportDirBackend interface {
	MCPExportRootDir() string
}

type pluginManagerBackend interface {
	PluginManager(ctx context.Context) (*plugin.Manager, error)
	PluginSkillManager(ctx context.Context) (*plugin.Manager, error)
}

var (
	_ erSnapshotBackend     = (*AppBackend)(nil)
	_ tableInfoBackend      = (*AppBackend)(nil)
	_ sessionInspectBackend = (*AppBackend)(nil)
	_ sqlAuditBackend       = (*AppBackend)(nil)
	_ savedQueriesBackend   = (*AppBackend)(nil)
	_ exportDirBackend      = (*AppBackend)(nil)
	_ pluginManagerBackend  = (*AppBackend)(nil)

	_ erSnapshotBackend     = (*scopedBackend)(nil)
	_ tableInfoBackend      = (*scopedBackend)(nil)
	_ sessionInspectBackend = (*scopedBackend)(nil)
	_ sqlAuditBackend       = (*scopedBackend)(nil)
	_ savedQueriesBackend   = (*scopedBackend)(nil)
	_ exportDirBackend      = (*scopedBackend)(nil)
	_ pluginManagerBackend  = (*scopedBackend)(nil)
)

// AppBackend implementations.

func (b *AppBackend) DBGetDatabaseErSnapshot(ctx context.Context, config connection.ConnectionConfig, dbName string, schemaName string, tableNames []string) connection.QueryResult {
	if b == nil || b.app == nil {
		return connection.QueryResult{Success: false, Message: "MCP backend is unavailable"}
	}
	return b.app.DBGetDatabaseErSnapshotContext(ctx, config, dbName, schemaName, tableNames)
}

func (b *AppBackend) DBGetTableInfo(ctx context.Context, config connection.ConnectionConfig, dbName string, schemaName string, tableName string) connection.QueryResult {
	if res, ok := checkMCPContext(ctx); !ok {
		return res
	}
	if b == nil || b.app == nil {
		return connection.QueryResult{Success: false, Message: "MCP backend is unavailable"}
	}
	return b.app.DBGetTableInfo(config, dbName, schemaName, tableName)
}

func (b *AppBackend) DBListSessions(ctx context.Context, config connection.ConnectionConfig, dbName string) connection.QueryResult {
	if res, ok := checkMCPContext(ctx); !ok {
		return res
	}
	if b == nil || b.app == nil {
		return connection.QueryResult{Success: false, Message: "MCP backend is unavailable"}
	}
	return b.app.DBListSessions(config, dbName)
}

func (b *AppBackend) DBListLockWaits(ctx context.Context, config connection.ConnectionConfig, dbName string) connection.QueryResult {
	if res, ok := checkMCPContext(ctx); !ok {
		return res
	}
	if b == nil || b.app == nil {
		return connection.QueryResult{Success: false, Message: "MCP backend is unavailable"}
	}
	return b.app.DBListLockWaits(config, dbName)
}

func (b *AppBackend) GetRecentSQLAuditEvents(ctx context.Context, limit int, connectionID string) connection.QueryResult {
	if res, ok := checkMCPContext(ctx); !ok {
		return res
	}
	if b == nil || b.app == nil {
		return connection.QueryResult{Success: false, Message: "MCP backend is unavailable"}
	}
	if limit <= 0 {
		limit = 30
	}
	if limit > 200 {
		limit = 200
	}
	return b.app.GetSQLAuditEvents(sqlaudit.Filter{
		ConnectionID: strings.TrimSpace(connectionID),
		IncludeMCP:   true,
		Page:         1,
		PageSize:     limit,
	})
}

func (b *AppBackend) GetSavedQueries(ctx context.Context) ([]connection.SavedQuery, error) {
	if b == nil || b.app == nil {
		return nil, nil
	}
	return b.app.GetSavedQueriesContext(ctx)
}

func (b *AppBackend) MCPExportRootDir() string {
	if b != nil && strings.TrimSpace(b.configDir) != "" {
		return filepath.Join(strings.TrimSpace(b.configDir), "mcp-exports")
	}
	return filepath.Join(os.TempDir(), "gonavi-mcp-exports")
}

func (b *AppBackend) PluginManager(ctx context.Context) (*plugin.Manager, error) {
	if b == nil || b.app == nil {
		return nil, nil
	}
	return appcore.PluginManagerForIntegration(ctx, b.app)
}

func (b *AppBackend) PluginSkillManager(ctx context.Context) (*plugin.Manager, error) {
	if b == nil || b.app == nil {
		return nil, nil
	}
	return appcore.PluginSkillManagerForIntegration(ctx, b.app)
}

// scopedBackend implementations (enforce connection allowlist on every Phase 2 boundary).

func (b *scopedBackend) DBGetDatabaseErSnapshot(ctx context.Context, config connection.ConnectionConfig, dbName string, schemaName string, tableNames []string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	if er, ok := b.inner.(erSnapshotBackend); ok {
		return er.DBGetDatabaseErSnapshot(ctx, config, dbName, schemaName, tableNames)
	}
	return connection.QueryResult{Success: false, Message: "当前后端不支持整库 ER 快照"}
}

func (b *scopedBackend) DBGetTableInfo(ctx context.Context, config connection.ConnectionConfig, dbName string, schemaName string, tableName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	if ti, ok := b.inner.(tableInfoBackend); ok {
		return ti.DBGetTableInfo(ctx, config, dbName, schemaName, tableName)
	}
	return connection.QueryResult{Success: true, Data: nil}
}

func (b *scopedBackend) DBListSessions(ctx context.Context, config connection.ConnectionConfig, dbName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	if si, ok := b.inner.(sessionInspectBackend); ok {
		return si.DBListSessions(ctx, config, dbName)
	}
	return connection.QueryResult{Success: false, Message: "当前后端不支持会话监控查询"}
}

func (b *scopedBackend) DBListLockWaits(ctx context.Context, config connection.ConnectionConfig, dbName string) connection.QueryResult {
	if !b.isConnectionAllowed(config.ID) {
		return b.deniedConnectionResult(config.ID)
	}
	if si, ok := b.inner.(sessionInspectBackend); ok {
		return si.DBListLockWaits(ctx, config, dbName)
	}
	return connection.QueryResult{Success: false, Message: "当前后端不支持锁等待查询"}
}

func (b *scopedBackend) GetRecentSQLAuditEvents(ctx context.Context, limit int, connectionID string) connection.QueryResult {
	trimmedID := strings.TrimSpace(connectionID)
	if trimmedID != "" && !b.isConnectionAllowed(trimmedID) {
		return b.deniedConnectionResult(trimmedID)
	}
	audit, ok := b.inner.(sqlAuditBackend)
	if !ok {
		return connection.QueryResult{Success: true, Data: sqlaudit.Page{Items: []sqlaudit.Event{}}}
	}
	res := audit.GetRecentSQLAuditEvents(ctx, limit, trimmedID)
	if !res.Success || len(b.allowedIDs) == 0 {
		return res
	}
	var page sqlaudit.Page
	if err := remarshal(res.Data, &page); err != nil {
		return connection.QueryResult{Success: false, Message: "解析 SQL 审计事件失败"}
	}
	filtered := make([]sqlaudit.Event, 0, len(page.Items))
	for _, ev := range page.Items {
		if ev.ConnectionID != "" && b.isConnectionAllowed(ev.ConnectionID) {
			filtered = append(filtered, ev)
		}
	}
	page.Items = filtered
	page.Total = int64(len(filtered))
	res.Data = page
	return res
}

func (b *scopedBackend) GetSavedQueries(ctx context.Context) ([]connection.SavedQuery, error) {
	sq, ok := b.inner.(savedQueriesBackend)
	if !ok {
		return []connection.SavedQuery{}, nil
	}
	items, err := sq.GetSavedQueries(ctx)
	if err != nil || len(b.allowedIDs) == 0 {
		return items, err
	}
	filtered := make([]connection.SavedQuery, 0, len(items))
	for _, item := range items {
		connID := strings.TrimSpace(item.ConnectionID)
		if connID == "" {
			connID = strings.TrimSpace(item.OriginalConnectionID)
		}
		if connID != "" && b.isConnectionAllowed(connID) {
			filtered = append(filtered, item)
		}
	}
	return filtered, nil
}

func (b *scopedBackend) MCPExportRootDir() string {
	if eb, ok := b.inner.(exportDirBackend); ok {
		return eb.MCPExportRootDir()
	}
	return filepath.Join(os.TempDir(), "gonavi-mcp-exports")
}

func (b *scopedBackend) PluginManager(ctx context.Context) (*plugin.Manager, error) {
	if pm, ok := b.inner.(pluginManagerBackend); ok {
		return pm.PluginManager(ctx)
	}
	return nil, nil
}

func (b *scopedBackend) PluginSkillManager(ctx context.Context) (*plugin.Manager, error) {
	if pm, ok := b.inner.(pluginManagerBackend); ok {
		return pm.PluginSkillManager(ctx)
	}
	return nil, nil
}
