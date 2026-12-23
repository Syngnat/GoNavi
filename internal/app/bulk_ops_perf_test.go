package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

type atomicFakeImportWriter struct {
	batchCalls  int
	singleCalls int
	badRowIDs   map[int]error
	committed   []int
}

func (w *atomicFakeImportWriter) SetColumns([]string) {}
func (w *atomicFakeImportWriter) BatchEnabled() bool  { return true }
func (w *atomicFakeImportWriter) AtomicBatchRollbackEnabled() bool {
	return true
}

func (w *atomicFakeImportWriter) ApplyBatch(rows []map[string]interface{}) error {
	w.batchCalls++
	for _, row := range rows {
		id, _ := row["id"].(int)
		if err, bad := w.badRowIDs[id]; bad {
			return err
		}
	}
	for _, row := range rows {
		id, _ := row["id"].(int)
		w.committed = append(w.committed, id)
	}
	return nil
}

func (w *atomicFakeImportWriter) ApplyOne(row map[string]interface{}) error {
	w.singleCalls++
	id, _ := row["id"].(int)
	if err, bad := w.badRowIDs[id]; bad {
		return err
	}
	w.committed = append(w.committed, id)
	return nil
}

func TestImportBatchConsumerAtomicContinueUsesSingleBatchWhenClean(t *testing.T) {
	writer := &atomicFakeImportWriter{}
	consumer := newImportBatchConsumer(writer, 100, 100, true, true, nil)
	for i := 1; i <= 100; i++ {
		if err := consumer.ConsumeRow(map[string]interface{}{"id": i}); err != nil {
			t.Fatalf("ConsumeRow(%d) failed: %v", i, err)
		}
	}
	if err := consumer.Flush(); err != nil {
		t.Fatalf("Flush failed: %v", err)
	}
	res := consumer.Result()
	if res.Success != 100 || res.Failed != 0 {
		t.Fatalf("unexpected result: %+v", res)
	}
	if writer.batchCalls != 1 || writer.singleCalls != 0 {
		t.Fatalf("expected 1 batch call and 0 single calls, got batch=%d single=%d", writer.batchCalls, writer.singleCalls)
	}
}

func TestImportBatchConsumerAtomicContinueBisectsOnlyFailingRow(t *testing.T) {
	writer := &atomicFakeImportWriter{
		badRowIDs: map[int]error{
			37: errors.New("duplicate key 37"),
		},
	}
	var recordedErrors []ImportRowError
	consumer := newImportBatchConsumer(writer, 64, 64, true, true, nil)
	consumer.SetRowErrorHandler(func(rowErr ImportRowError) error {
		recordedErrors = append(recordedErrors, rowErr)
		return nil
	})
	for i := 1; i <= 64; i++ {
		if err := consumer.ConsumeRow(map[string]interface{}{"id": i}); err != nil {
			t.Fatalf("ConsumeRow(%d) failed: %v", i, err)
		}
	}
	if err := consumer.Flush(); err != nil {
		t.Fatalf("Flush failed: %v", err)
	}
	res := consumer.Result()
	if res.Success != 63 || res.Failed != 1 {
		t.Fatalf("expected 63 succeeded and 1 failed, got %+v", res)
	}
	if len(writer.committed) != 63 {
		t.Fatalf("expected 63 committed rows, got %d", len(writer.committed))
	}
	if writer.singleCalls > 2 {
		t.Fatalf("expected bisect to isolate failing leaf with <= 2 single-row calls, got %d", writer.singleCalls)
	}
	if len(recordedErrors) != 1 || recordedErrors[0].SourceRow != 37 {
		t.Fatalf("expected recorded row error on source row 37, got %+v", recordedErrors)
	}
}

type fakeDropTablesDB struct {
	db.Database
	execLog      []string
	failContains string
}

func (f *fakeDropTablesDB) Connect(connection.ConnectionConfig) error { return nil }
func (f *fakeDropTablesDB) Close() error                              { return nil }
func (f *fakeDropTablesDB) Ping() error                               { return nil }
func (f *fakeDropTablesDB) Exec(query string) (int64, error) {
	f.execLog = append(f.execLog, query)
	if f.failContains != "" && strings.Contains(query, f.failContains) {
		return 0, errors.New("cannot drop referenced table")
	}
	return 0, nil
}

func setupFakeDropTablesApp(t *testing.T, fake db.Database) *App {
	t.Helper()
	installFakeOptionalDriverRuntime(t)
	origNewDB := newDatabaseFunc
	origDial := resolveDialConfigWithProxyFunc
	newDatabaseFunc = func(string) (db.Database, error) { return fake, nil }
	resolveDialConfigWithProxyFunc = func(config connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return config, nil
	}
	t.Cleanup(func() {
		newDatabaseFunc = origNewDB
		resolveDialConfigWithProxyFunc = origDial
	})
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.Shutdown)
	return application
}

