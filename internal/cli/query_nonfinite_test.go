package cli

import (
	"encoding/json"
	"math"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func newQueryNonFiniteBackend() *fakeBackend {
	return &fakeBackend{
		connections: []connection.SavedConnectionView{{
			ID:   "pg-repro",
			Name: "production",
			Config: connection.ConnectionConfig{
				ID:       "pg-repro",
				Type:     "postgres",
				Database: "app",
			},
		}},
		queryResult: connection.QueryResult{
			Success: true,
			Data: []connection.ResultSetData{{
				Columns: []string{"id", "kind", "ratio", "real_ratio"},
				Rows: []map[string]any{
					{"id": int64(1), "kind": "finite", "ratio": 0.1, "real_ratio": float32(-0.25)},
					{"id": int64(2), "kind": "nan", "ratio": math.NaN(), "real_ratio": float32(math.NaN())},
					{"id": int64(3), "kind": "inf", "ratio": math.Inf(1), "real_ratio": float32(math.Inf(-1))},
				},
			}},
		},
	}
}

func TestRunQueryJSONFormatWithNonFiniteFloats(t *testing.T) {
	fake := newQueryNonFiniteBackend()
	code, stdout, stderr := runWithBackend(t, fake,
		"query", "--conn", "production", "--format", "json",
		"SELECT id, kind, ratio, real_ratio FROM public.events",
	)
	if code != ExitSuccess || stderr != "" {
		t.Fatalf("query --format json exit=%d stderr=%s", code, stderr)
	}
	var decoded connection.QueryResult
	if err := json.Unmarshal([]byte(strings.TrimSpace(stdout)), &decoded); err != nil {
		t.Fatalf("json output is not valid QueryResult JSON: %v; output=%s", err, stdout)
	}
	for _, fragment := range []string{
		`"ratio":"NaN"`,
		`"real_ratio":"NaN"`,
		`"ratio":"Infinity"`,
		`"real_ratio":"-Infinity"`,
		`"ratio":0.1`,
		`"real_ratio":-0.25`,
	} {
		if !strings.Contains(stdout, fragment) {
			t.Fatalf("json output missing %s: %s", fragment, stdout)
		}
	}
	rows := fake.queryResult.Data.([]connection.ResultSetData)[0].Rows
	if raw, ok := rows[1]["ratio"].(float64); !ok || !math.IsNaN(raw) {
		t.Fatalf("CLI query mutated raw backend rows: %v(%T)", rows[1]["ratio"], rows[1]["ratio"])
	}
}

func TestRunQueryJSONLFormatWithNonFiniteFloats(t *testing.T) {
	fake := newQueryNonFiniteBackend()
	code, stdout, stderr := runWithBackend(t, fake,
		"query", "--conn", "production", "--format", "jsonl",
		"SELECT id, kind, ratio, real_ratio FROM public.events",
	)
	if code != ExitSuccess || stderr != "" {
		t.Fatalf("query --format jsonl exit=%d stderr=%s", code, stderr)
	}

	rowEvents := 0
	summarySeen := false
	for _, line := range strings.Split(strings.TrimSpace(stdout), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var decoded map[string]any
		if err := json.Unmarshal([]byte(line), &decoded); err != nil {
			t.Fatalf("jsonl line is not valid JSON: %v; line=%s", err, line)
		}
		switch decoded["type"] {
		case "row":
			rowEvents++
			data, ok := decoded["data"].(map[string]any)
			if !ok {
				t.Fatalf("row event data shape: %#v", decoded)
			}
			switch data["kind"] {
			case "finite":
				if data["ratio"] != 0.1 || data["real_ratio"] != -0.25 {
					t.Fatalf("finite row changed: %#v", data)
				}
			case "nan":
				if data["ratio"] != "NaN" || data["real_ratio"] != "NaN" {
					t.Fatalf("NaN row missing strings: %#v", data)
				}
			case "inf":
				if data["ratio"] != "Infinity" || data["real_ratio"] != "-Infinity" {
					t.Fatalf("Infinity row missing strings: %#v", data)
				}
			}
		case "summary":
			summarySeen = true
			if decoded["success"] != true || decoded["rows"] != float64(3) {
				t.Fatalf("unexpected summary event: %#v", decoded)
			}
		}
	}
	if rowEvents != 3 || !summarySeen {
		t.Fatalf("jsonl events mismatch: rowEvents=%d summarySeen=%t output=%s", rowEvents, summarySeen, stdout)
	}
	rows := fake.queryResult.Data.([]connection.ResultSetData)[0].Rows
	if raw, ok := rows[1]["ratio"].(float64); !ok || !math.IsNaN(raw) {
		t.Fatalf("CLI jsonl query mutated raw backend rows: %v(%T)", rows[1]["ratio"], rows[1]["ratio"])
	}
}
