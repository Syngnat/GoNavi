package app

import (
	"context"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/sqlparam"
)

func (a *App) savedQueryRepository() *savedQueryRepository {
	return newSavedQueryRepository(a.configDir)
}

func (a *App) GetSavedQueries() ([]connection.SavedQuery, error) {
	return a.GetSavedQueriesContext(context.Background())
}

// GetSavedQueriesContext 供 Web RPC 走带身份的调用：受限身份看不到绑定在
// 禁止连接上的保存查询（SQL 文本可能含敏感信息）。未绑定连接的查询不受影响。
func (a *App) GetSavedQueriesContext(ctx context.Context) ([]connection.SavedQuery, error) {
	savedQueriesMu.Lock()
	defer savedQueriesMu.Unlock()

	queries, err := a.savedQueryRepository().load()
	if err != nil {
		return nil, err
	}
	resolved := queries
	if currentConnections, err := a.savedConnectionRepository().List(); err == nil {
		resolved = resolveSavedQueryBindings(queries, currentConnections, nil)
	}
	if allowed, restricted := a.webActorAllowedConnectionIDs(ctx); restricted {
		filtered := make([]connection.SavedQuery, 0, len(resolved))
		for _, query := range resolved {
			if a.savedQueryConnectionAllowed(allowed, query) {
				filtered = append(filtered, query)
			}
		}
		return filtered, nil
	}
	return resolved, nil
}

// savedQueryConnectionAllowed 判断保存查询绑定的连接是否在允许集合内；
// 未绑定（空 ID）的查询始终放行。
func (a *App) savedQueryConnectionAllowed(allowed map[string]struct{}, query connection.SavedQuery) bool {
	id := strings.TrimSpace(query.ConnectionID)
	if id == "" {
		id = strings.TrimSpace(query.OriginalConnectionID)
	}
	if id == "" {
		return true
	}
	_, ok := allowed[id]
	return ok
}

func (a *App) GetSavedQueryGroups() ([]connection.SavedQueryGroup, error) {
	savedQueriesMu.Lock()
	defer savedQueriesMu.Unlock()

	return a.savedQueryRepository().loadGroups()
}

func (a *App) SaveQuery(input connection.SavedQuery) (connection.SavedQuery, error) {
	if strings.TrimSpace(input.Name) == "" {
		input.Name = a.localizedSavedQueryDefaultName(0)
	}
	currentConnections, err := a.savedConnectionRepository().List()
	if err == nil {
		input = resolveSavedQueryBindings([]connection.SavedQuery{input}, currentConnections, nil)[0]
	}
	query, err := a.savedQueryRepository().Save(input)
	if err == nil {
		a.markCloudBackupDirty()
	}
	return query, err
}

func (a *App) ImportSavedQueries(payload connection.SavedQueryImportPayload) ([]connection.SavedQuery, error) {
	if len(payload.Queries) > 0 {
		localizedQueries := append([]connection.SavedQuery(nil), payload.Queries...)
		for index := range localizedQueries {
			if strings.TrimSpace(localizedQueries[index].Name) == "" {
				localizedQueries[index].Name = a.localizedSavedQueryDefaultName(index)
			}
		}
		payload.Queries = localizedQueries
	}
	currentConnections, err := a.savedConnectionRepository().List()
	if err != nil {
		currentConnections = nil
	}
	queries, err := a.savedQueryRepository().Import(payload, currentConnections)
	if err == nil {
		a.markCloudBackupDirty()
	}
	return queries, err
}

func (a *App) localizedSavedQueryDefaultName(index int) string {
	return a.appText("saved_query.default_name", map[string]any{"index": index + 1})
}

func (a *App) DeleteQuery(id string) error {
	err := a.savedQueryRepository().Delete(id)
	if err == nil {
		a.markCloudBackupDirty()
	}
	return err
}

func (a *App) RenameSavedQuery(id string, name string) (connection.SavedQuery, error) {
	query, err := a.savedQueryRepository().Rename(id, name)
	if err == nil {
		a.markCloudBackupDirty()
	}
	return query, err
}

