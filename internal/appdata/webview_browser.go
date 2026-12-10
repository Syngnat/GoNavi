package appdata

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const (
	windowsWebView2EnvKey   = "GONAVI_WEBVIEW2_BROWSER_PATH"
	windowsWebView2ExeName  = "msedgewebview2.exe"
	windowsWebView2FixedDir = "WebView2Fixed"
)

// ResolveWindowsWebviewBrowserPath locates a bundled or external Fixed Version
// WebView2 runtime directory (containing msedgewebview2.exe) so Windows 7
// offline packages and portable setups can run WebView2 109 without installing
// the system Evergreen runtime. Returning an empty string tells Wails to use
// the system-installed WebView2 runtime.
func ResolveWindowsWebviewBrowserPath(executablePath string) string {
	return resolveWindowsWebviewBrowserPath(
		os.Getenv(windowsWebView2EnvKey),
		executablePath,
		MustResolveActiveRoot(),
	)
}

func resolveWindowsWebviewBrowserPath(envPath string, executablePath string, dataRoot string) string {
	candidates := make([]string, 0, 8)
	if trimmed := strings.TrimSpace(envPath); trimmed != "" {
		candidates = append(candidates, trimmed)
	}
	if exe := strings.TrimSpace(executablePath); exe != "" {
		exeDir := filepath.Dir(exe)
		candidates = append(
			candidates,
			filepath.Join(exeDir, windowsWebView2FixedDir),
			filepath.Join(exeDir, "WebView2"),
			filepath.Join(exeDir, "webview2"),
		)
	}
	if root := strings.TrimSpace(dataRoot); root != "" {
		candidates = append(candidates, filepath.Join(root, windowsWebView2FixedDir))
	}

	seen := make(map[string]struct{}, len(candidates))
	for _, candidate := range candidates {
		cleaned := filepath.Clean(strings.TrimSpace(candidate))
		if cleaned == "" || cleaned == "." {
			continue
		}
		key := strings.ToLower(cleaned)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		if resolved := findWebView2ExecutableDir(cleaned); resolved != "" {
			return resolved
		}
	}
	return ""
}

// findWebView2ExecutableDir checks dir itself first and then one nested child
// directory, so both flat layouts (WebView2Fixed/msedgewebview2.exe) and
// Microsoft's extracted archive folder
// (WebView2Fixed/Microsoft.WebView2.FixedVersionRuntime.109.0.1518.78.x64/)
// work out of the box.
func findWebView2ExecutableDir(dir string) string {
	if hasWebView2Executable(dir) {
		return dir
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			names = append(names, entry.Name())
		}
	}
	// Sort descending so when multiple versions are present, the newest directory is checked first.
	sort.Slice(names, func(i, j int) bool {
		return strings.ToLower(names[i]) > strings.ToLower(names[j])
	})
	for _, name := range names {
		child := filepath.Join(dir, name)
		if hasWebView2Executable(child) {
			return child
		}
	}
	return ""
}

func hasWebView2Executable(dir string) bool {
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		return false
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if !entry.IsDir() && strings.EqualFold(entry.Name(), windowsWebView2ExeName) {
			return true
		}
	}
	return false
}
