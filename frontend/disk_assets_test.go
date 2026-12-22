package frontend

import (
	"archive/tar"
	"bytes"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/andybalholm/brotli"
)

func closeIfCloser(t *testing.T, fsys fs.FS) {
	t.Helper()
	if closer, ok := fsys.(io.Closer); ok {
		t.Cleanup(func() {
			_ = closer.Close()
		})
	}
}

func buildTestBundle(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var tarBuf bytes.Buffer
	writer := tar.NewWriter(&tarBuf)
	for name, content := range files {
		if err := writer.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(content)), Typeflag: tar.TypeReg}); err != nil {
			t.Fatalf("write tar header: %v", err)
		}
		if _, err := writer.Write([]byte(content)); err != nil {
			t.Fatalf("write tar body: %v", err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("close tar writer: %v", err)
	}
	var bundle bytes.Buffer
	brotliWriter := brotli.NewWriter(&bundle)
	if _, err := brotliWriter.Write(tarBuf.Bytes()); err != nil {
		t.Fatalf("compress bundle: %v", err)
	}
	if err := brotliWriter.Close(); err != nil {
		t.Fatalf("close brotli writer: %v", err)
	}
	return bundle.Bytes()
}

func TestDiskAssetFSExtractsAndReusesCache(t *testing.T) {
	cacheRoot := t.TempDir()
	bundle := buildTestBundle(t, map[string]string{
		"index.html":         "<!doctype html>",
		"assets/main-abc.js": "console.log(1)",
		"assets/deep/x.css":  "body{}",
	})

	fsys, err := newDiskAssetFS(bundle, cacheRoot)
	if err != nil {
		t.Fatalf("newDiskAssetFS: %v", err)
	}
	closeIfCloser(t, fsys)
	data, err := fs.ReadFile(fsys, "assets/main-abc.js")
	if err != nil {
		t.Fatalf("read extracted asset: %v", err)
	}
	if string(data) != "console.log(1)" {
		t.Fatalf("asset content = %q", data)
	}
	if _, err := fs.Stat(fsys, "assets/deep/x.css"); err != nil {
		t.Fatalf("nested asset missing: %v", err)
	}

	// A second call must reuse the completed directory instead of extracting again.
	entries, err := os.ReadDir(filepath.Join(cacheRoot, "GoNavi"))
	if err != nil {
		t.Fatalf("read cache root: %v", err)
	}
	if len(entries) != 1 {
		t.Fatalf("cache dirs = %d, want 1", len(entries))
	}
	if fsys2, err := newDiskAssetFS(bundle, cacheRoot); err != nil {
		t.Fatalf("reuse cache: %v", err)
	} else {
		closeIfCloser(t, fsys2)
	}
}

func TestDiskAssetFSRejectsTraversalEntries(t *testing.T) {
	cacheRoot := t.TempDir()
	bundle := buildTestBundle(t, map[string]string{
		"../escape.txt": "nope",
		"ok.txt":        "ok",
	})
	fsys, err := newDiskAssetFS(bundle, cacheRoot)
	if err != nil {
		t.Fatalf("newDiskAssetFS: %v", err)
	}
	closeIfCloser(t, fsys)
	if _, err := fs.ReadFile(fsys, "ok.txt"); err != nil {
		t.Fatalf("expected valid file: %v", err)
	}
	if _, err := os.Stat(filepath.Join(cacheRoot, "escape.txt")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("traversal entry escaped the cache dir: %v", err)
	}
	if _, err := os.Stat(filepath.Join(cacheRoot, "..", "escape.txt")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("traversal entry escaped the cache root: %v", err)
	}
}

func TestDiskAssetFSReportsCorruptBundle(t *testing.T) {
	_, err := newDiskAssetFS([]byte("not brotli"), t.TempDir())
	if err == nil {
		t.Fatal("expected an error for a corrupt bundle")
	}
}

func TestPromotingAssetFSSwitchesActiveFilesystem(t *testing.T) {
	first := fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte("memory")}}
	second := fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte("disk")}}
	fsys := newPromotingAssetFS(first)

	data, err := fs.ReadFile(fsys, "index.html")
	if err != nil || string(data) != "memory" {
		t.Fatalf("initial read = %q, %v", string(data), err)
	}
	fsys.promote(second)
	data, err = fs.ReadFile(fsys, "index.html")
	if err != nil || string(data) != "disk" {
		t.Fatalf("promoted read = %q, %v", string(data), err)
	}
}

