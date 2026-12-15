package sync

import (
	"context"
	"errors"
	"reflect"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
)

func awaitPipelineSignal(t *testing.T, ch <-chan struct{}, what string) {
	t.Helper()
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	select {
	case <-ch:
	case <-timer.C:
		t.Fatalf("timed out waiting for %s", what)
	}
}

type pagingPipelineSourceDB struct {
	fakeMigrationDB
	queryContext func(context.Context, string) ([]map[string]interface{}, []string, error)
}

func (d *pagingPipelineSourceDB) Query(query string) ([]map[string]interface{}, []string, error) {
	return d.QueryContext(context.Background(), query)
}

func (d *pagingPipelineSourceDB) QueryContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
	if d.queryContext != nil {
		return d.queryContext(ctx, query)
	}
	return d.fakeMigrationDB.Query(query)
}

type pagingPipelineTargetDB struct {
	fakeQuerySyncTargetDB
	apply func(context.Context, string, connection.ChangeSet) error
	query func(string) ([]map[string]interface{}, []string, error)
}

func (d *pagingPipelineTargetDB) ApplyChanges(tableName string, changes connection.ChangeSet) error {
	return d.ApplyChangesContext(context.Background(), tableName, changes)
}

func (d *pagingPipelineTargetDB) ApplyChangesContext(ctx context.Context, tableName string, changes connection.ChangeSet) error {
	if d.apply != nil {
		return d.apply(ctx, tableName, changes)
	}
	return d.fakeQuerySyncTargetDB.ApplyChanges(tableName, changes)
}

func (d *pagingPipelineTargetDB) Query(query string) ([]map[string]interface{}, []string, error) {
	if d.query != nil {
		return d.query(query)
	}
	return d.fakeQuerySyncTargetDB.Query(query)
}

func (d *pagingPipelineTargetDB) QueryContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
	return d.Query(query)
}

func pagingPipelineColumns() []connection.ColumnDefinition {
	return []connection.ColumnDefinition{
		{Name: "id", Type: "bigint", Nullable: "NO", Key: "PRI"},
		{Name: "name", Type: "varchar(64)", Nullable: "YES"},
	}
}

func TestDirectImportPagingOverlapsSourceReadWithTargetApply(t *testing.T) {
	const (
		page1 = "SELECT `id`, `name` FROM `app`.`events` ORDER BY `id` ASC LIMIT 2 OFFSET 0"
		page2 = "SELECT `id`, `name` FROM `app`.`events` WHERE `id` > 2 ORDER BY `id` ASC LIMIT 2"
		page3 = "SELECT `id`, `name` FROM `app`.`events` WHERE `id` > 4 ORDER BY `id` ASC LIMIT 2"
	)
	page3ReadStarted := make(chan struct{})
	page2ApplyStarted := make(chan struct{})
	releasePage2Apply := make(chan struct{})

	source := &pagingPipelineSourceDB{queryContext: func(_ context.Context, query string) ([]map[string]interface{}, []string, error) {
		switch query {
		case page1:
			return []map[string]interface{}{{"id": 1, "name": "one"}, {"id": 2, "name": "two"}}, nil, nil
		case page2:
			return []map[string]interface{}{{"id": 3, "name": "three"}, {"id": 4, "name": "four"}}, nil, nil
		case page3:
			close(page3ReadStarted)
			return []map[string]interface{}{{"id": 5, "name": "five"}}, nil, nil
		default:
			return nil, nil, nil
		}
	}}
	var appliedOrder []int
	applyCalls := 0
	target := &pagingPipelineTargetDB{apply: func(_ context.Context, _ string, changes connection.ChangeSet) error {
		applyCalls++
		if applyCalls == 2 {
			close(page2ApplyStarted)
			<-releasePage2Apply
		}
		for _, row := range changes.Inserts {
			appliedOrder = append(appliedOrder, row["id"].(int))
		}
		return nil
	}}

	config := SyncConfig{
		JobID:        "direct-import-pipeline",
		Mode:         "insert_only",
		BatchSize:    2,
		SourceConfig: connection.ConnectionConfig{Type: "mysql", Host: "source", Database: "app"},
		TargetConfig: connection.ConnectionConfig{Type: "mysql", Host: "target", Database: "app"},
	}
	plan := SchemaMigrationPlan{SourceQueryTable: "app.events", TargetQueryTable: "app.events"}
	engine := &SyncEngine{ctx: markSyncDriverContext(context.Background())}
	type result struct {
		handled  bool
		inserted int
		err      error
	}
	resultCh := make(chan result, 1)
	go func() {
		handled, inserted, err := engine.tryApplyDirectImportInPages(
			config, &SyncResult{}, 0, 1, "events", source, target, plan,
			pagingPipelineColumns(), pagingPipelineColumns(), TableOptions{Insert: true},
			"mysql", "mysql", "events",
		)
		resultCh <- result{handled: handled, inserted: inserted, err: err}
	}()

	awaitPipelineSignal(t, page2ApplyStarted, "page 2 target apply")
	awaitPipelineSignal(t, page3ReadStarted, "page 3 source read while page 2 apply was blocked")
	close(releasePage2Apply)
	got := <-resultCh
	if !got.handled || got.err != nil || got.inserted != 5 {
		t.Fatalf("direct import = handled=%v inserted=%d err=%v, want true/5/nil", got.handled, got.inserted, got.err)
	}
	if !reflect.DeepEqual(appliedOrder, []int{1, 2, 3, 4, 5}) {
		t.Fatalf("applied order = %v, want [1 2 3 4 5]", appliedOrder)
	}
}

