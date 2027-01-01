package desktop

import (
	"errors"
	"sync"
	"testing"
	"time"
	"unsafe"
)

type recordedDevToolsCall struct {
	method string
	params string
}

type mockDevToolsCaller struct {
	calls        []recordedDevToolsCall
	deferDisable bool
	disableErr   error
	disableDone  func(string, error)
	onCall       func(method string)
}

func (m *mockDevToolsCaller) CallDevTools(method, params string, done func(string, error)) error {
	m.calls = append(m.calls, recordedDevToolsCall{method: method, params: params})
	if m.onCall != nil {
		m.onCall(method)
	}
	if method == "Network.disable" && m.disableErr != nil {
		return m.disableErr
	}
	if method == "Network.disable" && m.deferDisable {
		m.disableDone = done
		return nil
	}
	if done != nil {
		done("{}", nil)
	}
	return nil
}

func TestWin64HRESULTHelpersIgnoreUpper32Bits(t *testing.T) {
	if unsafe.Sizeof(uintptr(0)) == 8 {
		// Dirty upper 32 bits from Win64 RAX with S_OK (0x00000000) in EAX.
		dirtyOK := uintptr(0x00007FF8)<<32 | uintptr(0x00000000)
		if !hresultIsOK(dirtyOK) || hresultFailed(dirtyOK) || hresultCode(dirtyOK) != 0 {
			t.Fatalf("dirty upper-32 S_OK mishandled: isOK=%v failed=%v code=%#x",
				hresultIsOK(dirtyOK), hresultFailed(dirtyOK), hresultCode(dirtyOK))
		}
		// S_FALSE (0x00000001) with dirty upper 32 bits is SUCCEEDED (>= 0) but not S_OK.
		dirtySFalse := uintptr(0x00007FF8)<<32 | uintptr(0x00000001)
		if hresultIsOK(dirtySFalse) || hresultFailed(dirtySFalse) || hresultCode(dirtySFalse) != 1 {
			t.Fatalf("dirty S_FALSE mishandled: isOK=%v failed=%v code=%#x",
				hresultIsOK(dirtySFalse), hresultFailed(dirtySFalse), hresultCode(dirtySFalse))
		}
		// E_NOINTERFACE (0x80004002) with dirty upper 32 bits is FAILED (< 0).
		dirtyNoIface := uintptr(0x00007FF8)<<32 | uintptr(0x80004002)
		if hresultIsOK(dirtyNoIface) || !hresultFailed(dirtyNoIface) || hresultCode(dirtyNoIface) != 0x80004002 {
			t.Fatalf("dirty E_NOINTERFACE mishandled: isOK=%v failed=%v code=%#x",
				hresultIsOK(dirtyNoIface), hresultFailed(dirtyNoIface), hresultCode(dirtyNoIface))
		}
	}

	if !hresultIsOK(0) || hresultFailed(0) {
		t.Fatal("zero HRESULT must be S_OK and not failed")
	}
	if hresultIsOK(0x80004005) || !hresultFailed(0x80004005) || hresultCode(0x80004005) != 0x80004005 {
		t.Fatal("E_FAIL must be failed with 32-bit code 0x80004005")
	}
}

