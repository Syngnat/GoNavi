package app

import (
	"crypto/sha256"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"
	"weak"

	"GoNavi-Wails/internal/cloudbackup"
	"GoNavi-Wails/internal/connection"
)

const defaultCloudBackupRemoteSnapshotCacheTTL = 5 * time.Minute

type cachedCloudBackupPreview struct {
	token     string
	payload   cloudBackupPayload
	expiresAt time.Time
}

type cachedCloudBackupRemoteSnapshot struct {
	destKey      string
	encPassHash  [32]byte
	etag         string
	lastModified string
	envelopeHash [32]byte
	envelope     []byte
	expiresAt    time.Time
}

type cloudBackupAppCache struct {
	preview        *cachedCloudBackupPreview
	remoteSnapshot *cachedCloudBackupRemoteSnapshot
}

var (
	cloudBackupRuntimeCacheMu         sync.Mutex
	cloudBackupRuntimeCaches          = make(map[weak.Pointer[App]]*cloudBackupAppCache)
	cloudBackupRemoteSnapshotCacheTTL = defaultCloudBackupRemoteSnapshotCacheTTL
	cloudBackupRuntimeCacheNow        = func() time.Time { return time.Now().UTC() }
)

func deleteCloudBackupAppCacheByKey(key weak.Pointer[App]) {
	cloudBackupRuntimeCacheMu.Lock()
	if entry, ok := cloudBackupRuntimeCaches[key]; ok {
		zeroCloudBackupAppCache(entry)
		delete(cloudBackupRuntimeCaches, key)
	}
	cloudBackupRuntimeCacheMu.Unlock()
}

func sweepDeadCloudBackupAppCachesLocked() {
	for key, entry := range cloudBackupRuntimeCaches {
		if key.Value() == nil {
			zeroCloudBackupAppCache(entry)
			delete(cloudBackupRuntimeCaches, key)
		}
	}
}

func zeroCloudBackupPreview(entry *cachedCloudBackupPreview) {
	if entry == nil {
		return
	}
	for i := range entry.payload.Files {
		clear(entry.payload.Files[i].Data)
		entry.payload.Files[i].Data = nil
	}
	entry.payload = cloudBackupPayload{}
	entry.token = ""
}

func zeroCloudBackupRemoteSnapshot(entry *cachedCloudBackupRemoteSnapshot) {
	if entry == nil {
		return
	}
	clear(entry.envelope)
	clear(entry.encPassHash[:])
	clear(entry.envelopeHash[:])
	entry.envelope = nil
	entry.etag = ""
	entry.lastModified = ""
	entry.destKey = ""
}

func zeroCloudBackupAppCache(entry *cloudBackupAppCache) {
	if entry == nil {
		return
	}
	zeroCloudBackupPreview(entry.preview)
	zeroCloudBackupRemoteSnapshot(entry.remoteSnapshot)
	entry.preview = nil
	entry.remoteSnapshot = nil
}

func getOrCreateCloudBackupAppCacheLocked(a *App) *cloudBackupAppCache {
	key := weak.Make(a)
	if entry, ok := cloudBackupRuntimeCaches[key]; ok && entry != nil {
		return entry
	}
	sweepDeadCloudBackupAppCachesLocked()
	entry := &cloudBackupAppCache{}
	cloudBackupRuntimeCaches[key] = entry
	runtime.AddCleanup(a, deleteCloudBackupAppCacheByKey, key)
	return entry
}

func pruneEmptyCloudBackupAppCacheLocked(key weak.Pointer[App], entry *cloudBackupAppCache) {
	if entry == nil || (entry.preview == nil && entry.remoteSnapshot == nil) {
		delete(cloudBackupRuntimeCaches, key)
	}
}

func cloudBackupDestinationCacheKey(config CloudBackupConfig) string {
	if config.Provider == CloudBackupProviderS3 {
		return strings.Join([]string{
			config.Provider,
			config.S3Endpoint,
			config.S3Bucket,
			config.S3Region,
			config.S3ObjectKey,
			config.S3AddressingStyle,
		}, "\x00")
	}
	return strings.Join([]string{
		config.Provider,
		config.WebDAVEndpoint,
		config.WebDAVFilePath,
	}, "\x00")
}

func cloudBackupEnvelopeHashMatches(expected [32]byte, raw []byte) bool {
	if len(raw) == 0 {
		return false
	}
	return sha256.Sum256(raw) == expected
}

