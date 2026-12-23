package app

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	syncbackend "GoNavi-Wails/internal/sync"
	"GoNavi-Wails/internal/synccdc"
	"GoNavi-Wails/internal/syncjob"
)

type executorTestCDCAdapter struct {
	position synccdc.Position
	stream   synccdc.Stream
	steps    *[]string
}

func (a *executorTestCDCAdapter) Name() string          { return "executor-test-cdc" }
func (a *executorTestCDCAdapter) SourceTypes() []string { return []string{"executor-test-source"} }
func (a *executorTestCDCAdapter) Probe(context.Context, connection.ConnectionConfig) (synccdc.Capability, error) {
	return synccdc.Capability{Adapter: a.Name(), Supported: true, Ready: true}, nil
}
func (a *executorTestCDCAdapter) BeginSnapshot(context.Context, synccdc.Request) (synccdc.Barrier, error) {
	*a.steps = append(*a.steps, "barrier")
	return synccdc.Barrier{Position: a.position}, nil
}
func (a *executorTestCDCAdapter) Open(_ context.Context, _ synccdc.Request, position synccdc.Position) (synccdc.Stream, error) {
	*a.steps = append(*a.steps, "open")
	if err := synccdc.ValidatePosition(position, a.Name()); err != nil {
		return nil, err
	}
	return a.stream, nil
}

type executorTestCDCStream struct {
	transactions []synccdc.Transaction
	index        int
	steps        *[]string
}

func (s *executorTestCDCStream) Next(context.Context) (synccdc.Transaction, error) {
	*s.steps = append(*s.steps, "next")
	if s.index >= len(s.transactions) {
		return synccdc.Transaction{}, io.EOF
	}
	transaction := s.transactions[s.index]
	s.index++
	return transaction, nil
}
func (s *executorTestCDCStream) Acknowledge(context.Context, synccdc.Position) error {
	*s.steps = append(*s.steps, "ack")
	return nil
}
func (s *executorTestCDCStream) Close() error {
	*s.steps = append(*s.steps, "close")
	return nil
}

type executorTestReporter struct {
	steps       *[]string
	checkpoints []syncjob.Checkpoint
	errors      []syncjob.ErrorRow
}

func (r *executorTestReporter) ReportProgress(syncjob.RunProgress) error {
	*r.steps = append(*r.steps, "progress")
	return nil
}
func (r *executorTestReporter) SaveCheckpoint(checkpoint syncjob.Checkpoint) error {
	r.checkpoints = append(r.checkpoints, checkpoint)
	*r.steps = append(*r.steps, "save:"+checkpoint.Phase)
	return nil
}
func (r *executorTestReporter) AppendErrorRow(row syncjob.ErrorRow) error {
	r.errors = append(r.errors, row)
	*r.steps = append(*r.steps, "error-row")
	return nil
}
func (r *executorTestReporter) Emit(syncjob.RunEventType, string, json.RawMessage) error { return nil }

