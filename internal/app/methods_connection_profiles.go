package app

import (
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/logger"
)

// GetEditableConnectionProfile returns a sanitized view projected to the
// requested profile (or default profile when profileID is empty/"__default__")
// for editing in ConnectionModal without exposing stored secrets.
func (a *App) GetEditableConnectionProfile(connectionID string, profileID string) (connection.SavedConnectionView, error) {
	if a == nil {
		return connection.SavedConnectionView{}, fmt.Errorf("application is not initialized")
	}
	view, _, err := a.savedConnectionRepository().loadConnectionProfileSnapshot(connectionID, profileID)
	if err != nil {
		return connection.SavedConnectionView{}, err
	}
	return view, nil
}

// RevealSavedConnectionProfilePrimaryPassword returns the stored primary
// password for the specified profile (or default profile when empty/"__default__").
func (a *App) RevealSavedConnectionProfilePrimaryPassword(connectionID string, profileID string) (string, error) {
	if a == nil {
		return "", fmt.Errorf("application is not initialized")
	}
	targetProfile := normalizeConnectionProfileID(profileID)
	if targetProfile == "" {
		targetProfile = defaultConnectionProfileSentinel
	}
	view, bundle, err := a.savedConnectionRepository().loadConnectionProfileSnapshot(connectionID, targetProfile)
	if err != nil {
		return "", err
	}
	if !view.HasPrimaryPassword || strings.TrimSpace(bundle.Password) == "" {
		return "", fmt.Errorf("connection profile has no stored primary password: %s/%s", strings.TrimSpace(connectionID), strings.TrimSpace(profileID))
	}
	return bundle.Password, nil
}

// SaveConnectionProfile creates or updates a sub-profile on an existing saved
// connection and returns the connection view projected to its active profile.
func (a *App) SaveConnectionProfile(input connection.ConnectionProfileInput) (connection.SavedConnectionView, error) {
	if a == nil {
		return connection.SavedConnectionView{}, fmt.Errorf("application is not initialized")
	}
	view, oldActiveEffective, wasActiveEdited, err := a.savedConnectionRepository().SaveProfile(input)
	if err != nil {
		return connection.SavedConnectionView{}, err
	}
	if wasActiveEdited && oldActiveEffective != nil {
		a.releaseConnectionCachesForConfig(*oldActiveEffective)
	}
	a.markCloudBackupDirty()
	a.notifySavedConnectionsChanged()
	return view, nil
}

// DeleteConnectionProfile deletes a sub-profile and its isolated secret bundle.
// If the deleted profile was active, the connection automatically falls back to default.
func (a *App) DeleteConnectionProfile(connectionID string, profileID string) (connection.SavedConnectionView, error) {
	if a == nil {
		return connection.SavedConnectionView{}, fmt.Errorf("application is not initialized")
	}
	view, oldActiveEffective, wasActive, err := a.savedConnectionRepository().DeleteProfile(connectionID, profileID)
	if err != nil {
		return connection.SavedConnectionView{}, err
	}
	if wasActive && oldActiveEffective != nil {
		a.releaseConnectionCachesForConfig(*oldActiveEffective)
	}
	a.markCloudBackupDirty()
	a.notifySavedConnectionsChanged()
	return view, nil
}

// DuplicateConnectionProfile clones either the default connection or an
// existing profile into a new sub-profile with isolated secrets.
func (a *App) DuplicateConnectionProfile(connectionID string, sourceProfileID string) (connection.SavedConnectionView, error) {
	if a == nil {
		return connection.SavedConnectionView{}, fmt.Errorf("application is not initialized")
	}
	view, err := a.savedConnectionRepository().DuplicateProfile(
		connectionID,
		sourceProfileID,
		a.appText("connection.profile.default_name", nil),
		a.appText("connection.copy_suffix", nil),
	)
	if err != nil {
		return connection.SavedConnectionView{}, err
	}
	a.markCloudBackupDirty()
	a.notifySavedConnectionsChanged()
	return view, nil
}

// SwitchConnectionProfile activates the specified profile (or "" / "__default__"
// for the default connection config) and releases stale cached sessions.
func (a *App) SwitchConnectionProfile(
	connectionID string,
	profileID string,
	rollbackPendingTransactions bool,
) (connection.SwitchConnectionProfileResult, error) {
	if a == nil {
		return connection.SwitchConnectionProfileResult{}, fmt.Errorf("application is not initialized")
	}
	connID := strings.TrimSpace(connectionID)
	if connID == "" {
		return connection.SwitchConnectionProfileResult{}, fmt.Errorf("connection id is required")
	}

	pendingCount := a.countPendingSQLTransactionsForConnection(connID)
	if pendingCount > 0 && !rollbackPendingTransactions {
		return connection.SwitchConnectionProfileResult{
			Switched:                        false,
			RequiresTransactionConfirmation: true,
			PendingTransactionCount:         pendingCount,
		}, nil
	}

	rolledBack := 0
	if pendingCount > 0 {
		rolledBack = a.rollbackPendingSQLTransactionsForConnection(connID, "profile_switch", "切换连接配置时")
	}

	view, oldActiveEffective, changed, err := a.savedConnectionRepository().SwitchProfile(connID, profileID)
	if err != nil {
		return connection.SwitchConnectionProfileResult{}, err
	}
	if changed && oldActiveEffective != nil {
		a.releaseConnectionCachesForConfig(*oldActiveEffective)
	}
	if changed {
		a.markCloudBackupDirty()
		a.notifySavedConnectionsChanged()
	}

	return connection.SwitchConnectionProfileResult{
		Switched:               true,
		RolledBackTransactions: rolledBack,
		Connection:             view,
	}, nil
}

func (a *App) countPendingSQLTransactionsForConnection(connectionID string) int {
	targetID := strings.TrimSpace(connectionID)
	if a == nil || targetID == "" {
		return 0
	}
	a.sqlTransactionMu.Lock()
	defer a.sqlTransactionMu.Unlock()
	count := 0
	for _, tx := range a.sqlTransactions {
		if tx != nil && strings.TrimSpace(tx.config.ID) == targetID {
			count++
		}
	}
	return count
}

func (a *App) rollbackPendingSQLTransactionsForConnection(connectionID string, auditSource string, logPrefix string) int {
	targetID := strings.TrimSpace(connectionID)
	if a == nil || targetID == "" {
		return 0
	}
	return a.rollbackPendingSQLTransactionsMatching(func(tx *managedSQLTransaction) bool {
		return tx != nil && strings.TrimSpace(tx.config.ID) == targetID
	}, auditSource, logPrefix)
}

func (a *App) releaseConnectionCachesForConfig(config connection.ConnectionConfig) {
	if a == nil {
		return
	}
	dbType := strings.ToLower(strings.TrimSpace(config.Type))
	switch dbType {
	case "redis":
		if _, err := a.releaseRedisClientsForConfig(config); err != nil {
			logger.Warnf("切换或更新连接配置时释放 Redis 缓存失败：%s err=%v", formatConnSummary(config), err)
		}
		return
	case "xxljob":
		a.releaseXxlJobClientsForConfig(config)
		return
	}

	effectiveConfig, err := a.resolveEffectiveConnectionConfig(config)
	if err != nil {
		effectiveConfig = config
	}
	a.releaseCachedDatabaseConnectionsForConfig(effectiveConfig)
	a.clearConnectFailureCooldownsForConfig(effectiveConfig)
	if isPluginDataSourceType(effectiveConfig.Type) {
		a.evictPluginDataSourceCache(effectiveConfig.Type, 0)
	}
}
