package app

import (
	"reflect"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestUniqueKeyConsumersDisqualifyPartialAndExpressionUniqueIndexes(t *testing.T) {
	t.Parallel()

	indexes := []connection.IndexDefinition{
		{
			Name:       "customers_pkey",
			ColumnName: "id",
			NonUnique:  0,
			SeqInIndex: 1,
			IndexType:  "BTREE",
		},
		{
			Name:            "customers_code_active_uq",
			ColumnName:      "code",
			NonUnique:       0,
			SeqInIndex:      1,
			IndexType:       "BTREE",
			FilterPredicate: "(status = 'active'::text)",
		},
		{
			Name:         "customers_tenant_email_uq",
			ColumnName:   "lower(email)",
			NonUnique:    0,
			SeqInIndex:   1,
			IndexType:    "BTREE",
			IsExpression: true,
		},
		{
			Name:         "customers_tenant_email_uq",
			ColumnName:   "tenant_id",
			NonUnique:    0,
			SeqInIndex:   2,
			IndexType:    "BTREE",
			IsExpression: false,
		},
		{
			Name:       "customers_external_ref_uq",
			ColumnName: "external_ref",
			NonUnique:  0,
			SeqInIndex: 1,
			IndexType:  "BTREE",
		},
	}

	keys := mockDataKeysFromMetadata(indexes, nil)
	if !reflect.DeepEqual(keys.PrimaryKey, []string{"id"}) {
		t.Fatalf("PrimaryKey = %v, want [id]", keys.PrimaryKey)
	}
	if !reflect.DeepEqual(keys.Unique, [][]string{{"external_ref"}}) {
		t.Fatalf("Unique = %v, want [[external_ref]]", keys.Unique)
	}

	if dataSyncJobHasUniqueIndexForColumns(indexes, []string{"code"}) {
		t.Fatal("partial unique index on code must not satisfy full-table upsert preflight")
	}
	if dataSyncJobHasUniqueIndexForColumns(indexes, []string{"tenant_id"}) {
		t.Fatal("composite expression unique index must not leave tenant_id as a standalone unique index")
	}
	if !dataSyncJobHasUniqueIndexForColumns(indexes, []string{"external_ref"}) {
		t.Fatal("expected full-table plain unique index external_ref to satisfy preflight")
	}

	erGroups := extractErUniqueKeyGroups(indexes)
	wantErGroups := [][]string{{"external_ref"}, {"id"}}
	if !reflect.DeepEqual(erGroups, wantErGroups) {
		t.Fatalf("extractErUniqueKeyGroups = %v, want %v", erGroups, wantErGroups)
	}
}

func TestHasCreateTableOrViewHeadRecognizesUnloggedTempAndForeignTables(t *testing.T) {
	t.Parallel()

	for _, ddl := range []string{
		`CREATE UNLOGGED TABLE "sales"."audit_events" ("id" bigint);`,
		`CREATE TEMP TABLE "pg_temp_3"."scratch" ("id" integer);`,
		`CREATE GLOBAL TEMPORARY TABLE "public"."stage" ("id" integer);`,
		`CREATE FOREIGN TABLE "public"."mot_orders" ("id" bigint);`,
	} {
		if !hasCreateTableOrViewHead(ddl) {
			t.Fatalf("hasCreateTableOrViewHead(%q) = false, want true", ddl)
		}
		if shouldFallbackCreateStatement("postgres", ddl) {
			t.Fatalf("shouldFallbackCreateStatement(postgres, %q) = true, want false", ddl)
		}
	}
}

type failOnTableCommentDB struct {
	fakeCreateStatementDB
	commentCalls int
}

func (f *failOnTableCommentDB) GetTableComment(string, string) (string, error) {
	f.commentCalls++
	return "Customer master table", nil
}

func TestAppendCreateStatementTableCommentSkipsRoundTripWhenCommentPresent(t *testing.T) {
	t.Parallel()

	dbInst := &failOnTableCommentDB{}
	existingDDL := "CREATE TABLE \"public\".\"customers\" (\n  \"id\" integer\n);\nCOMMENT ON TABLE \"public\".\"customers\" IS 'Customer master table';"
	got := appendCreateStatementTableComment(dbInst, "postgres", "", "customers", "", "customers", existingDDL)
	if got != existingDDL {
		t.Fatalf("DDL unexpectedly modified:\n%s", got)
	}
	if dbInst.commentCalls != 0 {
		t.Fatalf("GetTableComment calls = %d, want 0 when COMMENT ON TABLE already exists", dbInst.commentCalls)
	}
}