func TestExecuteCDCJobPersistsBootstrapAndTargetCommitBeforeAcknowledge(t *testing.T) {
	steps := make([]string, 0, 18)
	position0 := synccdc.Position{Adapter: "executor-test-cdc", Opaque: json.RawMessage(`{"offset":0}`)}
	position1 := synccdc.Position{Adapter: "executor-test-cdc", Opaque: json.RawMessage(`{"offset":1}`)}
	position2 := synccdc.Position{Adapter: "executor-test-cdc", Opaque: json.RawMessage(`{"offset":2}`)}
	stream := &executorTestCDCStream{steps: &steps, transactions: []synccdc.Transaction{
		{
			Events: []synccdc.Event{{
				Object: synccdc.ObjectRef{Database: "source", Name: "events"}, Operation: "insert",
				Key: map[string]interface{}{"id": int64(1)}, After: map[string]interface{}{"id": int64(1), "name": "one"}, CommitTime: time.Now(),
			}},
			Position: position1,
		},
		{
			Events: []synccdc.Event{{
				Object: synccdc.ObjectRef{Database: "source", Name: "events"}, Operation: "insert",
				Key: map[string]interface{}{"id": int64(2)}, After: map[string]interface{}{"id": int64(2), "name": "two"}, CommitTime: time.Now(),
			}},
			Position: position2,
		},
	}}
	adapter := &executorTestCDCAdapter{position: position0, stream: stream, steps: &steps}
	registry := synccdc.NewRegistry()
	if err := registry.Register(adapter); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	application := NewApp()
	application.dataSyncCDCRegistry = registry
	applyCalls := 0
	application.dataSyncChangeEventRunner = func(_ context.Context, request syncbackend.ChangeEventRequest) syncbackend.ChangeEventResult {
		steps = append(steps, "apply")
		applyCalls++
		if len(request.Events) != 1 || request.Events[0].After["name"] != []string{"one", "two"}[applyCalls-1] || len(request.Sync.Mappings) != 1 || request.OnRowError == nil {
			t.Fatalf("change event request = %#v", request)
		}
		return syncbackend.ChangeEventResult{Success: true, EventsReceived: 1, EventsApplied: 1, RowsInserted: 1}
	}
	executor := appDataSyncJobExecutor{app: application}
	source := resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "executor-test-source"}, Database: "source"}
	target := resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "mysql"}, Database: "target"}
	definition := syncjob.JobDefinition{
		ID: "job-1", Revision: 1, Kind: syncjob.JobKindReconcile, IncrementalMode: syncjob.IncrementalCDC,
		CDC:     &syncjob.CDCSpec{Adapter: adapter.Name(), StartPosition: "latest"},
		Options: syncjob.ExecutionOptions{BatchSize: 100, SyncMode: "insert_update", TargetTableStrategy: "existing_only", ErrorPolicy: syncjob.ErrorPolicyStop},
		Mappings: []syncjob.TableMapping{{
			SourceTable: "events", TargetTable: "events", KeyColumns: []string{"id"}, Enabled: true,
			Columns: []syncjob.ColumnMapping{{Source: "id", Target: "id"}, {Source: "name", Target: "name"}},
		}},
	}
	reporter := &executorTestReporter{steps: &steps}
	outcome, err := executor.executeCDCJob(context.Background(), syncjob.ExecutionRequest{Run: syncjob.RunRecord{ID: "run-1"}, Definition: definition}, definition, definition.Mappings, source, target, reporter)
	if err == nil || !strings.Contains(err.Error(), "stream ended") {
		t.Fatalf("executeCDCJob error = %v", err)
	}
	if outcome.RowsInserted != 2 || !outcome.Resumable || applyCalls != 2 {
		t.Fatalf("outcome = %#v", outcome)
	}
	want := "barrier,save:stream_initialized,open,next,apply,save:transaction_committed,ack,progress,next,apply,save:transaction_committed,ack,progress,next,close"
	if got := strings.Join(steps, ","); got != want {
		t.Fatalf("execution order = %s, want %s", got, want)
	}
	if len(reporter.checkpoints) != 3 || reporter.checkpoints[0].BatchSequence != 0 || reporter.checkpoints[1].BatchSequence != 1 || reporter.checkpoints[2].BatchSequence != 2 {
		t.Fatalf("checkpoints = %#v", reporter.checkpoints)
	}
	for i, cp := range reporter.checkpoints {
		if strings.TrimSpace(cp.Table) == "" {
			t.Fatalf("checkpoint[%d] missing required Table field: %+v", i, cp)
		}
	}
}

