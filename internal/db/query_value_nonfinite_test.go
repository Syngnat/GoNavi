package db

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"io"
	"math"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

type namedNonFiniteFloat float64

func TestNormalizeQueryValueWithDBTypeAndDialect_KeepsRawNonFiniteFloats(t *testing.T) {
	cases := []struct {
		name  string
		input interface{}
		check func(t *testing.T, got interface{})
	}{
		{
			name:  "float64 NaN",
			input: math.NaN(),
			check: func(t *testing.T, got interface{}) {
				v, ok := got.(float64)
				if !ok || !math.IsNaN(v) {
					t.Fatalf("期望保留 float64 NaN，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "float64 +Inf",
			input: math.Inf(1),
			check: func(t *testing.T, got interface{}) {
				v, ok := got.(float64)
				if !ok || !math.IsInf(v, 1) {
					t.Fatalf("期望保留 float64 +Inf，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "float64 -Inf",
			input: math.Inf(-1),
			check: func(t *testing.T, got interface{}) {
				v, ok := got.(float64)
				if !ok || !math.IsInf(v, -1) {
					t.Fatalf("期望保留 float64 -Inf，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "float32 NaN",
			input: float32(math.NaN()),
			check: func(t *testing.T, got interface{}) {
				v, ok := got.(float32)
				if !ok || !math.IsNaN(float64(v)) {
					t.Fatalf("期望保留 float32 NaN，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "float32 +Inf",
			input: float32(math.Inf(1)),
			check: func(t *testing.T, got interface{}) {
				v, ok := got.(float32)
				if !ok || !math.IsInf(float64(v), 1) {
					t.Fatalf("期望保留 float32 +Inf，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "float32 -Inf",
			input: float32(math.Inf(-1)),
			check: func(t *testing.T, got interface{}) {
				v, ok := got.(float32)
				if !ok || !math.IsInf(float64(v), -1) {
					t.Fatalf("期望保留 float32 -Inf，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "named float64 NaN",
			input: namedNonFiniteFloat(math.NaN()),
			check: func(t *testing.T, got interface{}) {
				v, ok := got.(namedNonFiniteFloat)
				if !ok || !math.IsNaN(float64(v)) {
					t.Fatalf("期望保留具名 float64 NaN，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "json.Number NaN",
			input: json.Number("NaN"),
			check: func(t *testing.T, got interface{}) {
				v, ok := got.(float64)
				if !ok || !math.IsNaN(v) {
					t.Fatalf("期望 json.Number NaN 归一化为 float64 NaN，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "json.Number -Infinity",
			input: json.Number("-Infinity"),
			check: func(t *testing.T, got interface{}) {
				v, ok := got.(float64)
				if !ok || !math.IsInf(v, -1) {
					t.Fatalf("期望 json.Number -Infinity 归一化为 float64 -Inf，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "json.Number 1e500 overflow keeps text",
			input: json.Number("1e500"),
			check: func(t *testing.T, got interface{}) {
				v, ok := got.(string)
				if !ok || v != "1e500" {
					t.Fatalf("期望溢出数字保留原文文本 1e500，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "finite float64 control",
			input: 0.1,
			check: func(t *testing.T, got interface{}) {
				if got != 0.1 {
					t.Fatalf("有限 float64 应保持原值，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "finite negative float64 control",
			input: -1e-10,
			check: func(t *testing.T, got interface{}) {
				if got != -1e-10 {
					t.Fatalf("有限负数 float64 应保持原值，实际=%v(%T)", got, got)
				}
			},
		},
		{
			name:  "finite float32 control",
			input: float32(-0.25),
			check: func(t *testing.T, got interface{}) {
				if got != float32(-0.25) {
					t.Fatalf("有限 float32 应保持原值，实际=%v(%T)", got, got)
				}
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := normalizeQueryValueWithDBTypeAndDialect(tc.input, "FLOAT8", "postgres")
			tc.check(t, got)
		})
	}
}

func TestNormalizeCompositeQueryValue_NestedNonFiniteFloats(t *testing.T) {
	input := map[string]interface{}{
		"ratio": math.NaN(),
		"items": []interface{}{
			float32(math.Inf(1)),
			map[string]interface{}{"lower": math.Inf(-1), "ok": -1e-10},
		},
		"named": namedNonFiniteFloat(math.Inf(1)),
	}

	got := normalizeCompositeQueryValue(input).(map[string]interface{})
	ratio, ok := got["ratio"].(float64)
	if !ok || !math.IsNaN(ratio) {
		t.Fatalf("ratio 期望保留原始 float64 NaN，实际=%v(%T)", got["ratio"], got["ratio"])
	}
	items, ok := got["items"].([]interface{})
	if !ok || len(items) != 2 {
		t.Fatalf("items 结构异常: %v(%T)", got["items"], got["items"])
	}
	positiveInf, ok := items[0].(float32)
	if !ok || !math.IsInf(float64(positiveInf), 1) {
		t.Fatalf("items[0] 期望保留 float32 +Inf，实际=%v(%T)", items[0], items[0])
	}
	nested, ok := items[1].(map[string]interface{})
	if !ok {
		t.Fatalf("nested 结构异常: %v(%T)", items[1], items[1])
	}
	lower, ok := nested["lower"].(float64)
	if !ok || !math.IsInf(lower, -1) {
		t.Fatalf("nested.lower 期望保留 float64 -Inf，实际=%v(%T)", nested["lower"], nested["lower"])
	}
	if nested["ok"] != -1e-10 {
		t.Fatalf("nested.ok 有限浮点应保持原值，实际=%v(%T)", nested["ok"], nested["ok"])
	}
	named, ok := got["named"].(namedNonFiniteFloat)
	if !ok || !math.IsInf(float64(named), 1) {
		t.Fatalf("named 期望保留具名 float +Inf，实际=%v(%T)", got["named"], got["named"])
	}

	normalized := connection.NormalizeJSONFloats(got)
	if _, err := json.Marshal(normalized); err != nil {
		t.Fatalf("JSON 边界归一化后编码失败: %v", err)
	}
	if _, ok := got["ratio"].(float64); !ok {
		t.Fatalf("JSON 编码边界不应改写原始共享结果: %v(%T)", got["ratio"], got["ratio"])
	}
}

type nonFiniteRowsConnector struct {
	columns     []string
	columnTypes []string
	rows        [][]driver.Value
}

func (c nonFiniteRowsConnector) Connect(context.Context) (driver.Conn, error) {
	return nonFiniteRowsConn(c), nil
}
func (c nonFiniteRowsConnector) Driver() driver.Driver { return nil }

type nonFiniteRowsConn nonFiniteRowsConnector

func (c nonFiniteRowsConn) Prepare(string) (driver.Stmt, error) { return nil, driver.ErrSkip }
func (c nonFiniteRowsConn) Close() error                        { return nil }
func (c nonFiniteRowsConn) Begin() (driver.Tx, error)           { return nil, driver.ErrSkip }
func (c nonFiniteRowsConn) QueryContext(context.Context, string, []driver.NamedValue) (driver.Rows, error) {
	return &nonFiniteRows{columns: c.columns, columnTypes: c.columnTypes, rows: c.rows}, nil
}

type nonFiniteRows struct {
	columns     []string
	columnTypes []string
	rows        [][]driver.Value
	index       int
}

func (r *nonFiniteRows) Columns() []string { return r.columns }
func (r *nonFiniteRows) Close() error      { return nil }
func (r *nonFiniteRows) ColumnTypeDatabaseTypeName(index int) string {
	if index < len(r.columnTypes) {
		return r.columnTypes[index]
	}
	return ""
}
func (r *nonFiniteRows) Next(dest []driver.Value) error {
	if r.index >= len(r.rows) {
		return io.EOF
	}
	copy(dest, r.rows[r.index])
	r.index++
	return nil
}

// TestQueryResultJSONEncoding_NonFiniteFloats 走真实 database/sql 行扫描路径：
// 内部结果必须保留原始 float 类型，而 QueryResult JSON 编码在边界输出 JSON 安全字符串。
func TestQueryResultJSONEncoding_NonFiniteFloats(t *testing.T) {
	database := sql.OpenDB(nonFiniteRowsConnector{
		columns:     []string{"id", "kind", "ratio", "real_ratio"},
		columnTypes: []string{"INT4", "TEXT", "FLOAT8", "FLOAT4"},
		rows: [][]driver.Value{
			{int64(1), "finite", 0.1, float32(-0.25)},
			{int64(2), "nan", math.NaN(), float32(math.NaN())},
			{int64(3), "inf", math.Inf(1), float32(math.Inf(1))},
			{int64(4), "neg-inf", math.Inf(-1), float32(math.Inf(-1))},
		},
	})
	defer database.Close()

	rows, err := database.QueryContext(context.Background(), "SELECT id, kind, ratio, real_ratio FROM public.events")
	if err != nil {
		t.Fatalf("query failed: %v", err)
	}
	defer rows.Close()

	resultSets, err := scanMultiRowsForDialect(rows, "postgres")
	if err != nil {
		t.Fatalf("scanMultiRowsForDialect failed: %v", err)
	}
	if len(resultSets) != 1 || len(resultSets[0].Rows) != 4 {
		t.Fatalf("unexpected result shape: %+v", resultSets)
	}
	scanRows := resultSets[0].Rows
	if value, ok := scanRows[1]["ratio"].(float64); !ok || !math.IsNaN(value) {
		t.Fatalf("共享扫描层应保留 float64 NaN，实际=%v(%T)", scanRows[1]["ratio"], scanRows[1]["ratio"])
	}
	if value, ok := scanRows[1]["real_ratio"].(float32); !ok || !math.IsNaN(float64(value)) {
		t.Fatalf("共享扫描层应保留 float32 NaN，实际=%v(%T)", scanRows[1]["real_ratio"], scanRows[1]["real_ratio"])
	}
	if value, ok := scanRows[2]["ratio"].(float64); !ok || !math.IsInf(value, 1) {
		t.Fatalf("共享扫描层应保留 float64 +Inf，实际=%v(%T)", scanRows[2]["ratio"], scanRows[2]["ratio"])
	}
	if value, ok := scanRows[3]["real_ratio"].(float32); !ok || !math.IsInf(float64(value), -1) {
		t.Fatalf("共享扫描层应保留 float32 -Inf，实际=%v(%T)", scanRows[3]["real_ratio"], scanRows[3]["real_ratio"])
	}

	result := connection.QueryResult{Success: true, Data: resultSets}
	encoded, err := json.Marshal(result)
	if err != nil {
		t.Fatalf("QueryResult JSON 编码失败: %v", err)
	}
	text := string(encoded)
	expectedFragments := []string{
		`"ratio":"NaN"`,
		`"real_ratio":"NaN"`,
		`"ratio":"Infinity"`,
		`"real_ratio":"Infinity"`,
		`"ratio":"-Infinity"`,
		`"real_ratio":"-Infinity"`,
		`"ratio":0.1`,
		`"real_ratio":-0.25`,
	}
	for _, fragment := range expectedFragments {
		if !strings.Contains(text, fragment) {
			t.Fatalf("编码结果缺少 %s: %s", fragment, text)
		}
	}
	if value, ok := scanRows[1]["ratio"].(float64); !ok || !math.IsNaN(value) {
		t.Fatalf("JSON 编码后原始扫描结果不应被改写，实际=%v(%T)", scanRows[1]["ratio"], scanRows[1]["ratio"])
	}
}
