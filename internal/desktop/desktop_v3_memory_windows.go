//go:build wails3 && windows

package desktop

import (
	"os"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
	"golang.org/x/sys/windows"
)

var (
	iidICoreWebView2_19 = windows.GUID{
		Data1: 0x6921f954,
		Data2: 0x79b0,
		Data3: 0x437f,
		Data4: [8]byte{0xa9, 0x97, 0xc8, 0x58, 0x11, 0x89, 0x7c, 0x68},
	}

	webviewMemoryTargetLow atomic.Bool
	webviewIdleFlush       webviewIdleFlushGate
	webviewMemoryClock     = time.Now
)

func isWebView2MemoryTuningDisabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("GONAVI_DISABLE_WEBVIEW2_MEMORY_FLAGS"))) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

// SetWebViewMemoryTargetLow switches every open Wails v3 WebView2 window
// between COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW (when hidden, unfocused,
// or deep-idle overnight) and NORMAL (when active/focused). On WebView2
// runtimes older than 114 (such as Windows 7 Fixed Version 109), QueryInterface
// returns E_NOINTERFACE and the call safely becomes a no-op.
func SetWebViewMemoryTargetLow(low bool) {
	if isWebView2MemoryTuningDisabled() || quitDispatched.Load() {
		return
	}
	if low && IsAnyActiveWindowFocused() {
		return
	}
	app, _, err := current()
	if err != nil || app == nil || app.Window == nil {
		return
	}
	if !low {
		webviewIdleFlush.reset()
		if !webviewMemoryTargetLow.Swap(false) {
			return
		}
	} else if !webviewMemoryTargetLow.CompareAndSwap(false, true) {
		return
	}
	targetLevel := coreWebView2MemoryUsageTargetLevelNormal
	if low {
		targetLevel = coreWebView2MemoryUsageTargetLevelLow
	}
	application.InvokeAsync(func() {
		if quitDispatched.Load() {
			return
		}
		if targetLevel == coreWebView2MemoryUsageTargetLevelLow {
			if !webviewMemoryTargetLow.Load() || IsAnyActiveWindowFocused() {
				webviewMemoryTargetLow.Store(false)
				return
			}
		} else if webviewMemoryTargetLow.Load() {
			return
		}
		applied := applyWebView2MemoryUsageTargetLevel(app, targetLevel)
		if targetLevel == coreWebView2MemoryUsageTargetLevelLow && applied == 0 {
			webviewMemoryTargetLow.CompareAndSwap(true, false)
		}
	})
}

// TuneWebViewDevToolsMemory caps Blink InspectorNetworkAgent response/POST
// body buffers to 0 bytes on every open Wails v3 WebView2 window. This
// preserves Wails v3 request-cancellation CDP events while eliminating the
// default 100 MB response-body buffer inside the WebView2 renderer process.
func TuneWebViewDevToolsMemory() {
	if isWebView2MemoryTuningDisabled() || quitDispatched.Load() {
		return
	}
	webviewIdleFlush.reset()
	app, _, err := current()
	if err != nil || app == nil || app.Window == nil {
		return
	}
	application.InvokeAsync(func() {
		if quitDispatched.Load() {
			return
		}
		applyWebView2DevToolsTuning(app, false)
	})
}

// FlushWebViewIdleMemory resets accumulated Blink NetworkResourcesData records
// (including POST EncodedFormData), drops V8 Inspector console-retained object
// graphs, and triggers renderer GC on a bounded cooldown during prolonged idle
// while no window has an active user.
// Note: Memory.forciblyPurgeJavaScriptMemory is intentionally NOT used because
// it destroys the active JS execution context in Chromium.
func FlushWebViewIdleMemory() {
	if isWebView2MemoryTuningDisabled() || quitDispatched.Load() || IsAnyActiveWindowFocused() {
		return
	}
	app, _, err := current()
	if err != nil || app == nil || app.Window == nil {
		return
	}
	seq, ok := webviewIdleFlush.tryAcquire(webviewMemoryClock(), webviewIdleMemoryFlushCooldown)
	if !ok {
		return
	}
	application.InvokeAsync(func() {
		if quitDispatched.Load() || IsAnyActiveWindowFocused() {
			webviewIdleFlush.cancel(seq)
			return
		}
		if applyWebView2DevToolsTuning(app, true) == 0 {
			webviewIdleFlush.cancel(seq)
			return
		}
		webviewIdleFlush.complete(seq)
	})
}

