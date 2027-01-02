package db

import (
	"errors"
	"strings"
	"testing"
)

func TestBuildPGLikeCreateTableStatementIncludesConstraintsIndexesAndComments(t *testing.T) {
	t.Parallel()

	stub := &metadataQueryStub{responses: []metadataQueryResponse{
		{rows: []map[string]interface{}{{
			"rel_oid":         "16420",
			"schema_name":     "sales",
			"table_name":      "orders",
			"rel_kind":        "p",
			"rel_persistence": "u",
			"table_comment":   "  Owner's archive\\path  ",
		}}},
		{rows: []map[string]interface{}{
			{
				"column_name":         "order_id",
				"data_type":           "bigint",
				"is_nullable":         "NO",
				"column_default":      nil,
				"identity_generation": "a",
				"generated_kind":      "",
				"comment":             "主键",
			},
			{
				"column_name":         "customer_id",
				"data_type":           "integer",
				"is_nullable":         "YES",
				"column_default":      nil,
				"identity_generation": "",
				"generated_kind":      "",
				"comment":             nil,
			},
			{
				"column_name":         "email",
				"data_type":           "text",
				"is_nullable":         "YES",
				"column_default":      nil,
				"identity_generation": "",
				"generated_kind":      "",
				"comment":             nil,
			},
			{
				"column_name":         "email_norm",
				"data_type":           "text",
				"is_nullable":         "YES",
				"column_default":      "lower(email)",
				"identity_generation": "",
				"generated_kind":      "s",
				"comment":             nil,
			},
			{
				"column_name":         "status",
				"data_type":           "text",
				"is_nullable":         "NO",
				"column_default":      "'active'::text",
				"identity_generation": "",
				"generated_kind":      "",
				"comment":             nil,
			},
			{
				"column_name":         "amount",
				"data_type":           "numeric(12,2)",
				"is_nullable":         "NO",
				"column_default":      nil,
				"identity_generation": "",
				"generated_kind":      "",
				"comment":             nil,
			},
		}},
		{rows: []map[string]interface{}{
			{
				"constraint_name": "orders_pkey",
				"constraint_type": "p",
				"definition":      "PRIMARY KEY (order_id, status)",
			},
			{
				"constraint_name": "orders_amount_check",
				"constraint_type": "c",
				"definition":      "CHECK ((amount > ('-1000000'::integer)::numeric))",
			},
			{
				"constraint_name": "orders_customer_id_fkey",
				"constraint_type": "f",
				"definition":      "FOREIGN KEY (customer_id) REFERENCES public.customers(id)",
			},
			{
				"constraint_name": "orders_legacy_check",
				"constraint_type": "c",
				"definition":      "CHECK (amount <> 0) NOT VALID",
			},
		}},
		{rows: []map[string]interface{}{{
			"part_key": "LIST (status)",
		}}},
		{rows: []map[string]interface{}{
			{
				"index_name": "orders_email_active_uq",
				"definition": "CREATE UNIQUE INDEX orders_email_active_uq ON orders USING btree (lower(email)) WHERE (status = 'active'::text)",
			},
			{
				"index_name": "orders_amount_desc_idx",
				"definition": "CREATE INDEX orders_amount_desc_idx ON sales.orders USING btree (amount DESC NULLS LAST)",
			},
		}},
	}}

	state := &pgMetadataQueryState{}
	ddl, err := buildPGLikeCreateTableStatement(stub, state, "", "sales.orders")
	if err != nil {
		t.Fatalf("buildPGLikeCreateTableStatement returned error: %v", err)
	}

	for _, want := range []string{
		`CREATE UNLOGGED TABLE "sales"."orders" (`,
		`"order_id" bigint NOT NULL GENERATED ALWAYS AS IDENTITY`,
		`"email_norm" text GENERATED ALWAYS AS (lower(email)) STORED`,
		`"status" text NOT NULL DEFAULT 'active'::text`,
		`CONSTRAINT "orders_pkey" PRIMARY KEY (order_id, status)`,
		`CONSTRAINT "orders_amount_check" CHECK ((amount > ('-1000000'::integer)::numeric))`,
		`CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES public.customers(id)`,
		`) PARTITION BY LIST (status);`,
		`CREATE UNIQUE INDEX orders_email_active_uq ON "sales".orders USING btree (lower(email)) WHERE (status = 'active'::text);`,
		`CREATE INDEX orders_amount_desc_idx ON sales.orders USING btree (amount DESC NULLS LAST);`,
		`ALTER TABLE "sales"."orders" ADD CONSTRAINT "orders_legacy_check" CHECK (amount <> 0) NOT VALID;`,
		`COMMENT ON TABLE "sales"."orders" IS '  Owner''s archive\path  ';`,
		`COMMENT ON COLUMN "sales"."orders"."order_id" IS '主键';`,
	} {
		if !strings.Contains(ddl, want) {
			t.Fatalf("generated DDL missing %q:\n%s", want, ddl)
		}
	}
	if strings.Contains(ddl, `  CONSTRAINT "orders_legacy_check"`) {
		t.Fatalf("NOT VALID constraint must be emitted as deferred ALTER TABLE, got:\n%s", ddl)
	}
}

