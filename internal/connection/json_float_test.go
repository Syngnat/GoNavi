package connection

import (
	"encoding/json"
	"math"
	"reflect"
	"testing"
	"time"
)

type namedFloat32 float32
type namedFloat64 float64

func TestNormalizeJSONFloats(t *testing.T) {
	nanPointer := math.NaN()
	finitePointer := 1.5
	cases := []struct {
		name     string
		input    interface{}
		wantJSON string
	}{
		{name: "float64 NaN", input: math.NaN(), wantJSON: `"NaN"`},
		{name: "float64 +Inf", input: math.Inf(1), wantJSON: `"Infinity"`},
		{name: "float64 -Inf", input: math.Inf(-1), wantJSON: `"-Infinity"`},
		{name: "float32 NaN", input: float32(math.NaN()), wantJSON: `"NaN"`},
		{name: "float32 +Inf", input: float32(math.Inf(1)), wantJSON: `"Infinity"`},
		{name: "float32 -Inf", input: float32(math.Inf(-1)), wantJSON: `"-Infinity"`},
		{name: "named float32 NaN", input: namedFloat32(math.NaN()), wantJSON: `"NaN"`},
		{name: "named float64 -Inf", input: namedFloat64(math.Inf(-1)), wantJSON: `"-Infinity"`},
		{name: "pointer float64 NaN", input: &nanPointer, wantJSON: `"NaN"`},
		{name: "pointer float64 finite", input: &finitePointer, wantJSON: `1.5`},
		{name: "nil pointer float64", input: (*float64)(nil), wantJSON: `null`},
		{name: "slice float64 mixed", input: []float64{0.1, math.NaN(), math.Inf(1)}, wantJSON: `[0.1,"NaN","Infinity"]`},
		{name: "slice float64 finite", input: []float64{1.5, -2.5}, wantJSON: `[1.5,-2.5]`},
		{name: "array float64 mixed", input: [2]float64{math.NaN(), 1}, wantJSON: `["NaN",1]`},
		{name: "named float32 slice", input: []namedFloat32{namedFloat32(1), namedFloat32(math.Inf(-1))}, wantJSON: `[1,"-Infinity"]`},
		{name: "typed map float64", input: map[string]float64{"ok": 1.5, "bad": math.NaN()}, wantJSON: `{"bad":"NaN","ok":1.5}`},
		{name: "nested map and slice", input: map[string]interface{}{
			"ratio": math.NaN(),
			"items": []interface{}{float32(math.Inf(1)), map[string]interface{}{"lower": math.Inf(-1), "ok": -1e-10}},
		}, wantJSON: `{"items":["Infinity",{"lower":"-Infinity","ok":-1e-10}],"ratio":"NaN"}`},
		{name: "json.Number -Infinity", input: json.Number("-Infinity"), wantJSON: `"-Infinity"`},
		{name: "json.Number +Inf", input: json.Number("+Inf"), wantJSON: `"Infinity"`},
		{name: "json.Number NaN", input: json.Number("NaN"), wantJSON: `"NaN"`},
		{name: "json.Number 1e500 keeps original text", input: json.Number("1e500"), wantJSON: `1e500`},
		{name: "json.Number finite", input: json.Number("12.5"), wantJSON: `12.5`},
		{name: "negative zero", input: math.Copysign(0, -1), wantJSON: `-0`},
		{name: "finite float64 control", input: 0.1, wantJSON: `0.1`},
		{name: "finite negative float64 control", input: -1e-10, wantJSON: `-1e-10`},
		{name: "finite float32 control", input: float32(-0.25), wantJSON: `-0.25`},
		{name: "nil map", input: map[string]interface{}(nil), wantJSON: `null`},
		{name: "nil slice", input: []interface{}(nil), wantJSON: `null`},
		{name: "byte slice untouched", input: []byte("abc"), wantJSON: `"YWJj"`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := NormalizeJSONFloats(tc.input)
			encoded, err := json.Marshal(got)
			if err != nil {
				t.Fatalf("json.Marshal failed: %v", err)
			}
			if string(encoded) != tc.wantJSON {
				t.Fatalf("JSON = %s, want %s", string(encoded), tc.wantJSON)
			}
		})
	}
}

