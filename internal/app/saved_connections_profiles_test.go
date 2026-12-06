package app

import (
	"testing"

	"GoNavi-Wails/internal/connection"
)

func setupProfileTestApp(t *testing.T) *App {
	t.Helper()
	store := newFakeAppSecretStore()
	app := NewAppWithSecretStore(store)
	app.configDir = t.TempDir()
	return app
}

func saveBaseProfileTestConnection(t *testing.T, app *App, id string) connection.SavedConnectionView {
	t.Helper()
	view, err := app.SaveConnection(connection.SavedConnectionInput{
		ID:              id,
		Name:            "Connection A",
		EnvironmentType: "development",
		Config: connection.ConnectionConfig{
			ID:       id,
			Type:     "mysql",
			Host:     "127.0.0.1",
			Port:     3306,
			User:     "root",
			Password: "default-password",
			Database: "app_db",
		},
	})
	if err != nil {
		t.Fatalf("SaveConnection failed: %v", err)
	}
	return view
}

func TestSavedConnectionProfilesLifecycleAndProjection(t *testing.T) {
	app := setupProfileTestApp(t)
	base := saveBaseProfileTestConnection(t, app, "conn-a")

	// Create A_user1 and A_user2 with independent credentials & configs.
	afterP1, err := app.SaveConnectionProfile(connection.ConnectionProfileInput{
		ConnectionID:    base.ID,
		Name:            "A_user1",
		EnvironmentType: "test",
		Config: connection.ConnectionConfig{
			Host:     "10.0.0.11",
			Port:     3307,
			User:     "user1",
			Password: "user1-secret",
			Database: "db_1",
			ReadOnly: true,
		},
	})
	if err != nil {
		t.Fatalf("SaveConnectionProfile A_user1 failed: %v", err)
	}
	if len(afterP1.Profiles) != 1 {
		t.Fatalf("expected 1 profile, got %d", len(afterP1.Profiles))
	}
	p1ID := afterP1.Profiles[0].ID

	afterP2, err := app.SaveConnectionProfile(connection.ConnectionProfileInput{
		ConnectionID:    base.ID,
		Name:            "A_user2",
		EnvironmentType: "production",
		Config: connection.ConnectionConfig{
			Host:     "10.0.0.22",
			Port:     3308,
			User:     "user2",
			Password: "user2-secret",
			Database: "db_2",
		},
	})
	if err != nil {
		t.Fatalf("SaveConnectionProfile A_user2 failed: %v", err)
	}
	if len(afterP2.Profiles) != 2 {
		t.Fatalf("expected 2 profiles, got %d", len(afterP2.Profiles))
	}
	p2ID := afterP2.Profiles[1].ID

	// Duplicate name on the same connection must fail.
	if _, dupErr := app.SaveConnectionProfile(connection.ConnectionProfileInput{
		ConnectionID: base.ID,
		Name:         "a_user1",
		Config: connection.ConnectionConfig{
			Host: "10.0.0.33",
			Port: 3306,
			User: "dup",
		},
	}); dupErr == nil {
		t.Fatal("expected duplicate profile name error, got nil")
	}

	// Default profile remains active initially.
	if afterP2.ActiveProfileID != "" || afterP2.Config.User != "root" {
		t.Fatalf("expected default profile active with user root, got active=%q user=%q", afterP2.ActiveProfileID, afterP2.Config.User)
	}

	// Switch to A_user1.
	switched, err := app.SwitchConnectionProfile(base.ID, p1ID, false)
	if err != nil {
		t.Fatalf("SwitchConnectionProfile A_user1 failed: %v", err)
	}
	if !switched.Switched || switched.Connection.ActiveProfileID != p1ID || switched.Connection.ActiveProfileName != "A_user1" {
		t.Fatalf("unexpected switch result: %+v", switched)
	}
	if switched.Connection.Config.User != "user1" || switched.Connection.Config.Host != "10.0.0.11" || !switched.Connection.Config.ReadOnly {
		t.Fatalf("projected active config mismatch: %+v", switched.Connection.Config)
	}

	// GetSavedConnections returns projected active profile; GetEditableSavedConnection returns unprojected default.
	listed, err := app.GetSavedConnections()
	if err != nil {
		t.Fatalf("GetSavedConnections failed: %v", err)
	}
	if len(listed) != 1 || listed[0].ActiveProfileID != p1ID || listed[0].Config.User != "user1" {
		t.Fatalf("expected projected view in GetSavedConnections, got %+v", listed)
	}
	editable, err := app.GetEditableSavedConnection(base.ID)
	if err != nil {
		t.Fatalf("GetEditableSavedConnection failed: %v", err)
	}
	if editable.Config.User != "root" || editable.ActiveProfileID != p1ID || editable.ActiveProfileName != "A_user1" {
		t.Fatalf("expected unprojected default config + active profile metadata, got %+v", editable)
	}

	// Reveal primary password distinguishes default vs profile secrets.
	defaultPwd, err := app.RevealSavedConnectionPrimaryPassword(base.ID)
	if err != nil || defaultPwd != "default-password" {
		t.Fatalf("RevealSavedConnectionPrimaryPassword = %q err=%v", defaultPwd, err)
	}
	p1Pwd, err := app.RevealSavedConnectionProfilePrimaryPassword(base.ID, p1ID)
	if err != nil || p1Pwd != "user1-secret" {
		t.Fatalf("RevealSavedConnectionProfilePrimaryPassword(p1) = %q err=%v", p1Pwd, err)
	}
	p2Pwd, err := app.RevealSavedConnectionProfilePrimaryPassword(base.ID, p2ID)
	if err != nil || p2Pwd != "user2-secret" {
		t.Fatalf("RevealSavedConnectionProfilePrimaryPassword(p2) = %q err=%v", p2Pwd, err)
	}

	// resolveConnectionSecrets resolves active profile secrets by default, and explicit ProfileID when requested.
	resolvedActive, err := app.resolveConnectionSecrets(connection.ConnectionConfig{ID: base.ID})
	if err != nil {
		t.Fatalf("resolveConnectionSecrets active failed: %v", err)
	}
	if resolvedActive.User != "user1" || resolvedActive.Password != "user1-secret" || resolvedActive.ProfileID != "" {
		t.Fatalf("unexpected resolved active config: %+v", resolvedActive)
	}
	resolvedP2, err := app.resolveConnectionSecrets(connection.ConnectionConfig{ID: base.ID, ProfileID: p2ID})
	if err != nil {
		t.Fatalf("resolveConnectionSecrets explicit profile failed: %v", err)
	}
	if resolvedP2.User != "user2" || resolvedP2.Password != "user2-secret" || resolvedP2.ProfileID != "" {
		t.Fatalf("unexpected resolved p2 config: %+v", resolvedP2)
	}
	resolvedDefault, err := app.resolveConnectionSecrets(connection.ConnectionConfig{ID: base.ID, ProfileID: defaultConnectionProfileSentinel})
	if err != nil {
		t.Fatalf("resolveConnectionSecrets default failed: %v", err)
	}
	if resolvedDefault.User != "root" || resolvedDefault.Password != "default-password" {
		t.Fatalf("unexpected resolved default config: %+v", resolvedDefault)
	}

	// SaveConnection on main connection must preserve existing profiles and active profile.
	updatedMain, err := app.SaveConnection(connection.SavedConnectionInput{
		ID:              base.ID,
		Name:            "Connection A Renamed",
		EnvironmentType: "development",
		Config: connection.ConnectionConfig{
			ID:       base.ID,
			Type:     "mysql",
			Host:     "127.0.0.1",
			Port:     3306,
			User:     "root2",
			Database: "app_db",
		},
	})
	if err != nil {
		t.Fatalf("SaveConnection preserve profiles failed: %v", err)
	}
	if len(updatedMain.Profiles) != 2 || updatedMain.ActiveProfileID != p1ID || updatedMain.Config.User != "user1" {
		t.Fatalf("expected SaveConnection to preserve profiles and active profile, got %+v", updatedMain)
	}

	// Duplicate profile clones config and secrets.
	dupView, err := app.DuplicateConnectionProfile(base.ID, p2ID)
	if err != nil {
		t.Fatalf("DuplicateConnectionProfile failed: %v", err)
	}
	if len(dupView.Profiles) != 3 {
		t.Fatalf("expected 3 profiles after duplicate, got %d", len(dupView.Profiles))
	}
	dupProfID := dupView.Profiles[2].ID
	dupPwd, err := app.RevealSavedConnectionProfilePrimaryPassword(base.ID, dupProfID)
	if err != nil || dupPwd != "user2-secret" {
		t.Fatalf("duplicated profile password = %q err=%v", dupPwd, err)
	}

	// Deleting active profile falls back to default.
	afterDel, err := app.DeleteConnectionProfile(base.ID, p1ID)
	if err != nil {
		t.Fatalf("DeleteConnectionProfile failed: %v", err)
	}
	if afterDel.ActiveProfileID != "" || afterDel.Config.User != "root2" || len(afterDel.Profiles) != 2 {
		t.Fatalf("expected fallback to default after deleting active profile, got %+v", afterDel)
	}
}

