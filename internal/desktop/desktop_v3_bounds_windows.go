//go:build wails3 && windows

package desktop

import (
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	winWMSize        = 0x0005
	winSizeRestored  = 0
	winSizeMaximized = 2
)

type winClientRect struct {
	Left   int32
	Top    int32
	Right  int32
	Bottom int32
}

var (
	desktopGetClientRect = desktopUser32.NewProc("GetClientRect")
	desktopIsIconic      = desktopUser32.NewProc("IsIconic")
	desktopIsZoomed      = desktopUser32.NewProc("IsZoomed")
	desktopPostMessageW  = desktopUser32.NewProc("PostMessageW")
)

// refreshNativeWebViewBounds posts a WM_SIZE with the live physical client-area
// dimensions so Wails v3 resyncs WebView2's controller bounds via ResizeWithBounds
// without calling SetBounds/SetWindowPos (avoiding mixed-DPI outer-window drift).
func refreshNativeWebViewBounds(window *application.WebviewWindow) error {
	if window == nil {
		return nil
	}
	hwnd := uintptr(window.NativeWindow())
	if hwnd == 0 {
		return nil
	}
	if iconic, _, _ := desktopIsIconic.Call(hwnd); iconic != 0 {
		return nil
	}
	var rc winClientRect
	ok, _, _ := desktopGetClientRect.Call(hwnd, uintptr(unsafe.Pointer(&rc)))
	if ok == 0 {
		return nil
	}
	width := rc.Right - rc.Left
	height := rc.Bottom - rc.Top
	if width <= 0 || height <= 0 {
		return nil
	}
	wparam := uintptr(winSizeRestored)
	if zoomed, _, _ := desktopIsZoomed.Call(hwnd); zoomed != 0 {
		wparam = uintptr(winSizeMaximized)
	}
	lparam := uintptr(uint32(width)&0xFFFF) | (uintptr(uint32(height)&0xFFFF) << 16)
	_, _, _ = desktopPostMessageW.Call(hwnd, winWMSize, wparam, lparam)
	return nil
}
