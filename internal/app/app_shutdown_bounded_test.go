package app

import (
	"sync"
	"testing"
	"time"
)

func TestWaitGroupWithTimeoutReturnsFalseWhenBlocked(t *testing.T) {
	t.Parallel()

	var wg sync.WaitGroup
	wg.Add(1)
	defer wg.Done()

	start := time.Now()
	if completed := waitGroupWithTimeout(&wg, 40*time.Millisecond); completed {
		t.Fatal("expected blocked WaitGroup to time out")
	}
	if elapsed := time.Since(start); elapsed > 500*time.Millisecond {
		t.Fatalf("expected timely timeout, took %s", elapsed)
	}
}

func TestRunBoundedShutdownStepsRunsInParallelAndReportsSlowSteps(t *testing.T) {
	t.Parallel()

	releaseSlow := make(chan struct{})
	defer close(releaseSlow)

	fastDone := make(chan struct{}, 2)
	start := time.Now()
	pending := runBoundedShutdownSteps(
		60*time.Millisecond,
		boundedShutdownStep{name: "fast-a", fn: func() { fastDone <- struct{}{} }},
		boundedShutdownStep{name: "slow-hung", fn: func() { <-releaseSlow }},
		boundedShutdownStep{name: "fast-b", fn: func() { fastDone <- struct{}{} }},
	)
	elapsed := time.Since(start)

	if len(pending) != 1 || pending[0] != "slow-hung" {
		t.Fatalf("expected only slow-hung pending, got %v", pending)
	}
	if elapsed > 500*time.Millisecond {
		t.Fatalf("expected bounded return, took %s", elapsed)
	}
	if len(fastDone) != 2 {
		t.Fatalf("expected both fast steps to finish in parallel, got %d", len(fastDone))
	}
}
