//go:build unix

package frontend

import (
	"errors"
	"io"
	"os"
	"path/filepath"

	"golang.org/x/sys/unix"
)

type assetDirLock struct {
	file *os.File
}

func (l *assetDirLock) Close() error {
	if l == nil || l.file == nil {
		return nil
	}
	fd := int(l.file.Fd())
	_ = unix.Flock(fd, unix.LOCK_UN)
	err := l.file.Close()
	l.file = nil
	return err
}

// acquireAssetDirLock takes a non-blocking shared flock on the cache directory's
// .complete marker so sibling GoNavi processes on macOS/Linux do not unlink this
// version's assets while this instance is still serving lazy chunks from disk.
func acquireAssetDirLock(target string) io.Closer {
	markerPath := filepath.Join(target, assetCacheMarker)
	file, err := os.Open(markerPath)
	if err != nil {
		return nil
	}
	if err := unix.Flock(int(file.Fd()), unix.LOCK_SH|unix.LOCK_NB); err != nil {
		_ = file.Close()
		return nil
	}
	return &assetDirLock{file: file}
}

// removeStaleAssetDirIfUnused deletes dir only when no running GoNavi process
// holds a shared lock on its .complete marker. On POSIX systems, os.RemoveAll
// would otherwise unlink files out from under a live process.
func removeStaleAssetDirIfUnused(dir string) {
	markerPath := filepath.Join(dir, assetCacheMarker)
	file, err := os.Open(markerPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			_ = os.RemoveAll(dir)
		}
		return
	}
	defer file.Close()

	if err := unix.Flock(int(file.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		if errors.Is(err, unix.ENOSYS) || errors.Is(err, unix.EOPNOTSUPP) {
			_ = os.RemoveAll(dir)
		}
		return
	}
	defer func() {
		_ = unix.Flock(int(file.Fd()), unix.LOCK_UN)
	}()

	_ = os.RemoveAll(dir)
}