func (a *App) storeCloudBackupRemoteSnapshotCache(
	config CloudBackupConfig,
	encryptionPassword string,
	metadata cloudbackup.ObjectMetadata,
	envelope []byte,
) {
	if a == nil || len(envelope) == 0 {
		return
	}
	ttl := cloudBackupRemoteSnapshotCacheTTL
	if ttl <= 0 {
		ttl = defaultCloudBackupRemoteSnapshotCacheTTL
	}
	now := cloudBackupRuntimeCacheNow()
	snapshot := &cachedCloudBackupRemoteSnapshot{
		destKey:      cloudBackupDestinationCacheKey(config),
		encPassHash:  sha256.Sum256([]byte(strings.TrimSpace(encryptionPassword))),
		etag:         strings.TrimSpace(metadata.ETag),
		lastModified: strings.TrimSpace(metadata.LastModified),
		envelopeHash: sha256.Sum256(envelope),
		envelope:     append([]byte(nil), envelope...),
		expiresAt:    now.Add(ttl),
	}

	cloudBackupRuntimeCacheMu.Lock()
	entry := getOrCreateCloudBackupAppCacheLocked(a)
	zeroCloudBackupRemoteSnapshot(entry.remoteSnapshot)
	entry.remoteSnapshot = snapshot
	cloudBackupRuntimeCacheMu.Unlock()
}

func (a *App) loadCloudBackupRemoteSnapshotCache(
	config CloudBackupConfig,
	encryptionPassword string,
) (cachedCloudBackupRemoteSnapshot, bool) {
	if a == nil {
		return cachedCloudBackupRemoteSnapshot{}, false
	}
	key := weak.Make(a)
	now := cloudBackupRuntimeCacheNow()
	expectedDest := cloudBackupDestinationCacheKey(config)
	expectedPassHash := sha256.Sum256([]byte(strings.TrimSpace(encryptionPassword)))

	cloudBackupRuntimeCacheMu.Lock()
	defer cloudBackupRuntimeCacheMu.Unlock()
	entry, ok := cloudBackupRuntimeCaches[key]
	if !ok || entry == nil || entry.remoteSnapshot == nil {
		return cachedCloudBackupRemoteSnapshot{}, false
	}
	snap := entry.remoteSnapshot
	if !snap.expiresAt.IsZero() && now.After(snap.expiresAt) {
		zeroCloudBackupRemoteSnapshot(snap)
		entry.remoteSnapshot = nil
		pruneEmptyCloudBackupAppCacheLocked(key, entry)
		return cachedCloudBackupRemoteSnapshot{}, false
	}
	if snap.destKey != expectedDest || snap.encPassHash != expectedPassHash {
		return cachedCloudBackupRemoteSnapshot{}, false
	}
	copied := *snap
	copied.envelope = append([]byte(nil), snap.envelope...)
	return copied, true
}

func (a *App) clearCloudBackupRemoteSnapshotCache() {
	if a == nil {
		return
	}
	key := weak.Make(a)
	cloudBackupRuntimeCacheMu.Lock()
	if entry, ok := cloudBackupRuntimeCaches[key]; ok && entry != nil {
		zeroCloudBackupRemoteSnapshot(entry.remoteSnapshot)
		entry.remoteSnapshot = nil
		pruneEmptyCloudBackupAppCacheLocked(key, entry)
	}
	cloudBackupRuntimeCacheMu.Unlock()
}

func (a *App) cacheCloudBackupPreviewPayload(token string, payload cloudBackupPayload) {
	trimmed := strings.TrimSpace(token)
	if a == nil || trimmed == "" {
		return
	}
	ttl := a.cloudBackupRestoreTokenTTL
	if ttl <= 0 {
		ttl = defaultCloudBackupRestoreConfirmationTokenTTL
	}
	preview := &cachedCloudBackupPreview{
		token:     trimmed,
		payload:   deepCloneCloudBackupPayload(payload),
		expiresAt: cloudBackupRuntimeCacheNow().Add(ttl),
	}

	cloudBackupRuntimeCacheMu.Lock()
	entry := getOrCreateCloudBackupAppCacheLocked(a)
	zeroCloudBackupPreview(entry.preview)
	entry.preview = preview
	cloudBackupRuntimeCacheMu.Unlock()
}

func (a *App) loadCachedCloudBackupPreviewPayload(token string) (cloudBackupPayload, bool) {
	trimmed := strings.TrimSpace(token)
	if a == nil || trimmed == "" {
		return cloudBackupPayload{}, false
	}
	key := weak.Make(a)
	now := cloudBackupRuntimeCacheNow()

	cloudBackupRuntimeCacheMu.Lock()
	defer cloudBackupRuntimeCacheMu.Unlock()
	entry, ok := cloudBackupRuntimeCaches[key]
	if !ok || entry == nil || entry.preview == nil {
		return cloudBackupPayload{}, false
	}
	if !entry.preview.expiresAt.IsZero() && now.After(entry.preview.expiresAt) {
		zeroCloudBackupPreview(entry.preview)
		entry.preview = nil
		pruneEmptyCloudBackupAppCacheLocked(key, entry)
		return cloudBackupPayload{}, false
	}
	if entry.preview.token != trimmed {
		return cloudBackupPayload{}, false
	}
	return deepCloneCloudBackupPayload(entry.preview.payload), true
}

