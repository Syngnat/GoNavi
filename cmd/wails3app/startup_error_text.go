//go:build wails3

package main

import (
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"time"

	"GoNavi-Wails/internal/logger"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func isUnprintableFatalError(err error) bool {
	if err == nil {
		return false
	}
	var fatalErr *application.FatalError
	return errors.As(err, &fatalErr) && (fatalErr == nil || fatalErr.Unwrap() == nil)
}

func safeErrorMessage(err error) string {
	if err == nil {
		return ""
	}
	if isUnprintableFatalError(err) {
		return "wails fatal error"
	}
	return err.Error()
}

func isBoundMethodPanic(details *application.PanicDetails) bool {
	if details == nil {
		return false
	}
	if strings.Contains(details.FullStackTrace, "(*BoundMethod).Call") {
		return !strings.Contains(details.FullStackTrace, "pkg/application.handlePanic")
	}
	return strings.Contains(details.StackTrace, "(*BoundMethod).Call")
}

func handleWailsRuntimeError(
	err error,
	windowPresented bool,
	browserPath string,
	reportFn func(stage, detail, browserPath string, stack []byte),
) {
	if err == nil {
		return
	}
	detail := safeErrorMessage(err)
	if shouldReportStartupErrorDialog(err, windowPresented) && reportFn != nil {
		reportFn("wails", detail, browserPath, debug.Stack())
		return
	}
	if isUnprintableFatalError(err) {
		logger.Errorf("Wails 运行时错误：场景=桌面壳运行 | 操作=处理Wails运行时事件 | 结果=失败 | 失败阶段=runtime | 初步判断=Wails底层运行时返回错误 | 建议=结合前后日志与错误链排查 | 窗口已显示=%v | 错误=%s", windowPresented, detail)
	} else {
		logger.Error(err, "Wails 运行时错误：场景=桌面壳运行 | 操作=处理Wails运行时事件 | 结果=失败 | 失败阶段=runtime | 初步判断=Wails底层运行时返回错误 | 建议=结合前后日志与错误链排查 | 窗口已显示=%v", windowPresented)
	}
	log.Printf("wails error: %s", detail)
}

func handleWailsRuntimePanic(
	details *application.PanicDetails,
	windowPresented bool,
	browserPath string,
	reportFn func(stage, detail, browserPath string, stack []byte),
	fatalExitFn func(),
) {
	detail := "unknown panic"
	stack := ""
	if details != nil {
		if msg := strings.TrimSpace(safeErrorMessage(details.Error)); msg != "" {
			detail = msg
		}
		stack = strings.TrimSpace(details.FullStackTrace)
		if stack == "" {
			stack = strings.TrimSpace(details.StackTrace)
		}
	}
	if stack == "" {
		stack = strings.TrimSpace(string(debug.Stack()))
	}
	if isBoundMethodPanic(details) {
		logger.Errorf("Wails 绑定方法捕获 panic：场景=桌面壳运行 | 操作=执行前端绑定方法 | 结果=失败 | 失败阶段=bound_method_panic | 初步判断=前端调用的后端绑定方法发生异常，已由Wails转换为前端拒绝 | 建议=根据堆栈定位并修复对应绑定方法 | 窗口已显示=%v | 错误=%s\n%s", windowPresented, detail, stack)
		log.Printf("wails bound method panic: %s\n%s", detail, stack)
		return
	}
	if !windowPresented {
		if reportFn != nil {
			reportFn("wails-panic", detail, browserPath, []byte(stack))
		} else {
			logger.Errorf("Wails 启动阶段捕获 panic：场景=桌面应用启动 | 操作=初始化桌面运行时 | 结果=失败 | 失败阶段=wails-panic | 初步判断=启动阶段发生未恢复panic | 建议=根据堆栈定位崩溃点 | 错误=%s\n%s", detail, stack)
			log.Printf("wails startup panic: %s\n%s", detail, stack)
		}
		if fatalExitFn != nil {
			fatalExitFn()
		}
		return
	}
	logger.Errorf("Wails 运行时捕获 panic：场景=桌面壳运行 | 操作=执行Wails回调或绑定 | 结果=失败 | 失败阶段=panic | 初步判断=运行时回调触发未捕获异常 | 建议=根据堆栈定位崩溃点 | 窗口已显示=%v | 错误=%s\n%s", windowPresented, detail, stack)
	log.Printf("wails panic: %s\n%s", detail, stack)
}

func shouldReportStartupErrorDialog(err error, windowPresented bool) bool {
	if err == nil || windowPresented {
		return false
	}
	var fatalErr *application.FatalError
	if errors.As(err, &fatalErr) {
		return true
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "webview2") ||
		strings.Contains(lower, "embeddedbrowserwebview") ||
		strings.Contains(lower, "unable to create window") ||
		strings.Contains(lower, "shcore")
}

func formatStartupFailureReport(stage, detail, browserPath string, stack []byte) string {
	var b strings.Builder
	b.WriteString("GoNavi Startup Failure Report\n")
	fmt.Fprintf(&b, "Time: %s\n", time.Now().Format(time.RFC3339))
	fmt.Fprintf(&b, "OS/Arch: %s/%s\n", runtime.GOOS, runtime.GOARCH)
	fmt.Fprintf(&b, "Stage: %s\n", strings.TrimSpace(stage))
	if trimmed := strings.TrimSpace(browserPath); trimmed != "" {
		fmt.Fprintf(&b, "WebView2BrowserPath: %s\n", trimmed)
	}
	fmt.Fprintf(&b, "Error: %s\n", strings.TrimSpace(detail))
	if len(stack) > 0 {
		b.WriteString("\nStack Trace:\n")
		b.Write(stack)
		if stack[len(stack)-1] != '\n' {
			b.WriteByte('\n')
		}
	}
	return b.String()
}

func writeStartupFailureLog(candidates []string, content string) string {
	for _, candidate := range candidates {
		cleaned := filepath.Clean(strings.TrimSpace(candidate))
		if cleaned == "" || cleaned == "." {
			continue
		}
		if err := os.MkdirAll(filepath.Dir(cleaned), 0o755); err != nil {
			continue
		}
		if err := os.WriteFile(cleaned, []byte(content), 0o600); err == nil {
			return cleaned
		}
	}
	return ""
}

func startupFailureDialogText(chinese bool, detail, logPath string) (string, string) {
	trimmedDetail := strings.TrimSpace(detail)
	if len(trimmedDetail) > 600 {
		trimmedDetail = trimmedDetail[:600] + "..."
	}
	if chinese {
		body := "GoNavi 启动过程中遇到致命错误，无法打开主窗口。\n\n错误信息：\n" + trimmedDetail
		if strings.TrimSpace(logPath) != "" {
			body += "\n\n详细启动日志已保存至：\n" + logPath
		}
		return "GoNavi 启动失败", body
	}
	body := "GoNavi encountered a fatal error during startup and could not open the main window.\n\nError:\n" + trimmedDetail
	if strings.TrimSpace(logPath) != "" {
		body += "\n\nDetailed startup log saved to:\n" + logPath
	}
	return "GoNavi Failed to Start", body
}
