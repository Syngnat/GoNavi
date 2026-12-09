package db

import (
	"strings"
	"testing"
)

func TestQueryMySQLFamilyDatabaseForeignKeysGroupsByTable(t *testing.T) {
	rows := []map[string]interface{}{
		{
			"TABLE_NAME":              "orders",
			"CONSTRAINT_NAME":         "fk_orders_user",
			"COLUMN_NAME":             "user_id",
			"REFERENCED_TABLE_SCHEMA": "shop",
			"REFERENCED_TABLE_NAME":   "users",
			"REFERENCED_COLUMN_NAME":  "id",
		},
		{
			"TABLE_NAME":              "order_items",
			"CONSTRAINT_NAME":         "fk_items_order",
			"COLUMN_NAME":             "order_id",
			"REFERENCED_TABLE_SCHEMA": "billing",
			"REFERENCED_TABLE_NAME":   "orders",
			"REFERENCED_COLUMN_NAME":  "id",
		},
	}

	var capturedQuery string
	got, err := queryMySQLFamilyDatabaseForeignKeys(func(query string) ([]map[string]interface{}, []string, error) {
		capturedQuery = query
		return rows, nil, nil
	}, "shop")
	if err != nil {
		t.Fatalf("queryMySQLFamilyDatabaseForeignKeys returned error: %v", err)
	}
	if capturedQuery == "" {
		t.Fatal("expected SQL query to be executed")
	}
	if len(got["orders"]) != 1 || got["orders"][0].RefTableName != "users" || got["orders"][0].ColumnName != "user_id" {
		t.Fatalf("unexpected orders foreign keys: %#v", got["orders"])
	}
	if len(got["order_items"]) != 1 || got["order_items"][0].RefTableName != "billing.orders" {
		t.Fatalf("expected cross-schema reference to keep schema prefix, got %#v", got["order_items"])
	}
}

func TestQueryPGLikeColumnsBatchGroupsAndMarksPrimaryKeys(t *testing.T) {
	rows := []map[string]interface{}{
		{
			"table_schema":   "public",
			"table_name":     "users",
			"column_name":    "id",
			"column_type":    "bigint",
			"is_nullable":    "NO",
			"column_default": nil,
			"column_key":     "PRI",
			"column_comment": "primary id",
		},
		{
			"table_schema":   "public",
			"table_name":     "users",
			"column_name":    "email",
			"column_type":    "character varying(255)",
			"is_nullable":    "NO",
			"column_default": "''::character varying",
			"column_key":     "",
			"column_comment": "",
		},
		{
			"table_schema":   "audit",
			"table_name":     "logs",
			"column_name":    "id",
			"column_type":    "integer",
			"is_nullable":    "NO",
			"column_default": nil,
			"column_key":     "PRI",
			"column_comment": "",
		},
	}

	got, err := queryPGLikeColumnsBatch(func(query string) ([]map[string]interface{}, []string, error) {
		return rows, nil, nil
	}, "app", []string{"public.users", "audit.logs"})
	if err != nil {
		t.Fatalf("queryPGLikeColumnsBatch returned error: %v", err)
	}
	if len(got["public.users"]) != 2 {
		t.Fatalf("expected 2 columns for public.users, got %#v", got["public.users"])
	}
	if got["public.users"][0].Key != "PRI" || got["public.users"][0].Comment != "primary id" {
		t.Fatalf("unexpected pk column: %#v", got["public.users"][0])
	}
	if !got["public.users"][1].HasDefault {
		t.Fatalf("expected email column to mark HasDefault=true")
	}
	if len(got["audit.logs"]) != 1 {
		t.Fatalf("expected 1 column for audit.logs, got %#v", got["audit.logs"])
	}
}

func TestParsePGLikeDatabaseForeignKeys(t *testing.T) {
	rows := []map[string]interface{}{
		{
			"table_schema":         "public",
			"table_name":           "orders",
			"constraint_name":      "orders_user_id_fkey",
			"column_name":          "user_id",
			"foreign_table_schema": "public",
			"foreign_table_name":   "users",
			"foreign_column_name":  "id",
		},
	}
	got := parsePGLikeDatabaseForeignKeys(rows)
	if len(got["public.orders"]) != 1 {
		t.Fatalf("expected 1 fk for public.orders, got %#v", got)
	}
	if got["public.orders"][0].RefTableName != "public.users" || got["public.orders"][0].ColumnName != "user_id" {
		t.Fatalf("unexpected pg fk: %#v", got["public.orders"][0])
	}
}

func TestParseOracleDatabaseForeignKeys(t *testing.T) {
	rows := []map[string]interface{}{
		{
			"TABLE_NAME":      "ORDERS",
			"CONSTRAINT_NAME": "FK_ORDERS_USERS",
			"COLUMN_NAME":     "USER_ID",
			"R_TABLE_NAME":    "USERS",
			"R_COLUMN_NAME":   "ID",
		},
	}
	got := parseOracleDatabaseForeignKeys(rows)
	if len(got["ORDERS"]) != 1 {
		t.Fatalf("expected 1 fk for ORDERS, got %#v", got)
	}
	if got["ORDERS"][0].RefTableName != "USERS" || got["ORDERS"][0].RefColumnName != "ID" {
		t.Fatalf("unexpected oracle fk: %#v", got["ORDERS"][0])
	}
}

func TestBuildPGLikeColumnsBatchQueryRestrictsDescriptionClassOID(t *testing.T) {
	query := buildPGLikeColumnsBatchQuery()
	if !strings.Contains(query, "dsc.classoid = 'pg_catalog.pg_class'::regclass") {
		t.Fatalf("expected pg_description join to filter classoid to pg_class, got:\n%s", query)
	}
}