func applyWebView2MemoryUsageTargetLevel(app *application.App, level uintptr) int {
	defer func() {
		_ = recover()
	}()
	if app == nil || app.Window == nil {
		return 0
	}
	applied := 0
	for _, win := range app.Window.GetAll() {
		wvWin, ok := win.(*application.WebviewWindow)
		if !ok || wvWin == nil {
			continue
		}
		baseObj := extractWailsV3WebView2Object(wvWin)
		if baseObj == nil {
			continue
		}
		applied++
		_ = putICoreWebView2MemoryUsageTargetLevel(baseObj, level)
	}
	return applied
}

func applyWebView2DevToolsTuning(app *application.App, flushIdle bool) int {
	defer func() {
		_ = recover()
	}()
	if app == nil || app.Window == nil {
		return 0
	}
	dispatched := 0
	for _, win := range app.Window.GetAll() {
		wvWin, ok := win.(*application.WebviewWindow)
		if !ok || wvWin == nil {
			continue
		}
		initialChromium := extractWailsV3ChromiumValue(wvWin)
		if !initialChromium.IsValid() || initialChromium.IsNil() || !initialChromium.CanInterface() {
			continue
		}
		caller, _ := initialChromium.Interface().(devToolsCaller)
		if caller == nil {
			continue
		}
		if !flushIdle {
			if caller.CallDevTools("Network.enable", cdpNetworkZeroBufferParams, func(string, error) {}) == nil {
				dispatched++
			}
			continue
		}
		initialChromiumPtr := initialChromium.Pointer()
		targetWin := wvWin
		if runIdleDevToolsFlush(
			func() devToolsCaller {
				if !isWailsV3WindowOpen(app, targetWin) {
					return nil
				}
				currentChromium := extractWailsV3ChromiumValue(targetWin)
				if !currentChromium.IsValid() || currentChromium.IsNil() || currentChromium.Pointer() != initialChromiumPtr {
					return nil
				}
				if !currentChromium.CanInterface() {
					return nil
				}
				liveCaller, _ := currentChromium.Interface().(devToolsCaller)
				return liveCaller
			},
			quitDispatched.Load,
			func() bool { return !IsAnyActiveWindowFocused() },
		) {
			dispatched++
		}
	}
	return dispatched
}

func isWailsV3WindowOpen(app *application.App, target *application.WebviewWindow) bool {
	if app == nil || app.Window == nil || target == nil {
		return false
	}
	for _, win := range app.Window.GetAll() {
		wvWin, ok := win.(*application.WebviewWindow)
		if ok && wvWin == target {
			return true
		}
	}
	return false
}

func isWailsV3WindowClosingOrDestroyed(winVal reflect.Value) bool {
	if closeStartedField := winVal.FieldByName("closeStarted"); closeStartedField.IsValid() && closeStartedField.CanAddr() {
		if closeStarted, ok := reflect.NewAt(closeStartedField.Type(), closeStartedField.Addr().UnsafePointer()).Interface().(*atomic.Bool); ok && closeStarted.Load() {
			return true
		}
	}
	destroyedField := winVal.FieldByName("destroyed")
	if !destroyedField.IsValid() || destroyedField.Kind() != reflect.Bool {
		return false
	}
	if lockField := winVal.FieldByName("destroyedLock"); lockField.IsValid() && lockField.CanAddr() {
		if mu, ok := reflect.NewAt(lockField.Type(), lockField.Addr().UnsafePointer()).Interface().(*sync.RWMutex); ok {
			mu.RLock()
			destroyed := destroyedField.Bool()
			mu.RUnlock()
			return destroyed
		}
	}
	return destroyedField.Bool()
}

