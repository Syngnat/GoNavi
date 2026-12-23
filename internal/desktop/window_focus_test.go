package desktop

import "testing"

func resetWindowFocusStateForTest(t *testing.T) {
	t.Helper()
	windowFocusMu.Lock()
	prevFocused := focusedWindows
	prevIdle := mainFrontendIdle
	prevHandler := windowFocusHandler
	focusedWindows = make(map[string]struct{})
	mainFrontendIdle = false
	windowFocusHandler = nil
	windowFocusMu.Unlock()
	t.Cleanup(func() {
		windowFocusMu.Lock()
		focusedWindows = prevFocused
		mainFrontendIdle = prevIdle
		windowFocusHandler = prevHandler
		windowFocusMu.Unlock()
	})
}

func TestAggregateWindowFocusAcrossMainAndDetachedWindows(t *testing.T) {
	resetWindowFocusStateForTest(t)

	var events []bool
	SetWindowFocusChangedHandler(func(anyFocused bool) {
		events = append(events, anyFocused)
	})

	ReportWindowFocused(MainWindowFocusID, true)
	if !IsAnyWindowFocused() || !IsAnyActiveWindowFocused() || IsNonMainWindowFocused() {
		t.Fatal("expected only main window focused and active")
	}

	// Switching from main window to a detached window keeps the app focused.
	ReportWindowFocused("detached-ai", true)
	ReportWindowFocused(MainWindowFocusID, false)
	if !IsAnyWindowFocused() || !IsNonMainWindowFocused() || !IsAnyActiveWindowFocused() {
		t.Fatal("expected detached window focus to keep app focused when main loses focus")
	}

	// Losing focus on the detached window transitions aggregate state to unfocused.
	ReportWindowFocused("detached-ai", false)
	if IsAnyWindowFocused() || IsNonMainWindowFocused() || IsAnyActiveWindowFocused() {
		t.Fatal("expected unfocused once all windows lose focus")
	}
	if len(events) != 4 || !events[0] || !events[1] || !events[2] || events[3] {
		t.Fatalf("unexpected aggregate focus sequence: %v", events)
	}
}

func TestMainFrontendIdleFocusSemantics(t *testing.T) {
	resetWindowFocusStateForTest(t)

	// Main window visible and focused overnight -> deep idle marks no active user.
	ReportWindowFocused(MainWindowFocusID, true)
	SetMainFrontendIdle(true)
	if !IsAnyWindowFocused() {
		t.Fatal("main window still holds OS focus")
	}
	if IsNonMainWindowFocused() {
		t.Fatal("no non-main window is focused")
	}
	if IsAnyActiveWindowFocused() {
		t.Fatal("visible focused main window in deep idle must not count as active")
	}

	// User activity clears deep idle and immediately marks main window active again.
	SetMainFrontendIdle(false)
	if !IsAnyActiveWindowFocused() {
		t.Fatal("clearing deep idle must restore active focus state")
	}

	// Detached window holding focus always counts as active even if main frontend reports idle.
	ReportWindowFocused("detached-query", true)
	SetMainFrontendIdle(true)
	if !IsNonMainWindowFocused() || !IsAnyActiveWindowFocused() {
		t.Fatal("focused detached window must keep active state even when main frontend is idle")
	}

	// Focusing main window again clears any stale main frontend idle flag.
	ReportWindowFocused("detached-query", false)
	ReportWindowFocused(MainWindowFocusID, true)
	if !IsAnyActiveWindowFocused() {
		t.Fatal("focusing main window must clear stale main frontend idle flag")
	}
}

func TestStaleBackgroundFocusLossDoesNotWakeOvernightIdleMainWindow(t *testing.T) {
	resetWindowFocusStateForTest(t)

	var handlerCalls []bool
	SetWindowFocusChangedHandler(func(anyFocused bool) {
		handlerCalls = append(handlerCalls, anyFocused)
	})

	// Main window is visible and focused, then enters overnight deep idle.
	ReportWindowFocused(MainWindowFocusID, true)
	SetMainFrontendIdle(true)
	handlerCalls = nil

	// Background/already-unfocused detached window emits WindowHide/WindowClosing.
	// This is a no-op on focusedWindows and must NOT invoke handler(true) or wake main.
	ReportWindowFocused("detached-parked", false)
	if len(handlerCalls) != 0 {
		t.Fatalf("unfocused detached window loss must not notify focus handler, got %v", handlerCalls)
	}
	if IsAnyActiveWindowFocused() {
		t.Fatal("overnight idle main window must remain inactive after unfocused detached window hides")
	}

	// Even if a detached window loses focus while main is in deep idle, the handler
	// must see active=false (not true) so idle throttling is not spuriously cleared.
	ReportWindowFocused("detached-temp", true)
	SetMainFrontendIdle(true)
	handlerCalls = nil
	ReportWindowFocused("detached-temp", false)
	if len(handlerCalls) != 1 || handlerCalls[0] {
		t.Fatalf("detached loss with idle main should report active=false, got %v", handlerCalls)
	}
	if IsAnyActiveWindowFocused() {
		t.Fatal("main window in deep idle must remain inactive after detached window blurs")
	}

	// Genuine OS activation of main window clears deep idle and wakes handler(true).
	handlerCalls = nil
	ReportWindowFocused(MainWindowFocusID, true)
	if len(handlerCalls) != 1 || !handlerCalls[0] {
		t.Fatalf("OS activation of idle main window must notify active=true, got %v", handlerCalls)
	}
	if !IsAnyActiveWindowFocused() {
		t.Fatal("OS activation must restore active focus state")
	}
}
