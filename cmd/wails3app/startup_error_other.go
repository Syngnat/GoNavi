//go:build !windows && wails3

package main

import (
	"log"

	"GoNavi-Wails/internal/logger"
)

func reportStartupFailure(stage, detail, browserPath string, stack []byte) {
	report := formatStartupFailureReport(stage, detail, browserPath, stack)
	logger.Errorf("启动失败：场景=桌面应用启动 | 操作=初始化桌面运行时 | 结果=失败 | 失败阶段=%s | 初步判断=桌面运行时发生未恢复错误或崩溃 | 建议=查看下方堆栈与错误详情定位根因\n%s", stage, report)
	log.Printf("startup failure [%s]: %s (webview2=%q)\n%s", stage, detail, browserPath, string(stack))
}