func TestApplyCOMMemoryUsageTargetLevelHandlesWin64HRESULTAndReleases(t *testing.T) {
	var baseVtbl [iCoreWebView2_19VtblSlotCount]uintptr
	baseVtbl[comSlotQueryInterface] = 0x1111
	baseObj := &comWebView2Object{vtbl: &baseVtbl}

	var wv19Vtbl [iCoreWebView2_19VtblSlotCount]uintptr
	wv19Vtbl[comSlotRelease] = 0x2222
	wv19Vtbl[comSlotPutMemoryUsageTargetLevel] = 0x3333
	wv19Obj := &comWebView2Object{vtbl: &wv19Vtbl}

	dirtyUpper := uintptr(0)
	if unsafe.Sizeof(uintptr(0)) == 8 {
		dirtyUpper = uintptr(0x00007FF8) << 32
	}

	t.Run("win64 dirty upper 32-bit S_OK calls putLevel and releases once", func(t *testing.T) {
		var putCalls, releaseCalls int
		var gotLevel uintptr
		code, failed := applyCOMMemoryUsageTargetLevel(baseObj, coreWebView2MemoryUsageTargetLevelLow, webView2MemoryCOMOps{
			queryInterface: func(*comWebView2Object) (*comWebView2Object, uintptr) {
				return wv19Obj, dirtyUpper | 0
			},
			putLevel: func(_ *comWebView2Object, level uintptr) uintptr {
				putCalls++
				gotLevel = level
				return dirtyUpper | 0
			},
			release: func(*comWebView2Object) {
				releaseCalls++
			},
		})
		if failed || code != 0 {
			t.Fatalf("unexpected failure: failed=%v code=%#x", failed, code)
		}
		if putCalls != 1 || gotLevel != coreWebView2MemoryUsageTargetLevelLow {
			t.Fatalf("putCalls=%d gotLevel=%d, want 1 and LOW", putCalls, gotLevel)
		}
		if releaseCalls != 1 {
			t.Fatalf("releaseCalls=%d, want 1", releaseCalls)
		}
	})

	t.Run("non-OK QueryInterface with non-nil object still releases without leaking", func(t *testing.T) {
		var putCalls, releaseCalls int
		code, failed := applyCOMMemoryUsageTargetLevel(baseObj, coreWebView2MemoryUsageTargetLevelLow, webView2MemoryCOMOps{
			queryInterface: func(*comWebView2Object) (*comWebView2Object, uintptr) {
				return wv19Obj, dirtyUpper | 0x80004002
			},
			putLevel: func(*comWebView2Object, uintptr) uintptr {
				putCalls++
				return 0
			},
			release: func(*comWebView2Object) {
				releaseCalls++
			},
		})
		if failed || code != 0 {
			t.Fatalf("E_NOINTERFACE should be soft no-op, got failed=%v code=%#x", failed, code)
		}
		if putCalls != 0 {
			t.Fatalf("putLevel must not be called when QueryInterface fails, got %d", putCalls)
		}
		if releaseCalls != 1 {
			t.Fatalf("releaseCalls=%d, want 1 to avoid COM leak", releaseCalls)
		}
	})

	t.Run("putLevel failure truncates HRESULT to 32 bits and releases", func(t *testing.T) {
		var releaseCalls int
		code, failed := applyCOMMemoryUsageTargetLevel(baseObj, coreWebView2MemoryUsageTargetLevelLow, webView2MemoryCOMOps{
			queryInterface: func(*comWebView2Object) (*comWebView2Object, uintptr) {
				return wv19Obj, 0
			},
			putLevel: func(*comWebView2Object, uintptr) uintptr {
				return dirtyUpper | 0x80004005
			},
			release: func(*comWebView2Object) {
				releaseCalls++
			},
		})
		if !failed || code != 0x80004005 {
			t.Fatalf("got failed=%v code=%#x, want true and 0x80004005", failed, code)
		}
		if releaseCalls != 1 {
			t.Fatalf("releaseCalls=%d, want 1", releaseCalls)
		}
	})
}

func TestRunIdleDevToolsFlushReChecksLivenessInAsyncCallback(t *testing.T) {
	t.Run("live window completes full non-destructive CDP sequence", func(t *testing.T) {
		caller := &mockDevToolsCaller{}
		dispatched := runIdleDevToolsFlush(
			func() devToolsCaller { return caller },
			func() bool { return false },
			func() bool { return true },
		)
		if !dispatched {
			t.Fatal("expected runIdleDevToolsFlush to report dispatched=true")
		}

		want := []string{
			"Network.disable",
			"Network.enable",
			"Runtime.discardConsoleEntries",
			"HeapProfiler.collectGarbage",
		}
		if len(caller.calls) != len(want) {
			t.Fatalf("got %d calls %+v, want %d", len(caller.calls), caller.calls, len(want))
		}
		for i, method := range want {
			if caller.calls[i].method != method {
				t.Fatalf("call[%d] = %q, want %q", i, caller.calls[i].method, method)
			}
		}
		if caller.calls[1].params != cdpNetworkZeroBufferParams {
			t.Fatalf("Network.enable params = %q, want %q", caller.calls[1].params, cdpNetworkZeroBufferParams)
		}
	})

	t.Run("closing detached window before async callback aborts follow-up CDP calls", func(t *testing.T) {
		caller := &mockDevToolsCaller{deferDisable: true}
		live := true
		dispatched := runIdleDevToolsFlush(func() devToolsCaller {
			if !live {
				return nil
			}
			return caller
		}, func() bool { return false }, func() bool { return true })
		if !dispatched {
			t.Fatal("expected initial Network.disable dispatch to succeed")
		}

		if len(caller.calls) != 1 || caller.calls[0].method != "Network.disable" {
			t.Fatalf("expected only Network.disable before callback, got %+v", caller.calls)
		}

		// Window begins shutting down before the async completion callback fires.
		live = false
		caller.disableDone("{}", nil)

		if len(caller.calls) != 1 {
			t.Fatalf("closing window must not receive follow-up CDP calls, got %+v", caller.calls)
		}
	})

	t.Run("window closing mid-callback stops subsequent CDP calls", func(t *testing.T) {
		live := true
		var caller *mockDevToolsCaller
		caller = &mockDevToolsCaller{
			onCall: func(method string) {
				if method == "Network.enable" {
					live = false
				}
			},
		}
		runIdleDevToolsFlush(func() devToolsCaller {
			if !live {
				return nil
			}
			return caller
		}, func() bool { return false }, func() bool { return true })

		if len(caller.calls) != 2 {
			t.Fatalf("expected stop after Network.enable when window closes mid-callback, got %+v", caller.calls)
		}
	})

	t.Run("user waking up mid-flush still restores Network.enable but skips GC stutter", func(t *testing.T) {
		caller := &mockDevToolsCaller{deferDisable: true}
		stillIdle := true
		dispatched := runIdleDevToolsFlush(
			func() devToolsCaller { return caller },
			func() bool { return false },
			func() bool { return stillIdle },
		)
		if !dispatched {
			t.Fatal("expected initial Network.disable dispatch to succeed")
		}

		// User wakes up before Network.disable completes.
		stillIdle = false
		caller.disableDone("{}", nil)

		if len(caller.calls) != 2 {
			t.Fatalf("expected Network.disable + Network.enable only after wake-up, got %+v", caller.calls)
		}
		if caller.calls[1].method != "Network.enable" || caller.calls[1].params != cdpNetworkZeroBufferParams {
			t.Fatalf("expected zero-buffer Network.enable restoration, got %+v", caller.calls[1])
		}
	})

	t.Run("synchronous Network.disable error reports dispatched=false so cooldown gate can roll back", func(t *testing.T) {
		caller := &mockDevToolsCaller{disableErr: errors.New("cdp unavailable")}
		dispatched := runIdleDevToolsFlush(
			func() devToolsCaller { return caller },
			func() bool { return false },
			func() bool { return true },
		)
		if dispatched {
			t.Fatal("expected dispatched=false on synchronous Network.disable error")
		}
	})
}

