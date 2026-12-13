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
	win7WebView2GuideURL = "https://github.com/Syngnat/GoNavi/blob/dev/docs/windows7-support.md"
	mbYesNo              = 0x00000004
	mbIconWarning        = 0x00000030
	idYes                = 6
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

func win7MissingWebView2DialogText(chinese bool) (string, string) {
	if chinese {
		return "GoNavi 需要 WebView2 109 运行时 (Windows 7)",
			"当前系统为 Windows 7，未检测到可用的 Microsoft Edge WebView2 109 运行时。\n\n" +
				"请选择以下任意一种方式解决：\n" +
				"1. 下载 GoNavi Windows 7 全离线整合包（已内置 WebView2 109，解压即用）；\n" +
				"2. 安装最后一个支持 Windows 7 的 WebView2 Runtime 109.0.1518.78 离线安装包；\n" +
				"3. 将 WebView2 109 Fixed Version 解压到 GoNavi.exe 同级的 WebView2Fixed 目录。\n\n" +
				"是否现在打开 Windows 7 安装指引页面？"
	}
	return "GoNavi requires WebView2 109 Runtime (Windows 7)",
		"Microsoft Edge WebView2 109 Runtime was not found on this Windows 7 system.\n\n" +
			"Choose one of the following options:\n" +
			"1. Download the GoNavi Windows 7 Offline package (includes WebView2 109 Fixed Version);\n" +
			"2. Install Microsoft Edge WebView2 Runtime 109.0.1518.78 (the last version supporting Windows 7);\n" +
			"3. Extract WebView2 109 Fixed Version into a WebView2Fixed folder next to GoNavi.exe.\n\n" +
			"Open the Windows 7 setup guide in your browser now?"
}
