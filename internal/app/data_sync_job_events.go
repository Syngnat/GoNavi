package app

import (
	"encoding/json"
	"strings"
	"sync"
	"time"

	"GoNavi-Wails/internal/syncjob"
)

const dataSyncPerTableEventInterval = 500 * time.Millisecond

// dataSyncThrottledReporter coalesces high-frequency SyncEngine info/progress
// events during large multi-table jobs. Warnings/errors and persisted state
// (checkpoints/error rows) still pass through so diagnostics remain intact.
type dataSyncThrottledReporter struct {
	base syncjob.RunReporter

	mu             sync.Mutex
	lastInfoAt     time.Time
	lastProgressAt time.Time
	interval       time.Duration
}

func newDataSyncThrottledReporter(base syncjob.RunReporter) *dataSyncThrottledReporter {
	return &dataSyncThrottledReporter{base: base, interval: dataSyncPerTableEventInterval}
}

func (r *dataSyncThrottledReporter) ReportProgress(progress syncjob.RunProgress) error {
	return r.base.ReportProgress(progress)
}

func (r *dataSyncThrottledReporter) SaveCheckpoint(checkpoint syncjob.Checkpoint) error {
	return r.base.SaveCheckpoint(checkpoint)
}

func (r *dataSyncThrottledReporter) AppendErrorRow(row syncjob.ErrorRow) error {
	return r.base.AppendErrorRow(row)
}

func (r *dataSyncThrottledReporter) Emit(eventType syncjob.RunEventType, message string, payload json.RawMessage) error {
	now := time.Now()
	emit := true
	r.mu.Lock()
	switch eventType {
	case syncjob.RunEventProgress:
		if !r.lastProgressAt.IsZero() && now.Sub(r.lastProgressAt) < r.interval {
			emit = false
		} else {
			r.lastProgressAt = now
		}
	case syncjob.RunEventLog:
		if !dataSyncEventIsWarningOrError(payload) {
			if !r.lastInfoAt.IsZero() && now.Sub(r.lastInfoAt) < r.interval {
				emit = false
			} else {
				r.lastInfoAt = now
			}
		}
	}
	r.mu.Unlock()
	if !emit {
		return nil
	}
	return r.base.Emit(eventType, message, payload)
}

func dataSyncEventIsWarningOrError(payload json.RawMessage) bool {
	if len(payload) == 0 {
		return false
	}
	var meta struct {
		Level string `json:"level"`
	}
	if err := json.Unmarshal(payload, &meta); err != nil {
		return false
	}
	return strings.EqualFold(meta.Level, "warn") || strings.EqualFold(meta.Level, "error")
}
