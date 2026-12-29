package app

import (
	"context"
	"fmt"
	"os"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"

	"github.com/google/uuid"
)

const (
	defaultConnectionProfileSentinel   = "__default__"
	maxConnectionProfilesPerConnection = 64
	maxConnectionProfileNameBytes      = 64
)

func connectionProfileSecretKey(connectionID, profileID string) string {
	return strings.TrimSpace(connectionID) + "::profile::" + strings.TrimSpace(profileID)
}

func normalizeConnectionProfileID(profileID string) string {
	trimmed := strings.TrimSpace(profileID)
	if trimmed == "" || trimmed == defaultConnectionProfileSentinel {
		return ""
	}
	return trimmed
}

func connectionProfileHasSecrets(profile connection.ConnectionProfile) bool {
	return profile.HasPrimaryPassword || profile.HasSSHPassword || profile.HasSSHKeyPassphrase ||
		profile.HasProxyPassword || profile.HasHTTPTunnelPassword || profile.HasMySQLReplicaPassword ||
		profile.HasMongoReplicaPassword || profile.HasRedisSentinelPassword || profile.HasOpaqueURI ||
		profile.HasOpaqueDSN || profile.HasJVMJMXPassword || profile.HasJVMEndpointAPIKey ||
		profile.HasJVMAgentAPIKey || profile.HasJVMDiagnosticAPIKey || profile.HasSensitiveParams
}

func applyProfileBundleFlags(profile *connection.ConnectionProfile, bundle connectionSecretBundle) {
	if profile == nil {
		return
	}
	profile.HasPrimaryPassword = strings.TrimSpace(bundle.Password) != ""
	profile.HasSSHPassword = strings.TrimSpace(bundle.SSHPassword) != ""
	profile.HasSSHKeyPassphrase = strings.TrimSpace(bundle.SSHKeyPassphrase) != ""
	profile.HasProxyPassword = strings.TrimSpace(bundle.ProxyPassword) != ""
	profile.HasHTTPTunnelPassword = strings.TrimSpace(bundle.HTTPTunnelPassword) != ""
	profile.HasMySQLReplicaPassword = strings.TrimSpace(bundle.MySQLReplicaPassword) != ""
	profile.HasMongoReplicaPassword = strings.TrimSpace(bundle.MongoReplicaPassword) != ""
	profile.HasRedisSentinelPassword = strings.TrimSpace(bundle.RedisSentinelPassword) != ""
	profile.HasOpaqueURI = strings.TrimSpace(bundle.OpaqueURI) != ""
	profile.HasOpaqueDSN = strings.TrimSpace(bundle.OpaqueDSN) != ""
	profile.HasJVMJMXPassword = strings.TrimSpace(bundle.JVMJMXPassword) != ""
	profile.HasJVMEndpointAPIKey = strings.TrimSpace(bundle.JVMEndpointAPIKey) != ""
	profile.HasJVMAgentAPIKey = strings.TrimSpace(bundle.JVMAgentAPIKey) != ""
	profile.HasJVMDiagnosticAPIKey = strings.TrimSpace(bundle.JVMDiagnosticAPIKey) != ""
	profile.HasSensitiveParams = strings.TrimSpace(bundle.SensitiveParams) != ""
}

func copyProfileFlagsToView(view *connection.SavedConnectionView, profile connection.ConnectionProfile) {
	if view == nil {
		return
	}
	view.HasPrimaryPassword = profile.HasPrimaryPassword
	view.HasSSHPassword = profile.HasSSHPassword
	view.HasSSHKeyPassphrase = profile.HasSSHKeyPassphrase
	view.HasProxyPassword = profile.HasProxyPassword
	view.HasHTTPTunnelPassword = profile.HasHTTPTunnelPassword
	view.HasMySQLReplicaPassword = profile.HasMySQLReplicaPassword
	view.HasMongoReplicaPassword = profile.HasMongoReplicaPassword
	view.HasRedisSentinelPassword = profile.HasRedisSentinelPassword
	view.HasOpaqueURI = profile.HasOpaqueURI
	view.HasOpaqueDSN = profile.HasOpaqueDSN
	view.HasJVMJMXPassword = profile.HasJVMJMXPassword
	view.HasJVMEndpointAPIKey = profile.HasJVMEndpointAPIKey
	view.HasJVMAgentAPIKey = profile.HasJVMAgentAPIKey
	view.HasJVMDiagnosticAPIKey = profile.HasJVMDiagnosticAPIKey
	view.HasSensitiveParams = profile.HasSensitiveParams
}