func TestSwitchConnectionProfilePendingTransactionsAndCacheRelease(t *testing.T) {
	app := setupProfileTestApp(t)
	base := saveBaseProfileTestConnection(t, app, "conn-tx")
	withP1, err := app.SaveConnectionProfile(connection.ConnectionProfileInput{
		ConnectionID: base.ID,
		Name:         "A_user1",
		Config: connection.ConnectionConfig{
			Host:     "10.0.0.11",
			Port:     3306,
			User:     "user1",
			Password: "user1-secret",
		},
	})
	if err != nil {
		t.Fatalf("SaveConnectionProfile failed: %v", err)
	}
	p1ID := withP1.Profiles[0].ID

	// Seed a cached DB instance for the active default config and a pending managed transaction.
	defaultEffective, err := app.resolveConnectionSecrets(connection.ConnectionConfig{ID: base.ID})
	if err != nil {
		t.Fatalf("resolveConnectionSecrets failed: %v", err)
	}
	cachedDB := &shutdownBlockingCloseDB{}
	app.dbCache[getCacheKey(defaultEffective)] = cachedDatabase{
		inst:   cachedDB,
		config: defaultEffective,
	}

	finisher := &fakeManagedTransactionFinisher{}
	app.sqlTransactions["tx-switch-1"] = &managedSQLTransaction{
		id:         "tx-switch-1",
		execer:     finisher,
		transactor: finisher,
		config:     defaultEffective,
		dbType:     "mysql",
	}

	// First switch without rollback confirmation must ask for confirmation and leave cache/tx untouched.
	res1, err := app.SwitchConnectionProfile(base.ID, p1ID, false)
	if err != nil {
		t.Fatalf("SwitchConnectionProfile confirm check failed: %v", err)
	}
	if res1.Switched || !res1.RequiresTransactionConfirmation || res1.PendingTransactionCount != 1 {
		t.Fatalf("expected transaction confirmation prompt, got %+v", res1)
	}
	if cachedDB.isClosed() || finisher.rollbackCalls != 0 {
		t.Fatal("expected cache and transaction to remain untouched before confirmation")
	}

	// Switch with rollbackPendingTransactions=true rolls back tx, closes old cache, and switches active profile.
	res2, err := app.SwitchConnectionProfile(base.ID, p1ID, true)
	if err != nil {
		t.Fatalf("SwitchConnectionProfile with rollback failed: %v", err)
	}
	if !res2.Switched || res2.RolledBackTransactions != 1 || res2.Connection.ActiveProfileID != p1ID {
		t.Fatalf("unexpected confirmed switch result: %+v", res2)
	}
	if finisher.rollbackCalls != 1 || finisher.closeCalls != 1 {
		t.Fatalf("expected pending tx rollback & close, got rollback=%d close=%d", finisher.rollbackCalls, finisher.closeCalls)
	}
	if !cachedDB.isClosed() {
		t.Fatal("expected old cached DB connection to be closed on profile switch")
	}

	// Switch back to default via empty string.
	resDefault, err := app.SwitchConnectionProfile(base.ID, "", false)
	if err != nil {
		t.Fatalf("SwitchConnectionProfile back to default failed: %v", err)
	}
	if !resDefault.Switched || resDefault.Connection.ActiveProfileID != "" || resDefault.Connection.Config.User != "root" {
		t.Fatalf("expected default profile active, got %+v", resDefault)
	}
}