func TestNormalizeJSONFloats_PreservesFiniteTypesAndAvoidsCopies(t *testing.T) {
	finiteFloat32 := float32(-0.25)
	if got := NormalizeJSONFloats(finiteFloat32); got != finiteFloat32 {
		t.Fatalf("finite float32 changed: %v(%T)", got, got)
	}

	named := namedFloat64(2.5)
	if got := NormalizeJSONFloats(named); got != named {
		t.Fatalf("finite named float changed: %v(%T)", got, got)
	}

	negativeZero := math.Copysign(0, -1)
	gotZero, ok := NormalizeJSONFloats(negativeZero).(float64)
	if !ok || gotZero != 0 || !math.Signbit(gotZero) {
		t.Fatalf("negative zero should keep sign and type: %v(%T)", gotZero, gotZero)
	}

	pointerValue := 1.5
	pointer := &pointerValue
	if got := NormalizeJSONFloats(pointer); got != pointer {
		t.Fatalf("finite pointer should return original pointer: %v(%T)", got, got)
	}

	finiteRows := []map[string]interface{}{{"ratio": 0.1}}
	if got := NormalizeJSONFloats(finiteRows); reflect.ValueOf(got).Pointer() != reflect.ValueOf(finiteRows).Pointer() {
		t.Fatalf("finite rows slice should pass through without copying")
	}

	finiteMap := map[string]interface{}{"ratio": 0.1, "nested": []interface{}{1, 2}}
	if got := NormalizeJSONFloats(finiteMap); reflect.ValueOf(got).Pointer() != reflect.ValueOf(finiteMap).Pointer() {
		t.Fatalf("finite map should pass through without copying")
	}

	overflow := json.Number("1e500")
	normalizedOverflow, ok := NormalizeJSONFloats(overflow).(json.Number)
	if !ok || normalizedOverflow != overflow {
		t.Fatalf("overflow json.Number should keep original text: %v(%T)", normalizedOverflow, normalizedOverflow)
	}

	original := map[string]interface{}{
		"ratio": math.NaN(),
		"ok":    0.1,
	}
	_ = NormalizeJSONFloats(original)
	raw, ok := original["ratio"].(float64)
	if !ok || !math.IsNaN(raw) {
		t.Fatalf("normalization mutated original map: %v(%T)", original["ratio"], original["ratio"])
	}

	originalRows := []ResultSetData{{
		Columns: []string{"ratio"},
		Rows:    []map[string]interface{}{{"ratio": math.Inf(1)}},
	}}
	_ = NormalizeJSONFloats(originalRows)
	if raw, ok := originalRows[0].Rows[0]["ratio"].(float64); !ok || !math.IsInf(raw, 1) {
		t.Fatalf("normalization mutated original result set rows: %v(%T)", originalRows[0].Rows[0]["ratio"], originalRows[0].Rows[0]["ratio"])
	}
}

func TestQueryResultMarshalJSON_NonFiniteFloats(t *testing.T) {
	result := QueryResult{
		Success: true,
		Params:  map[string]any{"progress": math.NaN()},
		Data: []ResultSetData{{
			Columns: []string{"id", "ratio", "real_ratio", "meta"},
			Rows: []map[string]interface{}{
				{"id": int64(1), "ratio": 0.1, "real_ratio": float32(-0.25), "meta": map[string]interface{}{"ok": true}},
				{"id": int64(2), "ratio": math.NaN(), "real_ratio": float32(math.NaN()), "meta": []interface{}{math.Inf(1)}},
				{"id": int64(3), "ratio": math.Inf(1), "real_ratio": float32(math.Inf(-1)), "meta": map[string]interface{}{"small": -1e-10}},
			},
		}},
	}

	encoded, err := json.Marshal(result)
	if err != nil {
		t.Fatalf("QueryResult marshal failed: %v", err)
	}
	var decoded map[string]interface{}
	if err := json.Unmarshal(encoded, &decoded); err != nil {
		t.Fatalf("unmarshal failed: %v", err)
	}
	params, ok := decoded["params"].(map[string]interface{})
	if !ok || params["progress"] != "NaN" {
		t.Fatalf("params.progress = %v, want NaN string", decoded["params"])
	}
	data, ok := decoded["data"].([]interface{})
	if !ok || len(data) != 1 {
		t.Fatalf("data shape = %#v", decoded["data"])
	}
	set, ok := data[0].(map[string]interface{})
	if !ok {
		t.Fatalf("result set shape = %#v", data[0])
	}
	rows, ok := set["rows"].([]interface{})
	if !ok || len(rows) != 3 {
		t.Fatalf("rows shape = %#v", set["rows"])
	}
	first := rows[0].(map[string]interface{})
	if first["ratio"] != 0.1 || first["real_ratio"] != -0.25 {
		t.Fatalf("finite floats should remain numbers: %#v", first)
	}
	second := rows[1].(map[string]interface{})
	if second["ratio"] != "NaN" || second["real_ratio"] != "NaN" {
		t.Fatalf("NaN strings missing: %#v", second)
	}
	meta, ok := second["meta"].([]interface{})
	if !ok || len(meta) != 1 || meta[0] != "Infinity" {
		t.Fatalf("nested Infinity string missing: %#v", second["meta"])
	}
	third := rows[2].(map[string]interface{})
	if third["ratio"] != "Infinity" || third["real_ratio"] != "-Infinity" {
		t.Fatalf("Infinity strings missing: %#v", third)
	}
	thirdMeta := third["meta"].(map[string]interface{})
	if thirdMeta["small"] != -1e-10 {
		t.Fatalf("nested finite float changed: %#v", thirdMeta)
	}

	rawSets := result.Data.([]ResultSetData)
	if raw, ok := rawSets[0].Rows[1]["ratio"].(float64); !ok || !math.IsNaN(raw) {
		t.Fatalf("QueryResult marshal mutated original rows: %v(%T)", rawSets[0].Rows[1]["ratio"], rawSets[0].Rows[1]["ratio"])
	}
}