func sanitizeConnectionProfile(profile connection.ConnectionProfile, connectionID string) connection.ConnectionProfile {
	profile.ID = strings.TrimSpace(profile.ID)
	profile.Name = strings.TrimSpace(profile.Name)
	profile.EnvironmentType = normalizeConnectionEnvironmentType(profile.EnvironmentType)
	profile.Config = stripConnectionSecretFields(profile.Config)
	if id := strings.TrimSpace(connectionID); id != "" {
		profile.Config.ID = id
	}
	profile.Config.SavePassword = false
	profile.Config.ProfileID = ""
	return profile
}

func cloneConnectionProfiles(profiles []connection.ConnectionProfile, connectionID string) []connection.ConnectionProfile {
	if len(profiles) == 0 {
		return nil
	}
	cloned := make([]connection.ConnectionProfile, 0, len(profiles))
	for _, profile := range profiles {
		sanitized := sanitizeConnectionProfile(profile, connectionID)
		if len(profile.Config.Hosts) > 0 {
			sanitized.Config.Hosts = cloneStringSlice(profile.Config.Hosts)
		}
		cloned = append(cloned, sanitized)
	}
	return cloned
}

func findConnectionProfileIndex(profiles []connection.ConnectionProfile, profileID string) int {
	target := normalizeConnectionProfileID(profileID)
	if target == "" {
		return -1
	}
	for index, profile := range profiles {
		if strings.TrimSpace(profile.ID) == target {
			return index
		}
	}
	return -1
}

// projectSavedConnectionViewForProfile returns a view whose top-level Config and
// Has* flags reflect either the selected profile or the default connection.
func projectSavedConnectionViewForProfile(raw connection.SavedConnectionView, targetProfileID string) connection.SavedConnectionView {
	projected := sanitizeSavedConnectionView(raw)
	projected.Profiles = cloneConnectionProfiles(raw.Profiles, raw.ID)

	idx := findConnectionProfileIndex(projected.Profiles, targetProfileID)
	if idx < 0 {
		projected.ActiveProfileID = ""
		projected.ActiveProfileName = ""
		return projected
	}

	active := projected.Profiles[idx]
	projected.Config = active.Config
	projected.Config.ID = projected.ID
	projected.Config.ProfileID = ""
	projected.EnvironmentType = normalizeConnectionEnvironmentType(active.EnvironmentType)
	copyProfileFlagsToView(&projected, active)
	projected.ActiveProfileID = active.ID
	projected.ActiveProfileName = active.Name
	return projected
}

func projectActiveSavedConnectionView(raw connection.SavedConnectionView) connection.SavedConnectionView {
	return projectSavedConnectionViewForProfile(raw, raw.ActiveProfileID)
}

func projectActiveSavedConnectionViews(items []connection.SavedConnectionView) []connection.SavedConnectionView {
	if len(items) == 0 {
		return items
	}
	result := make([]connection.SavedConnectionView, 0, len(items))
	for _, item := range items {
		result = append(result, projectActiveSavedConnectionView(item))
	}
	return result
}

func profileInputClearFlags(input connection.ConnectionProfileInput) connection.SavedConnectionInput {
	return connection.SavedConnectionInput{
		ClearPrimaryPassword:       input.ClearPrimaryPassword,
		ClearSSHPassword:           input.ClearSSHPassword,
		ClearSSHKeyPassphrase:      input.ClearSSHKeyPassphrase,
		ClearProxyPassword:         input.ClearProxyPassword,
		ClearHTTPTunnelPassword:    input.ClearHTTPTunnelPassword,
		ClearMySQLReplicaPassword:  input.ClearMySQLReplicaPassword,
		ClearMongoReplicaPassword:  input.ClearMongoReplicaPassword,
		ClearRedisSentinelPassword: input.ClearRedisSentinelPassword,
		ClearOpaqueURI:             input.ClearOpaqueURI,
		ClearOpaqueDSN:             input.ClearOpaqueDSN,
		ClearJVMJMXPassword:        input.ClearJVMJMXPassword,
		ClearJVMEndpointAPIKey:     input.ClearJVMEndpointAPIKey,
		ClearJVMAgentAPIKey:        input.ClearJVMAgentAPIKey,
		ClearJVMDiagnosticAPIKey:   input.ClearJVMDiagnosticAPIKey,
		ClearSensitiveParams:       input.ClearSensitiveParams,
	}
}

