package plugin

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
)

// DefaultDevWatchInterval is the fallback polling interval when WatchDirectory
// receives a non-positive duration.
const DefaultDevWatchInterval = 1500 * time.Millisecond

// DevWatcher polls one unpacked local plugin directory for content-digest changes
// and hot-reloads the package into Manager without losing user enable intent.
type DevWatcher struct {
	manager  *Manager
	dir      string
	interval time.Duration
	onReload func(Status, error)

	mu       sync.Mutex
	runSeq   uint64
	cancel   context.CancelFunc
	lastHash string
	lastErr  string
}

// NewDevWatcher creates a bounded watcher for one local plugin directory.
func (m *Manager) NewDevWatcher(dir string, interval time.Duration, onReload func(Status, error)) *DevWatcher {
	if interval <= 0 {
		interval = DefaultDevWatchInterval
	}
	return &DevWatcher{
		manager:  m,
		dir:      strings.TrimSpace(dir),
		interval: interval,
		onReload: onReload,
	}
}

// Stop cancels an active Run loop if one is executing.
func (w *DevWatcher) Stop() {
	w.mu.Lock()
	cancel := w.cancel
	w.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}

// Run polls the target directory until ctx is cancelled or the manager closes.
func (w *DevWatcher) Run(ctx context.Context) error {
	if w.manager == nil {
		return fmt.Errorf("watch plugin directory: nil manager")
	}
	if err := w.manager.checkOpen(); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if w.dir == "" {
		return fmt.Errorf("watch plugin directory: empty path")
	}
	watchCtx, cancel := context.WithCancel(ctx)
	w.mu.Lock()
	prevCancel := w.cancel
	w.runSeq++
	mySeq := w.runSeq
	w.cancel = cancel
	w.mu.Unlock()
	if prevCancel != nil {
		prevCancel()
	}
	defer func() {
		cancel()
		w.mu.Lock()
		if w.runSeq == mySeq {
			w.cancel = nil
		}
		w.mu.Unlock()
	}()

	if terminalErr := w.syncOnce(watchCtx); terminalErr != nil {
		return terminalErr
	}

	ticker := time.NewTicker(w.interval)
	defer ticker.Stop()
	for {
		select {
		case <-watchCtx.Done():
			return watchCtx.Err()
		case <-ticker.C:
			if terminalErr := w.syncOnce(watchCtx); terminalErr != nil {
				return terminalErr
			}
		}
	}
}

func (w *DevWatcher) syncOnce(ctx context.Context) error {
	if err := w.manager.checkOpen(); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	inspection, err := w.manager.Inspect(ctx, w.dir)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if errors.Is(err, ErrClosed) {
			return err
		}
		w.reportError(fmt.Errorf("inspect watched plugin directory: %w", err))
		return nil
	}
	if inspection.Digest == w.currentDigest() {
		w.clearError()
		return nil
	}

	state, stateErr := w.manager.loadState()
	if stateErr != nil {
		if errors.Is(stateErr, ErrClosed) {
			return stateErr
		}
		w.reportError(fmt.Errorf("read plugin state during dev watch: %w", stateErr))
		return nil
	}
	id := inspection.Manifest.ID
	existing, installed := state.Records[id]
	if installed && existing.Digest == inspection.Digest {
		w.recordDigest(inspection.Digest)
		return nil
	}

	req := InstallRequest{Path: w.dir, Digest: inspection.Digest, Trusted: true}
	var status Status
	var reloadErr error
	if installed {
		status, reloadErr = w.manager.ReplacePackage(ctx, req)
		if errors.Is(reloadErr, ErrNotFound) {
			status, reloadErr = w.manager.Install(ctx, req)
		}
	} else {
		status, reloadErr = w.manager.Install(ctx, req)
	}
	if reloadErr != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if errors.Is(reloadErr, ErrClosed) {
			return reloadErr
		}
		w.reportError(fmt.Errorf("reload watched plugin %s: %w", id, reloadErr))
		return nil
	}
	w.recordDigest(status.Digest)
	if w.onReload != nil {
		w.onReload(status, nil)
	}
	return nil
}

func (w *DevWatcher) currentDigest() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.lastHash
}

func (w *DevWatcher) recordDigest(digest string) {
	w.mu.Lock()
	w.lastHash = digest
	w.lastErr = ""
	w.mu.Unlock()
}

func (w *DevWatcher) clearError() {
	w.mu.Lock()
	w.lastErr = ""
	w.mu.Unlock()
}

func (w *DevWatcher) reportError(err error) {
	if err == nil {
		return
	}
	msg := err.Error()
	w.mu.Lock()
	changed := w.lastErr != msg
	w.lastErr = msg
	w.mu.Unlock()
	if changed && w.onReload != nil {
		w.onReload(Status{}, err)
	}
}

// WatchDirectory polls dir at interval for digest changes until ctx is cancelled,
// installing an uninstalled package or replacing an installed package while
// preserving user enable intent and bumping generation.
func (m *Manager) WatchDirectory(ctx context.Context, dir string, interval time.Duration, onReload func(Status, error)) error {
	return m.NewDevWatcher(dir, interval, onReload).Run(ctx)
}