// SaveSavedQueryGroup creates or fully replaces a saved SQL group. Callers
// must submit the current parent, query IDs, and child order; query IDs in the
// submitted group become owned by that direct group only.
func (a *App) SaveSavedQueryGroup(input connection.SavedQueryGroup) (connection.SavedQueryGroup, error) {
	group, err := a.savedQueryRepository().SaveGroup(input)
	if err == nil {
		a.markCloudBackupDirty()
	}
	return group, err
}

// DeleteSavedQueryGroup removes a group and promotes its direct queries and
// child groups to the deleted group's parent when it has one.
func (a *App) DeleteSavedQueryGroup(id string) error {
	err := a.savedQueryRepository().DeleteGroup(id)
	if err == nil {
		a.markCloudBackupDirty()
	}
	return err
}

// MoveSavedQueryToGroup moves a saved query to a direct group. An empty group
// id makes the query ungrouped.
func (a *App) MoveSavedQueryToGroup(queryID string, groupID string) error {
	err := a.savedQueryRepository().MoveQueryToGroup(queryID, groupID)
	if err == nil {
		a.markCloudBackupDirty()
	}
	return err
}

// MoveSavedQueryGroup reparents a saved-query group. An empty parent id moves
// it to the root level.
func (a *App) MoveSavedQueryGroup(groupID string, parentGroupID string) error {
	err := a.savedQueryRepository().MoveGroup(groupID, parentGroupID)
	if err == nil {
		a.markCloudBackupDirty()
	}
	return err
}

func (a *App) RebindSavedQuery(id string, connectionID string) (connection.SavedQuery, error) {
	target, err := a.savedConnectionRepository().Find(connectionID)
	if err != nil {
		return connection.SavedQuery{}, err
	}
	query, err := a.savedQueryRepository().Rebind(id, target)
	if err == nil {
		a.markCloudBackupDirty()
	}
	return query, err
}

func (a *App) GetUnboundSavedQueries() ([]connection.SavedQuery, error) {
	return a.GetUnboundSavedQueriesContext(context.Background())
}

// GetUnboundSavedQueriesContext 必须透传 ctx 过滤孤儿查询：孤儿查询仍携带原绑定的
// OriginalConnectionID/ConnectionID 与完整 SQL，受限身份不可跨连接读取。
func (a *App) GetUnboundSavedQueriesContext(ctx context.Context) ([]connection.SavedQuery, error) {
	queries, err := a.GetSavedQueriesContext(ctx)
	if err != nil {
		return nil, err
	}
	result := make([]connection.SavedQuery, 0)
	for _, query := range queries {
		if query.BindingStatus == savedQueryBindingOrphan {
			result = append(result, query)
		}
	}
	return result, nil
}

// normalizeSavedQueryParameters 只保留名称合法且类型可识别的参数声明，
// 防止导入或共享的保存查询把任意类型注入参数面板。
func normalizeSavedQueryParameters(params []connection.SavedQueryParam) []connection.SavedQueryParam {
	if len(params) == 0 {
		return nil
	}
	normalized := make([]connection.SavedQueryParam, 0, len(params))
	seen := make(map[string]struct{}, len(params))
	for _, param := range params {
		name := strings.TrimSpace(param.Name)
		if name == "" {
			continue
		}
		if _, dup := seen[name]; dup {
			continue
		}
		typ := strings.TrimSpace(param.Type)
		switch typ {
		case sqlparam.TypeString, sqlparam.TypeNumber, sqlparam.TypeBoolean,
			sqlparam.TypeDatetime, sqlparam.TypeList, sqlparam.TypeNull:
		case "":
			typ = sqlparam.TypeString
		default:
			continue
		}
		seen[name] = struct{}{}
		normalized = append(normalized, connection.SavedQueryParam{
			Name:    name,
			Type:    typ,
			Label:   strings.TrimSpace(param.Label),
			Default: param.Default,
		})
	}
	if len(normalized) == 0 {
		return nil
	}
	return normalized
}
