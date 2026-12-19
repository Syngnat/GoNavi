package db

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"io"
	"math"
	"testing"
	"time"
)

type perfBenchConnector struct {
	columns     []string
	columnTypes []string
	rows        [][]driver.Value
}

func (c perfBenchConnector) Connect(context.Context) (driver.Conn, error) {
	return perfBenchConn(c), nil
}
func (c perfBenchConnector) Driver() driver.Driver { return nil }

type perfBenchConn perfBenchConnector

func (c perfBenchConn) Prepare(string) (driver.Stmt, error) { return nil, driver.ErrSkip }
func (c perfBenchConn) Close() error                        { return nil }
func (c perfBenchConn) Begin() (driver.Tx, error)           { return nil, driver.ErrSkip }
func (c perfBenchConn) QueryContext(context.Context, string, []driver.NamedValue) (driver.Rows, error) {
	return &perfBenchRows{columns: c.columns, columnTypes: c.columnTypes, rows: c.rows}, nil
}

type perfBenchRows struct {
	columns     []string
	columnTypes []string
	rows        [][]driver.Value
	index       int
}

func (r *perfBenchRows) Columns() []string { return r.columns }
func (r *perfBenchRows) Close() error      { return nil }
func (r *perfBenchRows) ColumnTypeDatabaseTypeName(index int) string {
	if index < len(r.columnTypes) {
		return r.columnTypes[index]
	}
	return ""
}
func (r *perfBenchRows) Next(dest []driver.Value) error {
	if r.index >= len(r.rows) {
		return io.EOF
	}
	copy(dest, r.rows[r.index])
	r.index++
	return nil
}

func makePerfBenchDataset(rowCount int) perfBenchConnector {
	cols := []string{"id", "tenant_id", "code", "email", "note", "amount", "active", "created_at", "ship_date", "deleted_at"}
	colTypes := []string{"BIGINT", "INT", "VARCHAR", "varchar", "TEXT", "DOUBLE", "TINYINT", "DATETIME", "DATE", "VARCHAR"}
	createdAt := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	shipDate := time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)
	rows := make([][]driver.Value, rowCount)
	for i := range rows {
		rows[i] = []driver.Value{
			int64(100000 + i), int64(i % 16), "ORD-20261214-0001", []byte("alice@example.com"),
			[]byte("订单备注-常规测试"), float64(199.95), true, createdAt, shipDate, nil,
		}
	}
	return perfBenchConnector{columns: cols, columnTypes: colTypes, rows: rows}
}

func TestBuildQueryFieldPreviewScalarFastPathAndSmallBound(t *testing.T) {
	maxLenFloat := -math.Nextafter(1e-6, 1) // -0.0000010000000000000002（25 字节）
	scalars := []interface{}{nil, true, int64(123456), int64(math.MinInt64), uint64(math.MaxUint64), float64(-math.MaxFloat64), maxLenFloat}
	var sink interface{}
	for _, value := range scalars {
		allocs := testing.AllocsPerRun(100, func() {
			var truncated bool
			sink, truncated = buildQueryFieldPreview(value, maxJSONScalarBytes)
			if truncated {
				t.Fatalf("unexpected truncation for scalar %T(%v)", value, value)
			}
		})
		if allocs != 0 {
			t.Fatalf("expected 0 allocs/op for scalar %T at bound %d, got %.0f", value, maxJSONScalarBytes, allocs)
		}
	}
	_ = sink

	preview, truncated := buildQueryFieldPreview(int64(123456), 2)
	if !truncated || preview != "[JSON preview: 2/6 bytes] 12" {
		t.Fatalf("small bound preview = (%q, %v), want (\"[JSON preview: 2/6 bytes] 12\", true)", preview, truncated)
	}
	floatPreview, floatTruncated := buildQueryFieldPreview(maxLenFloat, maxJSONScalarBytes-1)
	if !floatTruncated || floatPreview != "[JSON preview: 24/25 bytes] -0.000001000000000000000" {
		t.Fatalf("25-byte float at bound 24 = (%q, %v), want truncated 24/25 preview", floatPreview, floatTruncated)
	}
}

func TestNormalizeQueryValueFastPathEdgeCases(t *testing.T) {
	type namedInt64 int64
	if got := normalizeQueryValueWithDBTypeAndDialect(namedInt64(jsMaxSafeInteger+2), "BIGINT", "mysql"); got != "9007199254740993" {
		t.Fatalf("named unsafe int64 = %#v (%T), want string", got, got)
	}
	if got := normalizeQueryValueWithDBTypeAndDialect([]byte{0x7f}, "VARCHAR", "mysql"); got != "0x7f" {
		t.Fatalf("DEL byte = %#v, want \"0x7f\"", got)
	}
}

func TestScanRowsBudgetedPathMatchesEstimatedBytes(t *testing.T) {
	dbConn := sql.OpenDB(makePerfBenchDataset(5))
	defer dbConn.Close()

	rows, err := dbConn.Query("SELECT bench")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()

	const initialBytes int64 = 1 << 20
	budget := NewRowBudgetWithOptions(RowBudgetOptions{MaxRowsPerResult: 100, MaxTotalBytes: initialBytes, MaxFieldBytes: 1 << 20})
	data, _, err := scanRowsForDialectContext(ContextWithRowBudget(context.Background(), budget), rows, "mysql")
	if err != nil || len(data) != 5 {
		t.Fatalf("scanRowsForDialectContext err=%v len=%d", err, len(data))
	}

	var expectedBytes int64
	for _, row := range data {
		expectedBytes += estimateQueryRowBytes(row)
	}
	if consumed := initialBytes - budget.RemainingOptions().MaxTotalBytes; consumed != expectedBytes {
		t.Fatalf("consumed budget bytes = %d, want %d", consumed, expectedBytes)
	}
}

func BenchmarkNormalizeQueryValueHotPath(b *testing.B) {
	asciiBytes := []byte("alice@example.com")
	b.Run("int64_mysql", func(b *testing.B) {
		var sink interface{}
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			sink = normalizeQueryValueWithDBTypeAndDialect(int64(123456789), "BIGINT", "mysql")
		}
		_ = sink
	})
	b.Run("bytes_ascii_lowercase_type", func(b *testing.B) {
		var sink interface{}
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			sink = normalizeQueryValueWithDBTypeAndDialect(asciiBytes, "varchar", "mysql")
		}
		_ = sink
	})
}

func BenchmarkScanRowsHotPath(b *testing.B) {
	dbConn := sql.OpenDB(makePerfBenchDataset(1000))
	defer dbConn.Close()

	run := func(b *testing.B, budgeted bool) {
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			rows, err := dbConn.Query("SELECT bench")
			if err != nil {
				b.Fatal(err)
			}
			var data []map[string]interface{}
			if budgeted {
				budget := NewRowBudgetWithOptions(RowBudgetOptions{MaxRowsPerResult: 10000, MaxTotalBytes: 64 << 20, MaxFieldBytes: 1 << 20})
				data, _, err = scanRowsForDialectContext(ContextWithRowBudget(context.Background(), budget), rows, "mysql")
			} else {
				data, _, err = scanRowsForDialect(rows, "mysql")
			}
			_ = rows.Close()
			if err != nil || len(data) != 1000 {
				b.Fatalf("scan err=%v len=%d", err, len(data))
			}
		}
	}

	b.Run("interactive_budget", func(b *testing.B) { run(b, true) })
	b.Run("unbounded", func(b *testing.B) { run(b, false) })
}
