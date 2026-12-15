package db

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"testing"
)

type fakeSQLResult int64

func (r fakeSQLResult) LastInsertId() (int64, error) { return 0, nil }
func (r fakeSQLResult) RowsAffected() (int64, error) { return int64(r), nil }

type recordingOracleExecer struct {
	queries         []string
	argsList        [][]any
	failInsertAll   bool
	insertAllFailed bool
}

func (r *recordingOracleExecer) ExecContext(_ context.Context, query string, args ...any) (sql.Result, error) {
	r.queries = append(r.queries, query)
	cloned := make([]any, len(args))
	copy(cloned, args)
	r.argsList = append(r.argsList, cloned)
	if r.failInsertAll && strings.HasPrefix(query, "INSERT ALL ") {
		r.insertAllFailed = true
		return nil, errors.New("ORA-02287: sequence number not allowed here")
	}
	return fakeSQLResult(1), nil
}

func TestExecOracleInsertBatchesUsesInsertAllForMultiRow(t *testing.T) {
	execer := &recordingOracleExecer{}
	rows := []map[string]interface{}{
		{"ID": 1, "NAME": "alice"},
		{"ID": 2, "NAME": "bob"},
		{"ID": 3, "NAME": "charlie"},
	}
	quoteIdent := func(name string) string { return `"` + name + `"` }

	err := execOracleInsertBatches(context.Background(), execer, nil, `"HR"."USERS"`, rows, quoteIdent, map[string]string{})
	if err != nil {
		t.Fatalf("execOracleInsertBatches returned error: %v", err)
	}
	if len(execer.queries) != 1 {
		t.Fatalf("expected 1 INSERT ALL batch query, got %d: %v", len(execer.queries), execer.queries)
	}
	query := execer.queries[0]
	if !strings.HasPrefix(query, `INSERT ALL INTO "HR"."USERS" ("ID", "NAME") VALUES (:1, :2)`) {
		t.Fatalf("unexpected INSERT ALL query prefix: %s", query)
	}
	if !strings.HasSuffix(query, `SELECT 1 FROM DUAL`) {
		t.Fatalf("expected INSERT ALL query to end with SELECT 1 FROM DUAL: %s", query)
	}
	if len(execer.argsList[0]) != 6 {
		t.Fatalf("expected 6 args across 3 rows, got %d", len(execer.argsList[0]))
	}
}

func TestExecOracleInsertBatchesFallsBackToSingleRowOnInsertAllError(t *testing.T) {
	execer := &recordingOracleExecer{failInsertAll: true}
	rows := []map[string]interface{}{
		{"ID": 1, "NAME": "alice"},
		{"ID": 2, "NAME": "bob"},
	}
	quoteIdent := func(name string) string { return `"` + name + `"` }

	err := execOracleInsertBatches(context.Background(), execer, nil, `"HR"."USERS"`, rows, quoteIdent, map[string]string{})
	if err != nil {
		t.Fatalf("expected fallback to succeed, got error: %v", err)
	}
	if !execer.insertAllFailed {
		t.Fatalf("expected INSERT ALL to be attempted first")
	}
	if len(execer.queries) != 3 {
		t.Fatalf("expected 1 failed INSERT ALL + 2 single-row INSERTs, got %d: %v", len(execer.queries), execer.queries)
	}
	for i := 1; i <= 2; i++ {
		if !strings.HasPrefix(execer.queries[i], `INSERT INTO "HR"."USERS" ("ID", "NAME") VALUES (:1, :2)`) {
			t.Fatalf("unexpected fallback query[%d]: %s", i, execer.queries[i])
		}
	}
}

func TestColumnTypeMapCacheAndOracleMetadataColumnTypes(t *testing.T) {
	var cache columnTypeMapCache
	cache.set("  Orders ", map[string]string{"id": "bigint", "created_at": "datetime"})
	got, ok := cache.get("orders")
	if !ok || got["created_at"] != "datetime" {
		t.Fatalf("expected cached column types for orders, got ok=%v map=%v", ok, got)
	}
	cache.clear()
	if _, ok := cache.get("orders"); ok {
		t.Fatalf("expected cache to be empty after clear")
	}

	oracle := &OracleDB{}
	key := oracleNameCacheKey("hr", "users")
	oracle.metadataCacheFor().storeColumnTypes(key, map[string]string{"id": "NUMBER"})
	if cols, ok := oracle.metadataCacheFor().lookupColumnTypes(key); !ok || cols["id"] != "NUMBER" {
		t.Fatalf("expected cached oracle column types, got ok=%v cols=%v", ok, cols)
	}
	oracle.InvalidateSchemaCache()
	if _, ok := oracle.metadataCacheFor().lookupColumnTypes(key); ok {
		t.Fatalf("expected oracle metadata cache to clear on InvalidateSchemaCache")
	}
}

func TestBatchInsertArgLimitsRaisedForSQLiteAndDuckDB(t *testing.T) {
	if sqliteBatchInsertArgs < 10000 {
		t.Fatalf("expected sqliteBatchInsertArgs >= 10000, got %d", sqliteBatchInsertArgs)
	}
	if duckDBBatchInsertArgs < 30000 {
		t.Fatalf("expected duckDBBatchInsertArgs >= 30000, got %d", duckDBBatchInsertArgs)
	}
}
