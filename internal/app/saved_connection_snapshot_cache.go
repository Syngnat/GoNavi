package app

import (
	"slices"
	"strings"
	"sync"
	"sync/atomic"

	"GoNavi-Wails/internal/connection"
)

type savedConnectionSnapshotCacheKey struct {
	configDir       string
	connectionID    string
	profileID       string
	explicitProfile bool
}

type savedConnectionSnapshotCacheEntry struct {
	connectionsStat fileStatFingerprint
	secretsStat     fileStatFingerprint
	view            connection.SavedConnectionView
	bundle          connectionSecretBundle
}

var (
	savedConnectionSnapshotCacheMu   sync.RWMutex
	savedConnectionSnapshotCache     = make(map[savedConnectionSnapshotCacheKey]savedConnectionSnapshotCacheEntry)
	savedConnectionSnapshotCacheHits atomic.Uint64
)

const maxSavedConnectionSnapshotCacheEntries = 128

func cloneConnectionConfig(cfg connection.ConnectionConfig) connection.ConnectionConfig {
	cloned := cfg
	if cfg.Hosts != nil {
		cloned.Hosts = slices.Clone(cfg.Hosts)
	}
	return cloned
}

func cloneSavedConnectionView(view connection.SavedConnectionView) connection.SavedConnectionView {
	cloned := view
	cloned.Config = cloneConnectionConfig(view.Config)
	if view.IncludeDatabases != nil {
		cloned.IncludeDatabases = slices.Clone(view.IncludeDatabases)
	}
	if view.IncludeDatabasePatterns != nil {
		cloned.IncludeDatabasePatterns = slices.Clone(view.IncludeDatabasePatterns)
	}
	if view.ExcludeDatabasePatterns != nil {
		cloned.ExcludeDatabasePatterns = slices.Clone(view.ExcludeDatabasePatterns)
	}
	if view.IncludeRedisDatabases != nil {
		cloned.IncludeRedisDatabases = slices.Clone(view.IncludeRedisDatabases)
	}
	if view.SchemaVisibilityByDatabase != nil {
		cloned.SchemaVisibilityByDatabase = make(map[string]connection.SchemaVisibilityRule, len(view.SchemaVisibilityByDatabase))
		for dbKey, rule := range view.SchemaVisibilityByDatabase {
			ruleCopy := rule
			if rule.Schemas != nil {
				ruleCopy.Schemas = slices.Clone(rule.Schemas)
			}
			cloned.SchemaVisibilityByDatabase[dbKey] = ruleCopy
		}
	}
	if view.Profiles != nil {
		cloned.Profiles = make([]connection.ConnectionProfile, len(view.Profiles))
		for i, profile := range view.Profiles {
			profileCopy := profile
			profileCopy.Config = cloneConnectionConfig(profile.Config)
			cloned.Profiles[i] = profileCopy
		}
	}
	return cloned
}

func (r *savedConnectionRepository) captureSnapshotStatFingerprints() (fileStatFingerprint, fileStatFingerprint, bool) {
	if r == nil || r.configDir == "" {
		return fileStatFingerprint{}, fileStatFingerprint{}, false
	}
	connectionsStat, err := statFileFingerprint(r.connectionsPath())
	if err != nil {
		return fileStatFingerprint{}, fileStatFingerprint{}, false
	}
	secretsStat, err := statFileFingerprint(r.dailySecrets().Path())
	if err != nil {
		return fileStatFingerprint{}, fileStatFingerprint{}, false
	}
	return connectionsStat, secretsStat, true
}

func (r *savedConnectionRepository) loadCachedSnapshotIfUnchanged(
	connectionID string,
	profileID string,
	explicitProfile bool,
) (connection.SavedConnectionView, connectionSecretBundle, bool) {
	connectionsStat, secretsStat, ok := r.captureSnapshotStatFingerprints()
	if !ok {
		return connection.SavedConnectionView{}, connectionSecretBundle{}, false
	}
	cacheKey := savedConnectionSnapshotCacheKey{
		configDir:       r.configDir,
		connectionID:    strings.TrimSpace(connectionID),
		profileID:       strings.TrimSpace(profileID),
		explicitProfile: explicitProfile,
	}

	savedConnectionSnapshotCacheMu.RLock()
	entry, found := savedConnectionSnapshotCache[cacheKey]
	savedConnectionSnapshotCacheMu.RUnlock()
	if !found {
		return connection.SavedConnectionView{}, connectionSecretBundle{}, false
	}
	if !entry.connectionsStat.matches(connectionsStat) || !entry.secretsStat.matches(secretsStat) {
		return connection.SavedConnectionView{}, connectionSecretBundle{}, false
	}
	savedConnectionSnapshotCacheHits.Add(1)
	return cloneSavedConnectionView(entry.view), entry.bundle, true
}

func (r *savedConnectionRepository) storeSnapshotCacheWithStats(
	connectionID string,
	profileID string,
	explicitProfile bool,
	view connection.SavedConnectionView,
	bundle connectionSecretBundle,
	connectionsStat fileStatFingerprint,
	secretsStat fileStatFingerprint,
) {
	if r == nil || r.configDir == "" {
		return
	}
	cacheKey := savedConnectionSnapshotCacheKey{
		configDir:       r.configDir,
		connectionID:    strings.TrimSpace(connectionID),
		profileID:       strings.TrimSpace(profileID),
		explicitProfile: explicitProfile,
	}

	savedConnectionSnapshotCacheMu.Lock()
	defer savedConnectionSnapshotCacheMu.Unlock()
	if len(savedConnectionSnapshotCache) >= maxSavedConnectionSnapshotCacheEntries {
		if _, exists := savedConnectionSnapshotCache[cacheKey]; !exists {
			clear(savedConnectionSnapshotCache)
		}
	}
	savedConnectionSnapshotCache[cacheKey] = savedConnectionSnapshotCacheEntry{
		connectionsStat: connectionsStat,
		secretsStat:     secretsStat,
		view:            cloneSavedConnectionView(view),
		bundle:          bundle,
	}
}

func invalidateSavedConnectionSnapshotCache(configDir string) {
	if configDir == "" {
		return
	}
	savedConnectionSnapshotCacheMu.Lock()
	for key := range savedConnectionSnapshotCache {
		if key.configDir == configDir {
			delete(savedConnectionSnapshotCache, key)
		}
	}
	savedConnectionSnapshotCacheMu.Unlock()
}