func (a *App) clearCloudBackupPreviewCache() {
	if a == nil {
		return
	}
	key := weak.Make(a)
	cloudBackupRuntimeCacheMu.Lock()
	if entry, ok := cloudBackupRuntimeCaches[key]; ok && entry != nil {
		zeroCloudBackupPreview(entry.preview)
		entry.preview = nil
		pruneEmptyCloudBackupAppCacheLocked(key, entry)
	}
	cloudBackupRuntimeCacheMu.Unlock()
}

func (a *App) clearCloudBackupRuntimeCaches() {
	if a == nil {
		return
	}
	deleteCloudBackupAppCacheByKey(weak.Make(a))
}

func deepCloneConnectionSidebarLayout(src *connection.ConnectionSidebarLayout) *connection.ConnectionSidebarLayout {
	if src == nil {
		return nil
	}
	cloned := *src
	if src.SidebarRootOrder != nil {
		cloned.SidebarRootOrder = slices.Clone(src.SidebarRootOrder)
	}
	if src.ConnectionTags != nil {
		cloned.ConnectionTags = make([]connection.ConnectionTag, len(src.ConnectionTags))
		for i, tag := range src.ConnectionTags {
			tagCopy := tag
			if tag.ConnectionIDs != nil {
				tagCopy.ConnectionIDs = slices.Clone(tag.ConnectionIDs)
			}
			if tag.ChildOrder != nil {
				tagCopy.ChildOrder = slices.Clone(tag.ChildOrder)
			}
			cloned.ConnectionTags[i] = tagCopy
		}
	}
	return &cloned
}

func deepCloneCloudBackupPayload(src cloudBackupPayload) cloudBackupPayload {
	cloned := cloudBackupPayload{
		SchemaVersion:           src.SchemaVersion,
		CreatedAt:               src.CreatedAt,
		Connections:             deepCloneConnectionPackagePayload(src.Connections),
		ConnectionSidebarLayout: deepCloneConnectionSidebarLayout(src.ConnectionSidebarLayout),
	}
	if src.Files != nil {
		cloned.Files = make([]cloudBackupFile, len(src.Files))
		for i, file := range src.Files {
			cloned.Files[i] = cloudBackupFile{
				Path: file.Path,
				Data: append([]byte(nil), file.Data...),
			}
		}
	}
	return cloned
}

func deepCloneConnectionPackagePayload(src connectionPackagePayload) connectionPackagePayload {
	cloned := connectionPackagePayload{
		ExportedAt: src.ExportedAt,
	}
	if src.RedisDbAliases != nil {
		cloned.RedisDbAliases = make(map[string]map[string]string, len(src.RedisDbAliases))
		for connID, aliases := range src.RedisDbAliases {
			if aliases == nil {
				continue
			}
			aliasCopy := make(map[string]string, len(aliases))
			for k, v := range aliases {
				aliasCopy[k] = v
			}
			cloned.RedisDbAliases[connID] = aliasCopy
		}
	}
	if src.Connections != nil {
		cloned.Connections = make([]connectionPackageItem, len(src.Connections))
		for i, item := range src.Connections {
			cloned.Connections[i] = deepCloneConnectionPackageItem(item)
		}
	}
	return cloned
}

func deepCloneConnectionPackageItem(src connectionPackageItem) connectionPackageItem {
	cloned := src
	cloned.Config = cloneConnectionConfig(src.Config)
	if src.IncludeDatabases != nil {
		cloned.IncludeDatabases = slices.Clone(src.IncludeDatabases)
	}
	if src.IncludeDatabasePatterns != nil {
		cloned.IncludeDatabasePatterns = slices.Clone(src.IncludeDatabasePatterns)
	}
	if src.ExcludeDatabasePatterns != nil {
		cloned.ExcludeDatabasePatterns = slices.Clone(src.ExcludeDatabasePatterns)
	}
	if src.IncludeRedisDatabases != nil {
		cloned.IncludeRedisDatabases = slices.Clone(src.IncludeRedisDatabases)
	}
	if src.SchemaVisibilityByDatabase != nil {
		cloned.SchemaVisibilityByDatabase = make(map[string]connection.SchemaVisibilityRule, len(src.SchemaVisibilityByDatabase))
		for dbKey, rule := range src.SchemaVisibilityByDatabase {
			ruleCopy := rule
			if rule.Schemas != nil {
				ruleCopy.Schemas = slices.Clone(rule.Schemas)
			}
			cloned.SchemaVisibilityByDatabase[dbKey] = ruleCopy
		}
	}
	if src.RedisDbAliases != nil {
		cloned.RedisDbAliases = make(map[string]string, len(src.RedisDbAliases))
		for k, v := range src.RedisDbAliases {
			cloned.RedisDbAliases[k] = v
		}
	}
	if src.Profiles != nil {
		cloned.Profiles = make([]connectionPackageProfileItem, len(src.Profiles))
		for i, profile := range src.Profiles {
			profileCopy := profile
			profileCopy.Config = cloneConnectionConfig(profile.Config)
			cloned.Profiles[i] = profileCopy
		}
	}
	return cloned
}
