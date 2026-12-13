package app

import (
	"context"
	"strings"

	"GoNavi-Wails/internal/webidentity"
)

// webActorAllowedConnectionIDs 返回当前 Web 请求身份允许访问的连接 ID 集合。
// 第二个返回值为 true 表示「有 ACL 限制，必须过滤」：仅发生在 Web 运行时、
// 请求带身份、角色非 admin 且配置了 AllowedConnectionIDs 时。
// 桌面/Wails 调用没有请求身份，始终不过滤（与 GetSavedConnections 的既有约定一致）。
func (a *App) webActorAllowedConnectionIDs(ctx context.Context) (map[string]struct{}, bool) {
	if a == nil || !a.webRuntime {
		return nil, false
	}
	actor, ok := webidentity.ActorFromContext(ctx)
	if !ok {
		return nil, false
	}
	if actor.Role == webidentity.RoleAdmin || len(actor.AllowedConnectionIDs) == 0 {
		return nil, false
	}
	allowed := make(map[string]struct{}, len(actor.AllowedConnectionIDs))
	for _, id := range actor.AllowedConnectionIDs {
		if trimmed := strings.TrimSpace(id); trimmed != "" {
			allowed[trimmed] = struct{}{}
		}
	}
	if len(allowed) == 0 {
		return nil, false
	}
	return allowed, true
}

// webActorCanAccessConnection 报告受限 Web 身份能否访问某个连接 ID。
// 未受限时恒为 true；受限身份下 connectionID 为空时按 fail-closed 拒绝，
// 避免通过未保存临时连接产生的快照或任务跨身份泄露。
func (a *App) webActorCanAccessConnection(ctx context.Context, connectionID string) bool {
	allowed, restricted := a.webActorAllowedConnectionIDs(ctx)
	if !restricted {
		return true
	}
	id := strings.TrimSpace(connectionID)
	if id == "" {
		return false
	}
	_, ok := allowed[id]
	return ok
}

// filterConnectionIDsByWebActor 过滤出受限 Web 身份可访问的连接 ID 列表。
func (a *App) filterConnectionIDsByWebActor(ctx context.Context, ids []string) []string {
	allowed, restricted := a.webActorAllowedConnectionIDs(ctx)
	if !restricted {
		return ids
	}
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if trimmed := strings.TrimSpace(id); trimmed != "" {
			if _, ok := allowed[trimmed]; ok {
				out = append(out, trimmed)
			}
		}
	}
	return out
}
