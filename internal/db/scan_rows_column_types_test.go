package db

import (
	"bufio"
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"reflect"
	"testing"
)

type recordingColumnTypeStreamConsumer struct {
	columns     []string
	columnTypes []string
	rows        [][]interface{}
}

func (c *recordingColumnTypeStreamConsumer) SetColumns(columns []string) error {
	c.columns = append([]string(nil), columns...)
	return nil
}

func (c *recordingColumnTypeStreamConsumer) SetColumnTypes(types []string) error {
	c.columnTypes = append([]string(nil), types...)
	return nil
}

func (c *recordingColumnTypeStreamConsumer) ConsumeRow(row map[string]interface{}) error {
	values := make([]interface{}, len(c.columns))
	for i, col := range c.columns {
		values[i] = row[col]
	}
	c.rows = append(c.rows, values)
	return nil
}

func (c *recordingColumnTypeStreamConsumer) ConsumeRowValues(values []interface{}) error {
	c.rows = append(c.rows, append([]interface{}(nil), values...))
	return nil
}

func TestStreamRowsEmitsColumnTypes(t *testing.T) {
	registerScanRowsDuplicateDriverOnce.Do(func() {
		sql.Register(scanRowsDuplicateDriverName, scanRowsDuplicateDriver{})
	})
	dbConn, err := sql.Open(scanRowsDuplicateDriverName, "")
	if err != nil {
		t.Fatalf("sql.Open failed: %v", err)
	}
	defer dbConn.Close()

	rows, err := dbConn.QueryContext(context.Background(), "SELECT date_columns")
	if err != nil {
		t.Fatalf("QueryContext failed: %v", err)
	}
	defer rows.Close()

	consumer := &recordingColumnTypeStreamConsumer{}
	if err := streamRows(rows, consumer); err != nil {
		t.Fatalf("streamRows failed: %v", err)
	}
	if !reflect.DeepEqual(consumer.columns, []string{"ship_date", "created_at"}) {
		t.Fatalf("columns = %v", consumer.columns)
	}
	if !reflect.DeepEqual(consumer.columnTypes, []string{"DATE", "DATETIME"}) {
		t.Fatalf("columnTypes = %v, want [DATE DATETIME]", consumer.columnTypes)
	}
	if len(consumer.rows) != 1 {
		t.Fatalf("rows len = %d, want 1", len(consumer.rows))
	}
}

func TestOptionalAgentCallStreamQueryForwardsFieldTypes(t *testing.T) {
	var streamFrames bytes.Buffer
	enc := json.NewEncoder(&streamFrames)
	for _, frame := range []optionalAgentResponse{
		{
			ID:         1,
			Success:    true,
			ChunkType:  optionalAgentChunkColumns,
			Fields:     []string{"id", "barcode"},
			FieldTypes: []string{"BIGINT", "VARCHAR"},
		},
		{
			ID:        1,
			Success:   true,
			ChunkType: optionalAgentChunkRows,
			Data:      json.RawMessage(`[["1","6901234567892"]]`),
		},
		{
			ID:        1,
			Success:   true,
			ChunkType: optionalAgentChunkDone,
		},
	} {
		if err := enc.Encode(frame); err != nil {
			t.Fatalf("encode frame: %v", err)
		}
	}

	var stdin optionalAgentTestWriteCloser
	client := &optionalDriverAgentClient{
		driver: "mysql",
		stdin:  &stdin,
		reader: bufio.NewReader(&streamFrames),
	}
	consumer := &recordingColumnTypeStreamConsumer{}
	if err := client.callStreamQuery(optionalAgentRequest{Method: optionalAgentMethodStreamQuery, Query: "SELECT 1"}, consumer); err != nil {
		t.Fatalf("callStreamQuery failed: %v", err)
	}
	if !reflect.DeepEqual(consumer.columns, []string{"id", "barcode"}) {
		t.Fatalf("columns = %v", consumer.columns)
	}
	if !reflect.DeepEqual(consumer.columnTypes, []string{"BIGINT", "VARCHAR"}) {
		t.Fatalf("columnTypes = %v, want [BIGINT VARCHAR]", consumer.columnTypes)
	}
	if len(consumer.rows) != 1 || consumer.rows[0][1] != "6901234567892" {
		t.Fatalf("rows = %#v", consumer.rows)
	}
}