func TestLoadBundledAssetsServesMemoryBeforeBackgroundPromotion(t *testing.T) {
	cacheRoot := t.TempDir()
	switch runtime.GOOS {
	case "windows":
		t.Setenv("LocalAppData", cacheRoot)
	case "darwin":
		t.Setenv("HOME", cacheRoot)
	default:
		t.Setenv("XDG_CACHE_HOME", cacheRoot)
	}
	bundle := buildTestBundle(t, map[string]string{
		"index.html":         "<!doctype html>",
		"assets/main-abc.js": "console.log(1)",
	})
	fsys := loadBundledAssetsWithWarmDelay(bundle, time.Millisecond)
	closeIfCloser(t, fsys)
	data, err := fs.ReadFile(fsys, "index.html")
	if err != nil || string(data) != "<!doctype html>" {
		t.Fatalf("immediate memory read = %q, %v", string(data), err)
	}

	cacheDir, err := os.UserCacheDir()
	if err != nil {
		t.Fatalf("os.UserCacheDir: %v", err)
	}
	_, target := assetCachePaths(bundle, cacheDir)
	deadline := time.Now().Add(5 * time.Second)
	for !assetDirComplete(target) && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !assetDirComplete(target) {
		t.Fatalf("background extraction never completed at %s", target)
	}
	diskData, err := os.ReadFile(filepath.Join(target, "assets", "main-abc.js"))
	if err != nil || string(diskData) != "console.log(1)" {
		t.Fatalf("disk cache asset = %q, %v", string(diskData), err)
	}
}

func TestDiskAssetFSFallsBackAndHealsWhenCachedAssetDeleted(t *testing.T) {
	cacheRoot := t.TempDir()
	bundle := buildTestBundle(t, map[string]string{
		"index.html":                             "<!doctype html>",
		"assets/DataSyncWorkbench-18uNFBR7.css":  ".gn-data-sync-workbench{display:flex}",
		"assets/TableExportWorkbench-abc123.js":  "export default 1;",
	})

	fsys, err := newDiskAssetFS(bundle, cacheRoot)
	if err != nil {
		t.Fatalf("newDiskAssetFS: %v", err)
	}
	closeIfCloser(t, fsys)

	_, target := assetCachePaths(bundle, cacheRoot)
	cssPath := filepath.Join(target, "assets", "DataSyncWorkbench-18uNFBR7.css")
	if err := os.Remove(cssPath); err != nil {
		t.Fatalf("remove cached css: %v", err)
	}

	data, err := fs.ReadFile(fsys, "assets/DataSyncWorkbench-18uNFBR7.css")
	if err != nil {
		t.Fatalf("expected fallback read after single-file eviction, got error: %v", err)
	}
	if string(data) != ".gn-data-sync-workbench{display:flex}" {
		t.Fatalf("fallback css content = %q", string(data))
	}

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if restored, readErr := os.ReadFile(cssPath); readErr == nil && string(restored) == ".gn-data-sync-workbench{display:flex}" {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	restored, err := os.ReadFile(cssPath)
	if err != nil || string(restored) != ".gn-data-sync-workbench{display:flex}" {
		t.Fatalf("expected background heal to restore %s, got %q, %v", cssPath, string(restored), err)
	}

	// Missing paths outside the bundle must still return fs.ErrNotExist.
	if _, err := fs.ReadFile(fsys, "assets/does-not-exist.css"); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("expected fs.ErrNotExist for unknown path, got %v", err)
	}
}

func TestDiskAssetFSFallsBackWhenEntireCacheDirRemoved(t *testing.T) {
	cacheRoot := t.TempDir()
	bundle := buildTestBundle(t, map[string]string{
		"index.html":                            "<!doctype html>",
		"assets/DataSyncWorkbench-18uNFBR7.css": ".gn-data-sync-workbench{color:red}",
	})

	fsys, err := newDiskAssetFS(bundle, cacheRoot)
	if err != nil {
		t.Fatalf("newDiskAssetFS: %v", err)
	}
	closeIfCloser(t, fsys)

	_, target := assetCachePaths(bundle, cacheRoot)
	if runtime.GOOS != "windows" {
		// On macOS/Linux, cache cleaners or another build can unlink the live cache directory.
		if err := os.RemoveAll(target); err != nil {
			t.Fatalf("remove live cache dir: %v", err)
		}
		data, err := fs.ReadFile(fsys, "assets/DataSyncWorkbench-18uNFBR7.css")
		if err != nil {
			t.Fatalf("expected fallback read after whole-dir removal, got error: %v", err)
		}
		if string(data) != ".gn-data-sync-workbench{color:red}" {
			t.Fatalf("fallback css content = %q", string(data))
		}
		deadline := time.Now().Add(5 * time.Second)
		for !assetDirComplete(target) && time.Now().Before(deadline) {
			time.Sleep(15 * time.Millisecond)
		}
		if !assetDirComplete(target) {
			t.Fatalf("expected cache dir %s to be recreated", target)
		}
	}
}

