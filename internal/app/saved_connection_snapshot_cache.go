package app

import (
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"GoNavi-Wails/internal/connection"
)

type savedConnectionSnapshotCacheKey struct {
	configDir       string
	connectionID    string
	profileID       string
	explicitProfile bool
}

type savedConnectionSnapshotCacheEntry struct {
	connectionsStat  fileStatFingerprint
	secretsStat      fileStatFingerprint
	view             connection.SavedConnectionView
	bundle           connectionSecretBundle
	expiresAt        time.Time
	lastUsedUnixNano atomic.Int64
}

var (
	savedConnectionSnapshotCacheMu   sync.RWMutex
	savedConnectionSnapshotCache     = make(map[savedConnectionSnapshotCacheKey]*savedConnectionSnapshotCacheEntry)
	savedConnectionSnapshotCacheHits atomic.Uint64
	savedConnectionSnapshotCacheTTL  = defaultSavedConnectionSnapshotCacheTTL
	savedConnectionSnapshotCacheNow  = time.Now
)

const (
	maxSavedConnectionSnapshotCacheEntries = 128
	defaultSavedConnectionSnapshotCacheTTL = 5 * time.Minute
)

func normalizeSnapshotCacheConfigDir(dir string) string {
	trimmed := strings.TrimSpace(dir)
	if trimmed == "" {
		return ""
	}
	return filepath.Clean(trimmed)
}

func cloneBoolPtr(src *bool) *bool {
	if src == nil {
		return nil
	}
	val := *src
	return &val
}

func cloneMetadataDiscoveryScope(src *connection.MetadataDiscoveryScope) *connection.MetadataDiscoveryScope {
	if src == nil {
		return nil
	}
	cloned := *src
	if src.Schemas != nil {
		schemaCopy := *src.Schemas
		if src.Schemas.Names != nil {
			schemaCopy.Names = slices.Clone(src.Schemas.Names)
		}
		cloned.Schemas = &schemaCopy
	}
	return &cloned
}

func cloneSSHConfig(src connection.SSHConfig) connection.SSHConfig {
	cloned := connection.SSHConfig{
		Host:               src.Host,
		Port:               src.Port,
		User:               src.User,
		Password:           src.Password,
		KeyPath:            src.KeyPath,
		KeyPassphrase:      src.KeyPassphrase,
		KnownHostsPath:     src.KnownHostsPath,
		HostKeyFingerprint: src.HostKeyFingerprint,
		ConnectTimeout:     src.ConnectTimeout,
		ExecFallback:       src.ExecFallback,
	}
	if snap := src.RuntimeSnapshot(); snap != nil {
		cloned = cloned.WithRuntimeSnapshot(snap)
	}
	return cloned.WithInheritedProgressReporter(src)
}