func TestDirectImportPagingCancelsPrefetchAndJoinsProducer(t *testing.T) {
	const (
		page1 = "SELECT `id`, `name` FROM `app`.`events` ORDER BY `id` ASC LIMIT 2 OFFSET 0"
		page2 = "SELECT `id`, `name` FROM `app`.`events` WHERE `id` > 2 ORDER BY `id` ASC LIMIT 2"
		page3 = "SELECT `id`, `name` FROM `app`.`events` WHERE `id` > 4 ORDER BY `id` ASC LIMIT 2"
	)
	page3Started := make(chan struct{})
	page3Canceled := make(chan struct{})
	source := &pagingPipelineSourceDB{queryContext: func(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
		switch query {
		case page1:
			return []map[string]interface{}{{"id": 1, "name": "one"}, {"id": 2, "name": "two"}}, nil, nil
		case page2:
			return []map[string]interface{}{{"id": 3, "name": "three"}, {"id": 4, "name": "four"}}, nil, nil
		case page3:
			close(page3Started)
			<-ctx.Done()
			close(page3Canceled)
			return nil, nil, ctx.Err()
		default:
			return nil, nil, nil
		}
	}}
	errApply := errors.New("target batch rejected")
	applyCalls := 0
	target := &pagingPipelineTargetDB{apply: func(_ context.Context, _ string, _ connection.ChangeSet) error {
		applyCalls++
		if applyCalls == 2 {
			<-page3Started
			return errApply
		}
		return nil
	}}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	config := SyncConfig{
		JobID:        "direct-import-cancel",
		Mode:         "insert_only",
		BatchSize:    2,
		SourceConfig: connection.ConnectionConfig{Type: "mysql", Host: "source", Database: "app"},
		TargetConfig: connection.ConnectionConfig{Type: "mysql", Host: "target", Database: "app"},
	}
	plan := SchemaMigrationPlan{SourceQueryTable: "app.events", TargetQueryTable: "app.events"}
	engine := &SyncEngine{ctx: markSyncDriverContext(ctx)}
	done := make(chan error, 1)
	go func() {
		_, _, err := engine.tryApplyDirectImportInPages(
			config, &SyncResult{}, 0, 1, "events", source, target, plan,
			pagingPipelineColumns(), pagingPipelineColumns(), TableOptions{Insert: true},
			"mysql", "mysql", "events",
		)
		done <- err
	}()
	select {
	case err := <-done:
		if !errors.Is(err, errApply) {
			t.Fatalf("direct import error = %v, want %v", err, errApply)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("direct import did not return after target apply error")
	}
	select {
	case <-page3Canceled:
	default:
		t.Fatal("prefetch producer was not canceled and joined before return")
	}
}

func TestDiffPagingOverlapsSourceReadAndKeepsTargetSerialized(t *testing.T) {
	const (
		sourcePage1 = "SELECT `id`, `name` FROM `app`.`events` ORDER BY `id` ASC LIMIT 2 OFFSET 0"
		sourcePage2 = "SELECT `id`, `name` FROM `app`.`events` WHERE `id` > 2 ORDER BY `id` ASC LIMIT 2"
		targetPage1 = "SELECT `id`, `name` FROM `app`.`events` WHERE `id` IN (1, 2)"
		targetPage2 = "SELECT `id`, `name` FROM `app`.`events` WHERE `id` IN (3, 4)"
	)
	page2ReadStarted := make(chan struct{})
	apply1Started := make(chan struct{})
	releaseApply1 := make(chan struct{})
	var targetOverlapped atomic.Bool

	source := &pagingPipelineSourceDB{queryContext: func(_ context.Context, query string) ([]map[string]interface{}, []string, error) {
		switch query {
		case sourcePage1:
			return []map[string]interface{}{
				{"id": 1, "name": "one-new"},
				{"id": 2, "name": "two"},
			}, nil, nil
		case sourcePage2:
			close(page2ReadStarted)
			return []map[string]interface{}{
				{"id": 3, "name": "three"},
				{"id": 4, "name": "four"},
			}, nil, nil
		default:
			return nil, nil, nil
		}
	}}
	var inApply atomic.Bool
	var target *pagingPipelineTargetDB
	target = &pagingPipelineTargetDB{
		query: func(query string) ([]map[string]interface{}, []string, error) {
			if inApply.Load() {
				targetOverlapped.Store(true)
			}
			switch query {
			case targetPage1:
				return []map[string]interface{}{{"id": 1, "name": "one-old"}}, nil, nil
			case targetPage2:
				return nil, nil, nil
			default:
				return nil, nil, nil
			}
		},
		apply: func(_ context.Context, _ string, changes connection.ChangeSet) error {
			inApply.Store(true)
			defer inApply.Store(false)
			if len(changes.Updates) > 0 && changes.Updates[0].Keys["id"] == 1 {
				close(apply1Started)
				<-releaseApply1
			}
			return target.fakeQuerySyncTargetDB.ApplyChanges("events", changes)
		},
	}

	config := SyncConfig{
		JobID:        "diff-paging-pipeline",
		Mode:         "insert_update",
		BatchSize:    2,
		SourceConfig: connection.ConnectionConfig{Type: "mysql", Host: "source", Database: "app"},
		TargetConfig: connection.ConnectionConfig{Type: "mysql", Host: "target", Database: "app"},
	}
	plan := SchemaMigrationPlan{SourceQueryTable: "app.events", TargetQueryTable: "app.events", TargetTableExists: true}
	engine := &SyncEngine{ctx: markSyncDriverContext(context.Background())}
	type result struct {
		handled bool
		counts  pagedDiffCounts
		err     error
	}
	resultCh := make(chan result, 1)
	go func() {
		handled, counts, err := engine.tryApplyDiffInPages(
			config, &SyncResult{}, 0, 1, "events", source, target, plan,
			pagingPipelineColumns(), pagingPipelineColumns(), TableOptions{Insert: true, Update: true},
			"mysql", "mysql", "events", "id",
		)
		resultCh <- result{handled: handled, counts: counts, err: err}
	}()

	awaitPipelineSignal(t, apply1Started, "page 1 target apply")
	awaitPipelineSignal(t, page2ReadStarted, "page 2 source read while page 1 apply was blocked")
	close(releaseApply1)
	got := <-resultCh
	if !got.handled || got.err != nil {
		t.Fatalf("diff paging = handled=%v err=%v, want true/nil", got.handled, got.err)
	}
	if got.counts.Inserts != 3 || got.counts.Updates != 1 || got.counts.Deletes != 0 {
		t.Fatalf("diff counts = %+v, want inserts=3 updates=1 deletes=0", got.counts)
	}
	if targetOverlapped.Load() {
		t.Fatal("target lookup and ApplyChanges overlapped on the same target database")
	}
	if len(target.appliedBatches) != 2 {
		t.Fatalf("applied batches = %d, want 2", len(target.appliedBatches))
	}
}

func TestHiveStreamInBatchesOverlapsReadAndApply(t *testing.T) {
	batch1ApplyStarted := make(chan struct{})
	batch2Read := make(chan struct{})
	releaseBatch1 := make(chan struct{})
	var applied []int
	done := make(chan error, 1)
	go func() {
		done <- applyHiveStreamInBatches(context.Background(), func(_ context.Context, consume func([]map[string]interface{}) error) error {
			if err := consume([]map[string]interface{}{{"id": 1}}); err != nil {
				return err
			}
			close(batch2Read)
			return consume([]map[string]interface{}{{"id": 2}})
		}, func(rows []map[string]interface{}) error {
			id := rows[0]["id"].(int)
			if id == 1 {
				close(batch1ApplyStarted)
				<-releaseBatch1
			}
			applied = append(applied, id)
			return nil
		})
	}()
	awaitPipelineSignal(t, batch1ApplyStarted, "batch 1 target apply")
	awaitPipelineSignal(t, batch2Read, "batch 2 read while batch 1 apply was blocked")
	close(releaseBatch1)
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("applyHiveStreamInBatches returned error: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("applyHiveStreamInBatches did not finish")
	}
	if !reflect.DeepEqual(applied, []int{1, 2}) {
		t.Fatalf("applied = %v, want [1 2]", applied)
	}
}

func TestSyncQuerySupportsCancellationRequiresMarkedContextAndQueryContext(t *testing.T) {
	source := &pagingPipelineSourceDB{}
	if syncQuerySupportsCancellation(context.Background(), source) {
		t.Fatal("unmarked context must not use cancellable prefetch dispatch")
	}
	if !syncQuerySupportsCancellation(markSyncDriverContext(context.Background()), source) {
		t.Fatal("marked context with QueryContext driver should enable prefetch")
	}
}

func TestDirectImportPagingSerialWhenSourceCannotCancel(t *testing.T) {
	const (
		page1 = "SELECT `id`, `name` FROM `app`.`events` ORDER BY `id` ASC LIMIT 2 OFFSET 0"
		page2 = "SELECT `id`, `name` FROM `app`.`events` WHERE `id` > 2 ORDER BY `id` ASC LIMIT 2"
		page3 = "SELECT `id`, `name` FROM `app`.`events` WHERE `id` > 4 ORDER BY `id` ASC LIMIT 2"
	)
	page2ApplyStarted := make(chan struct{})
	releasePage2Apply := make(chan struct{})
	page3ReadStarted := make(chan struct{})
	source := &pagingPipelineSourceDB{queryContext: func(_ context.Context, query string) ([]map[string]interface{}, []string, error) {
		switch query {
		case page1:
			return []map[string]interface{}{{"id": 1, "name": "one"}, {"id": 2, "name": "two"}}, nil, nil
		case page2:
			return []map[string]interface{}{{"id": 3, "name": "three"}, {"id": 4, "name": "four"}}, nil, nil
		case page3:
			close(page3ReadStarted)
			return []map[string]interface{}{{"id": 5, "name": "five"}}, nil, nil
		default:
			return nil, nil, nil
		}
	}}
	applyCalls := 0
	var appliedOrder []int
	target := &pagingPipelineTargetDB{apply: func(_ context.Context, _ string, changes connection.ChangeSet) error {
		applyCalls++
		if applyCalls == 2 {
			close(page2ApplyStarted)
			<-releasePage2Apply
		}
		for _, row := range changes.Inserts {
			appliedOrder = append(appliedOrder, row["id"].(int))
		}
		return nil
	}}
	config := SyncConfig{
		JobID:        "direct-import-serial",
		Mode:         "insert_only",
		BatchSize:    2,
		SourceConfig: connection.ConnectionConfig{Type: "mysql", Host: "source", Database: "app"},
		TargetConfig: connection.ConnectionConfig{Type: "mysql", Host: "target", Database: "app"},
	}
	plan := SchemaMigrationPlan{SourceQueryTable: "app.events", TargetQueryTable: "app.events"}
	engine := &SyncEngine{}
	type result struct {
		handled  bool
		inserted int
		err      error
	}
	resultCh := make(chan result, 1)
	go func() {
		handled, inserted, err := engine.tryApplyDirectImportInPages(
			config, &SyncResult{}, 0, 1, "events", source, target, plan,
			pagingPipelineColumns(), pagingPipelineColumns(), TableOptions{Insert: true},
			"mysql", "mysql", "events",
		)
		resultCh <- result{handled: handled, inserted: inserted, err: err}
	}()

	awaitPipelineSignal(t, page2ApplyStarted, "page 2 target apply")
	select {
	case <-page3ReadStarted:
		t.Fatal("serial fallback prefetched page 3 while page 2 apply was blocked")
	case <-time.After(50 * time.Millisecond):
	}
	close(releasePage2Apply)
	got := <-resultCh
	if !got.handled || got.err != nil || got.inserted != 5 {
		t.Fatalf("serial direct import = handled=%v inserted=%d err=%v, want true/5/nil", got.handled, got.inserted, got.err)
	}
	if !reflect.DeepEqual(appliedOrder, []int{1, 2, 3, 4, 5}) {
		t.Fatalf("applied order = %v, want [1 2 3 4 5]", appliedOrder)
	}
	select {
	case <-page3ReadStarted:
	default:
		t.Fatal("page 3 was not read after page 2 apply completed")
	}
}

func TestHiveStreamInBatchesCancelsSourceOnApplyFailure(t *testing.T) {
	errWrite := errors.New("target rejected batch")
	applyStarted := make(chan struct{})
	sourceCanceled := make(chan struct{})
	done := make(chan error, 1)
	go func() {
		done <- applyHiveStreamInBatches(context.Background(), func(streamCtx context.Context, consume func([]map[string]interface{}) error) error {
			if err := consume([]map[string]interface{}{{"id": 1}}); err != nil {
				return err
			}
			select {
			case <-streamCtx.Done():
				close(sourceCanceled)
				return streamCtx.Err()
			case <-time.After(2 * time.Second):
				return errors.New("source was not canceled after apply failure")
			}
		}, func(_ []map[string]interface{}) error {
			close(applyStarted)
			return errWrite
		})
	}()
	awaitPipelineSignal(t, applyStarted, "target apply")
	awaitPipelineSignal(t, sourceCanceled, "source cancellation")
	select {
	case err := <-done:
		if !errors.Is(err, errWrite) {
			t.Fatalf("applyHiveStreamInBatches error = %v, want %v", err, errWrite)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("applyHiveStreamInBatches did not return after apply failure")
	}
}
