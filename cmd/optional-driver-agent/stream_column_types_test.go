package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestAgentStreamResponseWriterEmitsFieldTypesInColumnsFrame(t *testing.T) {
	var out bytes.Buffer
	respWriter := newAgentResponseWriter(bufio.NewWriter(&out))
	writer := newAgentStreamResponseWriter(respWriter, 42)
	if err := writer.SetColumns([]string{"id", "barcode"}); err != nil {
		t.Fatalf("SetColumns failed: %v", err)
	}
	if err := writer.SetColumnTypes([]string{"BIGINT", "VARCHAR"}); err != nil {
		t.Fatalf("SetColumnTypes failed: %v", err)
	}
	if err := writer.ConsumeRowValues([]interface{}{"1", "6901234567892"}); err != nil {
		t.Fatalf("ConsumeRowValues failed: %v", err)
	}
	if err := writer.finish(); err != nil {
		t.Fatalf("finish failed: %v", err)
	}

	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected 2 frames (columns, rows), got %d:\n%s", len(lines), out.String())
	}
	var columnsFrame agentResponse
	if err := json.Unmarshal([]byte(lines[0]), &columnsFrame); err != nil {
		t.Fatalf("unmarshal columns frame: %v", err)
	}
	if columnsFrame.ChunkType != agentChunkColumns {
		t.Fatalf("first frame chunkType = %q, want %q", columnsFrame.ChunkType, agentChunkColumns)
	}
	if !reflect.DeepEqual(columnsFrame.Fields, []string{"id", "barcode"}) {
		t.Fatalf("fields = %v", columnsFrame.Fields)
	}
	if !reflect.DeepEqual(columnsFrame.FieldTypes, []string{"BIGINT", "VARCHAR"}) {
		t.Fatalf("fieldTypes = %v, want [BIGINT VARCHAR]", columnsFrame.FieldTypes)
	}
}

func TestAgentStreamResponseWriterEmitsZeroColumnFrame(t *testing.T) {
	var out bytes.Buffer
	respWriter := newAgentResponseWriter(bufio.NewWriter(&out))
	writer := newAgentStreamResponseWriter(respWriter, 99)
	if err := writer.SetColumns([]string{}); err != nil {
		t.Fatalf("SetColumns([]) failed: %v", err)
	}
	if err := writer.finish(); err != nil {
		t.Fatalf("finish failed: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 1 {
		t.Fatalf("expected 1 columns frame for zero-column stream, got %d:\n%s", len(lines), out.String())
	}
	var frame agentResponse
	if err := json.Unmarshal([]byte(lines[0]), &frame); err != nil {
		t.Fatalf("unmarshal frame: %v", err)
	}
	if frame.ChunkType != agentChunkColumns || !frame.Success {
		t.Fatalf("unexpected zero-column frame: %+v", frame)
	}
}
