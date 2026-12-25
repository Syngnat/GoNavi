//go:build windows && wails3

package main

import (
	"os"
	"path/filepath"
	"sync"
	"unsafe"

	"GoNavi-Wails/internal/appdata"

	"golang.org/x/sys/windows"
)

const (
	mbOK        = 0x00000000
	mbIconError = 0x00000010
)

var startupFailureReportOnce sync.Once

// reportStartupFailure records startup crashes and fatal Wails initialization
// errors to disk and displays a native Win32 dialog. Windows GUI builds
// (-H windowsgui) have no attached stderr, so without this guard an unhandled
// panic or fatal init error exits silently with no visible feedback.
func reportStartupFailure(stage, detail, browserPath string, stack []byte) {
	startupFailureReportOnce.Do(func() {
		report := formatStartupFailureReport(stage, detail, browserPath, stack)
		logPath := writeStartupFailureLog(startupFailureLogCandidates(), report)
		title, body := startupFailureDialogText(isChineseWindowsUI(), detail, logPath)
		titlePtr, _ := windows.UTF16PtrFromString(title)
		bodyPtr, _ := windows.UTF16PtrFromString(body)
		_, _, _ = preflightMessageBoxW.Call(
			0,
			uintptr(unsafe.Pointer(bodyPtr)),
			uintptr(unsafe.Pointer(titlePtr)),
			uintptr(mbOK|mbIconError),
		)
	})
}

func startupFailureLogCandidates() []string {
	candidates := make([]string, 0, 3)
	if root := appdata.MustResolveActiveRoot(); root != "" {
		candidates = append(candidates, filepath.Join(root, "logs", "startup-error.log"))
	}
	if exe, err := os.Executable(); err == nil && exe != "" {
		candidates = append(candidates, filepath.Join(filepath.Dir(exe), "GoNavi-startup-error.log"))
	}
	if tempDir := os.TempDir(); tempDir != "" {
		candidates = append(candidates, filepath.Join(tempDir, "GoNavi-startup-error.log"))
	}
	return candidates
}
