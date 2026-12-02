//go:build wails3

package main

import (
	"net/url"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"

	"GoNavi-Wails/internal/deeplink"
	"GoNavi-Wails/internal/logger"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	frontendReadyEvent         = "gonavi:frontend-ready"
	deepLinkWakeEvent          = "gonavi:deeplink:ai-login"
	deepLinkPluginInstallEvent = "gonavi:deeplink:plugin-install"
)

// wailsFileAssociations lists extensions Wails v3 checks via exact slices.Contains
// on Windows/Linux cold starts when emitting ApplicationOpenedWithFile.
var wailsFileAssociations = []string{".sql", ".SQL"}

var (
	// pendingMu guards the readiness flag and both replay queues. The frontend
	// emits gonavi:frontend-ready after its listeners are registered; any event
	// queued before that is replayed, and WindowRuntimeReady (every reload)
	// clears the flag again.
	pendingMu        sync.Mutex
	frontendReady    bool
	pendingOpenFiles []string
	startupOpenFiles map[string]struct{}
	pendingDeepLinks []string
)

func isSQLFilePath(value string) bool {
	return strings.HasSuffix(strings.ToLower(strings.TrimSpace(value)), ".sql")
}

func sqlFileArgs(args []string) []string {
	files := make([]string, 0, len(args))
	for _, arg := range args {
		candidate := strings.TrimSpace(arg)
		if strings.HasPrefix(strings.ToLower(candidate), "file://") {
			candidate = fileURLPath(candidate)
		}
		if isSQLFilePath(candidate) {
			files = append(files, candidate)
		}
	}
	return dedupeStrings(files)
}

// fileURLPath converts a file:// URI delivered by %u desktop entries into a
// local path. Windows file URLs use a leading slash before the drive letter.
func fileURLPath(raw string) string {
	parsed, err := url.Parse(raw)
	if err != nil || !strings.EqualFold(parsed.Scheme, "file") {
		return raw
	}
	if parsed.Host != "" && !strings.EqualFold(parsed.Host, "localhost") {
		return raw
	}
	path := parsed.Path
	if unescaped, err := url.PathUnescape(path); err == nil {
		path = unescaped
	}
	if runtime.GOOS == "windows" && len(path) >= 3 && path[0] == '/' && path[2] == ':' {
		path = path[1:]
	}
	return path
}

func dedupeStrings(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	return result
}

// openedFilePaths merges the two shapes Wails v3 uses for file-open events.
// A normal "Open With" launch sets Filename for the single file; OpenedFiles
// is reserved for the multi-file form. Reading only one silently drops Finder
// hand-offs on macOS.
func openedFilePaths(filename string, openedFiles []string) []string {
	paths := append([]string(nil), openedFiles...)
	paths = append(paths, filename)
	return dedupeStrings(paths)
}

// emitOpenFilesLocked runs under pendingMu so a concurrent reload cannot clear
// the queue between the readiness check and the emit.
func emitOpenFilesLocked(app *application.App, files []string) {
	if app == nil {
		return
	}
	for _, path := range files {
		app.Event.Emit("gonavi:open-file", map[string]string{"path": path})
	}
}

func openFileKey(path string, caseInsensitive bool) string {
	cleaned := filepath.Clean(strings.TrimSpace(path))
	if caseInsensitive {
		return strings.ToLower(cleaned)
	}
	return cleaned
}

// wailsMayEmitColdStartFileEvent mirrors Wails v3's cold-start ApplicationOpenedWithFile
// condition (single non-URL arg whose exact extension is in FileAssociations on
// non-macOS hosts) so startup deduplication never leaves orphaned keys behind.
func wailsMayEmitColdStartFileEvent(rawArgs []string, goos string) bool {
	if goos == "darwin" || len(rawArgs) != 1 {
		return false
	}
	arg1 := rawArgs[0]
	if strings.Contains(arg1, "://") {
		return false
	}
	return slices.Contains(wailsFileAssociations, filepath.Ext(arg1))
}

// queueStartupOpenFiles queues .sql paths passed via os.Args at cold start and
// records them only when Wails may emit a redundant ApplicationOpenedWithFile event.
func queueStartupOpenFiles(rawArgs []string, goos string) {
	files := sqlFileArgs(rawArgs)
	if len(files) == 0 {
		return
	}
	recordDuplicate := wailsMayEmitColdStartFileEvent(rawArgs, goos)
	caseInsensitive := goos == "windows"

	pendingMu.Lock()
	defer pendingMu.Unlock()
	if recordDuplicate {
		if startupOpenFiles == nil {
			startupOpenFiles = make(map[string]struct{}, len(files))
		}
		for _, file := range files {
			startupOpenFiles[openFileKey(file, caseInsensitive)] = struct{}{}
		}
	}
	pendingOpenFiles = dedupeStrings(append(pendingOpenFiles, files...))
}

