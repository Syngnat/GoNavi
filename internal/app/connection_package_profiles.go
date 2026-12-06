package app

import "GoNavi-Wails/internal/connection"

func buildPackageProfileItems(
	view connection.SavedConnectionView,
	profileBundles map[string]connectionSecretBundle,
) []connectionPackageProfileItem {
	if len(view.Profiles) == 0 {
		return nil
	}
	items := make([]connectionPackageProfileItem, 0, len(view.Profiles))
	for _, profile := range view.Profiles {
		items = append(items, connectionPackageProfileItem{
			ID:              profile.ID,
			Name:            profile.Name,
			CreatedAt:       profile.CreatedAt,
			EnvironmentType: profile.EnvironmentType,
			Config:          stripConnectionSecretFields(profile.Config),
			Secrets:         profileBundles[profile.ID],
		})
	}
	return items
}

func loadConnectionProfileSecretBundles(
	repo *savedConnectionRepository,
	view connection.SavedConnectionView,
) (map[string]connectionSecretBundle, error) {
	if len(view.Profiles) == 0 {
		return nil, nil
	}
	bundles := make(map[string]connectionSecretBundle, len(view.Profiles))
	for _, profile := range view.Profiles {
		profBundle, err := repo.loadProfileSecretBundle(view.ID, profile)
		if err != nil {
			return nil, err
		}
		bundles[profile.ID] = profBundle
	}
	return bundles, nil
}

func clearExportedProfileSecrets(profiles []connectionPackageProfileItem) {
	for idx := range profiles {
		profiles[idx].Secrets = connectionSecretBundle{}
	}
}

func applyPackageSecretsToConfig(
	config connection.ConnectionConfig,
	secrets connectionSecretBundle,
) connection.ConnectionConfig {
	config.Password = secrets.Password
	config.SSH.Password = secrets.SSHPassword
	config.SSH.KeyPassphrase = secrets.SSHKeyPassphrase
	config.Proxy.Password = secrets.ProxyPassword
	config.HTTPTunnel.Password = secrets.HTTPTunnelPassword
	config.MySQLReplicaPassword = secrets.MySQLReplicaPassword
	config.MongoReplicaPassword = secrets.MongoReplicaPassword
	config.RedisSentinelPassword = secrets.RedisSentinelPassword
	config.URI = secrets.OpaqueURI
	config.DSN = secrets.OpaqueDSN
	config.JVM.JMX.Password = secrets.JVMJMXPassword
	config.JVM.Endpoint.APIKey = secrets.JVMEndpointAPIKey
	config.JVM.Agent.APIKey = secrets.JVMAgentAPIKey
	config.JVM.Diagnostic.APIKey = secrets.JVMDiagnosticAPIKey
	config.ConnectionParams = mergeConnectionParams(config.ConnectionParams, secrets.SensitiveParams)
	return config
}

func buildSavedConnectionProfilesFromPackage(
	connectionID string,
	items []connectionPackageProfileItem,
) []connection.ConnectionProfile {
	if len(items) == 0 {
		return nil
	}
	profiles := make([]connection.ConnectionProfile, 0, len(items))
	for _, prof := range items {
		profCfg := applyPackageSecretsToConfig(prof.Config, prof.Secrets)
		profCfg.ID = connectionID
		profCfg.SavePassword = false
		profiles = append(profiles, connection.ConnectionProfile{
			ID:              prof.ID,
			Name:            prof.Name,
			CreatedAt:       prof.CreatedAt,
			EnvironmentType: prof.EnvironmentType,
			Config:          profCfg,
		})
	}
	return profiles
}