func TestSavedConnectionProfilesDuplicateDeleteAndPackageRoundTrip(t *testing.T) {
	app := setupProfileTestApp(t)
	base := saveBaseProfileTestConnection(t, app, "conn-pkg")
	withP1, err := app.SaveConnectionProfile(connection.ConnectionProfileInput{
		ConnectionID: base.ID,
		Name:         "A_user1",
		Config: connection.ConnectionConfig{
			Host:     "10.0.0.50",
			Port:     3306,
			User:     "user1",
			Password: "p1-password",
			Database: "db1",
		},
	})
	if err != nil {
		t.Fatalf("SaveConnectionProfile failed: %v", err)
	}
	p1ID := withP1.Profiles[0].ID
	if _, err := app.SwitchConnectionProfile(base.ID, p1ID, false); err != nil {
		t.Fatalf("SwitchConnectionProfile failed: %v", err)
	}

	// Duplicate connection preserves profiles and their isolated secrets.
	dupConn, err := app.DuplicateConnection(base.ID)
	if err != nil {
		t.Fatalf("DuplicateConnection failed: %v", err)
	}
	if len(dupConn.Profiles) != 1 || dupConn.ActiveProfileID != p1ID || dupConn.Config.User != "user1" {
		t.Fatalf("duplicated connection missing profiles/active state: %+v", dupConn)
	}
	dupP1Pwd, err := app.RevealSavedConnectionProfilePrimaryPassword(dupConn.ID, p1ID)
	if err != nil || dupP1Pwd != "p1-password" {
		t.Fatalf("duplicated connection profile password = %q err=%v", dupP1Pwd, err)
	}

	// Export package with secrets and import into a fresh app.
	exportedBytes, err := app.buildExportedConnectionPackage(ConnectionExportOptions{
		IncludeSecrets: true,
		FilePassword:   "export-pass-123",
		ConnectionIDs:  []string{base.ID},
	})
	if err != nil {
		t.Fatalf("buildExportedConnectionPackage failed: %v", err)
	}

	targetApp := setupProfileTestApp(t)
	imported, err := targetApp.ImportConnectionsPayload(string(exportedBytes), "export-pass-123")
	if err != nil {
		t.Fatalf("ImportConnectionsPayload failed: %v", err)
	}
	if len(imported.Connections) != 1 || imported.Connections[0].ActiveProfileID != p1ID || len(imported.Connections[0].Profiles) != 1 {
		t.Fatalf("imported connection missing profiles/active state: %+v", imported.Connections)
	}
	importedDefaultPwd, err := targetApp.RevealSavedConnectionPrimaryPassword(base.ID)
	if err != nil || importedDefaultPwd != "default-password" {
		t.Fatalf("imported default password = %q err=%v", importedDefaultPwd, err)
	}
	importedP1Pwd, err := targetApp.RevealSavedConnectionProfilePrimaryPassword(base.ID, p1ID)
	if err != nil || importedP1Pwd != "p1-password" {
		t.Fatalf("imported profile password = %q err=%v", importedP1Pwd, err)
	}

	// Deleting connection removes both default and profile secret bundles.
	if err := app.DeleteConnection(dupConn.ID); err != nil {
		t.Fatalf("DeleteConnection failed: %v", err)
	}
	if _, _, err := app.savedConnectionRepository().loadConnectionProfileSnapshot(dupConn.ID, p1ID); err == nil {
		t.Fatal("expected deleted connection profile snapshot lookup to fail")
	}
}
