//go:build gonavi_full_drivers || gonavi_sqlite_driver

package sync

import (
	"math"
	"path/filepath"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

// TestSyncRawFloatInfinityToSQLiteRealPreservesType 验证同步层拿到共享扫描层返回的
// 原始 float64 +Inf 时不会改写类型，写入 SQLite REAL 列后 typeof 仍为 real。
func TestSyncRawFloatInfinityToSQLiteRealPreservesType(t *testing.T) {
	sqliteDB := &db.SQLiteDB{}
	databasePath := filepath.Join(t.TempDir(), "sync-target.sqlite")
	if err := sqliteDB.Connect(connection.ConnectionConfig{Type: "sqlite", Database: databasePath}); err != nil {
		t.Fatalf("connect sqlite failed: %v", err)
	}
	defer sqliteDB.Close()
	if _, err := sqliteDB.Exec("CREATE TABLE events (id INTEGER PRIMARY KEY, ratio REAL)"); err != nil {
		t.Fatalf("create sqlite table failed: %v", err)
	}

	engine := NewSyncEngine(Reporter{})
	rows := []map[string]interface{}{
		{"id": int64(1), "ratio": 0.1},
		{"id": int64(2), "ratio": math.Inf(1)},
	}
	applied, err := engine.applySnapshotChanges(
		SyncConfig{TargetConfig: connection.ConnectionConfig{Type: "sqlite"}, BatchSize: 100},
		&SyncResult{},
		"events",
		"events",
		sqliteDB,
		connection.ChangeSet{Inserts: rows},
		0,
	)
	if err != nil {
		t.Fatalf("applySnapshotChanges failed: %v", err)
	}
	if applied.Inserts != 2 {
		t.Fatalf("applied inserts = %d, want 2", applied.Inserts)
	}
	if raw, ok := rows[1]["ratio"].(float64); !ok || !math.IsInf(raw, 1) {
		t.Fatalf("sync layer mutated raw float row: %v(%T)", rows[1]["ratio"], rows[1]["ratio"])
	}

	checkRows, _, err := sqliteDB.Query("SELECT id, typeof(ratio) AS ratio_type, ratio AS ratio_value FROM events ORDER BY id")
	if err != nil {
		t.Fatalf("query sqlite typeof failed: %v", err)
	}
	if len(checkRows) != 2 {
		t.Fatalf("unexpected sqlite rows: %#v", checkRows)
	}
	for _, row := range checkRows {
		if row["ratio_type"] != "real" {
			t.Fatalf("SQLite REAL column was not stored as real: %#v", row)
		}
	}
	if value, ok := checkRows[1]["ratio_value"].(float64); !ok || !math.IsInf(value, 1) {
		t.Fatalf("SQLite Infinity value should stay float64 +Inf, got %v(%T)", checkRows[1]["ratio_value"], checkRows[1]["ratio_value"])
	}
}
