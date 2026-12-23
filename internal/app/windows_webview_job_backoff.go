package app

import "time"

const (
	windowsWebViewJobFastPollInterval   = time.Second
	windowsWebViewJobMediumPollInterval = 5 * time.Second
	windowsWebViewJobIdlePollInterval   = 15 * time.Second
)

// nextWindowsWebViewJobPollInterval backs off process-tree enumeration once
// WebView2 browser processes have already been attached to the host Job Object.
// Any change in assigned processes or an explicit wake signal resets back to
// fast scanning so newly spawned detached/plugin windows still join quickly.
func nextWindowsWebViewJobPollInterval(assignedCount int, stableScans int) time.Duration {
	if assignedCount <= 0 {
		if stableScans < 5 {
			return windowsWebViewJobFastPollInterval
		}
		return windowsWebViewJobMediumPollInterval
	}
	if stableScans < 3 {
		return windowsWebViewJobFastPollInterval
	}
	if stableScans < 6 {
		return windowsWebViewJobMediumPollInterval
	}
	return windowsWebViewJobIdlePollInterval
}
