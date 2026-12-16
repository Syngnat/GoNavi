//go:build wails3

package main

import (
	"testing"
	"time"
)

func TestRunBoundedDesktopShutdownHidesWindowsBeforeRunningShutdown(t *testing.T) {
	t.Parallel()

	order := make([]string, 0, 2)
	completed := runBoundedDesktopShutdown(
		time.Second,
		func() { order = append(order, "hide") },
		func() { order = append(order, "shutdown") },
	)
	if !completed {
		t.Fatal("expected fast shutdown to complete before timeout")
	}
	if len(order) != 2 || order[0] != "hide" || order[1] != "shutdown" {
		t.Fatalf("unexpected call order: %v", order)
	}
}

func TestRunBoundedDesktopShutdownReturnsPromptlyWhenShutdownHangs(t *testing.T) {
	t.Parallel()

	hidden := false
	release := make(chan struct{})
	defer close(release)

	start := time.Now()
	completed := runBoundedDesktopShutdown(
		50*time.Millisecond,
		func() { hidden = true },
		func() { <-release },
	)
	elapsed := time.Since(start)

	if !hidden {
		t.Fatal("expected windows to be hidden before shutdown")
	}
	if completed {
		t.Fatal("expected hung shutdown to time out")
	}
	if elapsed > 500*time.Millisecond {
		t.Fatalf("expected timely return on hung shutdown, took %s", elapsed)
	}
}