func (r *savedConnectionRepository) loadProfileSecretBundle(connectionID string, profile connection.ConnectionProfile) (connectionSecretBundle, error) {
	inline := extractConnectionSecretBundle(profile.Config)
	if inline.hasAny() {
		return inline, nil
	}
	if !connectionProfileHasSecrets(profile) {
		return connectionSecretBundle{}, nil
	}
	bundle, ok, err := r.dailySecrets().GetConnection(connectionProfileSecretKey(connectionID, profile.ID))
	if err != nil {
		return connectionSecretBundle{}, err
	}
	if ok {
		return fromDailyConnectionBundle(bundle), nil
	}
	return connectionSecretBundle{}, os.ErrNotExist
}

func (r *savedConnectionRepository) loadActiveProfileSnapshotUnlocked(item connection.SavedConnectionView) (connection.SavedConnectionView, connectionSecretBundle, error) {
	idx := findConnectionProfileIndex(item.Profiles, item.ActiveProfileID)
	if idx < 0 {
		bundle, err := r.loadSecretBundle(item)
		return projectSavedConnectionViewForProfile(item, ""), bundle, err
	}
	profile := item.Profiles[idx]
	bundle, err := r.loadProfileSecretBundle(item.ID, profile)
	if err != nil {
		return connection.SavedConnectionView{}, connectionSecretBundle{}, err
	}
	return projectSavedConnectionViewForProfile(item, profile.ID), bundle, nil
}

func (r *savedConnectionRepository) loadConnectionProfileSnapshot(connectionID, profileID string) (connection.SavedConnectionView, connectionSecretBundle, error) {
	return r.loadConnectionProfileSnapshotContext(context.Background(), connectionID, profileID)
}

func (r *savedConnectionRepository) loadConnectionProfileSnapshotContext(ctx context.Context, connectionID, profileID string) (connection.SavedConnectionView, connectionSecretBundle, error) {
	if ctx != nil && ctx.Err() != nil {
		return connection.SavedConnectionView{}, connectionSecretBundle{}, ctx.Err()
	}
	targetConnID := strings.TrimSpace(connectionID)
	normalizedProfileID := normalizeConnectionProfileID(profileID)
	if cachedView, cachedBundle, hit := r.loadCachedSnapshotIfUnchanged(targetConnID, normalizedProfileID, true); hit {
		return cachedView, cachedBundle, nil
	}

	var (
		view   connection.SavedConnectionView
		bundle connectionSecretBundle
	)
	err := r.withReadLockContext(ctx, func() error {
		connections, loadErr := r.load()
		if loadErr != nil {
			return loadErr
		}
		for _, item := range connections {
			if item.ID != targetConnID {
				continue
			}
			if normalizedProfileID == "" {
				var err error
				bundle, err = r.loadSecretBundle(item)
				if err != nil {
					return err
				}
				view = projectSavedConnectionViewForProfile(item, "")
				if connectionsStat, secretsStat, ok := r.captureSnapshotStatFingerprints(); ok {
					r.storeSnapshotCacheWithStats(targetConnID, normalizedProfileID, true, view, bundle, connectionsStat, secretsStat)
				}
				return nil
			}
			idx := findConnectionProfileIndex(item.Profiles, normalizedProfileID)
			if idx < 0 {
				return fmt.Errorf("connection profile not found: %s", normalizedProfileID)
			}
			var err error
			bundle, err = r.loadProfileSecretBundle(item.ID, item.Profiles[idx])
			if err != nil {
				return err
			}
			view = projectSavedConnectionViewForProfile(item, normalizedProfileID)
			if connectionsStat, secretsStat, ok := r.captureSnapshotStatFingerprints(); ok {
				r.storeSnapshotCacheWithStats(targetConnID, normalizedProfileID, true, view, bundle, connectionsStat, secretsStat)
			}
			return nil
		}
		return fmt.Errorf("saved connection not found: %s", connectionID)
	})
	if err != nil {
		return connection.SavedConnectionView{}, connectionSecretBundle{}, err
	}
	return view, bundle, nil
}

