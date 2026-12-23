package app

import (
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"

	"GoNavi-Wails/internal/connection"
)

type fileStatFingerprint struct {
	missing bool
	info    os.FileInfo
}

func statFileFingerprint(path string) (fileStatFingerprint, error) {
	info, err := os.Stat(path)
	if os.IsNotExist(err) {
		return fileStatFingerprint{missing: true}, nil
	}
	if err != nil {
		return fileStatFingerprint{}, err
	}
	return fileStatFingerprint{info: info}, nil
}

func (f fileStatFingerprint) matches(other fileStatFingerprint) bool {
	if f.missing != other.missing {
		return false
	}
	if f.missing {
		return true
	}
	if f.info == nil || other.info == nil {
		return false
	}
	return os.SameFile(f.info, other.info) &&
		f.info.Size() == other.info.Size() &&
		f.info.ModTime().Equal(other.info.ModTime())
}

type connectionSidebarLayoutCacheEntry struct {
	layoutStat      fileStatFingerprint
	connectionsStat fileStatFingerprint
	layout          connection.ConnectionSidebarLayout
}

var (
	connectionSidebarLayoutCacheMu   sync.RWMutex
	connectionSidebarLayoutCache     = make(map[string]connectionSidebarLayoutCacheEntry)
	connectionSidebarLayoutCacheHits atomic.Uint64
)

const maxConnectionSidebarLayoutCacheDirs = 16

func cloneConnectionSidebarLayout(layout connection.ConnectionSidebarLayout) connection.ConnectionSidebarLayout {
	cloned := layout
	if layout.ConnectionTags != nil {
		cloned.ConnectionTags = make([]connection.ConnectionTag, len(layout.ConnectionTags))
		for i, tag := range layout.ConnectionTags {
			tagCopy := tag
			if tag.ConnectionIDs != nil {
				tagCopy.ConnectionIDs = append([]string(nil), tag.ConnectionIDs...)
			}
			if tag.ChildOrder != nil {
				tagCopy.ChildOrder = append([]string(nil), tag.ChildOrder...)
			}
			cloned.ConnectionTags[i] = tagCopy
		}
	}
	if layout.SidebarRootOrder != nil {
		cloned.SidebarRootOrder = append([]string(nil), layout.SidebarRootOrder...)
	}
	return cloned
}

func (r *connectionSidebarLayoutRepository) connectionsPath() string {
	return filepath.Join(r.configDir, savedConnectionsFileName)
}

func (r *connectionSidebarLayoutRepository) loadCachedIfUnchanged() (connection.ConnectionSidebarLayout, bool) {
	if r == nil || r.configDir == "" {
		return connection.ConnectionSidebarLayout{}, false
	}
	layoutStat, err := statFileFingerprint(r.layoutPath())
	if err != nil {
		return connection.ConnectionSidebarLayout{}, false
	}
	connectionsStat, err := statFileFingerprint(r.connectionsPath())
	if err != nil {
		return connection.ConnectionSidebarLayout{}, false
	}

	connectionSidebarLayoutCacheMu.RLock()
	entry, ok := connectionSidebarLayoutCache[r.configDir]
	connectionSidebarLayoutCacheMu.RUnlock()
	if !ok {
		return connection.ConnectionSidebarLayout{}, false
	}
	if !entry.layoutStat.matches(layoutStat) || !entry.connectionsStat.matches(connectionsStat) {
		return connection.ConnectionSidebarLayout{}, false
	}
	connectionSidebarLayoutCacheHits.Add(1)
	return cloneConnectionSidebarLayout(entry.layout), true
}

func (r *connectionSidebarLayoutRepository) captureStatFingerprintsUnlocked() (fileStatFingerprint, fileStatFingerprint, bool) {
	if r == nil || r.configDir == "" {
		return fileStatFingerprint{}, fileStatFingerprint{}, false
	}
	layoutStat, err := statFileFingerprint(r.layoutPath())
	if err != nil {
		return fileStatFingerprint{}, fileStatFingerprint{}, false
	}
	connectionsStat, err := statFileFingerprint(r.connectionsPath())
	if err != nil {
		return fileStatFingerprint{}, fileStatFingerprint{}, false
	}
	return layoutStat, connectionsStat, true
}

func (r *connectionSidebarLayoutRepository) storeCacheSnapshotWithStats(
	layout connection.ConnectionSidebarLayout,
	layoutStat fileStatFingerprint,
	connectionsStat fileStatFingerprint,
) {
	if r == nil || r.configDir == "" {
		return
	}

	connectionSidebarLayoutCacheMu.Lock()
	defer connectionSidebarLayoutCacheMu.Unlock()
	if len(connectionSidebarLayoutCache) >= maxConnectionSidebarLayoutCacheDirs {
		if _, exists := connectionSidebarLayoutCache[r.configDir]; !exists {
			clear(connectionSidebarLayoutCache)
		}
	}
	connectionSidebarLayoutCache[r.configDir] = connectionSidebarLayoutCacheEntry{
		layoutStat:      layoutStat,
		connectionsStat: connectionsStat,
		layout:          cloneConnectionSidebarLayout(layout),
	}
}

func invalidateConnectionSidebarLayoutCache(configDir string) {
	if configDir == "" {
		return
	}
	connectionSidebarLayoutCacheMu.Lock()
	delete(connectionSidebarLayoutCache, configDir)
	connectionSidebarLayoutCacheMu.Unlock()
}
