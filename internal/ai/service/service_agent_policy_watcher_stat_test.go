package aiservice

import (
	"os"
	"testing"
	"time"

	"GoNavi-Wails/internal/ai/runharness"
)

func TestAgentRunPolicyWatcherSkipsUnchangedStatAndDetectsUpdate(t *testing.T) {
	path := t.TempDir() + "/agent_run_policy.json"
	snapshot := runharness.DefaultRunPolicySnapshot()
	snapshot.Runtime.PolicyWatchInterval = 200 * time.Millisecond
	if err := saveServiceRunPolicy(path, snapshot); err != nil {
		t.Fatalf("save initial policy: %v", err)
	}

	svc := &Service{}
	watcher := &agentRunPolicyWatcher{path: path, lastRevision: snapshot.Revision}
	if got := svc.reloadAgentRunPolicy(watcher); got != 200*time.Millisecond {
		t.Fatalf("first interval = %s, want 200ms", got)
	}
	if watcher.lastFileInfo == nil {
		t.Fatal("expected watcher to cache file stat after reading unchanged revision")
	}

	// Unchanged stat returns cached interval without re-reading.
	if got := svc.reloadAgentRunPolicy(watcher); got != 200*time.Millisecond {
		t.Fatalf("cached interval = %s, want 200ms", got)
	}

	// Removing the file clears cached stat cleanly.
	if err := os.Remove(path); err != nil {
		t.Fatalf("remove policy: %v", err)
	}
	_ = svc.reloadAgentRunPolicy(watcher)
	if !watcher.lastFileMissing || watcher.lastFileInfo != nil {
		t.Fatal("expected missing file state after removal")
	}

	// Recreating with a new interval is picked up immediately.
	snapshot.Runtime.PolicyWatchInterval = 350 * time.Millisecond
	if err := saveServiceRunPolicy(path, snapshot); err != nil {
		t.Fatalf("save updated policy: %v", err)
	}
	if got := svc.reloadAgentRunPolicy(watcher); got != 350*time.Millisecond {
		t.Fatalf("updated interval = %s, want 350ms", got)
	}
}
