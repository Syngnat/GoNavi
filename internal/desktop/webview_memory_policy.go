package desktop

import (
	"sync"
	"time"
)

// Verified directly against official Microsoft.Web.WebView2 1.0.4402.50 WebView2.h:
//
//	MIDL_INTERFACE("6921f954-79b0-437f-a997-c85811897c68") ICoreWebView2_19
//	Total vtable slots: 121
//	  [0]   QueryInterface
//	  [1]   AddRef
//	  [2]   Release
//	  [119] get_MemoryUsageTargetLevel
//	  [120] put_MemoryUsageTargetLevel
const (
	coreWebView2MemoryUsageTargetLevelNormal uintptr = 0
	coreWebView2MemoryUsageTargetLevelLow    uintptr = 1

	comSlotQueryInterface            = 0
	comSlotRelease                   = 2
	comSlotPutMemoryUsageTargetLevel = 120
	iCoreWebView2_19VtblSlotCount    = 121

	// Wails v3.1.0 request cancellation enables CDP Network with `{}` which
	// defaults Blink's InspectorNetworkAgent to a 100 MB response-body buffer
	// plus unbounded NetworkResourcesData metadata retention. Setting all three
	// buffer limits to 0 keeps Network.requestWillBeSent / loadingFinished /
	// loadingFailed working while preventing double-buffering every RPC payload.
	cdpNetworkZeroBufferParams = `{"maxTotalBufferSize":0,"maxResourceBufferSize":0,"maxPostDataSize":0}`

	// Blink's NetworkResourcesData::ResourceData still retains POST body
	// EncodedFormData until Network.disable runs. Re-flushing periodically on a
	// bounded cooldown during prolonged overnight idle reclaims any background
	// requests fired after the initial idle flush without churning CDP.
	webviewIdleMemoryFlushCooldown = 10 * time.Minute
)

type comWebView2Object struct {
	vtbl *[iCoreWebView2_19VtblSlotCount]uintptr
}

type devToolsCaller interface {
	CallDevTools(method, params string, done func(string, error)) error
}

type webView2MemoryCOMOps struct {
	queryInterface func(base *comWebView2Object) (*comWebView2Object, uintptr)
	putLevel       func(wv19 *comWebView2Object, level uintptr) uintptr
	release        func(wv19 *comWebView2Object)
}

// On Windows x64 ABI, 32-bit HRESULT values returned in EAX can leave undefined
// non-zero upper 32 bits in RAX. Always narrow to 32 bits before inspecting.
func hresultIsOK(hr uintptr) bool {
	return uint32(hr) == 0
}

func hresultFailed(hr uintptr) bool {
	return int32(hr) < 0
}

func hresultCode(hr uintptr) uint32 {
	return uint32(hr)
}

// applyCOMMemoryUsageTargetLevel executes the QueryInterface ->
// put_MemoryUsageTargetLevel -> Release sequence using 32-bit HRESULT semantics
// and guarantees any non-nil QueryInterface result is always released.
func applyCOMMemoryUsageTargetLevel(
	baseObj *comWebView2Object,
	level uintptr,
	ops webView2MemoryCOMOps,
) (uint32, bool) {
	if baseObj == nil || baseObj.vtbl == nil || ops.queryInterface == nil || ops.putLevel == nil {
		return 0, false
	}
	if baseObj.vtbl[comSlotQueryInterface] == 0 {
		return 0, false
	}
	wv19Obj, hr := ops.queryInterface(baseObj)
	if wv19Obj != nil && ops.release != nil {
		defer ops.release(wv19Obj)
	}
	if !hresultIsOK(hr) || wv19Obj == nil || wv19Obj.vtbl == nil {
		return 0, false
	}
	if wv19Obj.vtbl[comSlotPutMemoryUsageTargetLevel] == 0 {
		return 0, false
	}
	hr = ops.putLevel(wv19Obj, level)
	if hresultFailed(hr) {
		return hresultCode(hr), true
	}
	return 0, false
}

// webviewIdleFlushGate enforces a bounded cooldown between overnight CDP idle
// flushes while tracking a monotonic sequence so stale async callbacks from
// before a reset cannot corrupt a subsequent flush cycle.
type webviewIdleFlushGate struct {
	mu          sync.Mutex
	inFlight    bool
	activeSeq   uint64
	lastFlushAt time.Time
}

func (g *webviewIdleFlushGate) tryAcquire(now time.Time, cooldown time.Duration) (uint64, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.inFlight {
		return 0, false
	}
	if !g.lastFlushAt.IsZero() && cooldown > 0 {
		elapsed := now.Sub(g.lastFlushAt)
		if elapsed >= 0 && elapsed < cooldown {
			return 0, false
		}
	}
	g.activeSeq++
	g.inFlight = true
	g.lastFlushAt = now
	return g.activeSeq, true
}

func (g *webviewIdleFlushGate) complete(seq uint64) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.activeSeq == seq {
		g.inFlight = false
	}
}

func (g *webviewIdleFlushGate) cancel(seq uint64) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.activeSeq == seq {
		g.inFlight = false
		g.lastFlushAt = time.Time{}
	}
}

func (g *webviewIdleFlushGate) reset() {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.activeSeq++
	g.inFlight = false
	g.lastFlushAt = time.Time{}
}

// runIdleDevToolsFlush resets Blink's NetworkResourcesData (including POST
// EncodedFormData), discards inspector console entries, and requests renderer
// GC. The live-caller resolver is re-checked inside the async Network.disable
// callback before every follow-up call so closing a detached window mid-flight
// can never call into a torn-down edge.Chromium / nil webview.
//
// If the user becomes active while Network.disable is in flight (isStillIdle
// returns false), Network.enable with zero-buffer limits is STILL restored so
// Wails v3 request cancellation never stays disabled, while optional idle-only
// console/GC calls are skipped to avoid foreground UI stutter.
//
// Returns true if Network.disable was dispatched without synchronous error.
func runIdleDevToolsFlush(
	resolveLiveCaller func() devToolsCaller,
	isQuitting func() bool,
	isStillIdle func() bool,
) bool {
	if resolveLiveCaller == nil {
		return false
	}
	if isQuitting != nil && isQuitting() {
		return false
	}
	initialCaller := resolveLiveCaller()
	if initialCaller == nil {
		return false
	}
	err := initialCaller.CallDevTools("Network.disable", "{}", func(string, error) {
		defer func() {
			_ = recover()
		}()
		if isQuitting != nil && isQuitting() {
			return
		}
		liveCaller := resolveLiveCaller()
		if liveCaller == nil {
			return
		}
		_ = liveCaller.CallDevTools("Network.enable", cdpNetworkZeroBufferParams, func(string, error) {})
		if isQuitting != nil && isQuitting() {
			return
		}
		if isStillIdle != nil && !isStillIdle() {
			return
		}
		if liveCaller = resolveLiveCaller(); liveCaller == nil {
			return
		}
		_ = liveCaller.CallDevTools("Runtime.discardConsoleEntries", "{}", func(string, error) {})
		if isQuitting != nil && isQuitting() {
			return
		}
		if isStillIdle != nil && !isStillIdle() {
			return
		}
		if liveCaller = resolveLiveCaller(); liveCaller == nil {
			return
		}
		_ = liveCaller.CallDevTools("HeapProfiler.collectGarbage", "{}", func(string, error) {})
	})
	return err == nil
}
