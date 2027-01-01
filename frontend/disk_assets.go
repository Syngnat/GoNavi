package frontend

import (
	"archive/tar"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/andybalholm/brotli"
)

const (
	assetCacheDirName   = "frontend-assets"
	assetCacheMarker    = ".complete"
	assetCacheTempGlob  = ".tmp-"
	assetCacheDirPrefix = "frontend-assets-"
)

const assetCacheWarmDelay = 1500 * time.Millisecond

// loadBundledAssets serves cached versions from disk so browsers read through
// the OS page cache without keeping the decompressed bundle resident. When a
// version cache is missing, it serves from memory immediately and promotes to
// disk in the background so upgrades don't block on hundreds of file writes.
// Any extraction problem falls back to the in-memory FS.
func loadBundledAssets(bundle []byte) fs.FS {
	return loadBundledAssetsWithWarmDelay(bundle, assetCacheWarmDelay)
}

// loadBundledAssetsWithWarmDelay lets tests exercise background promotion
// without waiting for the production warm-up delay or mutating package state.
func loadBundledAssetsWithWarmDelay(bundle []byte, warmDelay time.Duration) fs.FS {
	cacheRoot, err := os.UserCacheDir()
	if err == nil && strings.TrimSpace(cacheRoot) != "" {
		base, target := assetCachePaths(bundle, cacheRoot)
		if assetDirComplete(target) {
			fsys := newResilientDiskAssetFS(bundle, base, target)
			go removeStaleAssetDirs(base, filepath.Base(target))
			return fsys
		}
		// 首次解压主要耗时在串行写数百个小文件；先在内存中解析（约 0.1s）
		// 立即提供资源，再由后台把同一份包写入下一轮可复用的磁盘缓存。
		memoryFS := newBundleAssetFS(bundle)
		<-memoryFS.ready
		fsys := newPromotingAssetFS(memoryFS)
		fsys.promoteWG.Add(1)
		go func() {
			defer fsys.promoteWG.Done()
			// 首屏加载和 JS 解析优先；延迟写盘避免数百个小文件与首屏资源抢磁盘。
			// Promotion is best-effort: memory FS remains valid if writing fails
			// or the process exits before the cache marker is published.
			timer := time.NewTimer(warmDelay)
			defer timer.Stop()
			select {
			case <-timer.C:
			case <-fsys.closedCh:
				return
			}
			if err := extractBundleToDir(bundle, base, target); err != nil {
				return
			}
			diskFS := newResilientDiskAssetFS(bundle, base, target)
			if !fsys.promote(diskFS) {
				_ = diskFS.Close()
				return
			}
			removeStaleAssetDirs(base, filepath.Base(target))
		}()
		return fsys
	}
	return newBundleAssetFS(bundle)
}

func assetCachePaths(bundle []byte, cacheRoot string) (base, target string) {
	sum := sha256.Sum256(bundle)
	version := hex.EncodeToString(sum[:8])
	base = filepath.Join(cacheRoot, "GoNavi")
	target = filepath.Join(base, assetCacheDirPrefix+version)
	return base, target
}

// promotingAssetFS 在磁盘缓存尚未写完时从内存提供资源，写完后原子切换到
// 磁盘目录，释放对整包内存文件的引用。每个调用先取当前目标再释放锁，避免
// 切换瞬间阻塞或并发访问旧 FS。
type promotingAssetFS struct {
	mu        sync.RWMutex
	active    fs.FS
	closed    bool
	closeOnce sync.Once
	closeErr  error
	closedCh  chan struct{}
	promoteWG sync.WaitGroup
}

func newPromotingAssetFS(initial fs.FS) *promotingAssetFS {
	return &promotingAssetFS{
		active:   initial,
		closedCh: make(chan struct{}),
	}
}

func (p *promotingAssetFS) promote(next fs.FS) bool {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return false
	}
	p.active = next
	p.mu.Unlock()
	return true
}

func (p *promotingAssetFS) Close() error {
	p.closeOnce.Do(func() {
		close(p.closedCh)
		p.mu.Lock()
		p.closed = true
		active := p.active
		p.mu.Unlock()
		p.promoteWG.Wait()
		if closer, ok := active.(io.Closer); ok {
			p.closeErr = closer.Close()
		}
	})
	return p.closeErr
}

func (p *promotingAssetFS) current() fs.FS {
	p.mu.RLock()
	active := p.active
	p.mu.RUnlock()
	return active
}