func (r *savedConnectionRepository) activeEffectiveConfigUnlocked(item connection.SavedConnectionView) (connection.ConnectionConfig, error) {
	projected, bundle, err := r.loadActiveProfileSnapshotUnlocked(item)
	if err != nil {
		return projected.Config, err
	}
	resolved := mergeConnectionSecretBundleIntoConfig(projected.Config, bundle)
	resolved.ID = item.ID
	resolved.ProfileID = ""
	return resolved, nil
}

func (r *savedConnectionRepository) SaveProfile(input connection.ConnectionProfileInput) (connection.SavedConnectionView, *connection.ConnectionConfig, bool, error) {
	connID := strings.TrimSpace(input.ConnectionID)
	if connID == "" {
		return connection.SavedConnectionView{}, nil, false, fmt.Errorf("connection id is required")
	}
	profileName := strings.TrimSpace(input.Name)
	if profileName == "" {
		return connection.SavedConnectionView{}, nil, false, fmt.Errorf("profile name is required")
	}
	if len(profileName) > maxConnectionProfileNameBytes {
		return connection.SavedConnectionView{}, nil, false, fmt.Errorf("profile name exceeds %d UTF-8 bytes", maxConnectionProfileNameBytes)
	}

	var saved connection.SavedConnectionView
	var oldActiveEffective *connection.ConnectionConfig
	var wasActiveEdited bool
	err := r.withWriteTransaction(func() error {
		connections, loadErr := r.load()
		if loadErr != nil {
			return loadErr
		}
		connIdx := -1
		for i := range connections {
			if connections[i].ID == connID {
				connIdx = i
				break
			}
		}
		if connIdx < 0 {
			return fmt.Errorf("saved connection not found: %s", connID)
		}
		existingConn := connections[connIdx]

		profileID := normalizeConnectionProfileID(input.ID)
		existingProfileIdx := -1
		if profileID != "" {
			existingProfileIdx = findConnectionProfileIndex(existingConn.Profiles, profileID)
		} else {
			profileID = "prof-" + uuid.New().String()[:8]
		}
		if existingProfileIdx < 0 && len(existingConn.Profiles) >= maxConnectionProfilesPerConnection {
			return fmt.Errorf("too many profiles on connection: maximum is %d", maxConnectionProfilesPerConnection)
		}
		for i, candidate := range existingConn.Profiles {
			if i == existingProfileIdx {
				continue
			}
			if strings.EqualFold(strings.TrimSpace(candidate.Name), profileName) {
				return fmt.Errorf("profile name already exists: %s", profileName)
			}
		}

		if existingProfileIdx >= 0 && strings.TrimSpace(existingConn.ActiveProfileID) == profileID {
			wasActiveEdited = true
			if eff, effErr := r.activeEffectiveConfigUnlocked(existingConn); effErr == nil {
				oldActiveEffective = &eff
			}
		}

		meta := input.Config
		meta.ID = existingConn.ID
		meta.ProfileID = ""
		meta.SavePassword = false
		if strings.TrimSpace(existingConn.Config.Type) != "" {
			meta.Type = existingConn.Config.Type
		}
		if strings.EqualFold(strings.TrimSpace(meta.Type), "custom") && strings.TrimSpace(meta.Driver) == "" {
			meta.Driver = existingConn.Config.Driver
		}

		bundle := extractConnectionSecretBundle(meta)
		meta = stripConnectionSecretFields(meta)

		mergedBundle := bundle
		if existingProfileIdx >= 0 {
			prevProfile := existingConn.Profiles[existingProfileIdx]
			prevBundle, bundleErr := r.loadProfileSecretBundle(existingConn.ID, prevProfile)
			if bundleErr != nil {
				return bundleErr
			}
			mergedBundle = mergeConnectionSecretBundles(prevBundle, bundle)
		} else if cloneSource := strings.TrimSpace(input.CloneSecretsFromProfileID); cloneSource != "" {
			var sourceBundle connectionSecretBundle
			var bundleErr error
			if cloneSource == defaultConnectionProfileSentinel {
				sourceBundle, bundleErr = r.loadSecretBundle(existingConn)
			} else if srcIdx := findConnectionProfileIndex(existingConn.Profiles, cloneSource); srcIdx >= 0 {
				sourceBundle, bundleErr = r.loadProfileSecretBundle(existingConn.ID, existingConn.Profiles[srcIdx])
			}
			if bundleErr != nil {
				return bundleErr
			}
			mergedBundle = mergeConnectionSecretBundles(sourceBundle, bundle)
		}
		mergedBundle = applyConnectionSecretClears(mergedBundle, profileInputClearFlags(input))

		secretKey := connectionProfileSecretKey(existingConn.ID, profileID)
		if mergedBundle.hasAny() {
			if storeErr := r.saveSecretBundle(secretKey, mergedBundle); storeErr != nil {
				return storeErr
			}
		} else {
			if delErr := r.deleteSecretBundle(secretKey); delErr != nil {
				return delErr
			}
		}

		createdAt := input.CreatedAt
		if createdAt <= 0 && existingProfileIdx >= 0 {
			createdAt = existingConn.Profiles[existingProfileIdx].CreatedAt
		}
		if createdAt <= 0 {
			createdAt = time.Now().UnixMilli()
		}
		envType := strings.TrimSpace(input.EnvironmentType)
		if envType == "" {
			envType = existingConn.EnvironmentType
		}

		nextProfile := connection.ConnectionProfile{
			ID:              profileID,
			Name:            profileName,
			CreatedAt:       createdAt,
			EnvironmentType: normalizeConnectionEnvironmentType(envType),
			Config:          meta,
		}
		applyProfileBundleFlags(&nextProfile, mergedBundle)

		nextProfiles := append([]connection.ConnectionProfile(nil), existingConn.Profiles...)
		if existingProfileIdx >= 0 {
			nextProfiles[existingProfileIdx] = nextProfile
		} else {
			nextProfiles = append(nextProfiles, nextProfile)
		}
		existingConn.Profiles = nextProfiles
		existingConn.Revision++
		connections[connIdx] = existingConn

		if err := r.saveAll(connections); err != nil {
			return err
		}
		saved = projectActiveSavedConnectionView(existingConn)
		return nil
	})
	if err != nil {
		return connection.SavedConnectionView{}, nil, false, err
	}
	return saved, oldActiveEffective, wasActiveEdited, nil
}

