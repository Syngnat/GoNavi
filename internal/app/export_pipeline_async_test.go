package app

import (
	"context"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

type blockingExportValueConsumer struct {
	started chan struct{}
	release chan struct{}
	once    sync.Once
	columns []string
	rows    [][]interface{}
	err     error
	rowsMu  sync.Mutex
}

func (c *blockingExportValueConsumer) SetColumns(columns []string) error {
	c.columns = append([]string(nil), columns...)
	return nil
}

func (c *blockingExportValueConsumer) ConsumeRow(row map[string]interface{}) error {
	values := make([]interface{}, len(c.columns))
	for i, column := range c.columns {
		values[i] = row[column]
	}
	return c.ConsumeRowValues(values)
}

func (c *blockingExportValueConsumer) ConsumeRowValues(values []interface{}) error {
	c.once.Do(func() {
		close(c.started)
		<-c.release
	})
	if c.err != nil {
		return c.err
	}
	c.rowsMu.Lock()
	c.rows = append(c.rows, append([]interface{}(nil), values...))
	c.rowsMu.Unlock()
	return nil
}

type pipelinedValueExportDB struct {
	fakeExportQueryDB
	columns        []string
	rowCount       int
	submitted      *atomic.Int64
	submittedAt512 chan struct{}
	once512        sync.Once
}

func (d *pipelinedValueExportDB) StreamQuery(query string, consumer db.QueryStreamConsumer) error {
	return d.StreamQueryContext(context.Background(), query, consumer)
}

func (d *pipelinedValueExportDB) StreamQueryContext(ctx context.Context, _ string, consumer db.QueryStreamConsumer) error {
	if err := consumer.SetColumns(d.columns); err != nil {
		return err
	}
	valueConsumer, ok := consumer.(db.QueryStreamValueConsumer)
	if !ok {
		return errors.New("export pipeline must expose the value stream fast path")
	}
	payload := strings.Repeat("x", 16)
	for i := 1; i <= d.rowCount; i++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := valueConsumer.ConsumeRowValues([]interface{}{int64(i), payload}); err != nil {
			return err
		}
		if d.submitted != nil {
			count := d.submitted.Add(1)
			if count >= 512 && d.submittedAt512 != nil {
				d.once512.Do(func() { close(d.submittedAt512) })
			}
		}
	}
	return nil
}

func awaitExportPipelineSignal(t *testing.T, ch <-chan struct{}, what string) {
	t.Helper()
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	select {
	case <-ch:
	case <-timer.C:
		t.Fatalf("timed out waiting for %s", what)
	}
}

