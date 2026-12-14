package sync

import (
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestDamengToDamengNativeCreateTableAndAddColumn(t *testing.T) {
	zeroDefault := "0"
	sourceCols := []connection.ColumnDefinition{
		{Name: "ORDER_ID", Type: "BIGINT", Nullable: "NO", Key: "PRI", Extra: "auto_increment"},
		{Name: "REMARK", Type: "VARCHAR(5000)", Nullable: "YES", Comment: "订单备注"},
		{Name: "STATUS", Type: "BIT", Nullable: "NO", Default: &zeroDefault},
		{Name: "CREATED_AT", Type: "DATE", Nullable: "YES"},
		{Name: "FLAG", Type: "BYTE", Nullable: "YES"},
	}
	cfg := SyncConfig{
		SourceConfig:  connection.ConnectionConfig{Type: "dameng"},
		TargetConfig:  connection.ConnectionConfig{Type: "dameng"},
		CreateIndexes: false,
	}

	createSQL, postSQL, warnings, unsupported, _, _, _, err := buildLegacyAutoCreateTablePlan(
		"dameng",
		cfg,
		"APP_TEST.ORDERS",
		sourceCols,
		nil,
		"APP_PROD",
		"ORDERS",
	)
	if err != nil {
		t.Fatalf("buildLegacyAutoCreateTablePlan failed: %v", err)
	}
	if len(warnings) != 0 || len(unsupported) != 0 {
		t.Fatalf("expected clean native Dameng plan, got warnings=%v unsupported=%v", warnings, unsupported)
	}
	for _, want := range []string{
		`CREATE TABLE "APP_TEST"."ORDERS"`,
		`"ORDER_ID" BIGINT IDENTITY(1,1) NOT NULL`,
		`"REMARK" VARCHAR(5000)`,
		`"STATUS" BIT DEFAULT 0 NOT NULL`,
		`"CREATED_AT" DATE`,
		`"FLAG" BYTE`,
		`PRIMARY KEY ("ORDER_ID")`,
	} {
		if !strings.Contains(createSQL, want) {
			t.Fatalf("expected createSQL to contain %q, got:\n%s", want, createSQL)
		}
	}
	if strings.Contains(createSQL, "NUMBER(19)") || strings.Contains(createSQL, "CLOB") || strings.Contains(createSQL, "TIMESTAMP") {
		t.Fatalf("unexpected lossy MySQL round-trip type distortion in createSQL:\n%s", createSQL)
	}
	if len(postSQL) != 1 || postSQL[0] != `COMMENT ON COLUMN "APP_TEST"."ORDERS"."REMARK" IS '订单备注'` {
		t.Fatalf("unexpected comment postSQL: %v", postSQL)
	}

	addSQL, addWarnings, err := buildAddColumnSQLForPair("dameng", "dameng", "APP_TEST.ORDERS", sourceCols[1])
	if err != nil {
		t.Fatalf("buildAddColumnSQLForPair failed: %v", err)
	}
	if len(addWarnings) != 0 {
		t.Fatalf("expected no warnings for native Dameng VARCHAR(5000), got %v", addWarnings)
	}
	wantAddSQL := `ALTER TABLE "APP_TEST"."ORDERS" ADD ("REMARK" VARCHAR(5000) NULL)`
	if addSQL != wantAddSQL {
		t.Fatalf("addSQL = %q, want %q", addSQL, wantAddSQL)
	}
}

func TestDamengIndexQualificationAndTargetSchemaNormalization(t *testing.T) {
	grouped := groupIndexDefinitions([]connection.IndexDefinition{
		{Name: "IDX_ORDERS_TIME", ColumnName: "CREATED_AT", NonUnique: 1, SeqInIndex: 1},
	})
	sqlText := buildCreateIndexSQL("dameng", "APP_TEST.ORDERS", grouped[0], false)
	want := `CREATE INDEX "APP_TEST"."IDX_ORDERS_TIME" ON "APP_TEST"."ORDERS" ("CREATED_AT")`
	if sqlText != want {
		t.Fatalf("buildCreateIndexSQL = %q, want %q", sqlText, want)
	}

	schema, table := normalizeSchemaAndTableWithDefaultSchema("dameng", "APP_PROD", "APP_TEST", "ORDERS")
	if schema != "APP_TEST" || table != "ORDERS" {
		t.Fatalf("normalizeSchemaAndTableWithDefaultSchema = (%q, %q), want (APP_TEST, ORDERS)", schema, table)
	}
}

func TestDamengCaseInsensitiveDiffAndCanonicalRemap(t *testing.T) {
	sourceRows := []map[string]interface{}{
		{"order_id": 1, "customer_name": "Alice"},
		{"order_id": 2, "customer_name": "Bob Updated"},
	}
	targetRows := []map[string]interface{}{
		{"ORDER_ID": 1, "CUSTOMER_NAME": "Alice"},
		{"ORDER_ID": 2, "CUSTOMER_NAME": "Bob"},
	}

	inserts, updates, deletes, same := diffRowsByKeyColumns([]string{"ORDER_ID"}, sourceRows, targetRows)
	if same != 1 || len(inserts) != 0 || len(updates) != 1 || len(deletes) != 0 {
		t.Fatalf("unexpected diff: inserts=%d updates=%d deletes=%d same=%d", len(inserts), len(updates), len(deletes), same)
	}

	targetCols := []connection.ColumnDefinition{
		{Name: "ORDER_ID", Type: "BIGINT"},
		{Name: "CUSTOMER_NAME", Type: "VARCHAR(100)"},
	}
	remapped := remapChangeSetToTargetColumnNames(connection.ChangeSet{
		Inserts: []map[string]interface{}{{"order_id": 3, "customer_name": "Carol"}},
		Updates: updates,
	}, targetCols)

	if _, ok := remapped.Inserts[0]["ORDER_ID"]; !ok {
		t.Fatalf("expected insert key remapped to ORDER_ID, got %v", remapped.Inserts[0])
	}
	if _, ok := remapped.Updates[0].Values["CUSTOMER_NAME"]; !ok {
		t.Fatalf("expected update value key remapped to CUSTOMER_NAME, got %v", remapped.Updates[0].Values)
	}
}

func TestDamengDirectImportPaginationSupported(t *testing.T) {
	if !supportsDirectImportPagination("dameng") {
		t.Fatal("expected dameng to support direct import pagination")
	}
}
