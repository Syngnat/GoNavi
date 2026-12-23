package app

import (
	"os"
	"path/filepath"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestConnectionSidebarLayoutLoadUsesStatValidatedCacheWithoutLockChurn(t *testing.T) {
	dir := t.TempDir()
	repo := newConnectionSidebarLayoutRepository(dir)

	// First Load populates the cache for missing files and creates lock files.
	first, err := repo.Load()
	if err != nil {
		t.Fatalf("first Load: %v", err)
	}
	if first.Initialized {
		t.Fatalf("expected uninitialized layout on empty dir")
	}

	// Remove lock files so we can prove a cached Load does not recreate them.
	lockPaths := []string{
		filepath.Join(dir, ".shared_storage.lock"),
		repo.layoutPath() + ".lock",
	}
	for _, path := range lockPaths {
		_ = os.Remove(path)
	}

	// Second Load must hit the stat-validated cache without acquiring file locks.
	second, err := repo.Load()
	if err != nil {
		t.Fatalf("second Load: %v", err)
	}
	if second.Initialized {
		t.Fatalf("expected uninitialized cached layout")
	}
	for _, path := range lockPaths {
		if _, statErr := os.Stat(path); !os.IsNotExist(statErr) {
			t.Fatalf("cached Load unexpectedly touched lock file %s", path)
		}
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
	loaded, err := repo.Load()
	if err != nil {
		t.Fatalf("Load after Save: %v", err)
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
