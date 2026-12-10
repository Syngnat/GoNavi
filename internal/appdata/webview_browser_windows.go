//go:build windows

package appdata

import (
	"strings"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const webView2RuntimeClientGUID = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

// IsWindows7OrOlder reports whether the real Windows NT kernel version is
// Windows 7 (6.1) or earlier. RtlGetNtVersionNumbers reads the kernel version
// directly without manifest/compatibility shims.
func IsWindows7OrOlder() bool {
	major, minor, _ := windows.RtlGetNtVersionNumbers()
	return major < 6 || (major == 6 && minor <= 1)
}

// HasInstalledWindowsWebView2Runtime reports whether Microsoft Edge WebView2
// Runtime is registered in HKLM or HKCU on this machine.
func HasInstalledWindowsWebView2Runtime() bool {
	locations := []struct {
		root registry.Key
		path string
	}{
		{registry.LOCAL_MACHINE, `SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\` + webView2RuntimeClientGUID},
		{registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\EdgeUpdate\Clients\` + webView2RuntimeClientGUID},
		{registry.CURRENT_USER, `SOFTWARE\Microsoft\EdgeUpdate\Clients\` + webView2RuntimeClientGUID},
	}
	for _, loc := range locations {
		key, err := registry.OpenKey(loc.root, loc.path, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		version, _, valueErr := key.GetStringValue("pv")
		_ = key.Close()
		trimmed := strings.TrimSpace(version)
		if valueErr == nil && trimmed != "" && trimmed != "0.0.0.0" {
			return true
		}
	}
	return false
}
