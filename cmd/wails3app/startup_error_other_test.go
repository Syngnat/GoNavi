//go:build !windows && wails3

package main

import (
	"strings"
	"testing"
)

func TestReportStartupFailureWritesToGoNaviLog(t *testing.T) {
	const detailMarker = "startup-failure-logger-marker-4419"
	const stackMarker = "goroutine 99 [running]: startup-frame-marker"

	reportStartupFailure("wails-panic", detailMarker, "", []byte(stackMarker+"\n"))

	content := readTestGoNaviLog(t)
	for _, want := range []string{"Stage: wails-panic", detailMarker, stackMarker} {
		if !strings.Contains(content, want) {
			t.Fatalf("gonavi.log missing %q; content:\n%s", want, content)
		}
	}
}