func (r *savedConnectionRepository) DeleteProfile(connectionID, profileID string) (connection.SavedConnectionView, *connection.ConnectionConfig, bool, error) {
	connID := strings.TrimSpace(connectionID)
	targetProfileID := normalizeConnectionProfileID(profileID)
	if connID == "" || targetProfileID == "" {
		return connection.SavedConnectionView{}, nil, false, fmt.Errorf("connection id and profile id are required")
	}

	var saved connection.SavedConnectionView
	var oldActiveEffective *connection.ConnectionConfig
	var wasActive bool
	err := r.withWriteTransaction(func() error {
		connections, loadErr := r.load()
		if loadErr != nil {
			return loadErr
		}
		connIdx := -1
		for i := range connections {
			if connections[i].ID == connID {
				connIdx = i
				break
			}
		}
		if connIdx < 0 {
			return fmt.Errorf("saved connection not found: %s", connID)
		}
		existingConn := connections[connIdx]
		profileIdx := findConnectionProfileIndex(existingConn.Profiles, targetProfileID)
		if profileIdx < 0 {
			return fmt.Errorf("connection profile not found: %s", targetProfileID)
		}

		if strings.TrimSpace(existingConn.ActiveProfileID) == targetProfileID {
			wasActive = true
			if eff, effErr := r.activeEffectiveConfigUnlocked(existingConn); effErr == nil {
				oldActiveEffective = &eff
			}
			existingConn.ActiveProfileID = ""
		}

		if delErr := r.deleteSecretBundle(connectionProfileSecretKey(connID, targetProfileID)); delErr != nil {
			return delErr
		}

		nextProfiles := make([]connection.ConnectionProfile, 0, len(existingConn.Profiles)-1)
		for i, profile := range existingConn.Profiles {
			if i != profileIdx {
				nextProfiles = append(nextProfiles, profile)
			}
		}
		existingConn.Profiles = nextProfiles
		existingConn.Revision++
		connections[connIdx] = existingConn

		if err := r.saveAll(connections); err != nil {
			return err
		}
		saved = projectActiveSavedConnectionView(existingConn)
		return nil
	})
	if err != nil {
		return connection.SavedConnectionView{}, nil, false, err
	}
	return saved, oldActiveEffective, wasActive, nil
}

