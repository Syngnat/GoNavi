//go:build gonavi_full_drivers || gonavi_sqlite_driver

package db

import (
	"context"
	"fmt"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestSQLiteApplyChangesBatchInsertAndPreparedUpdatesDeletes(t *testing.T) {
	sqliteDB := &SQLiteDB{}
	if err := sqliteDB.Connect(connection.ConnectionConfig{Type: "sqlite", Database: ":memory:"}); err != nil {
		t.Fatalf("sqlite connect failed: %v", err)
	}
	defer sqliteDB.Close()

	if _, err := sqliteDB.Exec(`CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, score INTEGER)`); err != nil {
		t.Fatalf("create table failed: %v", err)
	}

	inserts := make([]map[string]interface{}, 0, 500)
	for i := 1; i <= 500; i++ {
		inserts = append(inserts, map[string]interface{}{
			"id":    i,
			"name":  fmt.Sprintf("item-%d", i),
			"score": i * 10,
		})
	}
	if err := sqliteDB.ApplyChangesContext(context.Background(), "items", connection.ChangeSet{
		Inserts: inserts,
	}); err != nil {
		t.Fatalf("batch insert failed: %v", err)
	}

	updates := make([]connection.UpdateRow, 0, 50)
	deletes := make([]map[string]interface{}, 0, 25)
	for i := 1; i <= 50; i++ {
		updates = append(updates, connection.UpdateRow{
			Keys:   map[string]interface{}{"id": i},
			Values: map[string]interface{}{"name": fmt.Sprintf("updated-%d", i), "score": i * 100},
		})
	}
	for i := 476; i <= 500; i++ {
		deletes = append(deletes, map[string]interface{}{"id": i})
	}
	if err := sqliteDB.ApplyChangesContext(context.Background(), "items", connection.ChangeSet{
		Updates: updates,
		Deletes: deletes,
	}); err != nil {
		t.Fatalf("prepared updates/deletes failed: %v", err)
	}

	rows, _, err := sqliteDB.Query(`SELECT COUNT(*) AS cnt FROM items`)
	if err != nil {
		t.Fatalf("count query failed: %v", err)
	}
	if fmt.Sprint(rows[0]["cnt"]) != "475" {
		t.Fatalf("expected 475 rows remaining, got %v", rows[0]["cnt"])
	}
}
