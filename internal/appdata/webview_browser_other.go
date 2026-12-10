//go:build !windows

package appdata

// IsWindows7OrOlder always returns false on non-Windows platforms.
func IsWindows7OrOlder() bool {
	return false
}

// HasInstalledWindowsWebView2Runtime always returns true on non-Windows
// platforms so cross-platform startup code does not treat missing WebView2 as
// an error.
func HasInstalledWindowsWebView2Runtime() bool {
	return true
}
