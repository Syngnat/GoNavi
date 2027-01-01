//go:build wails3 && windows

package desktop

import (
	"reflect"
	"sync"
	"sync/atomic"
	"testing"
	"unsafe"
)

type fakeDevToolsCaller struct {
	calls []struct {
		method string
		params string
	}
}

func (f *fakeDevToolsCaller) CallDevTools(method, params string, done func(string, error)) error {
	f.calls = append(f.calls, struct {
		method string
		params string
	}{method: method, params: params})
	if done != nil {
		done("{}", nil)
	}
	return nil
}

func TestWebView2MemoryConstantsAndEnvOptOut(t *testing.T) {
	if iCoreWebView2_19VtblSlotCount != 121 {
		t.Fatalf("vtable slot count = %d, want 121", iCoreWebView2_19VtblSlotCount)
	}
	if comSlotPutMemoryUsageTargetLevel != 120 {
		t.Fatalf("put_MemoryUsageTargetLevel slot = %d, want 120", comSlotPutMemoryUsageTargetLevel)
	}
	if coreWebView2MemoryUsageTargetLevelNormal != 0 || coreWebView2MemoryUsageTargetLevelLow != 1 {
		t.Fatalf("unexpected target level constants")
	}
	if unsafe.Sizeof(comWebView2Object{}) != unsafe.Sizeof(uintptr(0)) {
		t.Fatalf("comWebView2Object must be pointer-sized")
	}

	t.Setenv("GONAVI_DISABLE_WEBVIEW2_MEMORY_FLAGS", "")
	if isWebView2MemoryTuningDisabled() {
		t.Fatal("expected memory tuning enabled by default")
	}
	t.Setenv("GONAVI_DISABLE_WEBVIEW2_MEMORY_FLAGS", "1")
	if !isWebView2MemoryTuningDisabled() {
		t.Fatal("expected GONAVI_DISABLE_WEBVIEW2_MEMORY_FLAGS=1 to disable memory tuning")
	}

	// Nil safety checks.
	if extractWailsV3WebView2Object(nil) != nil {
		t.Fatal("expected nil object for nil window")
	}
	if extractWailsV3DevToolsCaller(nil) != nil {
		t.Fatal("expected nil devtools caller for nil window")
	}
	if err := putICoreWebView2MemoryUsageTargetLevel(nil, coreWebView2MemoryUsageTargetLevelLow); err != nil {
		t.Fatalf("nil COM object should no-op, got %v", err)
	}
}

func TestRunIdleDevToolsFlushIssuesNonDestructiveSequence(t *testing.T) {
	fake := &fakeDevToolsCaller{}
	if !runIdleDevToolsFlush(func() devToolsCaller { return fake }, func() bool { return false }, func() bool { return true }) {
		t.Fatal("expected runIdleDevToolsFlush to report dispatched=true")
	}

	if len(fake.calls) != 4 {
		t.Fatalf("got %d CDP calls, want 4: %+v", len(fake.calls), fake.calls)
	}
	wantMethods := []string{
		"Network.disable",
		"Network.enable",
		"Runtime.discardConsoleEntries",
		"HeapProfiler.collectGarbage",
	}
	for i, want := range wantMethods {
		if fake.calls[i].method != want {
			t.Fatalf("call[%d] method = %q, want %q", i, fake.calls[i].method, want)
		}
	}
	if fake.calls[1].params != cdpNetworkZeroBufferParams {
		t.Fatalf("Network.enable params = %q, want %q", fake.calls[1].params, cdpNetworkZeroBufferParams)
	}
}

func TestIsWailsV3WindowClosingOrDestroyedDetectsEarlyCloseAndDestroyed(t *testing.T) {
	type syntheticWindow struct {
		destroyed     bool
		destroyedLock sync.RWMutex
		closeStarted  atomic.Bool
	}
	w := &syntheticWindow{}
	val := reflect.ValueOf(w).Elem()
	if isWailsV3WindowClosingOrDestroyed(val) {
		t.Fatal("live window must not be reported closing or destroyed")
	}
	w.closeStarted.Store(true)
	if !isWailsV3WindowClosingOrDestroyed(val) {
		t.Fatal("closeStarted=true must be detected immediately")
	}
	w.closeStarted.Store(false)
	w.destroyedLock.Lock()
	w.destroyed = true
	w.destroyedLock.Unlock()
	if !isWailsV3WindowClosingOrDestroyed(val) {
		t.Fatal("destroyed=true must be detected")
	}
}
