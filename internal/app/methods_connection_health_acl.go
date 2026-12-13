package app

import (
	"context"
	"strings"

	"GoNavi-Wails/internal/connection"
)

// StartSavedConnectionsHealthRunContext 按 Web 身份的连接 ACL 过滤目标连接后再启动批量探测，
// 防止受限身份（含带 AllowedConnectionIDs 的非 viewer 身份）触发未授权连接探测。
func (a *App) StartSavedConnectionsHealthRunContext(ctx context.Context, ids []string) connection.ConnectionHealthRun {
	return a.startSavedConnectionsHealthRun(a.filterConnectionIDsByWebActor(ctx, normalizeConnectionHealthIDs(ids)))
}

// GetSavedConnectionsHealthRunContext 过滤运行快照里未授权连接的报告、当前连接与剩余队列，
// 并按可见范围重算 Total/Completed，避免泄露禁止连接的 ID 与探测进度。
func (a *App) GetSavedConnectionsHealthRunContext(ctx context.Context, runID string) connection.ConnectionHealthRun {
	run := a.getConnectionHealthRun(runID)
	if run == nil {
		return connection.ConnectionHealthRun{}
	}
	snapshot := run.snapshot()
	allowed, restricted := a.webActorAllowedConnectionIDs(ctx)
	if !restricted {
		return snapshot
	}
	return filterConnectionHealthRunSnapshot(snapshot, allowed)
}

// CancelSavedConnectionsHealthRunContext 拒绝受限身份取消包含未授权连接的批量健康检查任务。
func (a *App) CancelSavedConnectionsHealthRunContext(ctx context.Context, runID string) connection.ConnectionHealthRun {
	run := a.getConnectionHealthRun(runID)
	if run == nil {
		return connection.ConnectionHealthRun{}
	}
	if allowed, restricted := a.webActorAllowedConnectionIDs(ctx); restricted {
		if !connectionHealthRunAllAllowed(run, allowed) {
			return connection.ConnectionHealthRun{}
		}
	}
	return a.cancelConnectionHealthRun(run)
}

func connectionHealthRunAllAllowed(run *connectionHealthRun, allowed map[string]struct{}) bool {
	if run == nil || len(run.connectionIDs) == 0 {
		return false
	}
	for _, id := range run.connectionIDs {
		if _, ok := allowed[strings.TrimSpace(id)]; !ok {
			return false
		}
	}
	return true
}

func filterConnectionHealthRunSnapshot(snapshot connection.ConnectionHealthRun, allowed map[string]struct{}) connection.ConnectionHealthRun {
	filteredReports := make([]connection.ConnectionHealthReport, 0, len(snapshot.Reports))
	for _, report := range snapshot.Reports {
		if _, ok := allowed[strings.TrimSpace(report.ConnectionID)]; ok {
			filteredReports = append(filteredReports, report)
		}
	}
	filteredRemaining := make([]string, 0, len(snapshot.RemainingConnectionIDs))
	for _, id := range snapshot.RemainingConnectionIDs {
		trimmed := strings.TrimSpace(id)
		if _, ok := allowed[trimmed]; ok {
			filteredRemaining = append(filteredRemaining, trimmed)
		}
	}
	currentID := strings.TrimSpace(snapshot.CurrentConnectionID)
	if currentID != "" {
		if _, ok := allowed[currentID]; !ok {
			currentID = ""
		}
	}
	snapshot.Reports = filteredReports
	snapshot.RemainingConnectionIDs = filteredRemaining
	snapshot.CurrentConnectionID = currentID
	snapshot.Completed = len(filteredReports)
	snapshot.Total = len(filteredReports) + len(filteredRemaining)
	return snapshot
}
