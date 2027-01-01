package app

import (
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/desktop"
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
	t.Cleanup(trim.StopIdleMemoryTrim)
	trim.SetWindowHiddenForMemoryTrim(true)
	if !trim.idleMemoryTrim.hidden.Load() || trim.idleMemoryTrim.hiddenAt.Load() == 0 {
		t.Fatal("hidden state must be recorded")
	}
	trim.SetWindowHiddenForMemoryTrim(false)
	if trim.idleMemoryTrim.hidden.Load() || trim.idleMemoryTrim.hiddenAt.Load() != 0 {
		t.Fatal("restore must clear the hidden state")
	}
}

func TestHiddenMainWindowDoesNotTrimWhileDetachedWindowIsFocused(t *testing.T) {
	prevAnyFocused := isAnyDesktopWindowFocusedFn
	prevNonMainFocused := isNonMainDesktopWindowFocusedFn
	t.Cleanup(func() {
		isAnyDesktopWindowFocusedFn = prevAnyFocused
		isNonMainDesktopWindowFocusedFn = prevNonMainFocused
	})

	detachedFocused := true
	isAnyDesktopWindowFocusedFn = func() bool { return detachedFocused }
	isNonMainDesktopWindowFocusedFn = func() bool { return detachedFocused }

	now := time.Now()
	trim := &App{}
	trim.idleMemoryTrim.hidden.Store(true)
	trim.idleMemoryTrim.hiddenAt.Store(now.Add(-idleMemoryTrimDelay * 2).UnixNano())

	if trim.shouldTrimIdleMemory(now) {
		t.Fatal("hidden main window must not trim while a detached window holds focus")
	}

	detachedFocused = false
	if !trim.shouldTrimIdleMemory(now) {
		t.Fatal("hidden main window should trim once no desktop window holds focus")
	}
}

func TestVisibleFocusedFrontendIdleTriggersTrimAndRestoresNormalOnActivity(t *testing.T) {
	prevTick := idleMemoryTrimTickInterval
	prevTrim := idleMemoryTrimFn
	prevTarget := setWebViewMemoryTargetLowFn
	prevFlush := flushWebViewIdleMemoryFn
	prevAnyFocused := isAnyDesktopWindowFocusedFn
	prevNonMainFocused := isNonMainDesktopWindowFocusedFn
	prevMainIdle := setMainFrontendIdleFn
	t.Cleanup(func() {
		idleMemoryTrimTickInterval = prevTick
		idleMemoryTrimFn = prevTrim
		setWebViewMemoryTargetLowFn = prevTarget
		flushWebViewIdleMemoryFn = prevFlush
		isAnyDesktopWindowFocusedFn = prevAnyFocused
		isNonMainDesktopWindowFocusedFn = prevNonMainFocused
		setMainFrontendIdleFn = prevMainIdle
	})

	var mainFocused atomic.Bool
	var detachedFocused atomic.Bool
	var mainIdleReported atomic.Bool
	mainFocused.Store(true)

	isAnyDesktopWindowFocusedFn = func() bool { return mainFocused.Load() || detachedFocused.Load() }
	isNonMainDesktopWindowFocusedFn = func() bool { return detachedFocused.Load() }
	setMainFrontendIdleFn = func(idle bool) { mainIdleReported.Store(idle) }

	var flushCalls atomic.Int32
	var trimCalls atomic.Int32
	var lowCalls atomic.Int32
	var normalCalls atomic.Int32
	trimmedCh := make(chan struct{}, 2)

	idleMemoryTrimTickInterval = 5 * time.Millisecond
	flushWebViewIdleMemoryFn = func() { flushCalls.Add(1) }
	setWebViewMemoryTargetLowFn = func(low bool) {
		if low {
			lowCalls.Add(1)
		} else {
			normalCalls.Add(1)
		}
	}
	idleMemoryTrimFn = func() {
		if trimCalls.Add(1) == 1 {
			trimmedCh <- struct{}{}
		}
	}

	application := &App{}
	t.Cleanup(application.StopIdleMemoryTrim)

	// While a detached window holds focus, main-window idle must NOT throttle.
	detachedFocused.Store(true)
	SetFrontendIdleForMemoryTrim(application, true)
	if application.idleMemoryTrim.frontendIdle.Load() || mainIdleReported.Load() {
		t.Fatal("detached window focus must block frontend idle state")
	}
	if application.shouldTrimIdleMemory(time.Now()) {
		t.Fatal("must not trim while detached window holds focus")
	}

	// Visible + focused main window (no detached window focused) enters deep idle overnight.
	detachedFocused.Store(false)
	SetFrontendIdleForMemoryTrim(application, true)
	if !mainIdleReported.Load() {
		t.Fatal("expected desktop main-frontend-idle flag to be set")
	}

	select {
	case <-trimmedCh:
	case <-time.After(time.Second):
		t.Fatal("visible focused overnight idle did not trigger idle memory trim loop")
	}
	if flushCalls.Load() < 1 || lowCalls.Load() < 1 || trimCalls.Load() < 1 {
		t.Fatalf("expected flush/low/trim to fire, got flush=%d low=%d trim=%d",
			flushCalls.Load(), lowCalls.Load(), trimCalls.Load())
	}

	// Immediately after trimming, minimum interval prevents repeated trims.
	if application.shouldTrimIdleMemory(time.Now()) {
		t.Fatal("frontend idle trim must respect idleFrontendTrimInterval")
	}

	// User activity immediately clears frontend idle and restores NORMAL memory level.
	SetFrontendIdleForMemoryTrim(application, false)
	if application.idleMemoryTrim.frontendIdle.Load() || mainIdleReported.Load() {
		t.Fatal("resuming activity must clear frontend idle state")
	}
	if normalCalls.Load() < 1 {
		t.Fatal("resuming activity must restore WebView2 NORMAL memory target level")
	}
}

