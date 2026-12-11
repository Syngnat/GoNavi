package plugin

import (
	"context"
	"errors"
	"testing"
	"time"
)

// watchdogBudget is the dispatch budget both tests below use and wait out. It has to outlast the
// fixture's 75ms reply, the follow-up heartbeat probe and a loaded runner's scheduling noise,
// yet stay short enough that a test can sleep past it and prove the watchdog really was stopped.
const watchdogBudget = 2 * time.Second

// dispatchPullThenCancelCaller starts a pull the "hold" fixture never answers on its own, waits
// until the request is registered with the child, then cancels the caller. Waiting for dispatch
// first matters: a caller budget that expires before the frame is written never arms the reply
// watchdog, so the fault these tests wait for can never happen.
func dispatchPullThenCancelCaller(t *testing.T, manager *Manager, instance *instance, status Status) error {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	callErr := make(chan error, 1)
	go func() {
		_, err := manager.InvokeAIProviderGeneration(ctx, status.Manifest.ID, status.Generation, "first", status.Digest, aiArguments("pull", "first"))
		callErr <- err
	}()
	waitFor(t, "pull request registered with the plugin process", func() bool {
		instance.process.mu.Lock()
		defer instance.process.mu.Unlock()
		return len(instance.process.pending) > 0
	})
	// callBounded arms the reply watchdog right after writing the frame; a short yield is enough
	// for that goroutine to reach the arm call before the caller cancels.
	time.Sleep(20 * time.Millisecond)
	cancel()
	select {
	case err := <-callErr:
		return err
	case <-time.After(2 * time.Second):
		t.Fatal("cancelled caller did not return")
		return nil
	}
}

func TestAIWatchdogSurvivesCallerDeadlineAndHealthyPong(t *testing.T) {
	manager, status := runningAIProvider(t, "hold")
	// The watchdog budget has to dominate the cancel and the heartbeat probe: the ping below is a
	// real stdin/stdout round trip through a child process, and a loaded runner can spend tens of
	// milliseconds scheduling it. A budget close to the probe would let the watchdog fire while
	// the ping is still in flight, which the transport reports as a watchdog failure rather than
	// as an unresponsive fixture.
	manager.opts.InvocationTimeout = watchdogBudget
	manager.mu.Lock()
	instance := manager.instances[status.Manifest.ID]
	manager.mu.Unlock()
	// Do not race a short caller deadline against dispatch: on a loaded runner the deadline can
	// expire before the request is written, so no watchdog is ever armed and the fault below can
	// never happen. Dispatch first, then let the caller give up.
	if err := dispatchPullThenCancelCaller(t, manager, instance, status); !errors.Is(err, context.Canceled) {
		t.Fatalf("caller cancel: %v", err)
	}
	if manager.List()[0].State != StateRunning {
		t.Fatal("caller timeout quarantined before own pending watchdog")
	}
	// Keep the ping's own budget well inside the watchdog budget. Sharing one second with the
	// watchdog would reopen the same race at the far end: a ping still in flight when the
	// watchdog fires is reported as a watchdog failure, not as unresponsive fixture.
	pong, pongCancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer pongCancel()
	if _, err := instance.process.call(pong, "plugin.ping", struct{}{}); err != nil {
		t.Fatalf("fixture was not responsive to heartbeat: %v", err)
	}
	// The supervisor may restart a faulted instance before the next 10ms poll,
	// so a transient StateFaulted can be missed on a loaded runner. A generation
	// bump is the durable evidence that the watchdog faulted the process.
	waitFor(t, "watchdog faulted or restarted", func() bool {
		for _, current := range manager.List() {
			if current.Manifest.ID != status.Manifest.ID {
				continue
			}
			return current.State == StateFaulted || current.Generation > status.Generation
		}
		return false
	})
	waitFor(t, "watchdog settled canceled reply credit", func() bool {
		instance.aiTraffic.mu.Lock()
		defer instance.aiTraffic.mu.Unlock()
		return instance.aiTraffic.pending == 0
	})
}

func TestAILateReplyStopsPendingWatchdogWithoutFault(t *testing.T) {
	manager, status := runningAIProvider(t, "delay")
	manager.opts.InvocationTimeout = watchdogBudget
	manager.mu.Lock()
	instance := manager.instances[status.Manifest.ID]
	manager.mu.Unlock()
	// Do not race a short caller budget against dispatch: on a loaded runner it can expire before
	// the request is written and the late reply would never be requested at all. Dispatch first,
	// cancel after the request is on the wire, then let the fixture's 75ms reply arrive late.
	if err := dispatchPullThenCancelCaller(t, manager, instance, status); !errors.Is(err, context.Canceled) {
		t.Fatalf("caller cancel: %v", err)
	}
	waitFor(t, "late75ms reply settled", func() bool {
		instance.aiTraffic.mu.Lock()
		defer instance.aiTraffic.mu.Unlock()
		return instance.aiTraffic.pending == 0
	})
	// Sleep past the whole budget: an unstopped watchdog has fired by now and faulted the
	// process, which is exactly the regression this test exists to catch.
	time.Sleep(watchdogBudget + 100*time.Millisecond)
	if manager.List()[0].State != StateRunning {
		t.Fatal("settled late reply retained a live watchdog")
	}
}