func buildDuplicateProfileName(baseName string, existing []connection.ConnectionProfile, defaultLabel string, copySuffix string) string {
	trimmedBase := strings.TrimSpace(baseName)
	if trimmedBase == "" {
		trimmedBase = strings.TrimSpace(defaultLabel)
	}
	if trimmedBase == "" {
		trimmedBase = "Profile"
	}
	suffix := copySuffix
	if strings.TrimSpace(suffix) == "" {
		suffix = " - Copy"
	}
	used := make(map[string]struct{}, len(existing))
	for _, item := range existing {
		used[strings.ToLower(strings.TrimSpace(item.Name))] = struct{}{}
	}
	candidate := trimmedBase + suffix
	counter := 2
	for {
		if _, exists := used[strings.ToLower(candidate)]; !exists {
			return candidate
		}
		candidate = fmt.Sprintf("%s%s %d", trimmedBase, suffix, counter)
		counter++
	}
}

func (r *savedConnectionRepository) DuplicateProfile(connectionID, sourceProfileID, defaultLabel, copySuffix string) (connection.SavedConnectionView, error) {
	connID := strings.TrimSpace(connectionID)
	if connID == "" {
		return connection.SavedConnectionView{}, fmt.Errorf("connection id is required")
	}
	var saved connection.SavedConnectionView
	err := r.withWriteTransaction(func() error {
		connections, loadErr := r.load()
		if loadErr != nil {
			return loadErr
		}
		connIdx := -1
		for i := range connections {
			if connections[i].ID == connID {
				connIdx = i
				break
			}
		}
		if connIdx < 0 {
			return fmt.Errorf("saved connection not found: %s", connID)
		}
		existingConn := connections[connIdx]
		if len(existingConn.Profiles) >= maxConnectionProfilesPerConnection {
			return fmt.Errorf("too many profiles on connection: maximum is %d", maxConnectionProfilesPerConnection)
		}

		normalizedSource := normalizeConnectionProfileID(sourceProfileID)
		var baseName string
		var envType string
		var cfg connection.ConnectionConfig
		var bundle connectionSecretBundle
		if normalizedSource == "" {
			baseName = defaultLabel
			envType = existingConn.EnvironmentType
			cfg = stripConnectionSecretFields(existingConn.Config)
			var bundleErr error
			bundle, bundleErr = r.loadSecretBundle(existingConn)
			if bundleErr != nil {
				return bundleErr
			}
		} else {
			srcIdx := findConnectionProfileIndex(existingConn.Profiles, normalizedSource)
			if srcIdx < 0 {
				return fmt.Errorf("connection profile not found: %s", normalizedSource)
			}
			src := existingConn.Profiles[srcIdx]
			baseName = src.Name
			envType = src.EnvironmentType
			cfg = stripConnectionSecretFields(src.Config)
			var bundleErr error
			bundle, bundleErr = r.loadProfileSecretBundle(connID, src)
			if bundleErr != nil {
				return bundleErr
			}
		}

		newID := "prof-" + uuid.New().String()[:8]
		cfg.ID = existingConn.ID
		cfg.ProfileID = ""
		cfg.SavePassword = false
		if len(cfg.Hosts) > 0 {
			cfg.Hosts = cloneStringSlice(cfg.Hosts)
		}
		newProfile := connection.ConnectionProfile{
			ID:              newID,
			Name:            buildDuplicateProfileName(baseName, existingConn.Profiles, defaultLabel, copySuffix),
			CreatedAt:       time.Now().UnixMilli(),
			EnvironmentType: normalizeConnectionEnvironmentType(envType),
			Config:          cfg,
		}
		if bundle.hasAny() {
			if storeErr := r.saveSecretBundle(connectionProfileSecretKey(connID, newID), bundle); storeErr != nil {
				return storeErr
			}
		}
		applyProfileBundleFlags(&newProfile, bundle)

		existingConn.Profiles = append(append([]connection.ConnectionProfile(nil), existingConn.Profiles...), newProfile)
		existingConn.Revision++
		connections[connIdx] = existingConn
		if err := r.saveAll(connections); err != nil {
			return err
		}
		saved = projectActiveSavedConnectionView(existingConn)
		return nil
	})
	if err != nil {
		return connection.SavedConnectionView{}, err
	}
	return saved, nil
}