func TestExecuteCDCJobDoesNotCheckpointOrAcknowledgeUnknownWrite(t *testing.T) {
	steps := make([]string, 0, 10)
	position0 := synccdc.Position{Adapter: "executor-test-cdc", Opaque: json.RawMessage(`{"offset":0}`)}
	position1 := synccdc.Position{Adapter: "executor-test-cdc", Opaque: json.RawMessage(`{"offset":1}`)}
	stream := &executorTestCDCStream{steps: &steps, transactions: []synccdc.Transaction{{
		Events: []synccdc.Event{{
			Object: synccdc.ObjectRef{Database: "source", Name: "events"}, Operation: "insert",
			Key: map[string]interface{}{"id": int64(1)}, After: map[string]interface{}{"id": int64(1)}, CommitTime: time.Now(),
		}},
		Position: position1,
	}}}
	adapter := &executorTestCDCAdapter{position: position0, stream: stream, steps: &steps}
	registry := synccdc.NewRegistry()
	if err := registry.Register(adapter); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	application := NewApp()
	application.dataSyncCDCRegistry = registry
	application.dataSyncChangeEventRunner = func(context.Context, syncbackend.ChangeEventRequest) syncbackend.ChangeEventResult {
		steps = append(steps, "apply")
		return syncbackend.ChangeEventResult{Success: false, OutcomeUnknown: true, Message: "write response lost"}
	}
	executor := appDataSyncJobExecutor{app: application}
	source := resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "executor-test-source"}, Database: "source"}
	target := resolvedDataSyncJobEndpoint{Config: connection.ConnectionConfig{Type: "mysql"}, Database: "target"}
	definition := syncjob.JobDefinition{
		ID: "job-unknown", Revision: 1, Kind: syncjob.JobKindReconcile, IncrementalMode: syncjob.IncrementalCDC,
		CDC:     &syncjob.CDCSpec{Adapter: adapter.Name(), StartPosition: "latest"},
		Options: syncjob.ExecutionOptions{BatchSize: 100, SyncMode: "insert_update", TargetTableStrategy: "existing_only", ErrorPolicy: syncjob.ErrorPolicyStop},
		Mappings: []syncjob.TableMapping{{
			SourceTable: "events", TargetTable: "events", KeyColumns: []string{"id"}, Enabled: true,
			Columns: []syncjob.ColumnMapping{{Source: "id", Target: "id"}},
		}},
	}
	reporter := &executorTestReporter{steps: &steps}
	outcome, err := executor.executeCDCJob(context.Background(), syncjob.ExecutionRequest{Run: syncjob.RunRecord{ID: "run-unknown"}, Definition: definition}, definition, definition.Mappings, source, target, reporter)
	if !db.IsWriteOutcomeUnknown(err) {
		t.Fatalf("executeCDCJob error = %v, want unknown write outcome", err)
	}
	if outcome.Resumable {
		t.Fatalf("outcome = %#v, unknown write must not be resumable", outcome)
	}
	if len(reporter.checkpoints) != 1 || reporter.checkpoints[0].Phase != "stream_initialized" {
		t.Fatalf("checkpoints = %#v, want only bootstrap checkpoint", reporter.checkpoints)
	}
	if got := strings.Join(steps, ","); got != "barrier,save:stream_initialized,open,next,apply,close" {
		t.Fatalf("execution order = %s, want no transaction checkpoint or acknowledge", got)
	}
}

func TestBuildDataSyncChangeEventsDoesNotAdvanceMissingUpdateImage(t *testing.T) {
	definition := syncjob.JobDefinition{Options: syncjob.ExecutionOptions{PropagateDeletes: true}}
	mappings := []syncjob.TableMapping{{SourceTable: "events", TargetTable: "events", Columns: []syncjob.ColumnMapping{{Source: "id", Target: "id"}}}}
	_, _, err := buildDataSyncChangeEvents(definition, mappings, []synccdc.Event{{
		Object: synccdc.ObjectRef{Name: "events"}, Operation: "update", Key: map[string]interface{}{"id": 1},
	}})
	if err == nil || !strings.Contains(err.Error(), "checkpoint was not advanced") {
		t.Fatalf("missing update image error = %v", err)
	}

	events, _, err := buildDataSyncChangeEvents(definition, mappings, []synccdc.Event{{
		Object: synccdc.ObjectRef{Name: "events"}, Operation: "delete", Key: map[string]interface{}{"id": 1},
	}})
	if err != nil || len(events) != 1 {
		t.Fatalf("delete conversion = %#v, err=%v", events, err)
	}
}

func TestBuildDataSyncChangeEventsMaterializesRemovedMappedFields(t *testing.T) {
	definition := syncjob.JobDefinition{Options: syncjob.ExecutionOptions{PropagateDeletes: true}}
	mappings := []syncjob.TableMapping{{
		SourceTable: "events", TargetTable: "events", Columns: []syncjob.ColumnMapping{{Source: "id", Target: "id"}, {Source: "name", Target: "name"}},
	}}
	events, _, err := buildDataSyncChangeEvents(definition, mappings, []synccdc.Event{{
		Object: synccdc.ObjectRef{Name: "events"}, Operation: "update", Key: map[string]interface{}{"id": 1}, After: map[string]interface{}{"id": 1},
	}})
	if err != nil || len(events) != 1 {
		t.Fatalf("materialize authoritative event = %#v, err=%v", events, err)
	}
	if value, exists := events[0].After["name"]; !exists || value != nil {
		t.Fatalf("removed mapped field was not materialized as nil: %#v", events[0].After)
	}
	if _, _, err := buildDataSyncChangeEvents(definition, []syncjob.TableMapping{{SourceTable: "events", TargetTable: "events"}}, []synccdc.Event{{
		Object: synccdc.ObjectRef{Name: "events"}, Operation: "update", Key: map[string]interface{}{"id": 1}, After: map[string]interface{}{"id": 1},
	}}); err == nil {
		t.Fatal("CDC without authoritative columns must fail before checkpoint advancement")
	}
}

