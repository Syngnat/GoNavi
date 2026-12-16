package db

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"io"
	"strconv"
	"strings"
	"sync"
	"testing"
	"unsafe"

	"GoNavi-Wails/internal/connection"
)

type syntheticColumnsDriver struct{}

type syntheticColumnsConn struct {
	tableCount   int
	colsPerTable int
	hasSchema    bool
}

type syntheticColumnsRows struct {
	tableCount   int
	colsPerTable int
	hasSchema    bool
	index        int
	total        int
}

var (
	syntheticColumnsDriverOnce sync.Once
	syntheticColumnsConfigMu   sync.Mutex
	syntheticColumnsConfig     = struct {
		tableCount   int
		colsPerTable int
		hasSchema    bool
	}{tableCount: 100, colsPerTable: 10, hasSchema: true}
)

func (syntheticColumnsDriver) Open(name string) (driver.Conn, error) {
	syntheticColumnsConfigMu.Lock()
	cfg := syntheticColumnsConfig
	syntheticColumnsConfigMu.Unlock()
	return &syntheticColumnsConn{
		tableCount:   cfg.tableCount,
		colsPerTable: cfg.colsPerTable,
		hasSchema:    cfg.hasSchema,
	}, nil
}

func (c *syntheticColumnsConn) Prepare(string) (driver.Stmt, error) { return nil, driver.ErrSkip }
func (c *syntheticColumnsConn) Close() error                        { return nil }
func (c *syntheticColumnsConn) Begin() (driver.Tx, error)           { return nil, driver.ErrSkip }

func (c *syntheticColumnsConn) QueryContext(_ context.Context, _ string, _ []driver.NamedValue) (driver.Rows, error) {
	return &syntheticColumnsRows{
		tableCount:   c.tableCount,
		colsPerTable: c.colsPerTable,
		hasSchema:    c.hasSchema,
		total:        c.tableCount * c.colsPerTable,
	}, nil
}

func (r *syntheticColumnsRows) Columns() []string {
	if r.hasSchema {
		return []string{"table_schema", "table_name", "column_name", "data_type", "comment"}
	}
	return []string{"TABLE_NAME", "COLUMN_NAME", "COLUMN_TYPE", "COLUMN_COMMENT"}
}

func (r *syntheticColumnsRows) Close() error { return nil }

func (r *syntheticColumnsRows) Next(dest []driver.Value) error {
	if r.index >= r.total {
		return io.EOF
	}
	tableIdx := r.index / r.colsPerTable
	colIdx := r.index % r.colsPerTable
	r.index++

	tableName := "orders_table_" + strconv.Itoa(tableIdx)
	colName := "col_" + strconv.Itoa(colIdx)
	colType := "varchar(255)"
	if colIdx == 0 {
		colType = "bigint"
	}
	var comment driver.Value
	if colIdx%5 == 0 {
		comment = "column note"
	}

	if r.hasSchema {
		dest[0] = "public"
		dest[1] = tableName
		dest[2] = colName
		dest[3] = colType
		dest[4] = comment
		return nil
	}
	dest[0] = tableName
	dest[1] = colName
	dest[2] = colType
	dest[3] = comment
	return nil
}

