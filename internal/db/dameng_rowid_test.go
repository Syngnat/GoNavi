//go:build gonavi_full_drivers || gonavi_dameng_driver

package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestDamengDeleteAndUpdateUseBareRowIDAndInt64Binding(t *testing.T) {
	state := &damengTransactionRecordingState{}
	dbConn := sql.OpenDB(&damengTransactionConnector{state: state})
	t.Cleanup(func() { _ = dbConn.Close() })

	damengDB := &DamengDB{conn: dbConn}
	err := damengDB.applyDamengChangesTransaction(
		context.Background(),
		`"PMSP"."REGIMAIN"`,
		connection.ChangeSet{
			LocatorStrategy: "oracle-rowid",
			Deletes: []map[string]interface{}{{
				"ROWID": float64(105291),
			}},
			Updates: []connection.UpdateRow{{
				Keys:   map[string]interface{}{"ROWID": float64(105290)},
				Values: map[string]interface{}{"REGINO": "A-1"},
			}},
		},
		false,
		map[string]string{
			"id":     "NUMBER",
			"regino": "VARCHAR2(110)",
		},
	)
	if err != nil {
		t.Fatalf("applyDamengChangesTransaction returned error: %v", err)
	}

	_, _, _, queries := state.snapshot()
	if len(queries) != 2 {
		t.Fatalf("captured queries = %#v, want 2 statements", queries)
	}
	wantDelete := `DELETE FROM "PMSP"."REGIMAIN" WHERE ROWID = :1`
	if queries[0] != wantDelete {
		t.Fatalf("delete query = %q, want %q", queries[0], wantDelete)
	}
	wantUpdate := `UPDATE "PMSP"."REGIMAIN" SET "REGINO" = :1 WHERE ROWID = :2`
	if queries[1] != wantUpdate {
		t.Fatalf("update query = %q, want %q", queries[1], wantUpdate)
	}

	execArgs := state.snapshotExecArgs()
	if len(execArgs) != 2 || len(execArgs[0]) != 1 || len(execArgs[1]) != 2 {
		t.Fatalf("captured args = %#v, want [1 arg, 2 args]", execArgs)
	}
	delArg, ok := execArgs[0][0].Value.(int64)
	if !ok || delArg != 105291 {
		t.Fatalf("DELETE ROWID arg = %T(%#v), want int64(105291)", execArgs[0][0].Value, execArgs[0][0].Value)
	}
	updArg, ok := execArgs[1][1].Value.(int64)
	if !ok || updArg != 105290 {
		t.Fatalf("UPDATE ROWID arg = %T(%#v), want int64(105290)", execArgs[1][1].Value, execArgs[1][1].Value)
	}
}

func TestDamengPrimaryKeyColumnNamedRowIDStaysQuoted(t *testing.T) {
	state := &damengTransactionRecordingState{}
	dbConn := sql.OpenDB(&damengTransactionConnector{state: state})
	t.Cleanup(func() { _ = dbConn.Close() })

	damengDB := &DamengDB{conn: dbConn}
	err := damengDB.applyDamengChangesTransaction(
		context.Background(),
		`"PMSP"."CUSTOM_T"`,
		connection.ChangeSet{
			LocatorStrategy: "primary-key",
			Deletes: []map[string]interface{}{{
				"ROWID": "user-pk-1",
			}},
		},
		false,
		map[string]string{"rowid": "VARCHAR2(32)"},
	)
	if err != nil {
		t.Fatalf("applyDamengChangesTransaction returned error: %v", err)
	}
	_, _, _, queries := state.snapshot()
	want := `DELETE FROM "PMSP"."CUSTOM_T" WHERE "ROWID" = :1`
	if len(queries) != 1 || queries[0] != want {
		t.Fatalf("delete query = %#v, want [%q]", queries, want)
	}
}

func TestNormalizeDamengRowIDValue(t *testing.T) {
	tests := []struct {
		name  string
		value interface{}
		want  interface{}
	}{
		{name: "json float64 integer becomes int64", value: float64(105291), want: int64(105291)},
		{name: "negative float64 integer becomes int64", value: float64(-7), want: int64(-7)},
		{name: "json number large integer becomes int64", value: json.Number("9007199254740993"), want: int64(9007199254740993)},
		{name: "decimal string rowid becomes int64", value: " 105291 ", want: int64(105291)},
		{name: "oracle compat base64 rowid stays string", value: "AAAR8xAAEAAAACXAAB", want: "AAAR8xAAEAAAACXAAB"},
		{name: "int32 becomes int64", value: int32(42), want: int64(42)},
		{name: "fractional float64 stays unchanged", value: float64(12.5), want: float64(12.5)},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := normalizeDamengRowIDValue(test.value)
			if got != test.want {
				t.Fatalf("normalizeDamengRowIDValue(%T(%#v)) = %T(%#v), want %T(%#v)", test.value, test.value, got, got, test.want, test.want)
			}
		})
	}
}

func TestNormalizeDamengWriteValueConvertsIntegralFloatForIntegerColumns(t *testing.T) {
	types := map[string]string{
		"id":     "BIGINT",
		"cnt":    "INT",
		"small":  "SMALLINT",
		"amount": "DECIMAL(10,2)",
		"ratio":  "DOUBLE",
		"code":   "VARCHAR2(32)",
	}

	for _, col := range []string{"ID", "CNT", "SMALL"} {
		got := normalizeDamengWriteValue(col, float64(2594171), types)
		if v, ok := got.(int64); !ok || v != 2594171 {
			t.Fatalf("normalizeDamengWriteValue(%q, float64(2594171)) = %T(%#v), want int64(2594171)", col, got, got)
		}
	}
	if got := normalizeDamengWriteValue("AMOUNT", float64(12.5), types); got != float64(12.5) {
		t.Fatalf("DECIMAL float = %T(%#v), want float64(12.5)", got, got)
	}
	if got := normalizeDamengWriteValue("RATIO", float64(3), types); got != float64(3) {
		t.Fatalf("DOUBLE float = %T(%#v), want float64(3)", got, got)
	}
	if got := normalizeDamengWriteValue("CODE", float64(105291), types); got != float64(105291) {
		t.Fatalf("VARCHAR2 value = %T(%#v), want float64(105291)", got, got)
	}
}
