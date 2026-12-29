//go:build gonavi_full_drivers || gonavi_sqlite_driver

package db

import (
	"maps"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestSQLiteApplyChangesExactUpdateColumns(t *testing.T) {
	for _, tc := range []struct {
		name   string
		values map[string]any
	}{
		{name: "padded only", values: map[string]any{" code ": nil}},
		{name: "ordinary only", values: map[string]any{"code": nil}},
		{name: "same row", values: map[string]any{"code": "C789", " code ": nil, "note": "edited"}},
		{name: "literal quotes", values: map[string]any{` "code" `: nil}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client := &SQLiteDB{}
			if err := client.Connect(connection.ConnectionConfig{Type: "sqlite", Database: ":memory:"}); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := client.Close(); err != nil {
					t.Error(err)
				}
			})
			ctx := t.Context()
			for _, sql := range []string{
				`CREATE TABLE items (id INTEGER PRIMARY KEY, code TEXT, " code " TEXT, note TEXT, " ""code"" " TEXT)`,
				`INSERT INTO items VALUES (1, 'A123', 'B456', 'original', 'quoted'), (2, 'A123', 'B456', 'original', 'quoted')`,
			} {
				if _, err := client.ExecContext(ctx, sql); err != nil {
					t.Fatal(err)
				}
			}
			columns, err := client.GetColumns("", "items")
			if err != nil {
				t.Fatal(err)
			}
			if len(columns) != 5 || columns[1].Name != "code" || columns[2].Name != " code " || columns[4].Name != ` "code" ` {
				t.Fatalf("unexpected column metadata: %#v", columns)
			}
			changes := connection.ChangeSet{Updates: []connection.UpdateRow{{
				Keys:   map[string]any{"id": 1},
				Values: tc.values,
			}}}
			if err := client.ApplyChangesContext(ctx, "items", changes); err != nil {
				t.Fatal(err)
			}
			rows, _, err := client.QueryContext(ctx, `SELECT code, " code ", note, " ""code"" " FROM items ORDER BY id`)
			if err != nil {
				t.Fatal(err)
			}
			original := map[string]any{"code": "A123", " code ": "B456", "note": "original", ` "code" `: "quoted"}
			want := maps.Clone(original)
			maps.Copy(want, tc.values)
			if len(rows) != 2 || !maps.Equal(rows[0], want) || !maps.Equal(rows[1], original) {
				t.Fatalf("rows = %#v, want %#v and unchanged second row", rows, want)
			}
		})
	}
}