func TestAppDropTablesUsesMultiTableDropAndFallsBackOnError(t *testing.T) {
	t.Run("mysql multi-table drop in single statement", func(t *testing.T) {
		fakeDB := &fakeDropTablesDB{}
		a := setupFakeDropTablesApp(t, fakeDB)
		cfg := connection.ConnectionConfig{Type: "mysql", Host: "127.0.0.1", Port: 3306, User: "root", Database: "shop"}
		res := a.DropTables(cfg, "shop", []string{"t1", "t2", "t3"})
		if !res.Success {
			t.Fatalf("DropTables failed: %s", res.Message)
		}
		if len(fakeDB.execLog) != 1 {
			t.Fatalf("expected 1 multi-table DROP TABLE SQL, got %d: %v", len(fakeDB.execLog), fakeDB.execLog)
		}
		if fakeDB.execLog[0] != "DROP TABLE `shop`.`t1`, `shop`.`t2`, `shop`.`t3`" {
			t.Fatalf("unexpected multi-table SQL: %s", fakeDB.execLog[0])
		}
	})

	t.Run("partial failure falls back to per-table drop", func(t *testing.T) {
		fakeDB := &fakeDropTablesDB{failContains: "`t2`"}
		a := setupFakeDropTablesApp(t, fakeDB)
		cfg := connection.ConnectionConfig{Type: "mysql", Host: "127.0.0.1", Port: 3306, User: "root", Database: "shop"}
		res := a.DropTables(cfg, "shop", []string{"t1", "t2", "t3"})
		if res.Success {
			t.Fatalf("expected partial failure result")
		}
		data, ok := res.Data.(map[string]interface{})
		if !ok {
			t.Fatalf("expected map data, got %T", res.Data)
		}
		dropped, _ := data["dropped"].([]string)
		failed, _ := data["failed"].([]map[string]string)
		if len(dropped) != 2 || dropped[0] != "t1" || dropped[1] != "t3" {
			t.Fatalf("expected t1 and t3 dropped, got %+v", dropped)
		}
		if len(failed) != 1 || failed[0]["table"] != "t2" {
			t.Fatalf("expected t2 failed, got %+v", failed)
		}
	})
}

func TestBufferedExportWritersAndXLSXIntegerFastPath(t *testing.T) {
	var jsonBuf bytes.Buffer
	jw, err := newJSONExportFileWriter(&jsonBuf)
	if err != nil {
		t.Fatalf("newJSONExportFileWriter failed: %v", err)
	}
	if err := jw.SetColumns([]string{"id", "ok"}); err != nil {
		t.Fatal(err)
	}
	if err := jw.ConsumeRowValues([]interface{}{int64(42), true}); err != nil {
		t.Fatal(err)
	}
	if err := jw.Close(); err != nil {
		t.Fatal(err)
	}
	var parsed []map[string]interface{}
	if err := json.Unmarshal(jsonBuf.Bytes(), &parsed); err != nil || len(parsed) != 1 {
		t.Fatalf("buffered json export invalid: %v raw=%s", err, jsonBuf.String())
	}

	var mdBuf bytes.Buffer
	mw := newMarkdownExportFileWriter(&mdBuf, nil)
	if err := mw.SetColumns([]string{"id", "name"}); err != nil {
		t.Fatal(err)
	}
	if err := mw.ConsumeRowValues([]interface{}{1, "alice"}); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(mdBuf.String(), "| 1 | alice |") {
		t.Fatalf("buffered markdown export missing row: %s", mdBuf.String())
	}

	cases := []struct {
		input string
		want  bool
	}{
		{"0", true},
		{"42", true},
		{"-12345678901", true},
		{"-123456789012", false},
		{"-123456789012345", false},
		{"1234567890123456", false},
		{"-0", false},
		{"0001", false},
		{"12.5", true},
		{"1.00", false},
	}
	for _, tc := range cases {
		got, ok := xlsxNumericCellLiteral(tc.input)
		if ok != tc.want {
			t.Fatalf("xlsxNumericCellLiteral(%q) ok=%v, want %v (got=%q)", tc.input, ok, tc.want, got)
		}
		if ok && got != tc.input {
			t.Fatalf("xlsxNumericCellLiteral(%q) = %q, want %q", tc.input, got, tc.input)
		}
	}
	_ = context.Background()
	_ = fmt.Sprint()
}