func extractWailsV3ChromiumValue(win *application.WebviewWindow) reflect.Value {
	if win == nil {
		return reflect.Value{}
	}
	winVal := reflect.ValueOf(win).Elem()
	if isWailsV3WindowClosingOrDestroyed(winVal) {
		return reflect.Value{}
	}
	implField := winVal.FieldByName("impl")
	if !implField.IsValid() || implField.IsNil() {
		return reflect.Value{}
	}
	implVal := readUnexportedReflectValue(implField)
	if !implVal.IsValid() || implVal.IsNil() {
		return reflect.Value{}
	}
	// Unwrap the webviewWindowImpl interface to *windowsWebviewWindow.
	if implVal.Kind() == reflect.Interface {
		implVal = implVal.Elem()
	}
	if !implVal.IsValid() || implVal.Kind() != reflect.Pointer || implVal.IsNil() {
		return reflect.Value{}
	}
	if recoveryField := implVal.Elem().FieldByName("webviewRecoveryPending"); recoveryField.IsValid() && recoveryField.Kind() == reflect.Bool && recoveryField.Bool() {
		return reflect.Value{}
	}
	chromiumField := implVal.Elem().FieldByName("chromium")
	if !chromiumField.IsValid() || chromiumField.Kind() != reflect.Pointer || chromiumField.IsNil() {
		return reflect.Value{}
	}
	chromiumVal := readUnexportedReflectValue(chromiumField)
	if !chromiumVal.IsValid() || chromiumVal.IsNil() {
		return reflect.Value{}
	}
	shuttingDownField := chromiumVal.Elem().FieldByName("shuttingDown")
	if shuttingDownField.IsValid() && shuttingDownField.Kind() == reflect.Bool && shuttingDownField.Bool() {
		return reflect.Value{}
	}
	if chromiumVal.CanInterface() {
		if readyChecker, ok := chromiumVal.Interface().(interface{ IsReady() bool }); ok && !readyChecker.IsReady() {
			return reflect.Value{}
		}
	}
	webviewField := chromiumVal.Elem().FieldByName("webview")
	if !webviewField.IsValid() || webviewField.Kind() != reflect.Pointer || webviewField.IsNil() {
		return reflect.Value{}
	}
	return chromiumVal
}

func extractWailsV3WebView2Object(win *application.WebviewWindow) *comWebView2Object {
	chromiumVal := extractWailsV3ChromiumValue(win)
	if !chromiumVal.IsValid() || chromiumVal.IsNil() {
		return nil
	}
	webviewField := chromiumVal.Elem().FieldByName("webview")
	if !webviewField.IsValid() || webviewField.Kind() != reflect.Pointer || webviewField.IsNil() {
		return nil
	}
	return (*comWebView2Object)(webviewField.UnsafePointer())
}

func extractWailsV3DevToolsCaller(win *application.WebviewWindow) devToolsCaller {
	chromiumVal := extractWailsV3ChromiumValue(win)
	if !chromiumVal.IsValid() || chromiumVal.IsNil() || !chromiumVal.CanInterface() {
		return nil
	}
	caller, _ := chromiumVal.Interface().(devToolsCaller)
	return caller
}

func readUnexportedReflectValue(field reflect.Value) reflect.Value {
	if !field.IsValid() || !field.CanAddr() {
		return reflect.Value{}
	}
	return reflect.NewAt(field.Type(), field.Addr().UnsafePointer()).Elem()
}

func putICoreWebView2MemoryUsageTargetLevel(baseObj *comWebView2Object, level uintptr) error {
	code, failed := applyCOMMemoryUsageTargetLevel(baseObj, level, webView2MemoryCOMOps{
		queryInterface: func(base *comWebView2Object) (*comWebView2Object, uintptr) {
			var wv19Obj *comWebView2Object
			hr, _, _ := syscall.SyscallN(
				base.vtbl[comSlotQueryInterface],
				uintptr(unsafe.Pointer(base)),
				uintptr(unsafe.Pointer(&iidICoreWebView2_19)),
				uintptr(unsafe.Pointer(&wv19Obj)),
			)
			return wv19Obj, hr
		},
		putLevel: func(wv19 *comWebView2Object, targetLevel uintptr) uintptr {
			hr, _, _ := syscall.SyscallN(
				wv19.vtbl[comSlotPutMemoryUsageTargetLevel],
				uintptr(unsafe.Pointer(wv19)),
				targetLevel,
			)
			return hr
		},
		release: func(wv19 *comWebView2Object) {
			if wv19 != nil && wv19.vtbl != nil {
				if release := wv19.vtbl[comSlotRelease]; release != 0 {
					_, _, _ = syscall.SyscallN(release, uintptr(unsafe.Pointer(wv19)))
				}
			}
		},
	})
	if failed {
		return windows.Errno(code)
	}
	return nil
}