func TestWebViewIdleFlushGateCooldownAndReset(t *testing.T) {
	var gate webviewIdleFlushGate
	t0 := time.Date(2026, 12, 23, 0, 0, 0, 0, time.UTC)

	seq1, ok := gate.tryAcquire(t0, webviewIdleMemoryFlushCooldown)
	if !ok || seq1 == 0 {
		t.Fatal("first flush acquire must succeed")
	}
	// Concurrent acquire while in-flight is rejected.
	if _, ok := gate.tryAcquire(t0.Add(time.Hour), webviewIdleMemoryFlushCooldown); ok {
		t.Fatal("in-flight flush must block concurrent acquire")
	}
	gate.complete(seq1)

	// Within cooldown, repeated idle trims do not re-flush CDP.
	if _, ok := gate.tryAcquire(t0.Add(webviewIdleMemoryFlushCooldown-time.Second), webviewIdleMemoryFlushCooldown); ok {
		t.Fatal("acquire before cooldown elapsed must be rejected")
	}

	// After cooldown elapses during prolonged overnight idle, re-flush succeeds.
	seq2, ok := gate.tryAcquire(t0.Add(webviewIdleMemoryFlushCooldown), webviewIdleMemoryFlushCooldown)
	if !ok || seq2 <= seq1 {
		t.Fatal("re-flush after cooldown elapsed must succeed")
	}
	// Cancel rolls back lastFlushAt so the next idle cycle can flush immediately.
	gate.cancel(seq2)
	seq3, ok := gate.tryAcquire(t0.Add(webviewIdleMemoryFlushCooldown+time.Second), webviewIdleMemoryFlushCooldown)
	if !ok {
		t.Fatal("acquire after cancel must succeed immediately")
	}

	// Reset clears cooldown and invalidates stale in-flight seq so old completion cannot clobber a new acquire.
	gate.reset()
	seq4, ok := gate.tryAcquire(t0.Add(webviewIdleMemoryFlushCooldown+2*time.Second), webviewIdleMemoryFlushCooldown)
	if !ok {
		t.Fatal("acquire immediately after reset must succeed")
	}
	gate.complete(seq3) // stale seq from before reset
	if _, ok := gate.tryAcquire(t0.Add(2*time.Hour), webviewIdleMemoryFlushCooldown); ok {
		t.Fatal("stale complete(seq3) must not release in-flight seq4")
	}
	gate.cancel(seq3) // stale cancel from before reset
	if _, ok := gate.tryAcquire(t0.Add(2*time.Hour), webviewIdleMemoryFlushCooldown); ok {
		t.Fatal("stale cancel(seq3) must not release in-flight seq4")
	}
	gate.complete(seq4)

	// Concurrent stress under -race.
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(offset int) {
			defer wg.Done()
			now := t0.Add(time.Duration(offset) * webviewIdleMemoryFlushCooldown)
			if seq, acquired := gate.tryAcquire(now, webviewIdleMemoryFlushCooldown); acquired {
				gate.complete(seq)
			}
		}(i + 2)
	}
	wg.Wait()
}
