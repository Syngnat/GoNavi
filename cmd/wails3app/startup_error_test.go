//go:build wails3

package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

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
