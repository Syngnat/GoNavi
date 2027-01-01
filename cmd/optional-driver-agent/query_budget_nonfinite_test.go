package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"math"
	"strings"
	"testing"
)

func TestNormalizeAgentResponseDataNonFiniteFloats(t *testing.T) {
	nanPointer := math.NaN()
	cases := []struct {
		name     string
		input    interface{}
		wantJSON string
	}{
		{name: "float64 NaN", input: math.NaN(), wantJSON: `"NaN"`},
		{name: "float64 +Inf", input: math.Inf(1), wantJSON: `"Infinity"`},
		{name: "float64 -Inf", input: math.Inf(-1), wantJSON: `"-Infinity"`},
		{name: "finite float64", input: 0.1, wantJSON: `0.1`},
		{name: "pointer NaN", input: &nanPointer, wantJSON: `"NaN"`},
		{name: "slice float64", input: []float64{0.1, math.NaN()}, wantJSON: `[0.1,"NaN"]`},
		{name: "nested map", input: map[string]interface{}{
			"ratio": math.NaN(),
			"meta":  map[string]interface{}{"lower": math.Inf(-1), "ok": -1e-10},
		}, wantJSON: `{"meta":{"lower":"-Infinity","ok":-1e-10},"ratio":"NaN"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			normalized := normalizeAgentResponseData(tc.input)
			encoded, err := json.Marshal(normalized)
			if err != nil {
				t.Fatalf("marshal normalized data failed: %v", err)
			}
			if string(encoded) != tc.wantJSON {
				t.Fatalf("JSON = %s, want %s", string(encoded), tc.wantJSON)
			}
		})
	}
}

func TestWriteResponseNonFiniteFloats(t *testing.T) {
	rows := []map[string]interface{}{
		{"id": int64(1), "kind": "finite", "ratio": 0.1, "real_ratio": float32(-0.25)},
		{"id": int64(2), "kind": "nan", "ratio": math.NaN(), "real_ratio": float32(math.NaN())},
		{"id": int64(3), "kind": "inf", "ratio": math.Inf(1), "real_ratio": float32(math.Inf(-1))},
	}
	resp := agentResponse{ID: 7, Success: true, Data: rows}

	var out bytes.Buffer
	writer := bufio.NewWriter(&out)
	if err := writeResponse(writer, resp); err != nil {
		t.Fatalf("writeResponse returned error: %v", err)
	}
	text := strings.TrimSpace(out.String())
	for _, fragment := range []string{
		`"ratio":"NaN"`,
		`"real_ratio":"NaN"`,
		`"ratio":"Infinity"`,
		`"real_ratio":"-Infinity"`,
		`"ratio":0.1`,
		`"real_ratio":-0.25`,
	} {
		if !strings.Contains(text, fragment) {
			t.Fatalf("driver-agent response missing %s: %s", fragment, text)
		}
	}
	if raw, ok := rows[1]["ratio"].(float64); !ok || !math.IsNaN(raw) {
		t.Fatalf("writeResponse mutated original data: %v(%T)", rows[1]["ratio"], rows[1]["ratio"])
	}
}
