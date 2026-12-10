//go:build windows && wails3

package nativewindow

import (
	"golang.org/x/sys/windows"
)

var kernel32SetDefaultDllDirectories = windows.NewLazySystemDLL("kernel32.dll").NewProc("SetDefaultDllDirectories")

func preparePluginChildPlatform(string) error {
	// SetDefaultDllDirectories requires KB2533623 on Windows 7 SP1; degrade
	// cleanly when the export is absent instead of blocking plugin windows.
	if kernel32SetDefaultDllDirectories.Find() != nil {
		return nil
	}
	return windows.SetDefaultDllDirectories(
		windows.LOAD_LIBRARY_SEARCH_SYSTEM32 | windows.LOAD_LIBRARY_SEARCH_APPLICATION_DIR,
	)
}
