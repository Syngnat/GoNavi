//go:build wails3 && !windows

package desktop

// SetWebViewMemoryTargetLow is a Windows WebView2-only optimization (ICoreWebView2_19).
func SetWebViewMemoryTargetLow(_ bool) {}

// TuneWebViewDevToolsMemory is a Windows WebView2-only optimization.
func TuneWebViewDevToolsMemory() {}

// FlushWebViewIdleMemory is a Windows WebView2-only optimization.
func FlushWebViewIdleMemory() {}