func (r *savedConnectionRepository) SwitchProfile(connectionID, profileID string) (connection.SavedConnectionView, *connection.ConnectionConfig, bool, error) {
	connID := strings.TrimSpace(connectionID)
	if connID == "" {
		return connection.SavedConnectionView{}, nil, false, fmt.Errorf("connection id is required")
	}
	targetProfileID := normalizeConnectionProfileID(profileID)

	var saved connection.SavedConnectionView
	var oldActiveEffective *connection.ConnectionConfig
	var changed bool
	err := r.withWriteTransaction(func() error {
		connections, loadErr := r.load()
		if loadErr != nil {
			return loadErr
		}
		connIdx := -1
		for i := range connections {
			if connections[i].ID == connID {
				connIdx = i
				break
			}
		}
		if connIdx < 0 {
			return fmt.Errorf("saved connection not found: %s", connID)
		}
		existingConn := connections[connIdx]
		if targetProfileID != "" && findConnectionProfileIndex(existingConn.Profiles, targetProfileID) < 0 {
			return fmt.Errorf("connection profile not found: %s", targetProfileID)
		}
		currentActive := normalizeConnectionProfileID(existingConn.ActiveProfileID)
		if currentActive == targetProfileID {
			saved = projectActiveSavedConnectionView(existingConn)
			return nil
		}

		changed = true
		if eff, effErr := r.activeEffectiveConfigUnlocked(existingConn); effErr == nil {
			oldActiveEffective = &eff
		}

		existingConn.ActiveProfileID = targetProfileID
		existingConn.Revision++
		connections[connIdx] = existingConn
		if err := r.saveAll(connections); err != nil {
			return err
		}
		saved = projectActiveSavedConnectionView(existingConn)
		return nil
	})
	if err != nil {
		return connection.SavedConnectionView{}, nil, false, err
	}
	return saved, oldActiveEffective, changed, nil
}

func (r *savedConnectionRepository) saveImportedProfilesSecretsUnlocked(
	connectionID string,
	existingProfiles []connection.ConnectionProfile,
	incomingProfiles []connection.ConnectionProfile,
) ([]connection.ConnectionProfile, error) {
	connID := strings.TrimSpace(connectionID)
	nextProfiles := make([]connection.ConnectionProfile, 0, len(incomingProfiles))
	keptIDs := make(map[string]struct{}, len(incomingProfiles))

	for _, rawProfile := range incomingProfiles {
		profileID := normalizeConnectionProfileID(rawProfile.ID)
		if profileID == "" {
			profileID = "prof-" + uuid.New().String()[:8]
		}
		if _, dup := keptIDs[profileID]; dup {
			continue
		}
		keptIDs[profileID] = struct{}{}

		bundle := extractConnectionSecretBundle(rawProfile.Config)
		sanitized := sanitizeConnectionProfile(rawProfile, connID)
		sanitized.ID = profileID
		if len(rawProfile.Config.Hosts) > 0 {
			sanitized.Config.Hosts = cloneStringSlice(rawProfile.Config.Hosts)
		}

		secretKey := connectionProfileSecretKey(connID, profileID)
		if bundle.hasAny() {
			if err := r.saveSecretBundle(secretKey, bundle); err != nil {
				return nil, err
			}
		} else if err := r.deleteSecretBundle(secretKey); err != nil {
			return nil, err
		}
		applyProfileBundleFlags(&sanitized, bundle)
		nextProfiles = append(nextProfiles, sanitized)
	}

	for _, prevProfile := range existingProfiles {
		prevID := normalizeConnectionProfileID(prevProfile.ID)
		if prevID == "" {
			continue
		}
		if _, stillKept := keptIDs[prevID]; !stillKept {
			if err := r.deleteSecretBundle(connectionProfileSecretKey(connID, prevID)); err != nil {
				return nil, err
			}
		}
	}

	if len(nextProfiles) == 0 {
		return nil, nil
	}
	return nextProfiles, nil
}
