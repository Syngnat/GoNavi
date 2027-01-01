package frontend

import (
	"archive/tar"
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sync"
	"time"

	"github.com/andybalholm/brotli"
)

const (
	assetCacheStaleGlob         = ".stale-"
	assetCacheHealRetryCooldown = 30 * time.Second
)

var (
	_ fs.FS         = (*resilientDiskAssetFS)(nil)
	_ fs.ReadFileFS = (*resilientDiskAssetFS)(nil)
	_ fs.ReadDirFS  = (*resilientDiskAssetFS)(nil)
	_ fs.StatFS     = (*resilientDiskAssetFS)(nil)
	_ io.Closer     = (*resilientDiskAssetFS)(nil)
)

// resilientDiskAssetFS 优先从磁盘缓存目录提供前端资源，保持常驻堆占用最低；
// 当缓存目录或单个文件被外部清理工具/多实例误删时，按需回退到内置 tar.br 包
// 并后台自愈重建磁盘缓存，重建完成后释放临时内存副本。
type resilientDiskAssetFS struct {
	bundle []byte
	base   string
	target string

	pathsOnce sync.Once
	paths     map[string]struct{}

	mu          sync.RWMutex
	disk        fs.FS
	fallback    *bundleAssetFS
	lockCloser  io.Closer
	healing     bool
	healRetryAt time.Time
	closed      bool
	healWG      sync.WaitGroup
}

func newResilientDiskAssetFS(bundle []byte, base, target string) *resilientDiskAssetFS {
	return &resilientDiskAssetFS{
		bundle:     bundle,
		base:       base,
		target:     target,
		disk:       os.DirFS(target),
		lockCloser: acquireAssetDirLock(target),
	}
}

func (r *resilientDiskAssetFS) Close() error {
	r.mu.Lock()
	r.closed = true
	lockCloser := r.lockCloser
	r.lockCloser = nil
	r.mu.Unlock()

	r.healWG.Wait()

	r.mu.Lock()
	if r.lockCloser != nil {
		if lockCloser == nil {
			lockCloser = r.lockCloser
		} else {
			_ = r.lockCloser.Close()
		}
		r.lockCloser = nil
	}
	r.mu.Unlock()

	if lockCloser != nil {
		return lockCloser.Close()
	}
	return nil
}

func (r *resilientDiskAssetFS) currentDisk() fs.FS {
	r.mu.RLock()
	disk := r.disk
	r.mu.RUnlock()
	return disk
}

func (r *resilientDiskAssetFS) bundleContains(name string) bool {
	r.pathsOnce.Do(func() {
		r.paths = scanBundlePaths(r.bundle)
	})
	_, ok := r.paths[name]
	return ok
}

func (r *resilientDiskAssetFS) ensureFallbackAndHeal() *bundleAssetFS {
	r.mu.Lock()
	fb := r.fallback
	if fb == nil {
		fb = newBundleAssetFS(r.bundle)
		r.fallback = fb
	}
	shouldHeal := !r.closed && !r.healing && !time.Now().Before(r.healRetryAt)
	if shouldHeal {
		r.healing = true
		r.healWG.Add(1)
	}
	r.mu.Unlock()

	if shouldHeal {
		go r.healDiskCache()
	}
	return fb
}

func (r *resilientDiskAssetFS) healDiskCache() {
	defer r.healWG.Done()

	// 先释放当前目录锁：Windows 上持有 .complete 句柄会阻止替换损坏目录。
	r.mu.Lock()
	if r.closed {
		r.healing = false
		r.mu.Unlock()
		return
	}
	oldLock := r.lockCloser
	r.lockCloser = nil
	r.mu.Unlock()
	if oldLock != nil {
		_ = oldLock.Close()
	}

	err := replaceBundleDir(r.bundle, r.base, r.target)

	r.mu.Lock()
	defer r.mu.Unlock()
	r.healing = false
	if r.closed {
		return
	}
	if err != nil {
		r.healRetryAt = time.Now().Add(assetCacheHealRetryCooldown)
		return
	}
	r.disk = os.DirFS(r.target)
	r.lockCloser = acquireAssetDirLock(r.target)
	r.healRetryAt = time.Time{}
	// 磁盘缓存已恢复，释放回退阶段解压的内存包避免长期占堆。
	r.fallback = nil
}