func (p *promotingAssetFS) Open(name string) (fs.File, error) {
	return p.current().Open(name)
}

func (p *promotingAssetFS) ReadFile(name string) ([]byte, error) {
	return fs.ReadFile(p.current(), name)
}

func (p *promotingAssetFS) ReadDir(name string) ([]fs.DirEntry, error) {
	return fs.ReadDir(p.current(), name)
}

func (p *promotingAssetFS) Stat(name string) (fs.FileInfo, error) {
	return fs.Stat(p.current(), name)
}

// newDiskAssetFS extracts the bundle into <cacheRoot>/GoNavi/frontend-assets-
// <content hash> and returns a filesystem rooted there. The content hash makes
// upgrades and multiple installs side-effect free: an existing directory is
// reused without touching the files.
func newDiskAssetFS(bundle []byte, cacheRoot string) (fs.FS, error) {
	base, target := assetCachePaths(bundle, cacheRoot)

	if assetDirComplete(target) {
		fsys := newResilientDiskAssetFS(bundle, base, target)
		go removeStaleAssetDirs(base, filepath.Base(target))
		return fsys, nil
	}
	if err := extractBundleToDir(bundle, base, target); err != nil {
		return nil, err
	}
	fsys := newResilientDiskAssetFS(bundle, base, target)
	go removeStaleAssetDirs(base, filepath.Base(target))
	return fsys, nil
}

func assetDirComplete(dir string) bool {
	info, err := os.Lstat(filepath.Join(dir, assetCacheMarker))
	return err == nil && info.Mode().IsRegular()
}

func extractBundleToDir(bundle []byte, base, target string) error {
	if err := os.MkdirAll(base, 0o755); err != nil {
		return fmt.Errorf("create asset cache root: %w", err)
	}
	temp := filepath.Join(base, assetCacheTempGlob+fmt.Sprintf("%d-%d", os.Getpid(), time.Now().UnixNano()))
	if err := os.MkdirAll(temp, 0o755); err != nil {
		return fmt.Errorf("create asset cache temp dir: %w", err)
	}
	defer os.RemoveAll(temp)

	if err := writeBundleFiles(bundle, temp); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(temp, assetCacheMarker), nil, 0o644); err != nil {
		return fmt.Errorf("write asset cache marker: %w", err)
	}
	if err := os.Rename(temp, target); err != nil {
		// Another process may have extracted the same version concurrently.
		if assetDirComplete(target) {
			return nil
		}
		// A previous run may have crashed mid-extraction and left an
		// incomplete directory behind; replace it once.
		if removeErr := os.RemoveAll(target); removeErr == nil {
			if retryErr := os.Rename(temp, target); retryErr == nil {
				return nil
			}
		}
		return fmt.Errorf("publish asset cache: %w", err)
	}
	return nil
}

func writeBundleFiles(bundle []byte, dir string) error {
	reader := tar.NewReader(brotli.NewReader(bytes.NewReader(bundle)))
	for {
		header, err := reader.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("read asset bundle: %w", err)
		}
		if header.Typeflag != tar.TypeReg {
			continue
		}
		name := path.Clean(header.Name)
		if !fs.ValidPath(name) || name == "." {
			continue
		}
		target := filepath.Join(dir, filepath.FromSlash(name))
		if !strings.HasPrefix(target, dir+string(filepath.Separator)) {
			return fmt.Errorf("asset path escapes cache dir: %q", header.Name)
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return fmt.Errorf("create asset dir for %q: %w", name, err)
		}
		file, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			return fmt.Errorf("create asset file %q: %w", name, err)
		}
		_, copyErr := io.Copy(file, reader)
		closeErr := file.Close()
		if copyErr != nil {
			return fmt.Errorf("write asset file %q: %w", name, copyErr)
		}
		if closeErr != nil {
			return fmt.Errorf("close asset file %q: %w", name, closeErr)
		}
	}
}

// removeStaleAssetDirs drops cache directories from other bundle versions that
// are no longer locked by any running instance.
func removeStaleAssetDirs(base, current string) {
	entries, err := os.ReadDir(base)
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if !entry.IsDir() || name == current || !strings.HasPrefix(name, assetCacheDirPrefix) {
			continue
		}
		removeStaleAssetDirIfUnused(filepath.Join(base, name))
	}
}
