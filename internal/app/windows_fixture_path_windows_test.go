//go:build windows

package app

import (
	"os"
	"testing"

	"golang.org/x/sys/windows"
)

// COM resolves shortcut paths to long names, while Go may inherit an 8.3 TEMP
// path. Compare the same canonical spelling without weakening target checks.
func windowsCanonicalFixtureDirectory(t *testing.T) string {
	t.Helper()
	directory := t.TempDir()
	source, err := windows.UTF16PtrFromString(directory)
	if err != nil {
		t.Fatal(err)
	}
	buffer := make([]uint16, 32768)
	size, err := windows.GetLongPathName(source, &buffer[0], uint32(len(buffer)))
	if err != nil || size == 0 || int(size) >= len(buffer) {
		t.Fatalf("canonicalize fixture directory: size=%d err=%v", size, err)
	}
	return windows.UTF16ToString(buffer[:size])
}

// os.Stat on Windows stores the path and resolves the file ID lazily inside
// os.SameFile. Reading the identity through an open handle snapshots it before
// the target path can be replaced, so same-path comparisons remain meaningful.
func windowsTestFileIdentity(t *testing.T, path string) os.FileInfo {
	t.Helper()
	file, err := os.Open(path)
	if err != nil {
		t.Fatalf("open %s for file identity: %v", path, err)
	}
	info, statErr := file.Stat()
	closeErr := file.Close()
	if statErr != nil {
		t.Fatalf("stat open handle for %s: %v", path, statErr)
	}
	if closeErr != nil {
		t.Fatalf("close %s after identity snapshot: %v", path, closeErr)
	}
	return info
}