func TestResolveDataSyncCDCPositionPrefersCompatibleCheckpoint(t *testing.T) {
	steps := make([]string, 0)
	position := synccdc.Position{Adapter: "executor-test-cdc", Opaque: json.RawMessage(`{"offset":7}`)}
	adapter := &executorTestCDCAdapter{position: position, steps: &steps}
	definition := syncjob.JobDefinition{CDC: &syncjob.CDCSpec{Adapter: adapter.Name(), StartPosition: "latest"}}
	payload, _ := json.Marshal(position)
	executor := appDataSyncJobExecutor{app: NewApp()}
	got, sequence, err := executor.resolveDataSyncCDCPosition(context.Background(), &syncjob.Checkpoint{
		Kind: "cdc", CursorType: "synccdc_position", Cursor: payload, BatchSequence: 9, SchemaHash: "plan",
	}, definition, "plan", adapter, synccdc.Request{})
	if err != nil || sequence != 9 || got.Adapter != adapter.Name() {
		t.Fatalf("checkpoint position = %#v sequence=%d err=%v", got, sequence, err)
	}
	if len(steps) != 0 {
		t.Fatalf("compatible checkpoint unexpectedly created a new latest barrier: %v", steps)
	}

	_, _, err = executor.resolveDataSyncCDCPosition(context.Background(), nil, syncjob.JobDefinition{CDC: &syncjob.CDCSpec{Adapter: adapter.Name(), StartPosition: "checkpoint"}}, "plan", adapter, synccdc.Request{})
	if err == nil || !strings.Contains(err.Error(), "requires an existing") {
		t.Fatalf("missing checkpoint error = %v", err)
	}
	if errors.Is(err, context.Canceled) {
		t.Fatal("unexpected cancellation")
	}
}

type blockingTestCDCStream struct {
	mu           sync.Mutex
	transactions []synccdc.Transaction
	index        int
	acked        []synccdc.Position
}

func (s *blockingTestCDCStream) Next(ctx context.Context) (synccdc.Transaction, error) {
	s.mu.Lock()
	if s.index < len(s.transactions) {
		tx := s.transactions[s.index]
		s.index++
		s.mu.Unlock()
		return tx, nil
	}
	s.mu.Unlock()
	<-ctx.Done()
	return synccdc.Transaction{}, ctx.Err()
}

func (s *blockingTestCDCStream) Acknowledge(_ context.Context, pos synccdc.Position) error {
	s.mu.Lock()
	s.acked = append(s.acked, pos)
	s.mu.Unlock()
	return nil
}

func (s *blockingTestCDCStream) Close() error { return nil }

type managerTestCDCAdapter struct {
	mu           sync.Mutex
	barrierPos   synccdc.Position
	barrierCalls int
	openedPos    []synccdc.Position
	streams      []*blockingTestCDCStream
	openIndex    int
}

func (a *managerTestCDCAdapter) Name() string          { return "manager-test-cdc" }
func (a *managerTestCDCAdapter) SourceTypes() []string { return []string{"manager-test-source"} }
func (a *managerTestCDCAdapter) Probe(context.Context, connection.ConnectionConfig) (synccdc.Capability, error) {
	return synccdc.Capability{Adapter: a.Name(), Supported: true, Ready: true}, nil
}
func (a *managerTestCDCAdapter) BeginSnapshot(context.Context, synccdc.Request) (synccdc.Barrier, error) {
	a.mu.Lock()
	a.barrierCalls++
	a.mu.Unlock()
	return synccdc.Barrier{Position: a.barrierPos}, nil
}
func (a *managerTestCDCAdapter) Open(_ context.Context, _ synccdc.Request, position synccdc.Position) (synccdc.Stream, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if err := synccdc.ValidatePosition(position, a.Name()); err != nil {
		return nil, err
	}
	a.openedPos = append(a.openedPos, position)
	idx := a.openIndex
	a.openIndex++
	return a.streams[idx], nil
}

