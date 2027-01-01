//go:build windows && wails3

package main

import (
	"os/exec"
	"strings"
	"unsafe"

	"GoNavi-Wails/internal/appdata"

	"golang.org/x/sys/windows"
)

const (
	mbYesNo       = 0x00000004
	mbIconWarning = 0x00000030
	idYes         = 6
)

var (
	preflightUser32      = windows.NewLazySystemDLL("user32.dll")
	preflightMessageBoxW = preflightUser32.NewProc("MessageBoxW")
	preflightKernel32    = windows.NewLazySystemDLL("kernel32.dll")
	preflightGetUserLang = preflightKernel32.NewProc("GetUserDefaultUILanguage")
)

// preflightWindowsWebView2 checks whether a usable WebView2 runtime exists
// before Wails initialises the window. On Windows 7 without WebView2 109,
// showing a native dialog with concrete offline/runtime instructions avoids
// a silent crash or opaque COM error.
func preflightWindowsWebView2(browserPath string) bool {
	if strings.TrimSpace(browserPath) != "" {
		return true
	}
	if appdata.HasInstalledWindowsWebView2Runtime() {
		return true
	}
	if !appdata.IsWindows7OrOlder() {
		return true
	}

	title, body := win7MissingWebView2DialogText(isChineseWindowsUI())
	titlePtr, _ := windows.UTF16PtrFromString(title)
	bodyPtr, _ := windows.UTF16PtrFromString(body)
	ret, _, _ := preflightMessageBoxW.Call(
		0,
		uintptr(unsafe.Pointer(bodyPtr)),
		uintptr(unsafe.Pointer(titlePtr)),
		uintptr(mbYesNo|mbIconWarning),
	)
	if ret == idYes {
		_ = exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", win7WebView2GuideURL).Start()
	}
	return false
}

func isChineseWindowsUI() bool {
	if preflightGetUserLang.Find() != nil {
		return true
	}
	langID, _, _ := preflightGetUserLang.Call()
	// Primary language ID 0x04 is Chinese (zh-CN / zh-TW / zh-HK / zh-SG).
	return (langID & 0x3FF) == 0x04
}