func TestBuildPGLikeCreateTableStatementReturnsEmptyWhenTableMissingOrView(t *testing.T) {
	t.Parallel()

	stub := &metadataQueryStub{responses: []metadataQueryResponse{{rows: nil}}}
	ddl, err := buildPGLikeCreateTableStatement(stub, &pgMetadataQueryState{}, "public", "customers_view")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ddl != "" {
		t.Fatalf("expected empty DDL for view/missing relation so view helper can run, got %q", ddl)
	}
}

func TestBuildPGLikeCreateTableStatementDegradesColumnsForLegacyKernels(t *testing.T) {
	t.Parallel()

	stub := &metadataQueryStub{responses: []metadataQueryResponse{
		{err: errors.New(`column "relpersistence" does not exist`)},
		{rows: []map[string]interface{}{{
			"rel_oid":         "16500",
			"schema_name":     "public",
			"table_name":      "users",
			"rel_kind":        "r",
			"rel_persistence": "p",
		}}},
		{err: errors.New(`column "attgenerated" does not exist`)},
		{err: errors.New(`column "attidentity" does not exist`)},
		{rows: []map[string]interface{}{{
			"column_name":    "id",
			"data_type":      "integer",
			"is_nullable":    "NO",
			"column_default": "nextval('users_id_seq'::regclass)",
		}}},
		{rows: nil},
		{rows: nil},
	}}

	state := &pgMetadataQueryState{}
	ddl, err := buildPGLikeCreateTableStatement(stub, state, "public", "users")
	if err != nil {
		t.Fatalf("buildPGLikeCreateTableStatement returned error: %v", err)
	}
	if state.ddlColumnsMode() != pgMetadataQueryMinimal {
		t.Fatalf("ddlColumnsMode = %v, want minimal", state.ddlColumnsMode())
	}
	if !strings.Contains(ddl, `"id" integer NOT NULL DEFAULT nextval('users_id_seq'::regclass)`) {
		t.Fatalf("unexpected degraded DDL:\n%s", ddl)
	}
}

func TestBuildPGLikeCreateTableStatementRequiresTableName(t *testing.T) {
	t.Parallel()

	stub := &metadataQueryStub{}
	if _, err := buildPGLikeCreateTableStatement(stub, &pgMetadataQueryState{}, "public", "   "); err == nil {
		t.Fatal("expected error for empty table name")
	}
}

func TestBuildPGLikeCreateTableStatementSupportsTempTableAndPropagatesCatalogErrors(t *testing.T) {
	t.Parallel()

	tempStub := &metadataQueryStub{responses: []metadataQueryResponse{
		{rows: []map[string]interface{}{{
			"rel_oid":         "16600",
			"schema_name":     "pg_temp_3",
			"table_name":      "scratch_items",
			"rel_kind":        "r",
			"rel_persistence": "t",
		}}},
		{rows: []map[string]interface{}{{
			"column_name": "id",
			"data_type":   "integer",
			"is_nullable": "NO",
		}}},
		{rows: nil},
		{rows: nil},
	}}
	ddl, err := buildPGLikeCreateTableStatement(tempStub, &pgMetadataQueryState{}, "", "scratch_items")
	if err != nil {
		t.Fatalf("unexpected temp table error: %v", err)
	}
	if !strings.HasPrefix(ddl, `CREATE TEMP TABLE "pg_temp_3"."scratch_items"`) {
		t.Fatalf("expected CREATE TEMP TABLE header, got:\n%s", ddl)
	}

	indexErr := errors.New("canceling statement due to statement timeout")
	errStub := &metadataQueryStub{responses: []metadataQueryResponse{
		{rows: []map[string]interface{}{{
			"rel_oid":         "16601",
			"schema_name":     "public",
			"table_name":      "orders",
			"rel_kind":        "r",
			"rel_persistence": "p",
		}}},
		{rows: []map[string]interface{}{{
			"column_name": "id",
			"data_type":   "integer",
			"is_nullable": "NO",
		}}},
		{rows: nil},
		{err: indexErr},
	}}
	if _, err := buildPGLikeCreateTableStatement(errStub, &pgMetadataQueryState{}, "public", "orders"); !errors.Is(err, indexErr) {
		t.Fatalf("expected index query error %v to propagate, got %v", indexErr, err)
	}
}

func TestNormalizePGLikeIndexDefinitionProtectsWhereLiteralsAndReservedSchemas(t *testing.T) {
	t.Parallel()

	alreadyQualifiedWithMatchingWhereLiteral := `CREATE INDEX promo_idx ON sales.orders USING btree (code) WHERE (note = 'promo ON orders today'::text)`
	got := normalizePGLikeIndexDefinition(alreadyQualifiedWithMatchingWhereLiteral, "sales", "orders")
	if got != alreadyQualifiedWithMatchingWhereLiteral+";" {
		t.Fatalf("WHERE literal must not be rewritten:\ngot:  %s\nwant: %s;", got, alreadyQualifiedWithMatchingWhereLiteral)
	}

	unqualifiedOnOnlyInReservedSchema := `CREATE INDEX win_orders_idx ON ONLY orders USING btree (created_at DESC)`
	gotReserved := normalizePGLikeIndexDefinition(unqualifiedOnOnlyInReservedSchema, "window", "orders")
	wantReserved := `CREATE INDEX win_orders_idx ON ONLY "window".orders USING btree (created_at DESC);`
	if gotReserved != wantReserved {
		t.Fatalf("reserved schema ON ONLY qualification mismatch:\ngot:  %s\nwant: %s", gotReserved, wantReserved)
	}
}