func TestExecuteCDCJobThroughRealManagerAndStorePersistsAndResumesCheckpoints(t *testing.T) {
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.shutdownDataSyncJobs)

	pos0 := synccdc.Position{Adapter: "manager-test-cdc", Opaque: json.RawMessage(`{"offset":0}`)}
	pos1 := synccdc.Position{Adapter: "manager-test-cdc", Opaque: json.RawMessage(`{"offset":1}`)}
	pos2 := synccdc.Position{Adapter: "manager-test-cdc", Opaque: json.RawMessage(`{"offset":2}`)}
	adapter := &managerTestCDCAdapter{
		barrierPos: pos0,
		streams: []*blockingTestCDCStream{
			{transactions: []synccdc.Transaction{{
				Events: []synccdc.Event{{
					Object: synccdc.ObjectRef{Database: "src", Name: "orders"}, Operation: "insert",
					Key: map[string]interface{}{"id": int64(1)}, After: map[string]interface{}{"id": int64(1), "name": "alpha"}, CommitTime: time.Now(),
				}},
				Position: pos1,
			}}},
			{transactions: []synccdc.Transaction{{
				Events: []synccdc.Event{{
					Object: synccdc.ObjectRef{Database: "src", Name: "orders"}, Operation: "update",
					Key: map[string]interface{}{"id": int64(1)}, After: map[string]interface{}{"id": int64(1), "name": "beta"}, CommitTime: time.Now(),
				}},
				Position: pos2,
			}}},
		},
	}
	registry := synccdc.NewRegistry()
	if err := registry.Register(adapter); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	application.dataSyncCDCRegistry = registry

	var appliedMu sync.Mutex
	appliedNames := make([]string, 0, 2)
	application.dataSyncChangeEventRunner = func(_ context.Context, request syncbackend.ChangeEventRequest) syncbackend.ChangeEventResult {
		appliedMu.Lock()
		for _, ev := range request.Events {
			if v, ok := ev.After["name"].(string); ok {
				appliedNames = append(appliedNames, v)
			}
		}
		appliedMu.Unlock()
		return syncbackend.ChangeEventResult{Success: true, EventsReceived: len(request.Events), EventsApplied: len(request.Events), RowsInserted: len(request.Events)}
	}

	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "cdc-mgr-src", Name: "src", Config: connection.ConnectionConfig{ID: "cdc-mgr-src", Type: "manager-test-source", Host: "127.0.0.1", Port: 3306, Database: "src"},
	}); err != nil {
		t.Fatalf("save source connection: %v", err)
	}
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "cdc-mgr-dst", Name: "dst", Config: connection.ConnectionConfig{ID: "cdc-mgr-dst", Type: "mysql", Host: "127.0.0.1", Port: 3306, Database: "dst"},
	}); err != nil {
		t.Fatalf("save target connection: %v", err)
	}
	srcEndpoint, err := application.resolveDataSyncJobEndpoint("cdc-mgr-src", "src", "")
	if err != nil {
		t.Fatalf("resolve source: %v", err)
	}
	dstEndpoint, err := application.resolveDataSyncJobEndpoint("cdc-mgr-dst", "dst", "")
	if err != nil {
		t.Fatalf("resolve target: %v", err)
	}

	manager, err := application.ensureDataSyncJobManager()
	if err != nil {
		t.Fatalf("ensureDataSyncJobManager: %v", err)
	}
	definition := syncjob.JobDefinition{
		ID:              "cdc-real-store-job",
		Name:            "CDC real store",
		Lifecycle:       syncjob.JobLifecycleReady,
		Kind:            syncjob.JobKindReconcile,
		IncrementalMode: syncjob.IncrementalCDC,
		Source:          syncjob.EndpointRef{ConnectionID: "cdc-mgr-src", ConnectionName: "src", ConnectionType: "manager-test-source", Database: "src", Fingerprint: srcEndpoint.Fingerprint},
		Target:          syncjob.EndpointRef{ConnectionID: "cdc-mgr-dst", ConnectionName: "dst", ConnectionType: "mysql", Database: "dst", Fingerprint: dstEndpoint.Fingerprint},
		Mappings: []syncjob.TableMapping{{
			SourceTable: "orders", TargetTable: "orders", KeyColumns: []string{"id"}, Enabled: true,
			Columns: []syncjob.ColumnMapping{{Source: "id", Target: "id"}, {Source: "name", Target: "name"}},
		}},
		Options:  syncjob.ExecutionOptions{Content: "data", SyncMode: "insert_update", TargetTableStrategy: "existing_only", BatchSize: 100, ErrorPolicy: syncjob.ErrorPolicyStop, RetryBackoffMillis: 500},
		Schedule: syncjob.ScheduleSpec{Kind: syncjob.ScheduleContinuous},
		CDC:      &syncjob.CDCSpec{Adapter: adapter.Name(), StartPosition: "latest"},
	}
	saved, err := manager.PutJob(context.Background(), definition)
	if err != nil {
		t.Fatalf("PutJob: %v", err)
	}

	startRes := application.DataSyncRunStart(saved.ID, saved.Revision, "")
	if !startRes.Success {
		t.Fatalf("DataSyncRunStart failed: %s", startRes.Message)
	}
	run1 := startRes.Data.(syncjob.RunRecord)

	// Wait for run1 to commit tx1 into the real SQLite checkpoint store (or fail).
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		runRes := application.DataSyncRunGet(run1.ID)
		if runRes.Success {
			current := runRes.Data.(syncjob.RunRecord)
			if current.Status == syncjob.RunStatusFailed {
				t.Fatalf("run1 failed unexpectedly: %s", current.Message)
			}
		}
		cpRes := application.DataSyncCheckpointGet(saved.ID)
		if cpRes.Success {
			cp := cpRes.Data.(syncjob.Checkpoint)
			if cp.BatchSequence >= 1 && cp.Phase == "transaction_committed" && cp.Table != "" {
				break
			}
		}
		time.Sleep(25 * time.Millisecond)
	}

	cpRes := application.DataSyncCheckpointGet(saved.ID)
	if !cpRes.Success {
		t.Fatalf("DataSyncCheckpointGet after run1 failed: %s", cpRes.Message)
	}
	cp1 := cpRes.Data.(syncjob.Checkpoint)
	if cp1.BatchSequence != 1 || cp1.Phase != "transaction_committed" || strings.TrimSpace(cp1.Table) == "" {
		t.Fatalf("unexpected checkpoint after run1: %+v", cp1)
	}

	if cancelRes := application.DataSyncRunCancel(run1.ID); !cancelRes.Success {
		t.Fatalf("DataSyncRunCancel(run1): %s", cancelRes.Message)
	}
	deadline = time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		cur := application.DataSyncRunGet(run1.ID).Data.(syncjob.RunRecord)
		if cur.Status == syncjob.RunStatusCanceled {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}

	// Resume from the durable SQLite checkpoint and confirm tx2 commits without a new barrier.
	resumeRes := application.DataSyncRunResume(run1.ID)
	if !resumeRes.Success {
		t.Fatalf("DataSyncRunResume(run1): %s", resumeRes.Message)
	}
	run2 := resumeRes.Data.(syncjob.RunRecord)
	deadline = time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		cur := application.DataSyncRunGet(run2.ID).Data.(syncjob.RunRecord)
		if cur.Status == syncjob.RunStatusFailed {
			t.Fatalf("run2 failed unexpectedly: %s", cur.Message)
		}
		cpRes = application.DataSyncCheckpointGet(saved.ID)
		if cpRes.Success {
			cp := cpRes.Data.(syncjob.Checkpoint)
			if cp.BatchSequence >= 2 {
				break
			}
		}
		time.Sleep(25 * time.Millisecond)
	}
	if cancelRes := application.DataSyncRunCancel(run2.ID); !cancelRes.Success {
		t.Fatalf("DataSyncRunCancel(run2): %s", cancelRes.Message)
	}

	adapter.mu.Lock()
	barrierCalls := adapter.barrierCalls
	openedLen := len(adapter.openedPos)
	adapter.mu.Unlock()
	if barrierCalls != 1 || openedLen != 2 {
		t.Fatalf("barrierCalls=%d opened=%d, want 1 barrier and 2 opens", barrierCalls, openedLen)
	}
	appliedMu.Lock()
	gotApplied := strings.Join(appliedNames, ",")
	appliedMu.Unlock()
	if gotApplied != "alpha,beta" {
		t.Fatalf("applied names = %q, want alpha,beta", gotApplied)
	}
}