func openSyntheticColumnsDB(t testing.TB, tableCount, colsPerTable int, hasSchema bool) *sql.DB {
	t.Helper()
	syntheticColumnsDriverOnce.Do(func() {
		sql.Register("gonavi_synthetic_columns_bench", syntheticColumnsDriver{})
	})
	syntheticColumnsConfigMu.Lock()
	syntheticColumnsConfig.tableCount = tableCount
	syntheticColumnsConfig.colsPerTable = colsPerTable
	syntheticColumnsConfig.hasSchema = hasSchema
	syntheticColumnsConfigMu.Unlock()

	conn, err := sql.Open("gonavi_synthetic_columns_bench", "mem")
	if err != nil {
		t.Fatalf("open synthetic columns db: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return conn
}

func TestScanAllColumnsDirectEliminatesNilLiteralAndInternsStrings(t *testing.T) {
	conn := openSyntheticColumnsDB(t, 20, 8, true)

	cols, err := scanAllColumnsDirect5(context.Background(), conn, "SELECT 1", nil)
	if err != nil {
		t.Fatalf("scanAllColumnsDirect5 failed: %v", err)
	}
	if len(cols) != 160 {
		t.Fatalf("expected 160 columns, got %d", len(cols))
	}
	if cols[0].TableName != "public.orders_table_0" {
		t.Fatalf("unexpected table name %q", cols[0].TableName)
	}
	if cols[1].Comment != "" {
		t.Fatalf("NULL comment must become empty string, got %q", cols[1].Comment)
	}
	if cols[0].Comment != "column note" {
		t.Fatalf("non-NULL comment mismatch: got %q", cols[0].Comment)
	}
	if unsafe.StringData(cols[0].TableName) != unsafe.StringData(cols[1].TableName) {
		t.Fatalf("expected consecutive columns of same table to share interned TableName backing memory")
	}
	if unsafe.StringData(cols[1].Type) != unsafe.StringData(cols[2].Type) {
		t.Fatalf("expected identical column types to share interned Type backing memory")
	}
}

func TestScanAllColumnsDirect4SkipsFilteredTables(t *testing.T) {
	conn := openSyntheticColumnsDB(t, 5, 3, false)

	cols, err := scanAllColumnsDirect4(context.Background(), conn, "SELECT 1", func(tableName string) bool {
		return tableName == "orders_table_2"
	})
	if err != nil {
		t.Fatalf("scanAllColumnsDirect4 failed: %v", err)
	}
	if len(cols) != 12 {
		t.Fatalf("expected 12 columns after skipping 1 table, got %d", len(cols))
	}
	for _, col := range cols {
		if col.TableName == "orders_table_2" {
			t.Fatalf("filtered table should not appear in result")
		}
		if col.Comment == "<nil>" {
			t.Fatalf("comment must never contain literal <nil>")
		}
	}
}

func TestMetadataDiscoveryValueFallsBackPastNilKey(t *testing.T) {
	row := map[string]interface{}{
		"table_schema": nil,
		"schema_name":  "sales",
	}
	if got := metadataDiscoveryValue(row, "table_schema", "schema_name"); got != "sales" {
		t.Fatalf("metadataDiscoveryValue = %q, want %q", got, "sales")
	}
}

func BenchmarkAllColumnsScan_Direct(b *testing.B) {
	conn := openSyntheticColumnsDB(b, 1000, 10, true)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		cols, err := scanAllColumnsDirect5(context.Background(), conn, "SELECT 1", nil)
		if err != nil || len(cols) != 10000 {
			b.Fatalf("unexpected result: len=%d err=%v", len(cols), err)
		}
	}
}

func BenchmarkAllColumnsScan_LegacyMapRows(b *testing.B) {
	conn := openSyntheticColumnsDB(b, 1000, 10, true)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		rows, err := conn.QueryContext(context.Background(), "SELECT 1")
		if err != nil {
			b.Fatal(err)
		}
		data, _, err := scanRowsForDialect(rows, "postgres")
		_ = rows.Close()
		if err != nil {
			b.Fatal(err)
		}
		var cols []connection.ColumnDefinitionWithTable
		for _, row := range data {
			schema := fmt.Sprintf("%v", row["table_schema"])
			table := fmt.Sprintf("%v", row["table_name"])
			tableName := table
			if strings.TrimSpace(schema) != "" {
				tableName = fmt.Sprintf("%s.%s", schema, table)
			}
			cols = append(cols, connection.ColumnDefinitionWithTable{
				TableName: tableName,
				Name:      fmt.Sprintf("%v", row["column_name"]),
				Type:      fmt.Sprintf("%v", row["data_type"]),
				Comment:   fmt.Sprintf("%v", row["comment"]),
			})
		}
		if len(cols) != 10000 {
			b.Fatalf("unexpected len=%d", len(cols))
		}
	}
}
