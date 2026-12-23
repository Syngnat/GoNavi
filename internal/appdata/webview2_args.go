package appdata

import (
	"os"
	"strings"
)

const (
	// WebView2 本地磁盘缓存上限（16 MiB）与媒体缓存上限（4 MiB）：
	// GoNavi 静态资源已由本地磁盘缓存提供，限制 Chromium 缓存可避免映射大块缓存页。
	windowsWebView2DiskCacheBytes  = "16777216"
	windowsWebView2MediaCacheBytes = "4194304"
)

// DefaultWindowsWebView2DisabledFeatures 返回 Windows WebView2 默认禁用的无关后台特性列表。
// Wails v3 会将其与内置 msSmartScreenProtection 去重合并为 --disable-features=...。
// 新版本特性名在 Windows 7 WebView2 109 上会被安全忽略，不影响兼容性。
func DefaultWindowsWebView2DisabledFeatures() []string {
	if isWindowsWebView2DefaultTuningDisabled() {
		return nil
	}
	return []string{
		"Translate",
		"msEdgeOnDeviceTranslation",
		"msEdgeLLMModelManager",
		"InterestFeedContentSuggestions",
		"OptimizationHints",
		"MediaRouter",
		"BackForwardCache",
	}
}

// DefaultWindowsWebView2BrowserArgs 返回 Windows WebView2 默认低开销启动参数。
// 仅关闭 Edge 后台组件更新/同步/遥测/预热并限制渲染进程与本地缓存，不影响正常网络请求、Wails IPC 或渲染。
func DefaultWindowsWebView2BrowserArgs() []string {
	if isWindowsWebView2DefaultTuningDisabled() {
		return nil
	}
	return []string{
		"--disable-background-networking",
		"--disable-component-update",
		"--disable-domain-reliability",
		"--disable-sync",
		"--metrics-recording-only",
		"--no-first-run",
		"--renderer-process-limit=2",
		"--disable-gpu-shader-disk-cache",
		"--disable-extensions",
		"--disable-default-apps",
		"--disable-client-side-phishing-detection",
		"--disk-cache-size=" + windowsWebView2DiskCacheBytes,
		"--media-cache-size=" + windowsWebView2MediaCacheBytes,
	}
}

func isWindowsWebView2DefaultTuningDisabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("GONAVI_DISABLE_WEBVIEW2_MEMORY_FLAGS"))) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}
