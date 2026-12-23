//go:build wails3

package desktop

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/events"
)

func TestWindowLostFocusEventForOSAvoidsWindowsChildKillFocus(t *testing.T) {
	if got := WindowLostFocusEventForOS("windows"); got != events.Windows.WindowInactive {
		t.Fatalf("windows lost-focus event = %v, want events.Windows.WindowInactive (%v)", got, events.Windows.WindowInactive)
	}
	if got := WindowLostFocusEventForOS("darwin"); got != events.Common.WindowLostFocus {
		t.Fatalf("darwin lost-focus event = %v, want events.Common.WindowLostFocus (%v)", got, events.Common.WindowLostFocus)
	}
	if got := WindowLostFocusEventForOS("linux"); got != events.Common.WindowLostFocus {
		t.Fatalf("linux lost-focus event = %v, want events.Common.WindowLostFocus (%v)", got, events.Common.WindowLostFocus)
	}
}
