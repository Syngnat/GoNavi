//go:build wails3

package main

const win7WebView2GuideURL = "https://github.com/Syngnat/GoNavi/blob/dev/docs/windows7-support.md"

func win7MissingWebView2DialogText(chinese bool) (string, string) {
	if chinese {
		return "GoNavi 需要 WebView2 109 运行时 (Windows 7)",
			"当前系统为 Windows 7，未检测到可用的 Microsoft Edge WebView2 109 运行时。\n\n" +
				"请选择以下任意一种方式解决：\n" +
				"1. 在 GoNavi 发布页下载 Windows 7 全离线整合包\n" +
				"   （GoNavi-*-Windows-Amd64-Win7-Offline.zip，已内置 WebView2 109，解压即用）；\n" +
				"2. 安装微软官方最后一个支持 Windows 7 的 WebView2 Runtime 109.0.1518.78 (x64) 离线安装包\n" +
				"   （指引页附微软官方直链）；\n" +
				"3. 将 WebView2 109 Fixed Version 解压到 GoNavi.exe 同级或数据目录的 WebView2Fixed 文件夹。\n\n" +
				"是否现在打开 Windows 7 安装指引与下载页面？"
	}
	return "GoNavi requires WebView2 109 Runtime (Windows 7)",
		"Microsoft Edge WebView2 109 Runtime was not found on this Windows 7 system.\n\n" +
			"Choose one of the following options:\n" +
			"1. Download the GoNavi Windows 7 All-in-one Offline package from Releases\n" +
			"   (GoNavi-*-Windows-Amd64-Win7-Offline.zip, includes WebView2 109 Fixed Version);\n" +
			"2. Install Microsoft Edge WebView2 Runtime 109.0.1518.78 (x64), the final version supporting Windows 7\n" +
			"   (official Microsoft download link included in the guide);\n" +
			"3. Extract WebView2 109 Fixed Version into a WebView2Fixed folder next to GoNavi.exe (or in the GoNavi data directory).\n\n" +
			"Open the Windows 7 setup & download guide in your browser now?"
}
