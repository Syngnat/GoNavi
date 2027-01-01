package desktop

import (
	"strings"
	"sync"
)

// MainWindowFocusID identifies the primary desktop window in aggregate focus tracking.
const MainWindowFocusID = "main"

var (
	windowFocusMu      sync.Mutex
	focusedWindows     = make(map[string]struct{})
	mainFrontendIdle   bool
	windowFocusHandler func(anyFocused bool)
)

// SetWindowFocusChangedHandler registers the callback notified whenever the
// aggregate focus state across all desktop windows changes (main + detached).
func SetWindowFocusChangedHandler(handler func(anyFocused bool)) {
	windowFocusMu.Lock()
	windowFocusHandler = handler
	windowFocusMu.Unlock()
}

// ReportWindowFocused records focus transitions for a named desktop window
// (main window or detached workbench window) and notifies the aggregate focus
// handler when focus actually changes. Because every open window reports here,
// working in a detached window never lets the main window's lost-focus event
// trigger idle throttling, and redundant focus-loss events from already
// unfocused background windows never spuriously wake an overnight deep-idle
// main window.
func ReportWindowFocused(windowID string, focused bool) {
	id := strings.TrimSpace(windowID)
	if id == "" {
		return
	}
	windowFocusMu.Lock()
	_, wasFocused := focusedWindows[id]
	notify := false
	anyActive := false
	if focused {
		focusedWindows[id] = struct{}{}
		clearedMainIdle := false
		if id == MainWindowFocusID && mainFrontendIdle {
			mainFrontendIdle = false
			clearedMainIdle = true
		}
		if !wasFocused || clearedMainIdle {
			notify = true
			anyActive = true
		}
	} else if wasFocused {
		delete(focusedWindows, id)
		notify = true
		anyActive = isAnyActiveWindowFocusedLocked()
	}
	handler := windowFocusHandler
	windowFocusMu.Unlock()

	if notify && handler != nil {
		handler(anyActive)
	}
}

// SetMainFrontendIdle records whether the main window's frontend has entered
// deep user inactivity (for example, visible and focused overnight without any
// mouse or keyboard interaction). Returning to active clears this flag.
func SetMainFrontendIdle(idle bool) {
	windowFocusMu.Lock()
	mainFrontendIdle = idle
	windowFocusMu.Unlock()
}

// IsAnyWindowFocused reports whether any desktop window (main or detached)
// currently holds OS focus.
func IsAnyWindowFocused() bool {
	windowFocusMu.Lock()
	defer windowFocusMu.Unlock()
	return len(focusedWindows) > 0
}

// IsNonMainWindowFocused reports whether any detached or secondary desktop
// window (anything other than MainWindowFocusID) currently holds OS focus.
func IsNonMainWindowFocused() bool {
	windowFocusMu.Lock()
	defer windowFocusMu.Unlock()
	return hasNonMainFocusedWindowLocked()
}

// IsAnyActiveWindowFocused reports whether any desktop window currently has an
// actively interacting user. A focused detached window always counts as active;
// the main window counts as active unless its frontend has explicitly reported
// deep idle.
func IsAnyActiveWindowFocused() bool {
	windowFocusMu.Lock()
	defer windowFocusMu.Unlock()
	return isAnyActiveWindowFocusedLocked()
}

func isAnyActiveWindowFocusedLocked() bool {
	if hasNonMainFocusedWindowLocked() {
		return true
	}
	if _, ok := focusedWindows[MainWindowFocusID]; ok {
		return !mainFrontendIdle
	}
	return false
}

func hasNonMainFocusedWindowLocked() bool {
	for id := range focusedWindows {
		if id != MainWindowFocusID {
			return true
		}
	}
	return false
}
