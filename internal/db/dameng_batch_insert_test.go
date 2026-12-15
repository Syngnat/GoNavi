package db

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"sync"
	"testing"
)

type stubSQLResult int64

func (r stubSQLResult) LastInsertId() (int64, error) { return 0, nil }
func (r stubSQLResult) RowsAffected() (int64, error) { return int64(r), nil }

func TestExecDamengInsertBatchesGroupsMultiRowStatements(t *testing.T) {
	rows := make([]map[string]interface{}, 250)
	for i := range rows {
		rows[i] = map[string]interface{}{
			"ID":   i + 1,
			"NAME": "row",
		}
	}
	var executedQueries []string
	var argCounts []int
	err := execDamengInsertBatches(
		context.Background(),
		func(_ context.Context, query string, args ...interface{}) (sql.Result, error) {
			executedQueries = append(executedQueries, query)
			argCounts = append(argCounts, len(args))
			return stubSQLResult(int64(len(args) / 2)), nil
		},
		`"YTH"."ORDERS"`,
		rows,
		nil,
	)
	if err != nil {
		t.Fatalf("execDamengInsertBatches failed: %v", err)
	}
	if len(executedQueries) != 2 {
		t.Fatalf("expected 2 multi-row batches for 250 rows (200 + 50), got %d", len(executedQueries))
	}
	if argCounts[0] != 400 || argCounts[1] != 100 {
		t.Fatalf("unexpected arg counts = %v, want [400 100]", argCounts)
	}
	if !strings.HasPrefix(executedQueries[0], `INSERT INTO "YTH"."ORDERS" ("ID", "NAME") VALUES (:1, :2), (:3, :4)`) {
		t.Fatalf("unexpected batch SQL prefix: %s", executedQueries[0][:min(len(executedQueries[0]), 120)])
	}
}

func TestExecDamengInsertBatchesPreservesIdentityInsertErrorForRetry(t *testing.T) {
	err := execDamengInsertBatches(
		context.Background(),
		func(_ context.Context, _ string, _ ...interface{}) (sql.Result, error) {
			return nil, errors.New("Error -2723: 仅当使用了列列表，并且 SET IDENTITY_INSERT 为 ON 时，才能对自增列赋值")
		},
		`"YTH"."ORDERS"`,
		[]map[string]interface{}{{"ID": 1}},
		nil,
	)
	if err == nil || !strings.Contains(strings.ToLower(err.Error()), "identity_insert") {
		t.Fatalf("expected identity_insert error to remain detectable, got %v", err)
	}
}

func TestDamengColumnMetaCacheConcurrentSafeAndInvalidates(t *testing.T) {
	var cache damengColumnMetaCache
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			cache.set("YTH", "ORDERS", map[string]struct{}{"id": {}}, map[string]string{"id": "INT"})
			_, _, _ = cache.get("yth", "orders")
		}()
	}
	wg.Wait()

	ids, types, ok := cache.get("YTH", "ORDERS")
	if !ok || len(ids) != 1 || types["id"] != "INT" {
		t.Fatalf("cache hit failed: ok=%v ids=%v types=%v", ok, ids, types)
	}
	cache.clear()
	if _, _, ok := cache.get("YTH", "ORDERS"); ok {
		t.Fatal("expected cache miss after clear")
	}
}
