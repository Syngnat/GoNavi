package app

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/syncjob"
)

func TestDataSyncConcurrencyControllerAcquireAndDegrade(t *testing.T) {
	controller := newDataSyncConcurrencyController(4, 8)
	ctx := context.Background()
	for i := 0; i < 4; i++ {
		if !controller.acquire(ctx) {
			t.Fatalf("acquire %d failed", i+1)
		}
	}

	waitCtx, cancel := context.WithTimeout(ctx, 20*time.Millisecond)
	defer cancel()
	if controller.acquire(waitCtx) {
		t.Fatal("acquire succeeded above the concurrency limit")
	}

	previous, next, degraded := controller.degrade()
	if previous != 4 || next != 2 || !degraded {
		t.Fatalf("degrade = (%d, %d, %v), want (4, 2, true)", previous, next, degraded)
	}
	controller.release()
	controller.release()
	controller.release()

	acquired := make(chan bool, 1)
	go func() { acquired <- controller.acquire(ctx) }()
	select {
	case ok := <-acquired:
		if !ok {
			t.Fatal("acquire after release returned false")
		}
	case <-time.After(time.Second):
		t.Fatal("acquire did not wake after active count fell below degraded limit")
	}
	for i := 0; i < 4; i++ {
		controller.release()
	}

	previous, next, degraded = controller.degrade()
	if previous != 2 || next != 1 || !degraded {
		t.Fatalf("second degrade = (%d, %d, %v), want (2, 1, true)", previous, next, degraded)
	}
	previous, next, degraded = controller.degrade()
	if previous != 1 || next != 1 || degraded {
		t.Fatalf("degrade at floor = (%d, %d, %v), want (1, 1, false)", previous, next, degraded)
	}
}

func TestIsDataSyncConcurrencyPressureError(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want bool
	}{
		{name: "nil", err: nil, want: false},
		{name: "syntax", err: errors.New("Error -2007: syntax error"), want: false},
		{name: "too many connections", err: errors.New("Error 1040: Too many connections"), want: true},
		{name: "deadlock", err: errors.New("deadlock found when trying to get lock"), want: true},
		{name: "lock timeout", err: errors.New("Lock wait timeout exceeded"), want: true},
		{name: "sqlite busy", err: errors.New("database is locked"), want: true},
		{name: "oracle max sessions", err: errors.New("ORA-00018: maximum number of sessions exceeded"), want: true},
		{name: "postgres too many connections", err: errors.New("SQLSTATE 53300: remaining connection slots are reserved"), want: true},
		{name: "context deadline", err: context.DeadlineExceeded, want: true},
		{name: "chinese lock timeout", err: errors.New("锁等待超时"), want: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := isDataSyncConcurrencyPressureError(tc.err); got != tc.want {
				t.Fatalf("isDataSyncConcurrencyPressureError(%v) = %v, want %v", tc.err, got, tc.want)
			}
		})
	}
}

func TestExecuteDataSyncMappingWithRetryDegradesOnConcurrencyPressure(t *testing.T) {
	reporter := &dataSyncRetryTestReporter{}
	definition := syncjob.JobDefinition{Options: syncjob.ExecutionOptions{
		MaxRetries:         0,
		RetryBackoffMillis: 1,
		SyncMode:           "insert_update",
	}}
	attempts := 0
	hookCalls := 0
	outcome, err := executeDataSyncMappingWithRetryWithHook(
		context.Background(),
		definition,
		reporter,
		func() (syncjob.ExecutionOutcome, error) {
			attempts++
			if attempts == 1 {
				return syncjob.ExecutionOutcome{RowsInserted: 2}, errors.New("deadlock found when trying to get lock")
			}
			return syncjob.ExecutionOutcome{RowsInserted: 3}, nil
		},
		func(err error) bool {
			hookCalls++
			return hookCalls == 1
		},
	)
	if err != nil {
		t.Fatalf("retry with pressure fallback failed: %v", err)
	}
	if attempts != 2 || hookCalls != 1 {
		t.Fatalf("attempts=%d hookCalls=%d, want 2 and 1", attempts, hookCalls)
	}
	if outcome.RowsInserted != 5 {
		t.Fatalf("RowsInserted = %d, want 5 carried across attempts", outcome.RowsInserted)
	}
}

