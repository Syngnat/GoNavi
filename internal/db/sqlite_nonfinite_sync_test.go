//go:build gonavi_full_drivers || gonavi_sqlite_driver

package db

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"math"
	"path/filepath"
	"testing"

	"GoNavi-Wails/internal/connection"
)

// TestPostgresFloatInfinityToSQLiteRealPreservesFloatType 覆盖共享扫描路径 →
// 同步写入（BatchApplier.ApplyChanges）→ SQLite REAL 列的跨库路径：
// PostgreSQL float8 Infinity 在内部保持 float64，写入 SQLite 后 typeof 仍为 real。
func TestPostgresFloatInfinityToSQLiteRealPreservesFloatType(t *testing.T) {
	source := sql.OpenDB(nonFiniteRowsConnector{
		columns:     []string{"id", "kind", "ratio", "real_ratio"},
		columnTypes: []string{"INT4", "TEXT", "FLOAT8", "FLOAT4"},
		rows: [][]driver.Value{
			{int64(1), "finite", 0.1, float32(-0.25)},
			{int64(2), "inf", math.Inf(1), float32(math.Inf(-1))},
		},
	})
	defer source.Close()

	sourceRows, err := source.QueryContext(context.Background(), "SELECT id, kind, ratio, real_ratio FROM public.events")
	if err != nil {
		t.Fatalf("query source failed: %v", err)
	}
	defer sourceRows.Close()

	resultSets, err := scanMultiRowsForDialect(sourceRows, "postgres")
	if err != nil {
		t.Fatalf("scanMultiRowsForDialect failed: %v", err)
	}
	rows := resultSets[0].Rows
	if value, ok := rows[1]["ratio"].(float64); !ok || !math.IsInf(value, 1) {
		t.Fatalf("共享扫描层应保留 float64 +Inf，实际=%v(%T)", rows[1]["ratio"], rows[1]["ratio"])
	}
	if value, ok := rows[1]["real_ratio"].(float32); !ok || !math.IsInf(float64(value), -1) {
		t.Fatalf("共享扫描层应保留 float32 -Inf，实际=%v(%T)", rows[1]["real_ratio"], rows[1]["real_ratio"])
	}

	sqliteDB := &SQLiteDB{}
	databasePath := filepath.Join(t.TempDir(), "sync-target.sqlite")
	if err := sqliteDB.Connect(connection.ConnectionConfig{Type: "sqlite", Database: databasePath}); err != nil {
		t.Fatalf("connect sqlite failed: %v", err)
	}
	defer sqliteDB.Close()
	if _, err := sqliteDB.Exec("CREATE TABLE events (id INTEGER PRIMARY KEY, kind TEXT, ratio REAL, real_ratio REAL)"); err != nil {
		t.Fatalf("create sqlite table failed: %v", err)
	}
	if err := sqliteDB.ApplyChangesContext(context.Background(), "events", connection.ChangeSet{Inserts: rows}); err != nil {
		t.Fatalf("apply changes to sqlite failed: %v", err)
	}

	checkRows, _, err := sqliteDB.Query("SELECT id, typeof(ratio) AS ratio_type, typeof(real_ratio) AS real_ratio_type, ratio AS ratio_value FROM events ORDER BY id")
	if err != nil {
		t.Fatalf("query sqlite typeof failed: %v", err)
	}
	if len(checkRows) != 2 {
		t.Fatalf("unexpected sqlite rows: %#v", checkRows)
	}
	for _, row := range checkRows {
		if row["ratio_type"] != "real" || row["real_ratio_type"] != "real" {
			t.Fatalf("SQLite REAL column was not stored as real: %#v", row)
		}
	}
	if value, ok := checkRows[1]["ratio_value"].(float64); !ok || !math.IsInf(value, 1) {
		t.Fatalf("SQLite Infinity value should stay float64 +Inf, got %v(%T)", checkRows[1]["ratio_value"], checkRows[1]["ratio_value"])
	}
}