func TestStreamQueryDataForExportOverlapsScanningAndFileWriting(t *testing.T) {
	var submitted atomic.Int64
	submittedAt512 := make(chan struct{})
	database := &pipelinedValueExportDB{
		columns:        []string{"id", "payload"},
		rowCount:       1000,
		submitted:      &submitted,
		submittedAt512: submittedAt512,
	}
	consumer := &blockingExportValueConsumer{
		started: make(chan struct{}),
		release: make(chan struct{}),
	}
	resultCh := make(chan error, 1)
	go func() {
		resultCh <- streamQueryDataForExportWithContext(
			context.Background(), database, connection.ConnectionConfig{Type: "mysql"}, "SELECT * FROM t", consumer,
		)
	}()
	awaitExportPipelineSignal(t, consumer.started, "export writer start")
	awaitExportPipelineSignal(t, submittedAt512, "scanning two batches ahead of blocked writer")
	select {
	case err := <-resultCh:
		t.Fatalf("export returned before blocked writer was released: %v", err)
	default:
	}
	close(consumer.release)
	select {
	case err := <-resultCh:
		if err != nil {
			t.Fatalf("export failed: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("export did not finish after writer was released")
	}
	if len(consumer.columns) != 2 || consumer.columns[0] != "id" || consumer.columns[1] != "payload" {
		t.Fatalf("columns = %v, want [id payload]", consumer.columns)
	}
	if len(consumer.rows) != 1000 {
		t.Fatalf("written rows = %d, want 1000", len(consumer.rows))
	}
	for index, row := range consumer.rows {
		if len(row) < 1 || row[0] != int64(index+1) {
			t.Fatalf("row %d = %v, want id %d", index, row, index+1)
		}
	}
}

func TestStreamQueryDataForExportPropagatesWriterError(t *testing.T) {
	errWrite := errors.New("disk full")
	database := &pipelinedValueExportDB{
		columns:  []string{"id", "payload"},
		rowCount: 300,
	}
	consumer := &blockingExportValueConsumer{
		started: make(chan struct{}),
		release: make(chan struct{}),
		err:     errWrite,
	}
	close(consumer.release)
	err := streamQueryDataForExportWithContext(
		context.Background(), database, connection.ConnectionConfig{Type: "mysql"}, "SELECT * FROM t", consumer,
	)
	if !errors.Is(err, errWrite) {
		t.Fatalf("export error = %v, want %v", err, errWrite)
	}
}

type recordingExportConsumer struct {
	columns []string
	direct  []map[string]interface{}
	values  [][]interface{}
}

func (c *recordingExportConsumer) SetColumns(columns []string) error {
	c.columns = append([]string(nil), columns...)
	return nil
}

func (c *recordingExportConsumer) ConsumeRow(row map[string]interface{}) error {
	copied := make(map[string]interface{}, len(row))
	for key, value := range row {
		copied[key] = value
	}
	c.direct = append(c.direct, copied)
	return nil
}

func (c *recordingExportConsumer) ConsumeRowValues(values []interface{}) error {
	c.values = append(c.values, append([]interface{}(nil), values...))
	return nil
}

func TestExportPipelineConsumerClonesReusedRowsAndValues(t *testing.T) {
	recorder := &recordingExportConsumer{}
	consumer := newExportPipelineConsumer(context.Background(), recorder)
	if err := consumer.SetColumns([]string{"id", "payload"}); err != nil {
		t.Fatalf("SetColumns failed: %v", err)
	}
	row := map[string]interface{}{"id": 1, "payload": []byte("abc")}
	if err := consumer.ConsumeRow(row); err != nil {
		t.Fatalf("ConsumeRow failed: %v", err)
	}
	row["id"] = 99
	row["payload"].([]byte)[0] = 'x'
	values := []interface{}{2, []byte("def")}
	if err := consumer.ConsumeRowValues(values); err != nil {
		t.Fatalf("ConsumeRowValues failed: %v", err)
	}
	values[0] = 88
	values[1].([]byte)[0] = 'y'
	if err := consumer.Finish(); err != nil {
		t.Fatalf("Finish failed: %v", err)
	}
	if len(recorder.direct) != 1 || len(recorder.values) != 1 {
		t.Fatalf("recorded direct=%d values=%d, want 1/1", len(recorder.direct), len(recorder.values))
	}
	if recorder.direct[0]["id"] != 1 || string(recorder.direct[0]["payload"].([]byte)) != "abc" {
		t.Fatalf("first row was mutated after submission: %+v", recorder.direct[0])
	}
	if recorder.values[0][0] != 2 || string(recorder.values[0][1].([]byte)) != "def" {
		t.Fatalf("value row was mutated after submission: %+v", recorder.values[0])
	}
}

type directOnlyExportConsumer struct {
	columns []string
	rows    []map[string]interface{}
}

func (c *directOnlyExportConsumer) SetColumns(columns []string) error {
	c.columns = append([]string(nil), columns...)
	return nil
}

func (c *directOnlyExportConsumer) ConsumeRow(row map[string]interface{}) error {
	c.rows = append(c.rows, row)
	return nil
}

func TestExportPipelineConsumerConvertsValuesForRowOnlyConsumer(t *testing.T) {
	recorder := &directOnlyExportConsumer{}
	consumer := newExportPipelineConsumer(context.Background(), recorder)
	if err := consumer.SetColumns([]string{"id", "payload"}); err != nil {
		t.Fatalf("SetColumns failed: %v", err)
	}
	values := []interface{}{7, []byte("xyz")}
	if err := consumer.ConsumeRowValues(values); err != nil {
		t.Fatalf("ConsumeRowValues failed: %v", err)
	}
	values[0] = 70
	values[1].([]byte)[0] = 'z'
	if err := consumer.Finish(); err != nil {
		t.Fatalf("Finish failed: %v", err)
	}
	if len(recorder.rows) != 1 {
		t.Fatalf("converted rows = %d, want 1", len(recorder.rows))
	}
	if recorder.rows[0]["id"] != 7 || string(recorder.rows[0]["payload"].([]byte)) != "xyz" {
		t.Fatalf("converted row = %+v, want id=7 payload=xyz", recorder.rows[0])
	}
}

type typedRecordingExportConsumer struct {
	recordingExportConsumer
	defs   []connection.ColumnDefinition
	defErr error
}

func (c *typedRecordingExportConsumer) SetColumnDefinitions(columns []connection.ColumnDefinition) error {
	c.defs = append([]connection.ColumnDefinition(nil), columns...)
	return c.defErr
}

func TestExportPipelineConsumerForwardsTypedDefinitions(t *testing.T) {
	typed := &typedRecordingExportConsumer{}
	consumer := newExportPipelineConsumer(context.Background(), typed)
	if err := consumer.SetColumns([]string{"m"}); err != nil {
		t.Fatalf("SetColumns failed: %v", err)
	}
	defs := []connection.ColumnDefinition{{Name: "m", Type: "MAP<STRING,BINARY>"}}
	if err := consumer.SetColumnDefinitions(defs); err != nil {
		t.Fatalf("SetColumnDefinitions failed: %v", err)
	}
	if len(typed.defs) != 1 || typed.defs[0].Type != "MAP<STRING,BINARY>" {
		t.Fatalf("forwarded definitions = %+v", typed.defs)
	}
	if err := consumer.Finish(); err != nil {
		t.Fatalf("Finish failed: %v", err)
	}
}

type writerFailureExportDB struct {
	fakeExportQueryDB
	columns  []string
	canceled chan struct{}
	once     sync.Once
}

func (d *writerFailureExportDB) StreamQuery(query string, consumer db.QueryStreamConsumer) error {
	return d.StreamQueryContext(context.Background(), query, consumer)
}

func (d *writerFailureExportDB) StreamQueryContext(ctx context.Context, _ string, consumer db.QueryStreamConsumer) error {
	if err := consumer.SetColumns(d.columns); err != nil {
		return err
	}
	valueConsumer, ok := consumer.(db.QueryStreamValueConsumer)
	if !ok {
		return errors.New("export pipeline must expose the value stream fast path")
	}
	for i := 1; i <= exportPipelineBatchRows; i++ {
		if err := valueConsumer.ConsumeRowValues([]interface{}{int64(i), "payload"}); err != nil {
			return err
		}
	}
	select {
	case <-ctx.Done():
		d.once.Do(func() { close(d.canceled) })
		return ctx.Err()
	case <-time.After(2 * time.Second):
		return errors.New("source stream was not canceled after writer failure")
	}
}

func TestStreamQueryDataForExportCancelsSourceWhenWriterFails(t *testing.T) {
	errWrite := errors.New("disk full")
	release := make(chan struct{})
	close(release)
	consumer := &blockingExportValueConsumer{
		started: make(chan struct{}),
		release: release,
		err:     errWrite,
	}
	database := &writerFailureExportDB{
		columns:  []string{"id", "payload"},
		canceled: make(chan struct{}),
	}
	err := streamQueryDataForExportWithContext(
		context.Background(), database, connection.ConnectionConfig{Type: "mysql"}, "SELECT * FROM t", consumer,
	)
	if !errors.Is(err, errWrite) {
		t.Fatalf("export error = %v, want %v", err, errWrite)
	}
	select {
	case <-database.canceled:
	default:
		t.Fatal("source stream was not canceled after writer failure")
	}
}
