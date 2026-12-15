package app

import (
	"encoding/json"
	"sync"
	"testing"
	"time"

	"GoNavi-Wails/internal/syncjob"
)

type recordingRunReporter struct {
	mu          sync.Mutex
	events      []syncjob.RunEventType
	progresses  int
	checkpoints int
	errorRows   int
}

func (r *recordingRunReporter) ReportProgress(syncjob.RunProgress) error {
	r.mu.Lock()
	r.progresses++
	r.mu.Unlock()
	return nil
}

func (r *recordingRunReporter) SaveCheckpoint(syncjob.Checkpoint) error {
	r.mu.Lock()
	r.checkpoints++
	r.mu.Unlock()
	return nil
}

func (r *recordingRunReporter) AppendErrorRow(syncjob.ErrorRow) error {
	r.mu.Lock()
	r.errorRows++
	r.mu.Unlock()
	return nil
}

func (r *recordingRunReporter) Emit(eventType syncjob.RunEventType, _ string, _ json.RawMessage) error {
	r.mu.Lock()
	r.events = append(r.events, eventType)
	r.mu.Unlock()
	return nil
}

func TestDataSyncThrottledReporterCoalescesInfoAndProgress(t *testing.T) {
	base := &recordingRunReporter{}
	reporter := newDataSyncThrottledReporter(base)
	reporter.interval = time.Hour

	_ = reporter.Emit(syncjob.RunEventLog, "info-1", mustJSON(map[string]any{"level": "info"}))
	_ = reporter.Emit(syncjob.RunEventLog, "info-2", mustJSON(map[string]any{"level": "info"}))
	_ = reporter.Emit(syncjob.RunEventLog, "warn", mustJSON(map[string]any{"level": "warn"}))
	_ = reporter.Emit(syncjob.RunEventLog, "error", mustJSON(map[string]any{"level": "error"}))
	_ = reporter.Emit(syncjob.RunEventProgress, "progress-1", nil)
	_ = reporter.Emit(syncjob.RunEventProgress, "progress-2", nil)

	if len(base.events) != 4 {
		t.Fatalf("events = %v, want info-1, warn, error, progress-1", base.events)
	}
	if base.events[0] != syncjob.RunEventLog || base.events[1] != syncjob.RunEventLog || base.events[2] != syncjob.RunEventLog || base.events[3] != syncjob.RunEventProgress {
		t.Fatalf("unexpected event order: %v", base.events)
	}

	if err := reporter.ReportProgress(syncjob.RunProgress{}); err != nil {
		t.Fatal(err)
	}
	if err := reporter.SaveCheckpoint(syncjob.Checkpoint{}); err != nil {
		t.Fatal(err)
	}
	if err := reporter.AppendErrorRow(syncjob.ErrorRow{}); err != nil {
		t.Fatal(err)
	}
	if base.progresses != 1 || base.checkpoints != 1 || base.errorRows != 1 {
		t.Fatalf("persisted calls not forwarded: progress=%d checkpoints=%d errorRows=%d", base.progresses, base.checkpoints, base.errorRows)
	}
}
