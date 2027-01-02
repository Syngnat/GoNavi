package app

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"math"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestEncodeCompactQueryResultNormalizesNonFiniteFloats(t *testing.T) {
	rows := []map[string]interface{}{
		{"id": int64(1), "ratio": 0.1, "real_ratio": float32(-0.25)},
		{"id": int64(2), "ratio": math.NaN(), "real_ratio": float32(math.NaN())},
		{"id": int64(3), "ratio": math.Inf(1), "real_ratio": float32(math.Inf(-1))},
	}
	compact, dataBytes := encodeCompactQueryResult(connection.QueryResult{
		Success: true,
		Data: []connection.ResultSetData{{
			Columns: []string{"id", "ratio", "real_ratio"},
			Rows:    rows,
		}},
	})
	if dataBytes == 0 {
		t.Fatalf("expected non-zero encoded data size")
	}
	if _, ok := compact.Data.([]compactResultSetData); !ok {
		t.Fatalf("expected compact result data, got %T", compact.Data)
	}

	wire, err := json.Marshal(compact)
	if err != nil {
		t.Fatalf("marshal compact result failed: %v", err)
	}
	text := string(wire)
	for _, fragment := range []string{
		`[1,0.1,-0.25]`,
		`[2,"NaN","NaN"]`,
		`[3,"Infinity","-Infinity"]`,
	} {
		if !strings.Contains(text, fragment) {
			t.Fatalf("compact JSON missing %s: %s", fragment, text)
		}
	}
	if raw, ok := rows[1]["ratio"].(float64); !ok || !math.IsNaN(raw) {
		t.Fatalf("encodeCompactQueryResult mutated original rows: %v(%T)", rows[1]["ratio"], rows[1]["ratio"])
	}
}

func TestEncodeCompactQueryResultCompressedNonFiniteFloats(t *testing.T) {
	rows := make([]map[string]interface{}, 500)
	for index := range rows {
		rows[index] = map[string]interface{}{
			"id":         index,
			"payload":    strings.Repeat("compact-nonfinite-value-", 40),
			"real_ratio": float32(0.5),
		}
	}
	rows[0]["ratio"] = math.NaN()
	rows[1]["ratio"] = math.Inf(1)
	rows[2]["ratio"] = math.Inf(-1)

	compact, _ := encodeCompactQueryResult(connection.QueryResult{
		Success: true,
		Data: []connection.ResultSetData{{
			Columns: []string{"id", "payload", "real_ratio", "ratio"},
			Rows:    rows,
		}},
	})
	if compact.DataEncoding != compactQueryResultEncoding || len(compact.EncodedData) == 0 {
		t.Fatalf("expected compressed result, got encoding=%q bytes=%d", compact.DataEncoding, len(compact.EncodedData))
	}
	reader, err := gzip.NewReader(bytes.NewReader(compact.EncodedData))
	if err != nil {
		t.Fatalf("open compressed result: %v", err)
	}
	decoded, err := io.ReadAll(reader)
	if err != nil {
		t.Fatalf("read compressed result: %v", err)
	}
	if err := reader.Close(); err != nil {
		t.Fatalf("close compressed result: %v", err)
	}
	var resultSets []compactResultSetData
	if err := json.Unmarshal(decoded, &resultSets); err != nil {
		t.Fatalf("decode compressed result: %v", err)
	}
	if len(resultSets) != 1 || len(resultSets[0].RowValues) != len(rows) {
		t.Fatalf("unexpected decoded result sets: %#v", resultSets)
	}
	if resultSets[0].RowValues[0][3] != "NaN" ||
		resultSets[0].RowValues[1][3] != "Infinity" ||
		resultSets[0].RowValues[2][3] != "-Infinity" {
		t.Fatalf("compressed rows missing normalized values: %#v", resultSets[0].RowValues[:3])
	}
}

func TestCompactQueryResultMarshalJSONKeepsEnvelopeAndNormalizesData(t *testing.T) {
	compact := CompactQueryResult{
		QueryResult: connection.QueryResult{
			Success: true,
			Data:    []map[string]interface{}{{"ratio": math.NaN()}},
			Params:  map[string]any{"progress": math.Inf(-1)},
		},
		DataEncoding: compactQueryResultEncoding,
		EncodedData:  []byte{0x01, 0x02},
	}
	wire, err := json.Marshal(compact)
	if err != nil {
		t.Fatalf("marshal compact envelope failed: %v", err)
	}
	var decoded map[string]interface{}
	if err := json.Unmarshal(wire, &decoded); err != nil {
		t.Fatalf("unmarshal compact envelope failed: %v", err)
	}
	if decoded["dataEncoding"] != compactQueryResultEncoding || decoded["encodedData"] != "AQI=" {
		t.Fatalf("compact envelope fields lost: %#v", decoded)
	}
	if !strings.Contains(string(wire), `"ratio":"NaN"`) {
		t.Fatalf("compact envelope data not normalized: %s", string(wire))
	}
	params, ok := decoded["params"].(map[string]interface{})
	if !ok || params["progress"] != "-Infinity" {
		t.Fatalf("compact envelope params not normalized: %#v", decoded["params"])
	}
	if _, exists := decoded["QueryResult"]; exists {
		t.Fatalf("compact envelope should be flattened: %#v", decoded)
	}
}
