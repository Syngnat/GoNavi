//go:build windows

package frontend

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows"
)

type assetDirLock struct {
	file *os.File
}

func (l *assetDirLock) Close() error {
	if l == nil || l.file == nil {
		return nil
	}
	var ov windows.Overlapped
	_ = windows.UnlockFileEx(windows.Handle(l.file.Fd()), 0, 1, 0, &ov)
	err := l.file.Close()
	l.file = nil
	return err
}

// acquireAssetDirLock keeps an open shared-locked handle on .complete so another
// GoNavi instance does not remove this cache directory while this process serves
// from it.
func acquireAssetDirLock(target string) io.Closer {
	markerPath := filepath.Join(target, assetCacheMarker)
	file, err := os.Open(markerPath)
	if err != nil {
		return nil
	}
	var ov windows.Overlapped
	if err := windows.LockFileEx(
		windows.Handle(file.Fd()),
		windows.LOCKFILE_FAIL_IMMEDIATELY,
		0,
		1,
		0,
		&ov,
	); err != nil {
		_ = file.Close()
		return nil
	}
	return &assetDirLock{file: file}
}

// removeStaleAssetDirIfUnused checks that no live process holds a shared lock on
// .complete before removing dir. After releasing our probe handle, it atomically
// renames dir aside before deleting so a concurrent instance opening any file in
// dir makes the rename fail cleanly instead of half-deleting assets.
func removeStaleAssetDirIfUnused(dir string) {
	markerPath := filepath.Join(dir, assetCacheMarker)
	file, err := os.OpenFile(markerPath, os.O_RDWR, 0)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			removeDirViaAtomicRename(dir)
		}
		return
	}
	var ov windows.Overlapped
	lockErr := windows.LockFileEx(
		windows.Handle(file.Fd()),
		windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY,
		0,
		1,
		0,
		&ov,
	)
	if lockErr != nil {
		_ = file.Close()
		return
	}
	_ = windows.UnlockFileEx(windows.Handle(file.Fd()), 0, 1, 0, &ov)
	_ = file.Close()
	removeDirViaAtomicRename(dir)
}

func removeDirViaAtomicRename(dir string) {
	stale := filepath.Join(
		filepath.Dir(dir),
		fmt.Sprintf("%s%s-%d-%d", assetCacheStaleGlob, filepath.Base(dir), os.Getpid(), time.Now().UnixNano()),
	)
	if err := os.Rename(dir, stale); err != nil {
		return
	}
	_ = os.RemoveAll(stale)
}
