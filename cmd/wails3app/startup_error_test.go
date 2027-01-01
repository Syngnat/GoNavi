//go:build wails3

package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"GoNavi-Wails/internal/logger"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestMain(m *testing.M) {
	// Keep test logs isolated from the user's real ~/.GoNavi/Logs/gonavi.log.
	testLogDir, err := os.MkdirTemp("", "gonavi-wails3app-test-logs-")
	if err != nil {
		fmt.Fprintf(os.Stderr, "create wails3app test log directory: %v\n", err)
		os.Exit(2)
	}
	previousLogDir, hadPreviousLogDir := os.LookupEnv("GONAVI_LOG_DIR")
	_ = os.Setenv("GONAVI_LOG_DIR", testLogDir)
	logger.Init()

	code := m.Run()
	logger.Close()
	if hadPreviousLogDir {
		_ = os.Setenv("GONAVI_LOG_DIR", previousLogDir)
	} else {
		_ = os.Unsetenv("GONAVI_LOG_DIR")
	}
	_ = os.RemoveAll(testLogDir)
	os.Exit(code)
}

func readTestGoNaviLog(t *testing.T) string {
	t.Helper()
	raw, err := os.ReadFile(logger.Path())
	if err != nil {
		t.Fatalf("read gonavi.log at %q: %v", logger.Path(), err)
	}
	return string(raw)
}

func TestShouldReportStartupErrorDialog(t *testing.T) {
	cases := []struct {
		name            string
		err             error
		windowPresented bool
		want            bool
	}{
		{name: "nil error", err: nil, windowPresented: false, want: false},
		{name: "already presented suppresses dialog", err: errors.New("webview2 failure"), windowPresented: true, want: false},
		{name: "non-fatal dpi warning suppressed", err: errors.New("no DPI awareness method supported"), windowPresented: false, want: false},
		{name: "wails fatal error reported", err: &application.FatalError{}, windowPresented: false, want: true},
		{name: "webview2 loader error reported", err: errors.New("error calling Webview2Loader: Loading DLL failed"), windowPresented: false, want: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := shouldReportStartupErrorDialog(tc.err, tc.windowPresented); got != tc.want {
				t.Fatalf("shouldReportStartupErrorDialog(%v, %v) = %v, want %v", tc.err, tc.windowPresented, got, tc.want)
			}
		})
	}
}

func TestWriteStartupFailureLogAndDialogText(t *testing.T) {
	dir := t.TempDir()
	logFile := filepath.Join(dir, "logs", "startup-error.log")
	report := formatStartupFailureReport("panic", "Failed to load shcore.dll", `C:\GoNavi\WebView2Fixed`, []byte("goroutine 1 [running]:\n"))
	saved := writeStartupFailureLog([]string{"", logFile}, report)
	if saved != logFile {
		t.Fatalf("saved path = %q, want %q", saved, logFile)
	}
	raw, err := os.ReadFile(saved)
	if err != nil {
		t.Fatalf("read saved log: %v", err)
	}
	if !strings.Contains(string(raw), "Failed to load shcore.dll") || !strings.Contains(string(raw), `C:\GoNavi\WebView2Fixed`) {
		t.Fatalf("unexpected startup report content: %s", string(raw))
	}

	zhTitle, zhBody := startupFailureDialogText(true, "Failed to load shcore.dll", saved)
	if !strings.Contains(zhTitle, "启动失败") || !strings.Contains(zhBody, saved) {
		t.Fatalf("unexpected Chinese dialog: title=%q body=%q", zhTitle, zhBody)
	}
	enTitle, enBody := startupFailureDialogText(false, "Failed to load shcore.dll", saved)
	if !strings.Contains(enTitle, "Failed to Start") || !strings.Contains(enBody, saved) {
		t.Fatalf("unexpected English dialog: title=%q body=%q", enTitle, enBody)
	}
}

func TestHandleWailsRuntimeErrorRoutesToLoggerAndStartupReport(t *testing.T) {
	t.Run("nil error is a no-op", func(t *testing.T) {
		reported := false
		handleWailsRuntimeError(nil, false, "", func(string, string, string, []byte) {
			reported = true
		})
		if reported {
			t.Fatal("nil error unexpectedly called reportFn")
		}
	})

	t.Run("fatal startup error delegates to reportFn before window presentation", func(t *testing.T) {
		var gotStage, gotDetail, gotBrowser string
		var gotStack []byte
		handleWailsRuntimeError(errors.New("error calling Webview2Loader: Loading DLL failed"), false, "/path/webview2", func(stage, detail, browserPath string, stack []byte) {
			gotStage = stage
			gotDetail = detail
			gotBrowser = browserPath
			gotStack = stack
		})
		if gotStage != "wails" {
			t.Fatalf("stage = %q, want wails", gotStage)
		}
		if !strings.Contains(gotDetail, "Webview2Loader") {
			t.Fatalf("detail = %q, want Webview2Loader message", gotDetail)
		}
		if gotBrowser != "/path/webview2" {
			t.Fatalf("browserPath = %q, want /path/webview2", gotBrowser)
		}
		if len(gotStack) == 0 {
			t.Fatal("expected non-empty stack trace")
		}
	})

	t.Run("nil-wrapped and typed-nil FatalError do not panic", func(t *testing.T) {
		var gotStage, gotDetail string
		handleWailsRuntimeError(&application.FatalError{}, false, "", func(stage, detail, _ string, _ []byte) {
			gotStage = stage
			gotDetail = detail
		})
		if gotStage != "wails" || gotDetail != "wails fatal error" {
			t.Fatalf("nil-wrapped FatalError got (%q, %q), want (wails, wails fatal error)", gotStage, gotDetail)
		}

		var typedNilFatal *application.FatalError
		if got := safeErrorMessage(typedNilFatal); got != "wails fatal error" {
			t.Fatalf("safeErrorMessage(typed-nil *FatalError) = %q, want %q", got, "wails fatal error")
		}
		handleWailsRuntimeError(typedNilFatal, true, "", func(string, string, string, []byte) {
			t.Fatal("post-presentation typed-nil FatalError unexpectedly triggered startup report")
		})
	})

	t.Run("non-fatal or post-presentation error persists to gonavi.log", func(t *testing.T) {
		const marker = "wails-runtime-error-marker-8371"
		reported := false
		handleWailsRuntimeError(errors.New(marker), true, "", func(string, string, string, []byte) {
			reported = true
		})
		if reported {
			t.Fatal("post-presentation error unexpectedly triggered startup failure report")
		}
		content := readTestGoNaviLog(t)
		if !strings.Contains(content, marker) {
			t.Fatalf("gonavi.log missing %q; content:\n%s", marker, content)
		}
	})
}

