package app

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/webidentity"
)

func (a *App) savedConnectionRepository() *savedConnectionRepository {
	return newSavedConnectionRepository(a.configDir, a.secretStore)
}

func (a *App) GetSavedConnections() ([]connection.SavedConnectionView, error) {
	return a.GetSavedConnectionsContext(a.ctx)
}

// GetSavedConnectionsContext applies the authenticated Web actor's connection
// ACL before returning saved connection metadata.
func (a *App) GetSavedConnectionsContext(ctx context.Context) ([]connection.SavedConnectionView, error) {
	repository := a.savedConnectionRepository()
	if err := repository.MigrateLegacyCreatedAt(); err != nil {
		return nil, err
	}
	items, err := repository.List()
	if err != nil {
		return nil, err
	}
	items = projectActiveSavedConnectionViews(items)
	if a == nil || !a.webRuntime {
		return items, nil
	}
	actor, ok := webidentity.ActorFromContext(ctx)
	if !ok {
		// public Wails/内部调用没有请求身份；Web RPC 始终走带 context 的
		// handler，不会落到这里。
		return items, nil
	}
	if actor.Role == webidentity.RoleAdmin || len(actor.AllowedConnectionIDs) == 0 {
		return items, nil
	}
	filtered := make([]connection.SavedConnectionView, 0, len(items))
	for _, item := range items {
		if slices.Contains(actor.AllowedConnectionIDs, strings.TrimSpace(item.ID)) {
			filtered = append(filtered, item)
		}
	}
	return filtered, nil
}

func (a *App) GetEditableSavedConnection(id string) (connection.SavedConnectionView, error) {
	view, err := a.savedConnectionRepository().Find(id)
	if err != nil {
		return connection.SavedConnectionView{}, err
	}
	// Editing the main connection targets the default profile configuration,
	// while keeping activeProfileId/activeProfileName/profiles metadata intact.
	sanitized := sanitizeSavedConnectionView(view)
	sanitized.ActiveProfileID = normalizeConnectionProfileID(view.ActiveProfileID)
	if idx := findConnectionProfileIndex(sanitized.Profiles, sanitized.ActiveProfileID); idx >= 0 {
		sanitized.ActiveProfileName = sanitized.Profiles[idx].Name
	} else {
		sanitized.ActiveProfileID = ""
		sanitized.ActiveProfileName = ""
	}
	return sanitized, nil
}

func (a *App) RevealSavedConnectionPrimaryPassword(id string) (string, error) {
	view, bundle, err := a.savedConnectionRepository().loadConnectionProfileSnapshot(id, defaultConnectionProfileSentinel)
	if err != nil {
		return "", err
	}
	if !view.HasPrimaryPassword || strings.TrimSpace(bundle.Password) == "" {
		return "", fmt.Errorf("saved connection has no stored primary password: %s", strings.TrimSpace(id))
	}
	return bundle.Password, nil
}

func (a *App) SaveConnection(input connection.SavedConnectionInput) (connection.SavedConnectionView, error) {
	view, err := a.savedConnectionRepository().Save(input)
	if err != nil {
		return connection.SavedConnectionView{}, err
	}
	a.markCloudBackupDirty()
	a.notifySavedConnectionsChanged()
	return projectActiveSavedConnectionView(view), nil
}

func (a *App) UpdateConnectionVisibility(input connection.ConnectionVisibilityInput) (connection.SavedConnectionView, error) {
	view, err := a.savedConnectionRepository().UpdateVisibility(input)
	if err != nil {
		return connection.SavedConnectionView{}, err
	}
	a.markCloudBackupDirty()
	a.notifySavedConnectionsChanged()
	return projectActiveSavedConnectionView(view), nil
}

func (a *App) DeleteConnection(id string) error {
	err := a.savedConnectionRepository().Delete(id)
	if err == nil {
		a.markCloudBackupDirty()
		a.notifySavedConnectionsChanged()
	}
	return err
}