func TestExecuteDataSyncMappingWithRetryDoesNotDegradeAppendWrites(t *testing.T) {
	reporter := &dataSyncRetryTestReporter{}
	definition := syncjob.JobDefinition{Options: syncjob.ExecutionOptions{
		MaxRetries: 0,
		SyncMode:   "insert_only",
	}}
	attempts := 0
	hookCalls := 0
	cause := errors.New("deadlock found when trying to get lock")
	_, err := executeDataSyncMappingWithRetryWithHook(
		context.Background(),
		definition,
		reporter,
		func() (syncjob.ExecutionOutcome, error) {
			attempts++
			return syncjob.ExecutionOutcome{}, cause
		},
		func(error) bool {
			hookCalls++
			return true
		},
	)
	if !errors.Is(err, cause) {
		t.Fatalf("retry result error = %v, want %v", err, cause)
	}
	if attempts != 1 || hookCalls != 0 {
		t.Fatalf("attempts=%d hookCalls=%d, want 1 and 0 for append writes", attempts, hookCalls)
	}
}

func TestRunSnapshotMappingsPoolPassesConcurrencyPressureHook(t *testing.T) {
	mappings := make([]syncjob.TableMapping, 2)
	for i := range mappings {
		mappings[i] = syncjob.TableMapping{
			SourceTable: "T_" + string(rune('0'+i)),
			TargetTable: "T_" + string(rune('0'+i)),
			Enabled:     true,
		}
	}
	var callbacks atomic.Int32
	var degraded atomic.Int32
	reporter := &parallelTestReporter{}
	outcome, err := runSnapshotMappingsPool(
		context.Background(),
		syncjob.ExecutionRequest{},
		syncjob.JobDefinition{Kind: syncjob.JobKindReconcile},
		mappings,
		0,
		"hash-pressure",
		2,
		reporter,
		func(_ context.Context, _ int, _ syncjob.TableMapping, _ *dataSyncWorkerConns, onPressure dataSyncConcurrencyPressureHook) (syncjob.ExecutionOutcome, error) {
			callbacks.Add(1)
			if onPressure != nil && onPressure(errors.New("deadlock")) {
				degraded.Add(1)
			}
			return syncjob.ExecutionOutcome{RowsInserted: 1}, nil
		},
	)
	if err != nil {
		t.Fatalf("runSnapshotMappingsPool failed: %v", err)
	}
	if outcome.RowsInserted != 2 {
		t.Fatalf("RowsInserted = %d, want 2", outcome.RowsInserted)
	}
	if callbacks.Load() != 2 || degraded.Load() != 1 {
		t.Fatalf("callbacks=%d degraded=%d, want 2 and 1", callbacks.Load(), degraded.Load())
	}
}

func TestDataSyncConcurrencyControllerScalesUpOnSuccessAndBacksOff(t *testing.T) {
	controller := newDataSyncConcurrencyController(4, 8)
	for i := 0; i < 3; i++ {
		if _, _, scaled := controller.recordSuccess(); scaled {
			t.Fatalf("scaled early after %d successes", i+1)
		}
	}
	previous, next, scaled := controller.recordSuccess()
	if previous != 4 || next != 6 || !scaled {
		t.Fatalf("first scale = (%d, %d, %v), want (4, 6, true)", previous, next, scaled)
	}
	for i := 0; i < 5; i++ {
		if _, _, scaled := controller.recordSuccess(); scaled {
			t.Fatalf("scaled early after %d additional successes", i+1)
		}
	}
	previous, next, scaled = controller.recordSuccess()
	if previous != 6 || next != 8 || !scaled {
		t.Fatalf("second scale = (%d, %d, %v), want (6, 8, true)", previous, next, scaled)
	}
	if _, _, scaled := controller.recordSuccess(); scaled {
		t.Fatal("controller scaled above max limit")
	}

	previous, next, degraded := controller.degrade()
	if previous != 8 || next != 4 || !degraded {
		t.Fatalf("degrade = (%d, %d, %v), want (8, 4, true)", previous, next, degraded)
	}
	for i := 0; i < 7; i++ {
		if _, _, scaled := controller.recordSuccess(); scaled {
			t.Fatalf("scaled too early during post-degrade recovery at step %d", i+1)
		}
	}
	previous, next, scaled = controller.recordSuccess()
	if previous != 4 || next != 6 || !scaled {
		t.Fatalf("post-degrade scale = (%d, %d, %v), want (4, 6, true)", previous, next, scaled)
	}
}

