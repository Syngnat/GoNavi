//go:build gonavi_full_drivers || gonavi_sqlite_driver

package db

import (
	"context"
	"path/filepath"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestSQLiteReadOnlyQueryRejectsWritesAndRestoresPool(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "readonly.db")
	sqliteDB := &SQLiteDB{}
	if err := sqliteDB.Connect(connection.ConnectionConfig{Type: "sqlite", Database: dbPath}); err != nil {
		t.Fatalf("Connect sqlite failed: %v", err)
	}
	t.Cleanup(func() { _ = sqliteDB.Close() })

	if _, err := sqliteDB.Exec("CREATE TABLE orders (id INTEGER PRIMARY KEY, label TEXT); INSERT INTO orders (id, label) VALUES (1, 'a');"); err != nil {
		t.Fatalf("seed sqlite table failed: %v", err)
	}

	rows, fields, err := sqliteDB.QueryReadOnlyContext(context.Background(), "SELECT id, label FROM orders")
	if err != nil || len(rows) != 1 || len(fields) != 2 {
		t.Fatalf("QueryReadOnlyContext read failed: rows=%v fields=%v err=%v", rows, fields, err)
	}

	argRows, _, err := sqliteDB.QueryReadOnlyContextWithArgs(context.Background(), "SELECT label FROM orders WHERE id = ?", []any{1})
	if err != nil || len(argRows) != 1 || argRows[0]["label"] != "a" {
		t.Fatalf("QueryReadOnlyContextWithArgs failed: rows=%v err=%v", argRows, err)
	}

	// PRAGMA query_only = ON must make SQLite reject a mutating statement at the engine layer.
	if _, _, err := sqliteDB.QueryReadOnlyContext(context.Background(), "DELETE FROM orders RETURNING id"); err == nil {
		t.Fatal("expected SQLite read-only query to reject DELETE RETURNING")
	}
	// Attempting to disable PRAGMA query_only inside the query must fail and never delete rows.
	if _, _, err := sqliteDB.QueryReadOnlyContext(context.Background(), "PRAGMA query_only = OFF; DELETE FROM orders"); err == nil {
		t.Fatal("expected SQLite read-only query to reject PRAGMA query_only = OFF")
	}
	if _, _, err := sqliteDB.QueryReadOnlyContext(context.Background(), "COMMIT; PRAGMA query_only = OFF; DELETE FROM orders"); err == nil {
		t.Fatal("expected SQLite read-only query to reject COMMIT + PRAGMA query_only = OFF")
	}

	// CustomDB wrapping sqlite must enforce the same PRAGMA query_only boundary.
	customSQLite := &CustomDB{conn: sqliteDB.conn, driver: "sqlite"}
	if _, _, err := customSQLite.QueryReadOnlyContext(context.Background(), "DELETE FROM orders RETURNING id"); err == nil {
		t.Fatal("expected CustomDB(sqlite) read-only query to reject DELETE RETURNING")
	}

	// Verify row survived and the pooled connection was cleanly restored to writable.
	verifyRows, _, err := sqliteDB.Query("SELECT COUNT(*) AS cnt FROM orders")
	if err != nil || len(verifyRows) != 1 {
		t.Fatalf("verify surviving rows failed: rows=%v err=%v", verifyRows, err)
	}
	if verifyRows[0]["cnt"] != int64(1) {
		t.Fatalf("orders row count = %#v, want 1", verifyRows[0]["cnt"])
	}
	if _, err := sqliteDB.Exec("INSERT INTO orders (id, label) VALUES (2, 'b')"); err != nil {
		t.Fatalf("pooled connection stayed read-only after QueryReadOnlyContext: %v", err)
	}
}
