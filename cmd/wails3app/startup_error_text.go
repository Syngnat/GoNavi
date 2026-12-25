//go:build wails3

package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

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
