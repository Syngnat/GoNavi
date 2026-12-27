package plugin

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func writeWatchedSkillDir(t *testing.T, dir string, version string, body string) {
	t.Helper()
	manifest := skillManifest()
	manifest.Version = version
	raw, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	skillFile := filepath.Join(dir, "skills", "guide", "SKILL.md")
	if err := os.MkdirAll(filepath.Dir(skillFile), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, manifestName), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(skillFile, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}

type devWatchEvent struct {
	status Status
	err    error
}

func waitWatchEvent(t *testing.T, ch <-chan devWatchEvent, timeout time.Duration) devWatchEvent {
	t.Helper()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case ev := <-ch:
		return ev
	case <-timer.C:
		t.Fatal("timed out waiting for dev watch reload event")
		return devWatchEvent{}
	}
}

func TestDevWatchInstallsAndHotReloadsEnabledPackage(t *testing.T) {
	manager := testManager(t)
	rootCtx := context.Background()
	if err := manager.Start(rootCtx); err != nil {
		t.Fatal(err)
	}

	dir := filepath.Join(t.TempDir(), "dev-skill")
	writeWatchedSkillDir(t, dir, "1.0.0", "# Guide v1\ninitial content\n")

	events := make(chan devWatchEvent, 16) // Buffered so test assertions never block watcher callback.
	watchCtx, cancelWatch := context.WithCancel(rootCtx)
	var wg sync.WaitGroup
	wg.Add(1)
	var watchResult error
	go func() {
		defer wg.Done()
		watchResult = manager.WatchDirectory(watchCtx, dir, 25*time.Millisecond, func(status Status, err error) {
			events <- devWatchEvent{status: status, err: err}
		})
	}()

	// Initial sync installs the uninstalled directory as disabled.
	first := waitWatchEvent(t, events, 3*time.Second)
	if first.err != nil {
		t.Fatalf("initial dev watch install failed: %v", first.err)
	}
	if first.status.Manifest.Version != "1.0.0" || first.status.DesiredEnabled {
		t.Fatalf("unexpected initial status: %+v", first.status)
	}

	// Enable the plugin and wait until running.
	enableFixture(t, manager, first.status.Manifest.ID)
	runningV1 := waitState(t, manager, first.status.Manifest.ID, StateRunning)

	// Mutate package contents on disk -> digest changes -> ReplacePackage hot-reloads while preserving enabled state!
	writeWatchedSkillDir(t, dir, "1.1.0", "# Guide v2\nhot reloaded content\n")
	second := waitWatchEvent(t, events, 5*time.Second)
	if second.err != nil {
		t.Fatalf("dev watch hot reload failed: %v", second.err)
	}
	if second.status.Manifest.Version != "1.1.0" || !second.status.DesiredEnabled {
		t.Fatalf("hot reload lost enable intent or version: %+v", second.status)
	}
	runningV2 := waitState(t, manager, first.status.Manifest.ID, StateRunning)
	if runningV2.Generation <= runningV1.Generation {
		t.Fatalf("expected generation bump on hot reload: before=%d after=%d", runningV1.Generation, runningV2.Generation)
	}
	content, err := manager.ReadSkillGeneration(rootCtx, runningV2.Manifest.ID, runningV2.Generation, "guide", runningV2.Digest)
	if err != nil || content.Content != "# Guide v2\nhot reloaded content\n" {
		t.Fatalf("unexpected hot-reloaded skill content: %q (err=%v)", content.Content, err)
	}

	cancelWatch()
	wg.Wait()
	if !errors.Is(watchResult, context.Canceled) {
		t.Fatalf("expected context.Canceled on watcher stop, got: %v", watchResult)
	}
}