func TestRemoveStaleAssetDirsSkipsActiveInstanceCache(t *testing.T) {
	cacheRoot := t.TempDir()
	bundleOld := buildTestBundle(t, map[string]string{
		"index.html":                            "<!doctype html><title>old</title>",
		"assets/DataSyncWorkbench-18uNFBR7.css": ".old{display:block}",
	})
	bundleNew := buildTestBundle(t, map[string]string{
		"index.html":                            "<!doctype html><title>new</title>",
		"assets/DataSyncWorkbench-B38QBcKG.css": ".new{display:grid}",
	})

	oldFS, err := newDiskAssetFS(bundleOld, cacheRoot)
	if err != nil {
		t.Fatalf("newDiskAssetFS(old): %v", err)
	}
	base, oldTarget := assetCachePaths(bundleOld, cacheRoot)
	_, newTarget := assetCachePaths(bundleNew, cacheRoot)

	// Launching another version concurrently must not wipe the running instance's cache dir.
	newFS, err := newDiskAssetFS(bundleNew, cacheRoot)
	if err != nil {
		t.Fatalf("newDiskAssetFS(new): %v", err)
	}
	closeIfCloser(t, newFS)

	// Exercise removeStaleAssetDirs synchronously so we do not depend on goroutine timing.
	removeStaleAssetDirs(base, filepath.Base(newTarget))

	if _, err := os.Stat(filepath.Join(oldTarget, "assets", "DataSyncWorkbench-18uNFBR7.css")); err != nil {
		t.Fatalf("active instance cache file was deleted by stale cleanup: %v", err)
	}

	// Once the old instance exits (releases its cache lock), stale cleanup must reclaim it.
	if closer, ok := oldFS.(io.Closer); ok {
		if err := closer.Close(); err != nil {
			t.Fatalf("close oldFS: %v", err)
		}
	}
	removeStaleAssetDirs(base, filepath.Base(newTarget))
	if _, err := os.Stat(oldTarget); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected unused stale cache dir %s to be removed after release, stat err = %v", oldTarget, err)
	}
}

func TestLoadBundledAssetsHealsWarmCacheWithOrphanCompleteMarker(t *testing.T) {
	cacheRoot := t.TempDir()
	switch runtime.GOOS {
	case "windows":
		t.Setenv("LocalAppData", cacheRoot)
	case "darwin":
		t.Setenv("HOME", cacheRoot)
	default:
		t.Setenv("XDG_CACHE_HOME", cacheRoot)
	}
	bundle := buildTestBundle(t, map[string]string{
		"index.html":                            "<!doctype html>",
		"assets/DataSyncWorkbench-18uNFBR7.css": ".healed{opacity:1}",
	})
	cacheDir, err := os.UserCacheDir()
	if err != nil {
		t.Fatalf("os.UserCacheDir: %v", err)
	}
	_, target := assetCachePaths(bundle, cacheDir)
	if err := os.MkdirAll(target, 0o755); err != nil {
		t.Fatalf("mkdir corrupt cache: %v", err)
	}
	// Simulate a cache cleaner removing assets/* while leaving the hidden .complete marker behind.
	if err := os.WriteFile(filepath.Join(target, assetCacheMarker), nil, 0o644); err != nil {
		t.Fatalf("write orphan marker: %v", err)
	}

	fsys := loadBundledAssetsWithWarmDelay(bundle, time.Millisecond)
	closeIfCloser(t, fsys)

	data, err := fs.ReadFile(fsys, "assets/DataSyncWorkbench-18uNFBR7.css")
	if err != nil {
		t.Fatalf("expected resilient read from corrupt warm cache, got: %v", err)
	}
	if string(data) != ".healed{opacity:1}" {
		t.Fatalf("healed css content = %q", string(data))
	}
}

func TestDiskAssetFSConcurrentReadsDuringCacheEviction(t *testing.T) {
	cacheRoot := t.TempDir()
	bundle := buildTestBundle(t, map[string]string{
		"index.html":                            "<!doctype html>",
		"assets/DataSyncWorkbench-18uNFBR7.css": ".concurrent{display:flex}",
		"assets/TableExportWorkbench-abc.js":    "export const ok = true;",
	})

	fsys, err := newDiskAssetFS(bundle, cacheRoot)
	if err != nil {
		t.Fatalf("newDiskAssetFS: %v", err)
	}
	closeIfCloser(t, fsys)

	_, target := assetCachePaths(bundle, cacheRoot)
	if err := os.Remove(filepath.Join(target, "assets", "DataSyncWorkbench-18uNFBR7.css")); err != nil {
		t.Fatalf("remove css: %v", err)
	}

	var wg sync.WaitGroup
	errs := make(chan error, 16)
	for range 16 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			data, readErr := fs.ReadFile(fsys, "assets/DataSyncWorkbench-18uNFBR7.css")
			if readErr != nil {
				errs <- readErr
				return
			}
			if string(data) != ".concurrent{display:flex}" {
				errs <- errors.New("unexpected css payload")
			}
		}()
	}
	wg.Wait()
	close(errs)
	for readErr := range errs {
		t.Fatalf("concurrent fallback read failed: %v", readErr)
	}
}
