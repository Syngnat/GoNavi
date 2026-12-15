package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/syncjob"
)

type parallelTestReporter struct {
	mu          sync.Mutex
	checkpoints []int
	progresses  []syncjob.RunProgress
}

func (r *parallelTestReporter) ReportProgress(p syncjob.RunProgress) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.progresses = append(r.progresses, p)
	return nil
}

func (r *parallelTestReporter) SaveCheckpoint(cp syncjob.Checkpoint) error {
	var cur dataSyncMappingCursor
	if err := json.Unmarshal(cp.Cursor, &cur); err != nil {
		return err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.checkpoints = append(r.checkpoints, cur.NextMapping)
	return nil
}

func (r *parallelTestReporter) AppendErrorRow(syncjob.ErrorRow) error               { return nil }
func (r *parallelTestReporter) Emit(syncjob.RunEventType, string, json.RawMessage) error { return nil }

func TestResolveDataSyncTableConcurrency(t *testing.T) {
	reconcile := syncjob.JobDefinition{Kind: syncjob.JobKindReconcile}
	dameng := resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "dameng"}}
	mysql := resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "mysql"}}
	sqlite := resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "sqlite"}}
	duckdb := resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "duckdb"}}

	if got := resolveDataSyncTableConcurrency(reconcile, dameng, dameng, 123); got != 4 {
		t.Fatalf("dameng->dameng concurrency = %d, want 4", got)
	}
	if got := resolveDataSyncTableConcurrency(reconcile, mysql, dameng, 2); got != 2 {
		t.Fatalf("2-table concurrency = %d, want 2", got)
	}
	if got := resolveDataSyncTableConcurrency(reconcile, dameng, sqlite, 10); got != 1 {
		t.Fatalf("sqlite target concurrency = %d, want 1", got)
	}
	if got := resolveDataSyncTableConcurrency(reconcile, duckdb, dameng, 10); got != 1 {
		t.Fatalf("duckdb source concurrency = %d, want 1", got)
	}
	if got := resolveDataSyncTableConcurrency(syncjob.JobDefinition{Kind: syncjob.JobKindCompare}, dameng, dameng, 10); got != 1 {
		t.Fatalf("compare concurrency = %d, want 1", got)
	}
}

func TestRunSnapshotMappingsPoolExecutesConcurrentlyWithMonotonicCheckpoints(t *testing.T) {
	mappings := make([]syncjob.TableMapping, 8)
	for i := range mappings {
		mappings[i] = syncjob.TableMapping{
			SourceTable: fmt.Sprintf("T_%d", i),
			TargetTable: fmt.Sprintf("T_%d", i),
			Enabled:     true,
		}
	}
	reporter := &parallelTestReporter{}
	var active atomic.Int32
	var peak atomic.Int32

	outcome, err := runSnapshotMappingsPool(
		context.Background(),
		syncjob.ExecutionRequest{},
		syncjob.JobDefinition{Kind: syncjob.JobKindReconcile},
		mappings,
		0,
		"hash-1",
		4,
		reporter,
		func(_ context.Context, index int, _ syncjob.TableMapping, _ *dataSyncWorkerConns) (syncjob.ExecutionOutcome, error) {
			now := active.Add(1)
			for {
				prev := peak.Load()
				if now <= prev || peak.CompareAndSwap(prev, now) {
					break
				}
			}
			// Make earlier index finish slightly slower so out-of-order completions test
			// contiguous monotonic checkpointing.
			if index == 0 {
				time.Sleep(25 * time.Millisecond)
			} else {
				time.Sleep(5 * time.Millisecond)
			}
			active.Add(-1)
			return syncjob.ExecutionOutcome{RowsInserted: 10}, nil
		},
	)
	if err != nil {
		t.Fatalf("runSnapshotMappingsPool failed: %v", err)
	}
	if peak.Load() < 2 {
		t.Fatalf("expected concurrent execution across workers, peak=%d", peak.Load())
	}
	if outcome.RowsInserted != 80 {
		t.Fatalf("RowsInserted = %d, want 80", outcome.RowsInserted)
	}
	if len(reporter.checkpoints) == 0 || reporter.checkpoints[len(reporter.checkpoints)-1] != 8 {
		t.Fatalf("expected final contiguous checkpoint 8, got %v", reporter.checkpoints)
	}
	for i := 1; i < len(reporter.checkpoints); i++ {
		if reporter.checkpoints[i] <= reporter.checkpoints[i-1] {
			t.Fatalf("checkpoints must be strictly monotonic, got %v", reporter.checkpoints)
		}
	}
}

func TestRunSnapshotMappingsPoolCancelsSiblingsOnErrorAndPreservesResume(t *testing.T) {
	mappings := make([]syncjob.TableMapping, 6)
	for i := range mappings {
		mappings[i] = syncjob.TableMapping{
			SourceTable: fmt.Sprintf("T_%d", i),
			TargetTable: fmt.Sprintf("T_%d", i),
			Enabled:     true,
		}
	}
	reporter := &parallelTestReporter{}
	boom := errors.New("boom on table 2")

	outcome, err := runSnapshotMappingsPool(
		context.Background(),
		syncjob.ExecutionRequest{},
		syncjob.JobDefinition{
			Kind:    syncjob.JobKindReconcile,
			Options: syncjob.ExecutionOptions{SyncMode: "insert_update"},
		},
		mappings,
		0,
		"hash-2",
		2,
		reporter,
		func(ctx context.Context, index int, _ syncjob.TableMapping, _ *dataSyncWorkerConns) (syncjob.ExecutionOutcome, error) {
			if index == 0 {
				return syncjob.ExecutionOutcome{RowsInserted: 5}, nil
			}
			if index == 2 {
				time.Sleep(15 * time.Millisecond)
				return syncjob.ExecutionOutcome{}, boom
			}
			select {
			case <-ctx.Done():
				return syncjob.ExecutionOutcome{}, ctx.Err()
			case <-time.After(40 * time.Millisecond):
				return syncjob.ExecutionOutcome{RowsInserted: 5}, nil
			}
		},
	)
	if !errors.Is(err, boom) {
		t.Fatalf("expected boom error, got %v", err)
	}
	if !outcome.Resumable {
		t.Fatalf("expected run with completed table 0 checkpoint to be resumable, outcome=%+v", outcome)
	}
}