func TestRunSnapshotMappingsPoolBatchesPersistenceAndFlushesFinalState(t *testing.T) {
	mappings := make([]syncjob.TableMapping, 100)
	for i := range mappings {
		mappings[i] = syncjob.TableMapping{
			SourceTable: "T",
			TargetTable: "T",
			Enabled:     true,
		}
	}
	reporter := &parallelTestReporter{}
	outcome, err := runSnapshotMappingsPool(
		context.Background(),
		syncjob.ExecutionRequest{},
		syncjob.JobDefinition{Kind: syncjob.JobKindReconcile},
		mappings,
		0,
		"hash-batch",
		8,
		reporter,
		func(_ context.Context, _ int, _ syncjob.TableMapping, _ *dataSyncWorkerConns, _ dataSyncConcurrencyPressureHook) (syncjob.ExecutionOutcome, error) {
			return syncjob.ExecutionOutcome{RowsInserted: 1}, nil
		},
	)
	if err != nil {
		t.Fatalf("runSnapshotMappingsPool failed: %v", err)
	}
	if outcome.RowsInserted != 100 {
		t.Fatalf("RowsInserted = %d, want 100", outcome.RowsInserted)
	}
	reporter.mu.Lock()
	defer reporter.mu.Unlock()
	if len(reporter.checkpoints) == 0 || reporter.checkpoints[len(reporter.checkpoints)-1] != 100 {
		t.Fatalf("final checkpoint = %v, want trailing 100", reporter.checkpoints)
	}
	if len(reporter.checkpoints) > 8 {
		t.Fatalf("checkpoint writes were not batched: %d", len(reporter.checkpoints))
	}
	if len(reporter.progresses) == 0 || reporter.progresses[len(reporter.progresses)-1].Current != 100 {
		t.Fatalf("final progress = %#v, want current 100", reporter.progresses)
	}
	if len(reporter.progresses) > 8 {
		t.Fatalf("progress writes were not batched: %d", len(reporter.progresses))
	}
}

func TestRunSnapshotMappingsPoolRampsUpWhenHeadroomExists(t *testing.T) {
	mappings := make([]syncjob.TableMapping, 24)
	for i := range mappings {
		mappings[i] = syncjob.TableMapping{SourceTable: "T", TargetTable: "T", Enabled: true}
	}
	var active atomic.Int32
	var peak atomic.Int32
	reporter := &parallelTestReporter{}
	_, err := runSnapshotMappingsPool(
		context.Background(),
		syncjob.ExecutionRequest{},
		syncjob.JobDefinition{Kind: syncjob.JobKindReconcile},
		mappings,
		0,
		"hash-ramp",
		8,
		reporter,
		func(_ context.Context, _ int, _ syncjob.TableMapping, _ *dataSyncWorkerConns, _ dataSyncConcurrencyPressureHook) (syncjob.ExecutionOutcome, error) {
			now := active.Add(1)
			for {
				previous := peak.Load()
				if now <= previous || peak.CompareAndSwap(previous, now) {
					break
				}
			}
			time.Sleep(15 * time.Millisecond)
			active.Add(-1)
			return syncjob.ExecutionOutcome{RowsInserted: 1}, nil
		},
	)
	if err != nil {
		t.Fatalf("runSnapshotMappingsPool failed: %v", err)
	}
	if peak.Load() <= syncjob.DefaultTableConcurrency {
		t.Fatalf("adaptive pool did not scale above initial concurrency %d, peak=%d", syncjob.DefaultTableConcurrency, peak.Load())
	}
}

func TestRunSnapshotMappingsPoolExitsAllWorkersOnCancel(t *testing.T) {
	mappings := make([]syncjob.TableMapping, 40)
	for i := range mappings {
		mappings[i] = syncjob.TableMapping{SourceTable: "T", TargetTable: "T", Enabled: true}
	}
	ctx, cancel := context.WithCancel(context.Background())
	started := make(chan struct{}, 1)
	reporter := &parallelTestReporter{}
	done := make(chan error, 1)
	go func() {
		_, err := runSnapshotMappingsPool(
			ctx,
			syncjob.ExecutionRequest{},
			syncjob.JobDefinition{Kind: syncjob.JobKindReconcile},
			mappings,
			0,
			"hash-cancel",
			8,
			reporter,
			func(runCtx context.Context, _ int, _ syncjob.TableMapping, _ *dataSyncWorkerConns, _ dataSyncConcurrencyPressureHook) (syncjob.ExecutionOutcome, error) {
				select {
				case started <- struct{}{}:
				default:
				}
				<-runCtx.Done()
				return syncjob.ExecutionOutcome{}, runCtx.Err()
			},
		)
		done <- err
	}()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("workers did not start")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("workers leaked after cancellation")
	}
}
