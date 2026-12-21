package app

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/rand"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestEncodeCompactQueryResultTrimsRowsExceedingIPCRowLimit(t *testing.T) {
	origMaxRows := compactQueryResultMaxRows
	origMaxRaw := compactQueryResultMaxRawJSONBytes
	origMaxWire := compactQueryResultMaxWireBytes
	t.Cleanup(func() {
		compactQueryResultMaxRows = origMaxRows
		compactQueryResultMaxRawJSONBytes = origMaxRaw
		compactQueryResultMaxWireBytes = origMaxWire
	})
	compactQueryResultMaxRows = 5

	rows := make([]map[string]interface{}, 20)
	for i := range rows {
		rows[i] = map[string]interface{}{"id": i, "name": "row"}
	}
	compact, dataBytes := encodeCompactQueryResult(connection.QueryResult{
		Success: true,
		Data: []connection.ResultSetData{{
			Columns: []string{"id", "name"},
			Rows:    rows,
		}},
	})
	if dataBytes <= 0 {
		t.Fatalf("expected positive dataBytes, got %d", dataBytes)
	}
	sets, ok := compact.Data.([]compactResultSetData)
	if !ok || len(sets) != 1 {
		t.Fatalf("expected 1 compact result set, got %T %#v", compact.Data, compact.Data)
	}
	if len(sets[0].RowValues) != 5 || !sets[0].Truncated {
		t.Fatalf("got rows=%d truncated=%v, want rows=5 truncated=true", len(sets[0].RowValues), sets[0].Truncated)
	}
}

func TestEncodeCompactQueryResultTrimsOversizeRawJSONPayload(t *testing.T) {
	origMaxRows := compactQueryResultMaxRows
	origMaxRaw := compactQueryResultMaxRawJSONBytes
	origMaxWire := compactQueryResultMaxWireBytes
	t.Cleanup(func() {
		compactQueryResultMaxRows = origMaxRows
		compactQueryResultMaxRawJSONBytes = origMaxRaw
		compactQueryResultMaxWireBytes = origMaxWire
	})
	compactQueryResultMaxRows = 1000
	compactQueryResultMaxRawJSONBytes = 4096
	compactQueryResultMaxWireBytes = 4096

	rows := make([]map[string]interface{}, 120)
	payload := strings.Repeat("a", 200)
	for i := range rows {
		rows[i] = map[string]interface{}{"id": i, "payload": payload}
	}
	compact, dataBytes := encodeCompactQueryResult(connection.QueryResult{
		Success: true,
		Data: []connection.ResultSetData{{
			Columns: []string{"id", "payload"},
			Rows:    rows,
		}},
	})
	if dataBytes <= 0 || dataBytes > compactQueryResultMaxRawJSONBytes {
		t.Fatalf("dataBytes = %d, want in (0, %d]", dataBytes, compactQueryResultMaxRawJSONBytes)
	}
	sets := decodeCompactResultSetsForTest(t, compact)
	if len(sets) != 1 || !sets[0].Truncated {
		t.Fatalf("expected truncated compact set, got %#v", sets)
	}
	if len(sets[0].RowValues) == 0 || len(sets[0].RowValues) >= len(rows) {
		t.Fatalf("trimmed rows = %d, want between 1 and %d", len(sets[0].RowValues), len(rows)-1)
	}
}

func TestEncodeCompactQueryResultTrimsOversizeWirePayload(t *testing.T) {
	origMaxRows := compactQueryResultMaxRows
	origMaxRaw := compactQueryResultMaxRawJSONBytes
	origMaxWire := compactQueryResultMaxWireBytes
	t.Cleanup(func() {
		compactQueryResultMaxRows = origMaxRows
		compactQueryResultMaxRawJSONBytes = origMaxRaw
		compactQueryResultMaxWireBytes = origMaxWire
	})
	compactQueryResultMaxRows = 1000
	compactQueryResultMaxRawJSONBytes = 10 << 20
	compactQueryResultMaxWireBytes = 2048

	rng := rand.New(rand.NewSource(7))
	const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
	rows := make([]map[string]interface{}, 60)
	for i := range rows {
		buf := make([]byte, 128)
		for j := range buf {
			buf[j] = alphabet[rng.Intn(len(alphabet))]
		}
		rows[i] = map[string]interface{}{"id": i, "noise": string(buf)}
	}
	compact, dataBytes := encodeCompactQueryResult(connection.QueryResult{
		Success: true,
		Data: []connection.ResultSetData{{
			Columns: []string{"id", "noise"},
			Rows:    rows,
		}},
	})
	wireSize := dataBytes
	if compact.DataEncoding == compactQueryResultEncoding {
		wireSize = base64.StdEncoding.EncodedLen(len(compact.EncodedData))
	}
	if wireSize > compactQueryResultMaxWireBytes {
		t.Fatalf("wireSize = %d, want <= %d", wireSize, compactQueryResultMaxWireBytes)
	}
	sets := decodeCompactResultSetsForTest(t, compact)
	if len(sets) != 1 || !sets[0].Truncated || len(sets[0].RowValues) == 0 || len(sets[0].RowValues) >= len(rows) {
		t.Fatalf("unexpected trimmed sets: len=%d rows=%d truncated=%v", len(sets), len(sets[0].RowValues), sets[0].Truncated)
	}
}

func decodeCompactResultSetsForTest(t *testing.T, compact CompactQueryResult) []compactResultSetData {
	t.Helper()
	if compact.DataEncoding == compactQueryResultEncoding {
		reader, err := gzip.NewReader(bytes.NewReader(compact.EncodedData))
		if err != nil {
			t.Fatalf("open gzip payload: %v", err)
		}
		defer reader.Close()
		raw, err := io.ReadAll(reader)
		if err != nil {
			t.Fatalf("read gzip payload: %v", err)
		}
		var sets []compactResultSetData
		if err := json.Unmarshal(raw, &sets); err != nil {
			t.Fatalf("unmarshal gzip payload: %v", err)
		}
		return sets
	}
	sets, ok := compact.Data.([]compactResultSetData)
	if !ok {
		t.Fatalf("expected []compactResultSetData, got %T", compact.Data)
	}
	return sets
}
