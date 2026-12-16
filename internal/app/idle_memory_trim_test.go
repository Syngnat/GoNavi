package app

import (
	"sync/atomic"
	"testing"
	"time"
)

func TestScheduleStartupMemoryTrimRunsOnceWhenIdle(t *testing.T) {
	previousWait := startupMemoryTrimWait
	previousTrim := startupMemoryTrimFn
	t.Cleanup(func() {
		startupMemoryTrimWait = previousWait
		startupMemoryTrimFn = previousTrim
	})

	var calls atomic.Int32
	done := make(chan struct{}, 1)
	startupMemoryTrimWait = 5 * time.Millisecond
	startupMemoryTrimFn = func() {
		if calls.Add(1) == 1 {
			done <- struct{}{}
		}
	}

	application := &App{}
	application.ScheduleStartupMemoryTrim()
	application.ScheduleStartupMemoryTrim()

	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("startup memory trim did not fire")
	}
	time.Sleep(25 * time.Millisecond)
	if got := calls.Load(); got != 1 {
		t.Fatalf("startup memory trim calls = %d, want 1", got)
	}
}

func TestSelectOwnedWindowsWebViewDescendantPIDsFiltersToHostTree(t *testing.T) {
	nodes := []runtimeProcess{
		{PID: 100, ParentPID: 1, ImageName: "gonavi.exe"},
		{PID: 200, ParentPID: 100, ImageName: windowsWebViewImageName},
		{PID: 201, ParentPID: 200, ImageName: windowsWebViewImageName},
		{PID: 202, ParentPID: 200, ImageName: windowsWebViewImageName},
		{PID: 300, ParentPID: 100, ImageName: "gonavi.exe"},
		{PID: 400, ParentPID: 999, ImageName: windowsWebViewImageName},
	}

	got := selectOwnedWindowsWebViewDescendantPIDs(nodes, 100)
	want := []uint32{200, 201, 202}
	if len(got) != len(want) {
		t.Fatalf("got = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got = %v, want %v", got, want)
		}
	}
}

func TestShouldTrimIdleMemoryGatesOnVisibilityDelayIntervalAndTasks(t *testing.T) {
	now := time.Now()
	trim := &App{}

	if trim.shouldTrimIdleMemory(now) {
		t.Fatal("visible window must not trim")
	}

	trim.idleMemoryTrim.hidden.Store(true)
	trim.idleMemoryTrim.hiddenAt.Store(now.Add(-idleMemoryTrimDelay / 2).UnixNano())
	if trim.shouldTrimIdleMemory(now) {
		t.Fatal("recently hidden window must not trim before the delay")
	}

	trim.idleMemoryTrim.hiddenAt.Store(now.Add(-idleMemoryTrimDelay * 2).UnixNano())
	if !trim.shouldTrimIdleMemory(now) {
		t.Fatal("hidden window without tasks should trim")
	}

	trim.idleMemoryTrim.lastAt.Store(now.UnixNano())
	if trim.shouldTrimIdleMemory(now) {
		t.Fatal("trim must respect the minimum interval")
	}
	trim.idleMemoryTrim.lastAt.Store(now.Add(-idleMemoryTrimInterval * 2).UnixNano())

	trim.runningQueries = map[string]queryContext{"query-1": {}}
	if trim.shouldTrimIdleMemory(now) {
		t.Fatal("running query must block the trim")
	}
	delete(trim.runningQueries, "query-1")

	trim.exportTasks = map[string]*exportTaskRegistration{"job-1": {}}
	if trim.shouldTrimIdleMemory(now) {
		t.Fatal("running export must block the trim")
	}
}

func TestSetWindowHiddenForMemoryTrimResetsOnRestore(t *testing.T) {
	trim := &App{}
	trim.SetWindowHiddenForMemoryTrim(true)
	if !trim.idleMemoryTrim.hidden.Load() || trim.idleMemoryTrim.hiddenAt.Load() == 0 {
		t.Fatal("hidden state must be recorded")
	}
	trim.SetWindowHiddenForMemoryTrim(false)
	if trim.idleMemoryTrim.hidden.Load() || trim.idleMemoryTrim.hiddenAt.Load() != 0 {
		t.Fatal("restore must clear the hidden state")
	}
}
