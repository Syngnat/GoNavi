package app

import (
	"testing"
	"time"

	"GoNavi-Wails/internal/appdata"
	"GoNavi-Wails/internal/connection"
)

func TestConnectionSidebarLayoutLoadUsesStatValidatedCacheInsideSharedLock(t *testing.T) {
	dir := t.TempDir()
	repo := newConnectionSidebarLayoutRepository(dir)

	// First Load populates the cache for missing files.
	hitsBefore := connectionSidebarLayoutCacheHits.Load()
	first, err := repo.Load()
	if err != nil {
		t.Fatalf("first Load: %v", err)
	}
	if first.Initialized {
		t.Fatalf("expected uninitialized layout on empty dir")
	}

	// Second Load must wait for the shared storage lock before serving the cached snapshot.
	sharedLock, err := appdata.AcquireFileLock(appdata.SharedStorageLockPath(dir))
	if err != nil {
		t.Fatalf("acquire shared storage lock: %v", err)
	}
	secondDone := make(chan struct {
		layout connection.ConnectionSidebarLayout
		err    error
	}, 1)
	go func() {
		layout, loadErr := repo.Load()
		secondDone <- struct {
			layout connection.ConnectionSidebarLayout
			err    error
		}{layout: layout, err: loadErr}
	}()
	select {
	case res := <-secondDone:
		_ = sharedLock.Close()
		t.Fatalf("cached Load bypassed shared storage lock: layout=%+v err=%v", res.layout, res.err)
	case <-time.After(50 * time.Millisecond):
	}
	if err := sharedLock.Close(); err != nil {
		t.Fatalf("release shared storage lock: %v", err)
	}
	res := <-secondDone
	if res.err != nil {
		t.Fatalf("second Load after lock release: %v", res.err)
	}
	if res.layout.Initialized {
		t.Fatalf("expected uninitialized cached layout")
	}
	if connectionSidebarLayoutCacheHits.Load() <= hitsBefore {
		t.Fatalf("expected second Load to hit stat-validated cache inside shared lock")
	}

	// Save invalidates and refreshes the cache.
	saved, err := repo.Save(connection.SaveConnectionSidebarLayoutInput{
		ExpectedRevision: 0,
		Layout: connection.ConnectionSidebarLayoutInput{
			ConnectionTags: []connection.ConnectionTag{
				{ID: "tag-1", Name: "Prod", ConnectionIDs: []string{}},
			},
			SidebarRootOrder: []string{"tag:tag-1"},
		},
	})
	if err != nil {
		t.Fatalf("Save: %v", err)
	}
	if saved.Conflict || saved.Layout.Revision != 1 {
		t.Fatalf("unexpected Save result: %+v", saved)
	}

	// Mutating the returned slice must not corrupt cached state.
	hitsAfterSave := connectionSidebarLayoutCacheHits.Load()
	loaded, err := repo.Load()
	if err != nil {
		t.Fatalf("Load after Save: %v", err)
	}
	if connectionSidebarLayoutCacheHits.Load() <= hitsAfterSave {
		t.Fatalf("expected Load after Save to serve stat-validated cache hit")
	}
	if len(loaded.ConnectionTags) != 1 || loaded.ConnectionTags[0].Name != "Prod" {
		t.Fatalf("unexpected layout after Save: %+v", loaded)
	}
	loaded.ConnectionTags[0].Name = "Mutated"

	reloaded, err := repo.Load()
	if err != nil {
		t.Fatalf("Load after caller mutation: %v", err)
	}
	if reloaded.ConnectionTags[0].Name != "Prod" {
		t.Fatalf("cache was mutated by caller: got %q, want Prod", reloaded.ConnectionTags[0].Name)
	}

	// Capturing stat fingerprints inside the lock ensures stale snapshots stamped
	// with older stats never mask newer disk writes.
	oldLayoutStat, oldConnStat, ok := repo.captureStatFingerprintsUnlocked()
	if !ok {
		t.Fatal("expected stat capture to succeed")
	}
	updated, err := repo.Save(connection.SaveConnectionSidebarLayoutInput{
		ExpectedRevision: 1,
		Layout: connection.ConnectionSidebarLayoutInput{
			ConnectionTags: []connection.ConnectionTag{
				{ID: "tag-1", Name: "Staging", ConnectionIDs: []string{}},
			},
			SidebarRootOrder: []string{"tag:tag-1"},
		},
	})
	if err != nil || updated.Conflict || updated.Layout.Revision != 2 {
		t.Fatalf("second Save failed: %+v err=%v", updated, err)
	}
	// Even if a delayed goroutine stores the older layout with its in-lock stats,
	// Load sees the disk stats no longer match and reloads revision 2.
	repo.storeCacheSnapshotWithStats(reloaded, oldLayoutStat, oldConnStat)
	afterDelayedStore, err := repo.Load()
	if err != nil {
		t.Fatalf("Load after delayed stale cache write: %v", err)
	}
	if afterDelayedStore.Revision != 2 || afterDelayedStore.ConnectionTags[0].Name != "Staging" {
		t.Fatalf("stale cache masked newer disk revision: got %+v", afterDelayedStore)
	}
}
