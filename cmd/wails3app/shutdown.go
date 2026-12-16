//go:build wails3

package main

import (
	"log"
	"time"
)

// desktopServiceShutdownTimeout caps how long ServiceShutdown may block the
// platform UI thread during application exit. Windows flags a non-pumping UI
// thread after 5 seconds; staying strictly below that threshold (in addition
// to hiding all visible windows first) guarantees the process exits promptly
// and releases the SingleInstance lock even if a remote DB/network driver hangs.
const desktopServiceShutdownTimeout = 4 * time.Second

func runBoundedDesktopShutdown(timeout time.Duration, hideWindows func(), shutdownFn func()) bool {
	if hideWindows != nil {
		hideWindows()
	}
	if shutdownFn == nil {
		return true
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		shutdownFn()
	}()
	if timeout <= 0 {
		<-done
		return true
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-done:
		return true
	case <-timer.C:
		log.Printf("desktop service shutdown exceeded %s; continuing process exit", timeout)
		return false
	}
}
