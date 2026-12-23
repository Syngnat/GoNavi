package plugin

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestReconcileSkipsRedundantSteadyStateLoadAndReactsToNotify(t *testing.T) {
	m, err := NewManager(Options{
		Root:              t.TempDir(),
		HostVersion:       "1.0.0",
		ReconcileInterval: 10 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	if m.opts.ReconcileInterval != 10*time.Millisecond {
		t.Fatalf("explicit ReconcileInterval = %s, want 10ms", m.opts.ReconcileInterval)
	}

	defaultOpts := defaultOptions(Options{})
	if defaultOpts.ReconcileInterval != 500*time.Millisecond {
		t.Fatalf("default ReconcileInterval = %s, want 500ms", defaultOpts.ReconcileInterval)
	}

	ctx := context.Background()
	m.reconcileDirty.Store(true)
	m.reconcile(ctx)
	if !m.canSkipSteadyReconcile() {
		t.Fatal("expected steady reconcile fast-path after clean reconcile on empty state")
	}

	// Explicit notify marks dirty so local mutations are processed immediately.
	m.notify()
	if m.canSkipSteadyReconcile() {
		t.Fatal("notify must clear steady reconcile fast-path")
	}
	m.reconcile(ctx)
	if !m.canSkipSteadyReconcile() {
		t.Fatal("expected steady reconcile fast-path to resume after clean reconcile")
	}

	// If state.json changes externally between loadStateSnapshot and markReconcileSteadySnapshot,
	// stamping the older snapshot info must NOT mask the newer file on disk.
	_, oldInfo, oldMissing, err := m.loadStateSnapshot()
	if err != nil {
		t.Fatalf("loadStateSnapshot: %v", err)
	}
	if err := os.WriteFile(filepath.Join(m.root, "state.json"), []byte(`{"schemaVersion":1,"generation":1,"records":{}}`), 0o600); err != nil {
		t.Fatalf("write external state.json: %v", err)
	}
	m.markReconcileSteadySnapshot(oldInfo, oldMissing)
	if m.canSkipSteadyReconcile() {
		t.Fatal("external state.json update must not be masked by stale snapshot info")
	}
}
