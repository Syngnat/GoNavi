package sync

import (
	"context"
	"reflect"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func compositePagingColumns() []connection.ColumnDefinition {
	return []connection.ColumnDefinition{
		{Name: "tenant_id", Type: "bigint", Nullable: "NO", Key: "PRI"},
		{Name: "order_id", Type: "bigint", Nullable: "NO", Key: "PRI"},
		{Name: "name", Type: "varchar(64)", Nullable: "YES"},
	}
}

func TestCompositePKPaginationQueryBuilders(t *testing.T) {
	cols := compositePagingColumns()
	first := buildPagedSourceTableQueryForOrderCols("mysql", "app.orders", cols, []string{"tenant_id", "order_id"}, 2, 0)
	wantFirst := "SELECT `tenant_id`, `order_id`, `name` FROM `app`.`orders` ORDER BY `tenant_id` ASC, `order_id` ASC LIMIT 2 OFFSET 0"
	if first != wantFirst {
		t.Fatalf("first page query = %q, want %q", first, wantFirst)
	}
	keyset := buildKeysetPagedTableQueryForCols("mysql", "app.orders", cols, []string{"tenant_id", "order_id"}, []interface{}{int64(1), int64(2)}, true, 2)
	wantKeyset := "SELECT `tenant_id`, `order_id`, `name` FROM `app`.`orders` WHERE (`tenant_id` > 1) OR (`tenant_id` = 1 AND `order_id` > 2) ORDER BY `tenant_id` ASC, `order_id` ASC LIMIT 2"
	if keyset != wantKeyset {
		t.Fatalf("keyset query = %q, want %q", keyset, wantKeyset)
	}
	if got := buildKeysetPagedTableQueryForCols("mysql", "app.orders", cols, []string{"tenant_id", "order_id"}, []interface{}{int64(1)}, true, 2); got != "" {
		t.Fatalf("mismatched composite keyset must fall back, got %q", got)
	}
	if got := buildKeysetPagedTableQueryForCols("mysql", "app.orders", cols, []string{"tenant_id", "order_id"}, []interface{}{nil, int64(2)}, true, 2); got != "" {
		t.Fatalf("invalid composite keyset literal must fall back, got %q", got)
	}
	sqlServer := buildKeysetPagedTableQueryForCols("sqlserver", "dbo.orders", cols, []string{"tenant_id", "order_id"}, []interface{}{int64(1), int64(2)}, true, 2)
	if !strings.HasPrefix(sqlServer, "SELECT TOP (2) ") ||
		!strings.Contains(sqlServer, "WHERE ([tenant_id] > 1) OR ([tenant_id] = 1 AND [order_id] > 2)") ||
		!strings.HasSuffix(sqlServer, "ORDER BY [tenant_id] ASC, [order_id] ASC") {
		t.Fatalf("unexpected SQL Server keyset query: %s", sqlServer)
	}
}

func TestDirectImportCompositePKUsesKeysetPaging(t *testing.T) {
	cols := compositePagingColumns()
	const (
		firstQuery  = "SELECT `tenant_id`, `order_id`, `name` FROM `app`.`orders` ORDER BY `tenant_id` ASC, `order_id` ASC LIMIT 2 OFFSET 0"
		secondQuery = "SELECT `tenant_id`, `order_id`, `name` FROM `app`.`orders` WHERE (`tenant_id` > 1) OR (`tenant_id` = 1 AND `order_id` > 2) ORDER BY `tenant_id` ASC, `order_id` ASC LIMIT 2"
		thirdQuery  = "SELECT `tenant_id`, `order_id`, `name` FROM `app`.`orders` WHERE (`tenant_id` > 2) OR (`tenant_id` = 2 AND `order_id` > 1) ORDER BY `tenant_id` ASC, `order_id` ASC LIMIT 2"
	)
	source := &pagingPipelineSourceDB{queryContext: func(_ context.Context, query string) ([]map[string]interface{}, []string, error) {
		switch query {
		case firstQuery:
			return []map[string]interface{}{
				{"tenant_id": 1, "order_id": 1, "name": "a"},
				{"tenant_id": 1, "order_id": 2, "name": "b"},
			}, nil, nil
		case secondQuery:
			return []map[string]interface{}{
				{"tenant_id": 1, "order_id": 3, "name": "c"},
				{"tenant_id": 2, "order_id": 1, "name": "d"},
			}, nil, nil
		case thirdQuery:
			return nil, nil, nil
		default:
			t.Errorf("unexpected source query: %s", query)
			return nil, nil, nil
		}
	}}
	var applied [][2]interface{}
	target := &pagingPipelineTargetDB{apply: func(_ context.Context, _ string, changes connection.ChangeSet) error {
		for _, row := range changes.Inserts {
			applied = append(applied, [2]interface{}{row["tenant_id"], row["order_id"]})
		}
		return nil
	}}
	config := SyncConfig{
		JobID:        "composite-direct-import",
		Mode:         "insert_only",
		BatchSize:    2,
		SourceConfig: connection.ConnectionConfig{Type: "mysql", Host: "source", Database: "app"},
		TargetConfig: connection.ConnectionConfig{Type: "mysql", Host: "target", Database: "app"},
	}
	plan := SchemaMigrationPlan{SourceQueryTable: "app.orders", TargetQueryTable: "app.orders"}
	handled, inserted, err := (&SyncEngine{}).tryApplyDirectImportInPages(
		config, &SyncResult{}, 0, 1, "orders", source, target, plan,
		cols, cols, TableOptions{Insert: true}, "mysql", "mysql", "orders",
	)
	if !handled || err != nil || inserted != 4 {
		t.Fatalf("composite direct import = handled=%v inserted=%d err=%v, want true/4/nil", handled, inserted, err)
	}
	want := [][2]interface{}{{1, 1}, {1, 2}, {1, 3}, {2, 1}}
	if !reflect.DeepEqual(applied, want) {
		t.Fatalf("applied composite rows = %v, want %v", applied, want)
	}
}

func TestNullableCompositePKFallsBackFromPaging(t *testing.T) {
	cols := compositePagingColumns()
	cols[1].Nullable = "YES"
	if _, ok := directImportPaginationPKColumns("mysql", cols); ok {
		t.Fatal("nullable composite PK must not use keyset paging")
	}
}

func TestCompositePKPaginationPreservesCaseDistinctColumns(t *testing.T) {
	cols := []connection.ColumnDefinition{
		{Name: "a", Type: "int", Nullable: "NO", Key: "PRI"},
		{Name: "A", Type: "int", Nullable: "NO", Key: "PRI"},
		{Name: "value", Type: "text", Nullable: "YES"},
	}
	pkCols, ok := directImportPaginationPKColumns("postgres", cols)
	if !ok || !reflect.DeepEqual(pkCols, []string{"a", "A"}) {
		t.Fatalf("composite PK columns = %v, ok=%v, want [a A]", pkCols, ok)
	}
	first := buildPagedSourceTableQueryForOrderCols("postgres", "public.t", cols, pkCols, 10, 0)
	wantFirst := `SELECT "a", "A", "value" FROM "public"."t" ORDER BY "a" ASC, "A" ASC LIMIT 10 OFFSET 0`
	if first != wantFirst {
		t.Fatalf("first page query = %q, want %q", first, wantFirst)
	}
	keyset := buildKeysetPagedTableQueryForCols("postgres", "public.t", cols, pkCols, []interface{}{int64(1), int64(2)}, true, 10)
	wantKeyset := `SELECT "a", "A", "value" FROM "public"."t" WHERE ("a" > 1) OR ("a" = 1 AND "A" > 2) ORDER BY "a" ASC, "A" ASC LIMIT 10`
	if keyset != wantKeyset {
		t.Fatalf("keyset query = %q, want %q", keyset, wantKeyset)
	}
}
