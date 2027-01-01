//go:build windows && wails3

package main

import (
	"log"
	"os"
	"path/filepath"
	"sync"
	"unsafe"

	"GoNavi-Wails/internal/appdata"
	"GoNavi-Wails/internal/logger"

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
	report := formatStartupFailureReport(stage, detail, browserPath, stack)
	logger.Errorf("启动失败：场景=桌面应用启动 | 操作=初始化桌面运行时 | 结果=失败 | 失败阶段=%s | 初步判断=桌面运行时发生未恢复错误或崩溃 | 建议=查看下方堆栈与错误详情定位根因\n%s", stage, report)
	log.Printf("startup failure [%s]: %s (webview2=%q)\n%s", stage, detail, browserPath, string(stack))
	startupFailureReportOnce.Do(func() {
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
