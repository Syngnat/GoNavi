//go:build wails3 && windows

package desktop

import (
	"os"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
	"golang.org/x/sys/windows"
)

const (
	wailsWindowCloseWait       = 3 * time.Second
	wailsWindowClosePollWait   = 25 * time.Millisecond
	wailsWebviewWindowClass    = "WailsWebviewWindow"
	wailsHiddenMainThreadTitle = "__wails_hidden_mainthread"
)

var (
	desktopUser32         = windows.NewLazySystemDLL("user32.dll")
	desktopDestroyWindow  = desktopUser32.NewProc("DestroyWindow")
	desktopGetWindowTextW = desktopUser32.NewProc("GetWindowTextW")

	desktopTopLevelWindowsMu       sync.Mutex
	desktopTopLevelWindowsVisit    func(hwnd uintptr, pid uint32)
	desktopTopLevelWindowsCallback = sync.OnceValue(func() uintptr {
		return syscall.NewCallback(func(hwnd uintptr, _ uintptr) uintptr {
			var pid uint32
			if _, err := windows.GetWindowThreadProcessId(windows.HWND(hwnd), &pid); err == nil && desktopTopLevelWindowsVisit != nil {
				desktopTopLevelWindowsVisit(hwnd, pid)
			}
			return 1
		})
	})
)

// closeApplicationWindowsForQuit asks every Wails window to close through the
// normal WindowClosing listener and waits until Windows has destroyed the
// native HWNDs. Closing the last window posts WM_QUIT via unregisterWindow, so
// a true return means the main loop is already exiting and App.Quit must not be
// invoked on a stopped message loop.
func closeApplicationWindowsForQuit(app *application.App) bool {
	if app == nil || app.Window == nil {
		return false
	}
	windowsToClose := app.Window.GetAll()
	if len(windowsToClose) == 0 {
		return false
	}
	handles := make([]uintptr, 0, len(windowsToClose))
	missingHandle := false
	for _, window := range windowsToClose {
		if window == nil {
			continue
		}
		if handle := uintptr(window.NativeWindow()); handle != 0 {
			handles = append(handles, handle)
		} else {
			missingHandle = true
		}
		window.Close()
	}
	if len(handles) == 0 || missingHandle {
		return false
	}
	return waitForNativeWindowsClosed(handles, wailsWindowCloseWait, nativeWindowHandleAlive)
}

func nativeWindowHandleAlive(handle uintptr) bool {
	return handle != 0 && windows.IsWindow(windows.HWND(handle))
}

func waitForNativeWindowsClosed(handles []uintptr, timeout time.Duration, alive func(uintptr) bool) bool {
	if len(handles) == 0 {
		return true
	}
	if alive == nil {
		alive = nativeWindowHandleAlive
	}
	deadline := time.Now().Add(timeout)
	for {
		remaining := 0
		for _, handle := range handles {
			if handle != 0 && alive(handle) {
				remaining++
			}
		}
		if remaining == 0 {
			return true
		}
		if !time.Now().Before(deadline) {
			return false
		}
		time.Sleep(wailsWindowClosePollWait)
	}
}

// DestroyRemainingWindowsForExit is called from Wails' PostShutdown hook on
// the Win32 UI thread. It is a last-resort guarantee for exit paths that skip
// the normal window-close wait (for example a timed-out App.Quit cleanup) so
// no WebView2 host HWND survives into ExitProcess.
func DestroyRemainingWindowsForExit() {
	handles := collectProcessTopLevelWindows(uint32(os.Getpid()))
	for _, hwnd := range handles {
		if hwnd == 0 || !desktopIsWailsWebviewWindow(hwnd) {
			continue
		}
		if desktopWindowText(hwnd) == wailsHiddenMainThreadTitle {
			continue
		}
		_, _, _ = desktopDestroyWindow.Call(hwnd)
	}
}

func collectProcessTopLevelWindows(pid uint32) []uintptr {
	desktopTopLevelWindowsMu.Lock()
	defer desktopTopLevelWindowsMu.Unlock()
	handles := make([]uintptr, 0, 4)
	desktopTopLevelWindowsVisit = func(hwnd uintptr, owner uint32) {
		if owner == pid {
			handles = append(handles, hwnd)
		}
	}
	defer func() { desktopTopLevelWindowsVisit = nil }()
	_ = windows.EnumWindows(desktopTopLevelWindowsCallback(), nil)
	return handles
}

func desktopWindowText(hwnd uintptr) string {
	buffer := make([]uint16, 128)
	length, _, _ := desktopGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buffer[0])), uintptr(len(buffer)))
	if length == 0 {
		return ""
	}
	return windows.UTF16ToString(buffer[:length])
}

func desktopIsWailsWebviewWindow(hwnd uintptr) bool {
	buffer := make([]uint16, 64)
	length, err := windows.GetClassName(windows.HWND(hwnd), &buffer[0], int32(len(buffer)))
	if err != nil || length <= 0 {
		return false
	}
	return strings.EqualFold(windows.UTF16ToString(buffer[:length]), wailsWebviewWindowClass)
}
