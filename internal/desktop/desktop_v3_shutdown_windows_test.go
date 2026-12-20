//go:build wails3 && windows

package desktop

import (
	"testing"
	"time"
)

func TestWaitForNativeWindowsClosedReturnsWhenHandlesDisappear(t *testing.T) {
	t.Parallel()

	alive := map[uintptr]bool{0x1001: true, 0x1002: true}
	calls := 0
	closed := waitForNativeWindowsClosed([]uintptr{0x1001, 0x1002}, time.Second, func(handle uintptr) bool {
		calls++
		if calls >= 4 {
			delete(alive, handle)
		}
		return alive[handle]
	})
	if !closed {
		t.Fatal("expected closed handles to finish waiting")
	}
}

func TestWaitForNativeWindowsClosedTimesOutWhileHandleLingers(t *testing.T) {
	t.Parallel()

	started := time.Now()
	closed := waitForNativeWindowsClosed([]uintptr{0x2001}, 40*time.Millisecond, func(uintptr) bool {
		return true
	})
	if closed {
		t.Fatal("expected lingering handle to time out")
	}
	if elapsed := time.Since(started); elapsed < 30*time.Millisecond {
		t.Fatalf("wait returned too early: %s", elapsed)
	}
}