func TestHandleWailsRuntimePanicRoutesToLoggerAndStartupReport(t *testing.T) {
	t.Run("pre-presentation internal panic delegates to reportFn and triggers fatalExitFn", func(t *testing.T) {
		var gotStage, gotDetail string
		var gotStack string
		exited := false
		handleWailsRuntimePanic(&application.PanicDetails{
			Error:          errors.New("menu panic boom"),
			StackTrace:     "short-stack",
			FullStackTrace: "goroutine 7 [running]:\ngithub.com/wailsapp/wails/v3/pkg/application.handlePanic(...)",
		}, false, "", func(stage, detail, _ string, stack []byte) {
			gotStage = stage
			gotDetail = detail
			gotStack = string(stack)
		}, func() {
			exited = true
		})
		if gotStage != "wails-panic" || gotDetail != "menu panic boom" || !strings.Contains(gotStack, "handlePanic") {
			t.Fatalf("reportFn got (%q, %q, %q)", gotStage, gotDetail, gotStack)
		}
		if !exited {
			t.Fatal("expected fatalExitFn to be called for pre-presentation non-binding panic")
		}
	})

	t.Run("pre-presentation bound method panic stays non-fatal and suppresses startup dialog", func(t *testing.T) {
		const marker = "bound-method-startup-panic-marker-7712"
		reported := false
		exited := false
		handleWailsRuntimePanic(&application.PanicDetails{
			Error:          errors.New(marker),
			FullStackTrace: "goroutine 19 [running]:\ngithub.com/wailsapp/wails/v3/pkg/application.(*BoundMethod).Call.func1()\n",
		}, false, "", func(string, string, string, []byte) {
			reported = true
		}, func() {
			exited = true
		})
		if reported {
			t.Fatal("recoverable bound method panic unexpectedly triggered startup failure dialog")
		}
		if exited {
			t.Fatal("recoverable bound method panic unexpectedly triggered fatalExitFn")
		}
		content := readTestGoNaviLog(t)
		if !strings.Contains(content, marker) {
			t.Fatalf("gonavi.log missing bound method panic marker %q; content:\n%s", marker, content)
		}
	})

	t.Run("post-presentation panic persists to gonavi.log without startup dialog or exit", func(t *testing.T) {
		const marker = "wails-runtime-panic-marker-9921"
		reported := false
		exited := false
		handleWailsRuntimePanic(&application.PanicDetails{
			Error:      errors.New(marker),
			StackTrace: "fallback-stack-frame-42",
		}, true, "", func(string, string, string, []byte) {
			reported = true
		}, func() {
			exited = true
		})
		if reported {
			t.Fatal("post-presentation panic unexpectedly triggered startup failure report")
		}
		if exited {
			t.Fatal("post-presentation panic unexpectedly triggered fatalExitFn")
		}
		content := readTestGoNaviLog(t)
		if !strings.Contains(content, marker) || !strings.Contains(content, "fallback-stack-frame-42") {
			t.Fatalf("gonavi.log missing panic marker or stack; content:\n%s", content)
		}
	})

	t.Run("nil-wrapped FatalError inside PanicDetails does not panic", func(t *testing.T) {
		var gotDetail string
		handleWailsRuntimePanic(&application.PanicDetails{
			Error:      &application.FatalError{},
			StackTrace: "fatal-error-panic-stack",
		}, false, "", func(_, detail, _ string, _ []byte) {
			gotDetail = detail
		}, nil)
		if gotDetail != "wails fatal error" {
			t.Fatalf("nil-wrapped FatalError detail = %q, want %q", gotDetail, "wails fatal error")
		}
	})

	t.Run("nil panic details falls back safely", func(t *testing.T) {
		var gotDetail string
		var gotStack []byte
		exited := false
		handleWailsRuntimePanic(nil, false, "", func(_, detail, _ string, stack []byte) {
			gotDetail = detail
			gotStack = stack
		}, func() {
			exited = true
		})
		if gotDetail != "unknown panic" || len(gotStack) == 0 || !exited {
			t.Fatalf("nil PanicDetails got detail=%q len(stack)=%d exited=%v", gotDetail, len(gotStack), exited)
		}
	})
}
