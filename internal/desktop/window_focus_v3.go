//go:build wails3

package desktop

import (
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/events"
)

// WindowLostFocusEventForOS returns the Wails v3 window event representing true
// top-level OS window deactivation for the given GOOS.
//
// On Windows, events.Common.WindowLostFocus maps both WM_ACTIVATE(WA_INACTIVE)
// and WM_KILLFOCUS (events.Windows.WindowKillFocus). Wails emits WindowKillFocus
// whenever keyboard focus moves from the host HWND into the embedded WebView2
// child HWND (for example after dragging/resizing the window and clicking back
// into the page), which would falsely treat an actively used foreground window
// as unfocused. Listening to events.Windows.WindowInactive tracks real OS window
// deactivation without child-HWND false positives.
func WindowLostFocusEventForOS(goos string) events.WindowEventType {
	if goos == "windows" {
		return events.Windows.WindowInactive
	}
	return events.Common.WindowLostFocus
}

// WindowLostFocusEvent returns WindowLostFocusEventForOS(runtime.GOOS).
func WindowLostFocusEvent() events.WindowEventType {
	return WindowLostFocusEventForOS(runtime.GOOS)
}
