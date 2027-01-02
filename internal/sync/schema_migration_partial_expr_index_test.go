package sync

import (
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestPGLikeToPGLikeMigrationPreservesExpressionSortOrderAndPartialIndexes(t *testing.T) {
	t.Parallel()

	source := &fakeMigrationDB{
		columns: map[string][]connection.ColumnDefinition{
			"public.customers": {
				{Name: "id", Type: "integer", Nullable: "NO", Key: "PRI", Extra: "auto_increment"},
				{Name: "email", Type: "text", Nullable: "YES"},
				{Name: "city", Type: "text", Nullable: "YES"},
				{Name: "country", Type: "character(2)", Nullable: "YES"},
				{Name: "status", Type: "text", Nullable: "NO"},
			},
		},
		indexes: map[string][]connection.IndexDefinition{
			"public.customers": {
				{Name: "customers_pkey", ColumnName: "id", NonUnique: 0, SeqInIndex: 1, IndexType: "BTREE"},
				{
					Name:            "customers_email_active_uq",
					ColumnName:      "lower(email)",
					NonUnique:       0,
					SeqInIndex:      1,
					IndexType:       "BTREE",
					IsExpression:    true,
					FilterPredicate: "(status = 'active'::text)",
				},
				{
					Name:       "customers_city_country_idx",
					ColumnName: "country",
					NonUnique:  1,
					SeqInIndex: 1,
					IndexType:  "BTREE",
				},
				{
					Name:       "customers_city_country_idx",
					ColumnName: "city",
					NonUnique:  1,
					SeqInIndex: 2,
					IndexType:  "BTREE",
					SortOrder:  "DESC NULLS LAST",
				},
			},
		},
	}

	_, postSQL, _, unsupported, created, skipped, err := buildPGLikeToPGLikeCreateTablePlan(
		"postgres",
		SyncConfig{CreateIndexes: true},
		"public.customers",
		source.columns["public.customers"],
		source,
		"public",
		"customers",
	)
	if err != nil {
		t.Fatalf("buildPGLikeToPGLikeCreateTablePlan error: %v", err)
	}
	if created != 2 || skipped != 0 || len(unsupported) != 0 {
		t.Fatalf("created=%d skipped=%d unsupported=%v postSQL=%v", created, skipped, unsupported, postSQL)
	}
	joined := strings.Join(postSQL, "\n")
	for _, want := range []string{
		`CREATE UNIQUE INDEX "customers_email_active_uq" ON "public"."customers" ((lower(email))) WHERE (status = 'active'::text)`,
		`CREATE INDEX "customers_city_country_idx" ON "public"."customers" ("country", "city" DESC NULLS LAST)`,
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("PG-to-PG postSQL missing %q:\n%s", want, joined)
		}
	}
}

func TestCrossDialectMigrationSkipsPartialAndExpressionIndexesSafely(t *testing.T) {
	t.Parallel()

	indexes := []connection.IndexDefinition{
		{
			Name:            "customers_email_active_uq",
			ColumnName:      "lower(email)",
			NonUnique:       0,
			SeqInIndex:      1,
			IndexType:       "BTREE",
			IsExpression:    true,
			FilterPredicate: "(status = 'active'::text)",
		},
		{
			Name:            "orders_code_active_uq",
			ColumnName:      "code",
			NonUnique:       0,
			SeqInIndex:      1,
			IndexType:       "BTREE",
			FilterPredicate: "(status = 'active'::text)",
		},
		{
			Name:       "orders_ordered_at_idx",
			ColumnName: "ordered_at",
			NonUnique:  1,
			SeqInIndex: 1,
			IndexType:  "BTREE",
			SortOrder:  "DESC",
		},
	}

	postSQL, unsupported, unmigrated, created, skipped := buildMySQLSourceIndexPlan("mysql", "orders", indexes)
	if created != 1 || skipped != 2 || len(postSQL) != 1 {
		t.Fatalf("created=%d skipped=%d postSQL=%v unsupported=%v", created, skipped, postSQL, unsupported)
	}
	if postSQL[0] != "CREATE INDEX `orders_ordered_at_idx` ON `orders` (`ordered_at`)" {
		t.Fatalf("unexpected MySQL postSQL[0]: %s", postSQL[0])
	}
	if len(unmigrated) != 2 ||
		unmigrated[0].ReasonCode != "expression_index_requires_review" ||
		unmigrated[1].ReasonCode != "partial_index_requires_review" {
		t.Fatalf("unexpected unmigrated indexes: %+v", unmigrated)
	}

	mongoSource := &fakeMigrationDB{
		indexes: map[string][]connection.IndexDefinition{
			"public.orders": indexes,
		},
	}
	mongoCmds, _, _, mongoUnmigrated, mongoCreated, mongoSkipped, err := buildMongoIndexCommands(mongoSource, "public", "orders", "orders")
	if err != nil {
		t.Fatalf("buildMongoIndexCommands error: %v", err)
	}
	if mongoCreated != 1 || mongoSkipped != 2 || len(mongoCmds) != 1 || len(mongoUnmigrated) != 2 {
		t.Fatalf("mongoCreated=%d mongoSkipped=%d cmds=%v unmigrated=%+v", mongoCreated, mongoSkipped, mongoCmds, mongoUnmigrated)
	}
	if mongoUnmigrated[0].ReasonCode != "expression_index_requires_review" ||
		mongoUnmigrated[1].ReasonCode != "partial_index_requires_review" {
		t.Fatalf("unexpected MongoDB unmigrated reasons: %+v", mongoUnmigrated)
	}
}

func TestDiffIndexStructuresDetectsSortOrderAndFilterPredicateChanges(t *testing.T) {
	t.Parallel()

	src := []connection.IndexDefinition{{
		Name:            "orders_ordered_at_idx",
		ColumnName:      "ordered_at",
		NonUnique:       1,
		SeqInIndex:      1,
		IndexType:       "BTREE",
		SortOrder:       "DESC",
		FilterPredicate: "(status = 'active'::text)",
	}}
	tgt := []connection.IndexDefinition{{
		Name:       "orders_ordered_at_idx",
		ColumnName: "ordered_at",
		NonUnique:  1,
		SeqInIndex: 1,
		IndexType:  "BTREE",
	}}

	diffs := diffIndexStructures(src, tgt)
	if len(diffs) != 1 || diffs[0].Kind != IndexDiffChanged {
		t.Fatalf("expected changed diff for sortOrder/filterPredicate mismatch, got %+v", diffs)
	}
}