// queueOrOpenNativeFiles handles ApplicationOpenedWithFile events, skipping any
// path already queued from cold-start os.Args once and reporting whether a file
// open event was actually dispatched to a ready frontend.
func queueOrOpenNativeFiles(app *application.App, paths []string, caseInsensitive bool) bool {
	files := sqlFileArgs(paths)
	if len(files) == 0 {
		return false
	}
	pendingMu.Lock()
	defer pendingMu.Unlock()
	filtered := make([]string, 0, len(files))
	for _, file := range files {
		key := openFileKey(file, caseInsensitive)
		if _, seen := startupOpenFiles[key]; seen {
			delete(startupOpenFiles, key)
			continue
		}
		filtered = append(filtered, file)
	}
	if len(filtered) == 0 {
		return false
	}
	if !frontendReady {
		pendingOpenFiles = dedupeStrings(append(pendingOpenFiles, filtered...))
		return false
	}
	emitOpenFilesLocked(app, filtered)
	return true
}

// queueOrOpenFiles holds files opened before the frontend registered its
// listener; the frontend-ready handler replays them.
func queueOrOpenFiles(app *application.App, paths []string) {
	files := sqlFileArgs(paths)
	if len(files) == 0 {
		return
	}
	pendingMu.Lock()
	defer pendingMu.Unlock()
	if !frontendReady {
		pendingOpenFiles = dedupeStrings(append(pendingOpenFiles, files...))
		return
	}
	emitOpenFilesLocked(app, files)
}

func markFrontendReadyAndReplay(app *application.App) {
	pendingMu.Lock()
	frontendReady = true
	openedFiles := pendingOpenFiles
	pendingOpenFiles = nil
	// Clear cold-start dedup state once the frontend is ready so any subsequent
	// native file open is treated as a real user reopen rather than skipped.
	startupOpenFiles = nil
	deepLinks := pendingDeepLinks
	pendingDeepLinks = nil
	emitOpenFilesLocked(app, openedFiles)
	for _, raw := range deepLinks {
		dispatchDeepLink(app, raw)
	}
	pendingMu.Unlock()
}

func markFrontendNotReady() {
	pendingMu.Lock()
	frontendReady = false
	pendingMu.Unlock()
}

func firstDeepLinkArg(args []string) string {
	for _, arg := range args {
		trimmed := strings.TrimSpace(arg)
		if strings.HasPrefix(strings.ToLower(trimmed), "gonavi://") {
			return trimmed
		}
	}
	return ""
}

// dispatchDeepLink forwards a gonavi:// link to the same frontend events the
// v2 deep-link waker uses.
func dispatchDeepLink(app *application.App, raw string) {
	link, ok := deeplink.Parse(raw)
	if !ok {
		return
	}
	if app == nil {
		return
	}
	if link.Action == deeplink.ActionPluginInstall {
		app.Event.Emit(deepLinkPluginInstallEvent, map[string]string{
			"spec": link.Spec,
			"id":   link.PluginID,
			"raw":  raw,
		})
		return
	}
	app.Event.Emit(deepLinkWakeEvent)
}

// queueOrDispatchDeepLink queues a link until the frontend has registered its
// listeners and reports whether the frontend was already ready. macOS delivers
// URL-scheme launches through ApplicationLaunchedWithUrl (not argv), and the
// second-instance callback can also arrive during a reload.
func queueOrDispatchDeepLink(app *application.App, raw string) bool {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return false
	}
	pendingMu.Lock()
	defer pendingMu.Unlock()
	if !frontendReady {
		pendingDeepLinks = dedupeStrings(append(pendingDeepLinks, raw))
		return false
	}
	dispatchDeepLink(app, raw)
	return true
}

func presentMainWindow(win *application.WebviewWindow) {
	if win == nil {
		return
	}
	if win.IsMinimised() {
		win.UnMinimise()
	}
	win.Show()
	win.Focus()
}

// syncWindowsSQLFileAssociation keeps Windows per-user HKCU .sql registration
// separated from MSI machine-wide HKLM registration: MSI installs clean up any
// leftover HKCU entries (so uninstall leaves no ghost items), while portable
// builds register HKCU on startup.
func syncWindowsSQLFileAssociation(
	isMSI bool,
	executablePath string,
	registerFn func(string) (bool, error),
	unregisterFn func() (bool, error),
) {
	if isMSI {
		if unregisterFn == nil {
			return
		}
		if _, err := unregisterFn(); err != nil {
			logger.Warnf("清理 MSI 历史用户级 .sql 文件关联失败：场景=Windows启动初始化 | 操作=清理HKCU文件关联 | 结果=失败 | 建议=检查当前用户注册表权限 | 路径=%s | 错误=%v", executablePath, err)
		}
		return
	}
	if registerFn == nil {
		return
	}
	if _, err := registerFn(executablePath); err != nil {
		logger.Warnf("注册便携版用户级 .sql 文件关联失败：场景=Windows启动初始化 | 操作=注册HKCU文件关联 | 结果=失败 | 建议=检查当前用户注册表权限与可执行文件路径 | 路径=%s | 错误=%v", executablePath, err)
	}
}