func TestParseFrontendIdleEventData(t *testing.T) {
	tests := []struct {
		name     string
		input    any
		wantIdle bool
		wantOK   bool
	}{
		{name: "bool true", input: true, wantIdle: true, wantOK: true},
		{name: "bool false", input: false, wantIdle: false, wantOK: true},
		{name: "map idle true", input: map[string]any{"idle": true}, wantIdle: true, wantOK: true},
		{name: "map idle false", input: map[string]any{"idle": false}, wantIdle: false, wantOK: true},
		{name: "slice wrapped map", input: []any{map[string]any{"idle": true}}, wantIdle: true, wantOK: true},
		{name: "missing key", input: map[string]any{"other": true}, wantIdle: false, wantOK: false},
		{name: "wrong type", input: "true", wantIdle: false, wantOK: false},
		{name: "nil", input: nil, wantIdle: false, wantOK: false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			idle, ok := ParseFrontendIdleEventData(tc.input)
			if idle != tc.wantIdle || ok != tc.wantOK {
				t.Fatalf("ParseFrontendIdleEventData(%#v) = (%v, %v), want (%v, %v)",
					tc.input, idle, ok, tc.wantIdle, tc.wantOK)
			}
		})
	}
}

func TestOvernightIdleSurvivesBackgroundDetachedHideWithRealDesktopFocusTracker(t *testing.T) {
	prevTick := idleMemoryTrimTickInterval
	prevTrim := idleMemoryTrimFn
	prevTarget := setWebViewMemoryTargetLowFn
	prevFlush := flushWebViewIdleMemoryFn
	t.Cleanup(func() {
		idleMemoryTrimTickInterval = prevTick
		idleMemoryTrimFn = prevTrim
		setWebViewMemoryTargetLowFn = prevTarget
		flushWebViewIdleMemoryFn = prevFlush
		desktop.SetWindowFocusChangedHandler(nil)
		desktop.SetMainFrontendIdle(false)
		desktop.ReportWindowFocused(desktop.MainWindowFocusID, false)
		desktop.ReportWindowFocused("detached-bg", false)
	})

	var normalCalls atomic.Int32
	var lowCalls atomic.Int32
	var flushCalls atomic.Int32
	trimmedCh := make(chan struct{}, 2)

	idleMemoryTrimTickInterval = 5 * time.Millisecond
	flushWebViewIdleMemoryFn = func() { flushCalls.Add(1) }
	setWebViewMemoryTargetLowFn = func(low bool) {
		if low {
			lowCalls.Add(1)
		} else {
			normalCalls.Add(1)
		}
	}
	idleMemoryTrimFn = func() {
		select {
		case trimmedCh <- struct{}{}:
		default:
		}
	}

	application := &App{}
	t.Cleanup(application.StopIdleMemoryTrim)

	desktop.SetWindowFocusChangedHandler(application.SetWindowFocusedForMemoryTrim)
	desktop.ReportWindowFocused(desktop.MainWindowFocusID, true)
	normalCalls.Store(0)

	// Main window is visible and focused overnight -> frontend enters deep idle.
	SetFrontendIdleForMemoryTrim(application, true)

	// A parked/already-unfocused detached window closes or hides during the night.
	// It must NOT wake the main window back to NORMAL or clear frontendIdle.
	desktop.ReportWindowFocused("detached-bg", false)
	if normalCalls.Load() != 0 {
		t.Fatalf("stale background detached hide woke WebView2 to NORMAL (%d calls)", normalCalls.Load())
	}
	if !application.idleMemoryTrim.frontendIdle.Load() {
		t.Fatal("stale background detached hide cleared frontendIdle")
	}

	select {
	case <-trimmedCh:
	case <-time.After(time.Second):
		t.Fatal("overnight idle trim did not fire after background detached hide")
	}
	if flushCalls.Load() < 1 || lowCalls.Load() < 1 {
		t.Fatalf("expected flush and LOW target, got flush=%d low=%d", flushCalls.Load(), lowCalls.Load())
	}

	// User returns and interacts -> immediately restores NORMAL.
	SetFrontendIdleForMemoryTrim(application, false)
	if normalCalls.Load() < 1 {
		t.Fatal("user resume must restore NORMAL memory target")
	}
}

func TestStopIdleMemoryTrimCancelsPendingStartupTrim(t *testing.T) {
	prevWait := startupMemoryTrimWait
	prevTrim := startupMemoryTrimFn
	t.Cleanup(func() {
		startupMemoryTrimWait = prevWait
		startupMemoryTrimFn = prevTrim
	})

	var calls atomic.Int32
	startupMemoryTrimWait = 40 * time.Millisecond
	startupMemoryTrimFn = func() { calls.Add(1) }

	application := &App{}
	application.ScheduleStartupMemoryTrim()
	application.StopIdleMemoryTrim()

	time.Sleep(70 * time.Millisecond)
	if calls.Load() != 0 {
		t.Fatalf("startup trim fired %d times after StopIdleMemoryTrim", calls.Load())
	}
}