// DeleteConnections deletes saved connections and their credentials as one
// recoverable operation. It is used when a group tree is deleted from the UI.
func (a *App) DeleteConnections(ids []string) error {
	err := a.savedConnectionRepository().DeleteMany(ids)
	if err == nil && len(ids) > 0 {
		a.markCloudBackupDirty()
		a.notifySavedConnectionsChanged()
	}
	return err
}

func (a *App) DuplicateConnection(id string) (connection.SavedConnectionView, error) {
	view, err := a.savedConnectionRepository().Duplicate(
		id,
		a.appText("connection.unnamed", nil),
		a.appText("connection.copy_suffix", nil),
	)
	if err != nil {
		return connection.SavedConnectionView{}, err
	}
	a.markCloudBackupDirty()
	a.notifySavedConnectionsChanged()
	return projectActiveSavedConnectionView(view), nil
}

func (a *App) ImportLegacyConnections(items []connection.LegacySavedConnection) ([]connection.SavedConnectionView, error) {
	views, err := a.importSavedConnectionsAtomically(legacySavedConnectionInputs(items))
	if err != nil {
		return nil, err
	}
	a.markCloudBackupDirty()
	a.notifySavedConnectionsChanged()
	return projectActiveSavedConnectionViews(views), nil
}

// legacySavedConnectionInputs converts legacy JSON entries into import inputs.
// A legacy entry is authoritative for its secrets, so every secret it omits is
// cleared explicitly instead of being inherited from a saved connection.
func legacySavedConnectionInputs(items []connection.LegacySavedConnection) []connection.SavedConnectionInput {
	inputs := make([]connection.SavedConnectionInput, 0, len(items))
	for _, item := range items {
		input := connection.SavedConnectionInput(item)
		input.ClearPrimaryPassword = strings.TrimSpace(item.Config.Password) == ""
		input.ClearSSHPassword = strings.TrimSpace(item.Config.SSH.Password) == ""
		input.ClearSSHKeyPassphrase = strings.TrimSpace(item.Config.SSH.KeyPassphrase) == ""
		input.ClearProxyPassword = strings.TrimSpace(item.Config.Proxy.Password) == ""
		input.ClearHTTPTunnelPassword = strings.TrimSpace(item.Config.HTTPTunnel.Password) == ""
		input.ClearMySQLReplicaPassword = strings.TrimSpace(item.Config.MySQLReplicaPassword) == ""
		input.ClearMongoReplicaPassword = strings.TrimSpace(item.Config.MongoReplicaPassword) == ""
		input.ClearRedisSentinelPassword = strings.TrimSpace(item.Config.RedisSentinelPassword) == ""
		input.ClearOpaqueURI = strings.TrimSpace(item.Config.URI) == ""
		input.ClearOpaqueDSN = strings.TrimSpace(item.Config.DSN) == ""
		input.ClearJVMJMXPassword = strings.TrimSpace(item.Config.JVM.JMX.Password) == ""
		input.ClearJVMEndpointAPIKey = strings.TrimSpace(item.Config.JVM.Endpoint.APIKey) == ""
		input.ClearJVMAgentAPIKey = strings.TrimSpace(item.Config.JVM.Agent.APIKey) == ""
		input.ClearJVMDiagnosticAPIKey = strings.TrimSpace(item.Config.JVM.Diagnostic.APIKey) == ""
		_, sensitiveParams := partitionConnectionParams(item.Config.ConnectionParams)
		input.ClearSensitiveParams = strings.TrimSpace(sensitiveParams) == ""
		inputs = append(inputs, input)
	}
	return inputs
}

func (a *App) SaveGlobalProxy(input connection.SaveGlobalProxyInput) (connection.GlobalProxyView, error) {
	view, err := a.saveGlobalProxy(input)
	if err == nil {
		a.invalidateDownloadSourceLatencyCache()
		a.markCloudBackupDirty()
	}
	return view, err
}

func (a *App) ImportLegacyGlobalProxy(input connection.LegacyGlobalProxyInput) (connection.GlobalProxyView, error) {
	view, err := a.saveGlobalProxy(connection.SaveGlobalProxyInput(input))
	if err == nil {
		a.invalidateDownloadSourceLatencyCache()
	}
	return view, err
}
