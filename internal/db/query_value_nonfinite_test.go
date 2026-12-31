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

func TestNormalizeQueryValueWithDBTypeAndDialect_NonFiniteFloats(t *testing.T) {
	cases := []struct {
		name  string
		input interface{}
		want  interface{}
	}{
		{name: "float64 NaN", input: math.NaN(), want: "NaN"},
		{name: "float64 +Inf", input: math.Inf(1), want: "Infinity"},
		{name: "float64 -Inf", input: math.Inf(-1), want: "-Infinity"},
		{name: "float32 NaN", input: float32(math.NaN()), want: "NaN"},
		{name: "float32 +Inf", input: float32(math.Inf(1)), want: "Infinity"},
		{name: "float32 -Inf", input: float32(math.Inf(-1)), want: "-Infinity"},
		{name: "named float64 NaN", input: namedNonFiniteFloat(math.NaN()), want: "NaN"},
		{name: "named float64 +Inf", input: namedNonFiniteFloat(math.Inf(1)), want: "Infinity"},
		{name: "json.Number NaN", input: json.Number("NaN"), want: "NaN"},
		{name: "json.Number Infinity", input: json.Number("Infinity"), want: "Infinity"},
		{name: "finite float64 control", input: 0.1, want: 0.1},
		{name: "finite negative float64 control", input: -1e-10, want: -1e-10},
		{name: "finite float32 control", input: float32(-0.25), want: float32(-0.25)},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := normalizeQueryValueWithDBTypeAndDialect(tc.input, "FLOAT8", "postgres")
			if got != tc.want {
				t.Fatalf("期望 %v(%T)，实际 %v(%T)", tc.want, tc.want, got, got)
			}
			if _, err := json.Marshal(got); err != nil {
				t.Fatalf("归一化后 JSON 编码失败: %v", err)
			}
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
	if got["ratio"] != "NaN" {
		t.Fatalf("ratio 期望 NaN，实际=%v(%T)", got["ratio"], got["ratio"])
	}
	items, ok := got["items"].([]interface{})
	if !ok || len(items) != 2 {
		t.Fatalf("items 结构异常: %v(%T)", got["items"], got["items"])
	}
	if items[0] != "Infinity" {
		t.Fatalf("items[0] 期望 Infinity，实际=%v(%T)", items[0], items[0])
	}
	nested, ok := items[1].(map[string]interface{})
	if !ok {
		t.Fatalf("nested 结构异常: %v(%T)", items[1], items[1])
	}
	if nested["lower"] != "-Infinity" {
		t.Fatalf("nested.lower 期望 -Infinity，实际=%v(%T)", nested["lower"], nested["lower"])
	}
	if nested["ok"] != -1e-10 {
		t.Fatalf("nested.ok 有限浮点应保持原值，实际=%v(%T)", nested["ok"], nested["ok"])
	}
	if got["named"] != "Infinity" {
		t.Fatalf("named 期望 Infinity，实际=%v(%T)", got["named"], got["named"])
	}
	if _, err := json.Marshal(got); err != nil {
		t.Fatalf("嵌套归一化后 JSON 编码失败: %v", err)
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

// TestQueryResultJSONEncoding_NonFiniteFloats 走真实 database/sql 行扫描路径，
// 验证 MCP execute_sql 与 gonavi query 共用的 QueryResult JSON 编码不会再因 NaN/Inf 整体失败。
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
	result := connection.QueryResult{Success: true, Data: resultSets}
	encoded, err := json.Marshal(result)
	if err != nil {
		t.Fatalf("QueryResult JSON 编码失败: %v", err)
	}
	if !strings.Contains(string(encoded), `"ratio":"NaN"`) ||
		!strings.Contains(string(encoded), `"ratio":"Infinity"`) ||
		!strings.Contains(string(encoded), `"ratio":"-Infinity"`) ||
		!strings.Contains(string(encoded), `"real_ratio":"Infinity"`) ||
		!strings.Contains(string(encoded), `"real_ratio":"-Infinity"`) {
		t.Fatalf("编码结果缺少预期字符串值: %s", string(encoded))
	}
	if !strings.Contains(string(encoded), `"ratio":0.1`) ||
		!strings.Contains(string(encoded), `"real_ratio":-0.25`) {
		t.Fatalf("有限浮点应保留数值语义: %s", string(encoded))
	}
}
