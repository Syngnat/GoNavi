package app

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

type blockingAsyncImportConsumer struct {
	started chan struct{}
	release chan struct{}
	once    sync.Once
	err     error
	rows    []map[string]interface{}
}

func (c *blockingAsyncImportConsumer) SetColumns([]string) error { return nil }

func (c *blockingAsyncImportConsumer) ConsumeRow(row map[string]interface{}) error {
	c.once.Do(func() {
		close(c.started)
		<-c.release
	})
	if c.err != nil {
		return c.err
	}
	c.rows = append(c.rows, row)
	return nil
}

func awaitAsyncImportSignal(t *testing.T, ch <-chan struct{}, what string) {
	t.Helper()
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	select {
	case <-ch:
	case <-timer.C:
		t.Fatalf("timed out waiting for %s", what)
	}
}

func TestAsyncImportFileConsumerOverlapsParsingAndWriting(t *testing.T) {
	delegate := &blockingAsyncImportConsumer{
		started: make(chan struct{}),
		release: make(chan struct{}),
	}
	consumer := newAsyncImportFileConsumer(context.Background(), delegate)
	submitted := make(chan error, 1)
	go func() {
		for i := 1; i <= 2000; i++ {
			if err := consumer.ConsumeRow(map[string]interface{}{"id": i}); err != nil {
				submitted <- err
				return
			}
		}
		submitted <- nil
	}()
	awaitAsyncImportSignal(t, delegate.started, "database writer start")
	select {
	case err := <-submitted:
		if err != nil {
			t.Fatalf("producer submitted rows: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("file producer did not progress while the database writer was busy")
	}
	close(delegate.release)
	if err := consumer.Finish(); err != nil {
		t.Fatalf("Finish failed: %v", err)
	}
	if len(delegate.rows) != 2000 {
		t.Fatalf("written rows = %d, want 2000", len(delegate.rows))
	}
	for index, row := range delegate.rows {
		if row["id"] != index+1 {
			t.Fatalf("row %d id = %v, want %d", index, row["id"], index+1)
		}
	}
}

func TestAsyncImportFileConsumerStopWaitsForInFlightAndDropsQueued(t *testing.T) {
	delegate := &blockingAsyncImportConsumer{
		started: make(chan struct{}),
		release: make(chan struct{}),
	}
	consumer := newAsyncImportFileConsumer(context.Background(), delegate)
	for i := 1; i <= 2000; i++ {
		if err := consumer.ConsumeRow(map[string]interface{}{"id": i}); err != nil {
			t.Fatalf("ConsumeRow(%d) failed: %v", i, err)
		}
	}
	awaitAsyncImportSignal(t, delegate.started, "database writer start")
	stopDone := make(chan error, 1)
	go func() { stopDone <- consumer.Stop() }()
	select {
	case err := <-stopDone:
		t.Fatalf("Stop returned before in-flight write completed: %v", err)
	case <-time.After(30 * time.Millisecond):
	}
	close(delegate.release)
	select {
	case <-stopDone:
	case <-time.After(2 * time.Second):
		t.Fatal("Stop did not return after in-flight write completed")
	}
	if len(delegate.rows) != 1000 || delegate.rows[0]["id"] != 1 || delegate.rows[999]["id"] != 1000 {
		t.Fatalf("written rows after Stop = %d, want the completed in-flight batch of 1000 rows", len(delegate.rows))
	}
}

func TestAsyncImportFileConsumerPropagatesWorkerError(t *testing.T) {
	errWrite := errors.New("database rejected row")
	delegate := &blockingAsyncImportConsumer{
		started: make(chan struct{}),
		release: make(chan struct{}),
		err:     errWrite,
	}
	consumer := newAsyncImportFileConsumer(context.Background(), delegate)
	for i := 1; i <= 1000; i++ {
		if err := consumer.ConsumeRow(map[string]interface{}{"id": i}); err != nil {
			if !errors.Is(err, errWrite) {
				t.Fatalf("ConsumeRow(%d) error = %v, want %v", i, err, errWrite)
			}
			break
		}
	}
	awaitAsyncImportSignal(t, delegate.started, "database writer start")
	close(delegate.release)
	if err := consumer.Finish(); !errors.Is(err, errWrite) {
		t.Fatalf("Finish error = %v, want %v", err, errWrite)
	}
}

func TestStreamImportCSVThroughAsyncConsumerPreservesBatchesAndOrder(t *testing.T) {
	path := filepath.Join(t.TempDir(), "large.csv")
	var content strings.Builder
	content.WriteString("id,name\n")
	for i := 1; i <= 2500; i++ {
		fmt.Fprintf(&content, "%d,name-%d\n", i, i)
	}
	if err := os.WriteFile(path, []byte(content.String()), 0o600); err != nil {
		t.Fatalf("write csv: %v", err)
	}

	ctx := context.Background()
	writer := &fakeImportRowWriter{}
	batchConsumer := newImportBatchConsumer(writer, 1000, 2500, true, false, nil)
	batchConsumer.SetContext(ctx)
	consumer := newAsyncImportFileConsumer(ctx, batchConsumer)
	if err := streamImportFileWithOptionsContext(ctx, path, consumer, ImportFileOptions{}); err != nil {
		t.Fatalf("streamImportFileWithOptionsContext failed: %v", err)
	}
	if err := consumer.Finish(); err != nil {
		t.Fatalf("Finish failed: %v", err)
	}
	if err := batchConsumer.Flush(); err != nil {
		t.Fatalf("Flush failed: %v", err)
	}

	result := batchConsumer.Result()
	if result.Success != 2500 || result.Failed != 0 || result.Total != 2500 {
		t.Fatalf("import result = %+v, want 2500 successes", result)
	}
	if len(writer.batchSizes) != 3 || writer.batchSizes[0] != 1000 || writer.batchSizes[1] != 1000 || writer.batchSizes[2] != 500 {
		t.Fatalf("batch sizes = %v, want [1000 1000 500]", writer.batchSizes)
	}
	if len(writer.batchRows) != 2500 {
		t.Fatalf("written rows = %d, want 2500", len(writer.batchRows))
	}
	if writer.batchRows[0]["id"] != "1" || writer.batchRows[2499]["id"] != "2500" {
		t.Fatalf("row ordering changed: first=%v last=%v", writer.batchRows[0]["id"], writer.batchRows[2499]["id"])
	}
}

type importTrackerTestConsumer struct {
	failOn int
	seen   int
}

func (c *importTrackerTestConsumer) SetColumns([]string) error { return nil }

func (c *importTrackerTestConsumer) ConsumeRow(map[string]interface{}) error {
	c.seen++
	if c.seen == c.failOn {
		return errors.New("mapping failed")
	}
	return nil
}

func TestImportSourceRowTrackerCountsOnlyAcceptedRows(t *testing.T) {
	delegate := &importTrackerTestConsumer{failOn: 2}
	tracker := newImportSourceRowTracker(delegate)
	if err := tracker.SetColumns([]string{"id"}); err != nil {
		t.Fatalf("SetColumns failed: %v", err)
	}
	if err := tracker.ConsumeRow(map[string]interface{}{"id": 1}); err != nil {
		t.Fatalf("ConsumeRow(1) failed: %v", err)
	}
	if tracker.SourceRow() != 2 {
		t.Fatalf("SourceRow after one accepted row = %d, want 2", tracker.SourceRow())
	}
	if err := tracker.ConsumeRow(map[string]interface{}{"id": 2}); err == nil {
		t.Fatal("expected mapping error on row 2")
	}
	if tracker.SourceRow() != 2 {
		t.Fatalf("SourceRow after rejected row = %d, want 2", tracker.SourceRow())
	}
	if err := tracker.ConsumeRow(map[string]interface{}{"id": 3}); err != nil {
		t.Fatalf("ConsumeRow(3) failed: %v", err)
	}
	if tracker.SourceRow() != 3 {
		t.Fatalf("SourceRow after two accepted rows = %d, want 3", tracker.SourceRow())
	}
}

func TestStreamCSVParseErrorTracksSourceRowWhileAsyncWriterIsBlocked(t *testing.T) {
	path := filepath.Join(t.TempDir(), "parse-error.csv")
	var content strings.Builder
	content.WriteString("id,name\n")
	for i := 1; i <= 1200; i++ {
		fmt.Fprintf(&content, "%d,name-%d\n", i, i)
	}
	content.WriteString("broken-row\n")
	if err := os.WriteFile(path, []byte(content.String()), 0o600); err != nil {
		t.Fatalf("write csv: %v", err)
	}

	cases := []struct {
		name string
		skip int64
	}{
		{name: "fresh import"},
		{name: "resume after committed prefix", skip: 1000},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			delegate := &blockingAsyncImportConsumer{
				started: make(chan struct{}),
				release: make(chan struct{}),
			}
			asyncConsumer := newAsyncImportFileConsumer(context.Background(), delegate)
			var consumer importFileConsumer = asyncConsumer
			if tc.skip > 0 {
				consumer = newImportResumeSkippingConsumer(consumer, tc.skip)
			}
			tracker := newImportSourceRowTracker(consumer)
			err := streamCSVImportFileWithOptions(path, tracker, ImportFileOptions{})
			if err == nil {
				t.Fatal("expected CSV parse error")
			}
			if tracker.rowsRead != 1200 || tracker.SourceRow() != 1201 {
				t.Fatalf("tracker rowsRead=%d sourceRow=%d, want 1200/1201", tracker.rowsRead, tracker.SourceRow())
			}
			close(delegate.release)
			if stopErr := asyncConsumer.Stop(); stopErr != nil && !errors.Is(stopErr, context.Canceled) {
				t.Fatalf("Stop failed: %v", stopErr)
			}
		})
	}
}