func (r *resilientDiskAssetFS) Open(name string) (fs.File, error) {
	if !fs.ValidPath(name) {
		return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrInvalid}
	}
	if disk := r.currentDisk(); disk != nil {
		file, err := disk.Open(name)
		if err == nil {
			return file, nil
		}
		if !r.bundleContains(name) {
			return nil, err
		}
	} else if !r.bundleContains(name) {
		return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrNotExist}
	}
	return r.ensureFallbackAndHeal().Open(name)
}

func (r *resilientDiskAssetFS) ReadFile(name string) ([]byte, error) {
	if !fs.ValidPath(name) {
		return nil, &fs.PathError{Op: "readfile", Path: name, Err: fs.ErrInvalid}
	}
	if disk := r.currentDisk(); disk != nil {
		data, err := fs.ReadFile(disk, name)
		if err == nil {
			return data, nil
		}
		if !r.bundleContains(name) {
			return nil, err
		}
	} else if !r.bundleContains(name) {
		return nil, &fs.PathError{Op: "readfile", Path: name, Err: fs.ErrNotExist}
	}
	return fs.ReadFile(r.ensureFallbackAndHeal(), name)
}

func (r *resilientDiskAssetFS) ReadDir(name string) ([]fs.DirEntry, error) {
	if !fs.ValidPath(name) {
		return nil, &fs.PathError{Op: "readdir", Path: name, Err: fs.ErrInvalid}
	}
	if disk := r.currentDisk(); disk != nil {
		entries, err := fs.ReadDir(disk, name)
		if err == nil {
			return entries, nil
		}
		if !r.bundleContains(name) {
			return nil, err
		}
	} else if !r.bundleContains(name) {
		return nil, &fs.PathError{Op: "readdir", Path: name, Err: fs.ErrNotExist}
	}
	return fs.ReadDir(r.ensureFallbackAndHeal(), name)
}

func (r *resilientDiskAssetFS) Stat(name string) (fs.FileInfo, error) {
	if !fs.ValidPath(name) {
		return nil, &fs.PathError{Op: "stat", Path: name, Err: fs.ErrInvalid}
	}
	if disk := r.currentDisk(); disk != nil {
		info, err := fs.Stat(disk, name)
		if err == nil {
			return info, nil
		}
		if !r.bundleContains(name) {
			return nil, err
		}
	} else if !r.bundleContains(name) {
		return nil, &fs.PathError{Op: "stat", Path: name, Err: fs.ErrNotExist}
	}
	return fs.Stat(r.ensureFallbackAndHeal(), name)
}

// scanBundlePaths 仅扫描 tar 头构造合法路径集合，不保留任何文件内容，
// 避免外部请求不存在路径时触发整包解压。
func scanBundlePaths(bundle []byte) map[string]struct{} {
	paths := map[string]struct{}{".": {}}
	reader := tar.NewReader(brotli.NewReader(bytes.NewReader(bundle)))
	for {
		header, err := reader.Next()
		if errors.Is(err, io.EOF) {
			return paths
		}
		if err != nil {
			return paths
		}
		if header.Typeflag != tar.TypeReg {
			continue
		}
		name := path.Clean(header.Name)
		if !fs.ValidPath(name) || name == "." {
			continue
		}
		paths[name] = struct{}{}
		for dir := path.Dir(name); dir != "."; dir = path.Dir(dir) {
			paths[dir] = struct{}{}
		}
	}
}

// replaceBundleDir 在缓存目录被删除或部分损坏（含残留 .complete 标记）时重建目标目录。
func replaceBundleDir(bundle []byte, base, target string) error {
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
	if err := os.Rename(temp, target); err == nil {
		return nil
	}

	// 目标目录仍存在（例如仅个别资源文件被删但 .complete 仍在）：先原子移走旧目录再换入新目录。
	stale := filepath.Join(base, assetCacheStaleGlob+fmt.Sprintf("%d-%d", os.Getpid(), time.Now().UnixNano()))
	if renameErr := os.Rename(target, stale); renameErr == nil {
		defer os.RemoveAll(stale)
		if err := os.Rename(temp, target); err == nil {
			return nil
		}
		_ = os.Rename(stale, target)
	}

	// 若 Windows 上同版本另一实例正占用目录导致无法整体换名，退化为原地补写缺失文件。
	if err := writeBundleFiles(bundle, target); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(target, assetCacheMarker), nil, 0o644); err != nil {
		return fmt.Errorf("refresh asset cache marker: %w", err)
	}
	return nil
}