func cloneConnectionConfig(cfg connection.ConnectionConfig) connection.ConnectionConfig {
	cloned := cfg
	if cfg.Hosts != nil {
		cloned.Hosts = slices.Clone(cfg.Hosts)
	}
	cloned.MetadataScope = cloneMetadataDiscoveryScope(cfg.MetadataScope)
	cloned.SSH = cloneSSHConfig(cfg.SSH)
	cloned.HTTPTunnel.EncodeBase64 = cloneBoolPtr(cfg.HTTPTunnel.EncodeBase64)
	cloned.JVM.ReadOnly = cloneBoolPtr(cfg.JVM.ReadOnly)
	if cfg.JVM.AllowedModes != nil {
		cloned.JVM.AllowedModes = slices.Clone(cfg.JVM.AllowedModes)
	}
	if cfg.JVM.JMX.DomainAllowlist != nil {
		cloned.JVM.JMX.DomainAllowlist = slices.Clone(cfg.JVM.JMX.DomainAllowlist)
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
	if r == nil || strings.TrimSpace(r.configDir) == "" {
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
	normalizedDir := normalizeSnapshotCacheConfigDir(r.configDir)
	cacheKey := savedConnectionSnapshotCacheKey{
		configDir:       normalizedDir,
		connectionID:    strings.TrimSpace(connectionID),
		profileID:       strings.TrimSpace(profileID),
		explicitProfile: explicitProfile,
	}

	now := savedConnectionSnapshotCacheNow()
	savedConnectionSnapshotCacheMu.RLock()
	entry, found := savedConnectionSnapshotCache[cacheKey]
	if !found || entry == nil {
		savedConnectionSnapshotCacheMu.RUnlock()
		return connection.SavedConnectionView{}, connectionSecretBundle{}, false
	}
	expired := !entry.expiresAt.IsZero() && now.After(entry.expiresAt)
	statMatch := entry.connectionsStat.matches(connectionsStat) && entry.secretsStat.matches(secretsStat)
	if expired || !statMatch {
		savedConnectionSnapshotCacheMu.RUnlock()
		deleteStaleSavedConnectionSnapshotCacheEntry(cacheKey, entry)
		return connection.SavedConnectionView{}, connectionSecretBundle{}, false
	}
	entry.lastUsedUnixNano.Store(now.UnixNano())
	view := cloneSavedConnectionView(entry.view)
	bundle := entry.bundle
	savedConnectionSnapshotCacheMu.RUnlock()

	savedConnectionSnapshotCacheHits.Add(1)
	return view, bundle, true
}

func deleteStaleSavedConnectionSnapshotCacheEntry(key savedConnectionSnapshotCacheKey, target *savedConnectionSnapshotCacheEntry) {
	savedConnectionSnapshotCacheMu.Lock()
	if current, exists := savedConnectionSnapshotCache[key]; exists && current == target {
		delete(savedConnectionSnapshotCache, key)
	}
	savedConnectionSnapshotCacheMu.Unlock()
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
	if r == nil {
		return
	}
	normalizedDir := normalizeSnapshotCacheConfigDir(r.configDir)
	if normalizedDir == "" {
		return
	}
	cacheKey := savedConnectionSnapshotCacheKey{
		configDir:       normalizedDir,
		connectionID:    strings.TrimSpace(connectionID),
		profileID:       strings.TrimSpace(profileID),
		explicitProfile: explicitProfile,
	}

	now := savedConnectionSnapshotCacheNow()
	ttl := savedConnectionSnapshotCacheTTL
	if ttl <= 0 {
		ttl = defaultSavedConnectionSnapshotCacheTTL
	}
	entry := &savedConnectionSnapshotCacheEntry{
		connectionsStat: connectionsStat,
		secretsStat:     secretsStat,
		view:            cloneSavedConnectionView(view),
		bundle:          bundle,
		expiresAt:       now.Add(ttl),
	}
	entry.lastUsedUnixNano.Store(now.UnixNano())

	savedConnectionSnapshotCacheMu.Lock()
	defer savedConnectionSnapshotCacheMu.Unlock()
	if _, exists := savedConnectionSnapshotCache[cacheKey]; !exists && len(savedConnectionSnapshotCache) >= maxSavedConnectionSnapshotCacheEntries {
		evictSavedConnectionSnapshotCacheLocked(now)
	}
	savedConnectionSnapshotCache[cacheKey] = entry
}

func evictSavedConnectionSnapshotCacheLocked(now time.Time) {
	for key, entry := range savedConnectionSnapshotCache {
		if entry == nil || (!entry.expiresAt.IsZero() && now.After(entry.expiresAt)) {
			delete(savedConnectionSnapshotCache, key)
		}
	}
	if len(savedConnectionSnapshotCache) < maxSavedConnectionSnapshotCacheEntries {
		return
	}
	var oldestKey savedConnectionSnapshotCacheKey
	var oldestUsed int64
	first := true
	for key, entry := range savedConnectionSnapshotCache {
		used := entry.lastUsedUnixNano.Load()
		if first || used < oldestUsed {
			oldestKey = key
			oldestUsed = used
			first = false
		}
	}
	if !first {
		delete(savedConnectionSnapshotCache, oldestKey)
	}
}

func invalidateSavedConnectionSnapshotCache(configDir string) {
	normalizedDir := normalizeSnapshotCacheConfigDir(configDir)
	if normalizedDir == "" {
		return
	}
	savedConnectionSnapshotCacheMu.Lock()
	for key := range savedConnectionSnapshotCache {
		if key.configDir == normalizedDir {
			delete(savedConnectionSnapshotCache, key)
		}
	}
	savedConnectionSnapshotCacheMu.Unlock()
}

func pruneExpiredSavedConnectionSnapshotCache(now time.Time) {
	savedConnectionSnapshotCacheMu.Lock()
	for key, entry := range savedConnectionSnapshotCache {
		if entry == nil || (!entry.expiresAt.IsZero() && now.After(entry.expiresAt)) {
			delete(savedConnectionSnapshotCache, key)
		}
	}
	savedConnectionSnapshotCacheMu.Unlock()
}