func TestResultSetDataMarshalJSON_NonFiniteFloats(t *testing.T) {
	set := ResultSetData{
		Columns: []string{"real_ratio", "ratio", "updated_at"},
		Rows: []map[string]interface{}{{
			"real_ratio": float32(math.NaN()),
			"ratio":      math.Inf(-1),
			"updated_at": time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC),
		}},
	}
	encoded, err := json.Marshal(set)
	if err != nil {
		t.Fatalf("ResultSetData marshal failed: %v", err)
	}
	var decoded map[string]interface{}
	if err := json.Unmarshal(encoded, &decoded); err != nil {
		t.Fatalf("unmarshal failed: %v", err)
	}
	rows := decoded["rows"].([]interface{})
	row := rows[0].(map[string]interface{})
	if row["real_ratio"] != "NaN" || row["ratio"] != "-Infinity" {
		t.Fatalf("unexpected encoded row: %#v", row)
	}
	if raw, ok := set.Rows[0]["real_ratio"].(float32); !ok || !math.IsNaN(float64(raw)) {
		t.Fatalf("ResultSetData marshal mutated original rows: %v(%T)", set.Rows[0]["real_ratio"], set.Rows[0]["real_ratio"])
	}
}

func TestNormalizeJSONFloats_ResultSetPointerAndMultiResultSetZeroCopy(t *testing.T) {
	finiteRows := []map[string]interface{}{{"ratio": 0.25}}
	nonFiniteRows := []map[string]interface{}{{"ratio": math.NaN()}}
	sets := []ResultSetData{
		{Columns: []string{"ratio"}, Rows: finiteRows},
		{Columns: []string{"ratio"}, Rows: nonFiniteRows},
	}
	normalizedSets, ok := NormalizeJSONFloats(sets).([]ResultSetData)
	if !ok || len(normalizedSets) != 2 {
		t.Fatalf("unexpected normalized result sets: %#v", normalizedSets)
	}
	if reflect.ValueOf(normalizedSets[0].Rows).Pointer() != reflect.ValueOf(finiteRows).Pointer() {
		t.Fatalf("finite result set rows should remain zero-copy")
	}
	if normalizedSets[1].Rows[0]["ratio"] != "NaN" {
		t.Fatalf("second result set NaN not normalized: %#v", normalizedSets[1].Rows)
	}

	ptrSet := &ResultSetData{
		Columns: []string{"ratio"},
		Rows:    []map[string]interface{}{{"ratio": math.Inf(1)}},
	}
	encoded, err := json.Marshal(QueryResult{Success: true, Data: ptrSet})
	if err != nil {
		t.Fatalf("marshal QueryResult with *ResultSetData failed: %v", err)
	}
	if raw, ok := ptrSet.Rows[0]["ratio"].(float64); !ok || !math.IsInf(raw, 1) {
		t.Fatalf("QueryResult marshal mutated *ResultSetData rows: %v(%T)", ptrSet.Rows[0]["ratio"], ptrSet.Rows[0]["ratio"])
	}
	var decoded map[string]interface{}
	if err := json.Unmarshal(encoded, &decoded); err != nil {
		t.Fatalf("unmarshal *ResultSetData payload failed: %v", err)
	}
	dataMap := decoded["data"].(map[string]interface{})
	rows := dataMap["rows"].([]interface{})
	if rows[0].(map[string]interface{})["ratio"] != "Infinity" {
		t.Fatalf("*ResultSetData Infinity not normalized: %s", string(encoded))
	}
}