func TestDevWatchSkipsUnchangedInstalledAndRecoversFromTransientError(t *testing.T) {
	manager := testManager(t)
	ctx := context.Background()

	dir := filepath.Join(t.TempDir(), "dev-recover")
	writeWatchedSkillDir(t, dir, "1.0.0", "# Stable\n")
	initialStatus := installSource(t, manager, dir)

	events := make(chan devWatchEvent, 16) // Buffered for non-blocking test capture.
	watchCtx, cancel := context.WithCancel(ctx)
	done := make(chan error, 1) // Single result from background watcher goroutine.
	go func() {
		done <- manager.WatchDirectory(watchCtx, dir, 25*time.Millisecond, func(status Status, err error) {
			events <- devWatchEvent{status: status, err: err}
		})
	}()

	// Wait 80ms to verify no spurious reload happens when digest already matches installed record.
	quietTimer := time.NewTimer(80 * time.Millisecond)
	select {
	case unexpected := <-events:
		quietTimer.Stop()
		t.Fatalf("expected no reload when digest unchanged, got: %+v", unexpected)
	case <-quietTimer.C:
	}

	// Simulate mid-save invalid JSON in gonavi.plugin.json.
	if err := os.WriteFile(filepath.Join(dir, manifestName), []byte("{invalid json"), 0o600); err != nil {
		t.Fatal(err)
	}
	errEvent := waitWatchEvent(t, events, 3*time.Second)
	if errEvent.err == nil {
		t.Fatalf("expected error event for broken manifest, got status: %+v", errEvent.status)
	}

	// Fix the file with new content and verify watcher automatically recovers and reloads.
	writeWatchedSkillDir(t, dir, "1.0.1", "# Recovered\n")
	recovered := waitWatchEvent(t, events, 3*time.Second)
	if recovered.err != nil {
		t.Fatalf("expected recovery reload, got error: %v", recovered.err)
	}
	if recovered.status.Digest == initialStatus.Digest || recovered.status.Manifest.Version != "1.0.1" {
		t.Fatalf("unexpected recovered status: %+v", recovered.status)
	}

	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got: %v", err)
	}
}

func TestDevWatchRejectsEmptyPathAndStopCancelsWatcher(t *testing.T) {
	manager := testManager(t)
	if err := manager.WatchDirectory(context.Background(), "   ", 20*time.Millisecond, nil); err == nil {
		t.Fatal("expected empty directory path to fail")
	}

	dir := filepath.Join(t.TempDir(), "dev-stop")
	writeWatchedSkillDir(t, dir, "1.0.0", "# Stop test\n")
	reloaded := make(chan struct{}, 1) // Signal initial install completion.
	watcher := manager.NewDevWatcher(dir, 20*time.Millisecond, func(_ Status, err error) {
		if err == nil {
			select {
			case reloaded <- struct{}{}:
			default:
			}
		}
	})
	done := make(chan error, 1) // Capture Run exit error.
	go func() {
		done <- watcher.Run(context.Background())
	}()
	timer := time.NewTimer(3 * time.Second)
	defer timer.Stop()
	select {
	case <-reloaded:
	case <-timer.C:
		t.Fatal("timed out waiting for initial watcher install")
	}
	watcher.Stop()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled after Stop(), got: %v", err)
		}
	case <-timer.C:
		t.Fatal("timed out waiting for watcher.Stop()")
	}

	// Verify overlapping Run restart preserves the new runSeq cancel handle.
	firstDone := make(chan error, 1) // Capture first Run exit.
	secondDone := make(chan error, 1) // Capture second Run exit.
	firstStarted := make(chan struct{}, 1) // Signal first Run active.
	watcherRestart := manager.NewDevWatcher(dir, 50*time.Millisecond, nil)
	go func() {
		firstStarted <- struct{}{}
		firstDone <- watcherRestart.Run(context.Background())
	}()
	<-firstStarted
	time.Sleep(15 * time.Millisecond)
	go func() {
		secondDone <- watcherRestart.Run(context.Background())
	}()
	select {
	case err := <-firstDone:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected first Run to be cancelled by restart, got: %v", err)
		}
	case <-timer.C:
		t.Fatal("timed out waiting for superseded Run to exit")
	}
	time.Sleep(15 * time.Millisecond)
	watcherRestart.Stop()
	select {
	case err := <-secondDone:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected second Run to remain cancellable via Stop(), got: %v", err)
		}
	case <-timer.C:
		t.Fatal("timed out waiting for restarted watcher.Stop()")
	}
}
