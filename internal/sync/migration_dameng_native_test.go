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

func TestBuildDamengToDamengCreateTablePlanRejectsEmptyColumnsAndGuardsLobPK(t *testing.T) {
	cfg := SyncConfig{
		SourceConfig: connection.ConnectionConfig{Type: "dameng"},
		TargetConfig: connection.ConnectionConfig{Type: "dameng"},
	}

	_, _, _, _, _, _, _, err := buildLegacyAutoCreateTablePlan(
		"dameng",
		cfg,
		"APP_TEST.EMPTY_TBL",
		nil,
		nil,
		"APP_PROD",
		"EMPTY_TBL",
	)
	if err == nil {
		t.Fatal("expected error when sourceCols is empty")
	}

	sourceCols := []connection.ColumnDefinition{
		{Name: "DOC_KEY", Type: "CLOB", Nullable: "NO", Key: "PRI"},
		{Name: "BODY", Type: "CLOB", Nullable: "YES"},
	}
	createSQL, _, _, _, _, _, _, err := buildLegacyAutoCreateTablePlan(
		"dameng",
		cfg,
		"APP_TEST.DOCS",
		sourceCols,
		nil,
		"APP_PROD",
		"DOCS",
	)
	if err != nil {
		t.Fatalf("buildLegacyAutoCreateTablePlan failed: %v", err)
	}
	if strings.Contains(createSQL, `"DOC_KEY" CLOB`) {
		t.Fatalf("expected LOB primary key column to be guarded from raw CLOB, got:\n%s", createSQL)
	}
	if !strings.Contains(createSQL, `"BODY" CLOB`) {
		t.Fatalf("expected non-key CLOB column to remain CLOB, got:\n%s", createSQL)
	}
}

func TestDiffRowsByKeyColumnsNormalizesByteSlices(t *testing.T) {
	sourceRows := []map[string]interface{}{
		{"order_id": []byte("1001"), "customer_name": []byte("Alice"), "status": []byte("OK")},
		{"order_id": []byte("1002"), "customer_name": []byte("Bob Updated"), "status": []byte("OK")},
	}
	targetRows := []map[string]interface{}{
		{"ORDER_ID": "1001", "CUSTOMER_NAME": "Alice", "STATUS": "OK"},
		{"ORDER_ID": "1002", "CUSTOMER_NAME": "Bob", "STATUS": "OK"},
	}

	inserts, updates, deletes, same := diffRowsByKeyColumns([]string{"ORDER_ID"}, sourceRows, targetRows)
	if same != 1 || len(inserts) != 0 || len(updates) != 1 || len(deletes) != 0 {
		t.Fatalf("expected 1 unchanged and 1 updated row across []byte/string values, got inserts=%d updates=%d deletes=%d same=%d",
			len(inserts), len(updates), len(deletes), same)
	}
	if updates[0].Values["customer_name"] == nil {
		t.Fatalf("expected customer_name diff update, got %#v", updates[0].Values)
	}
}

func TestPrepareDirectImportTargetColumnsReturnsResolvedColumns(t *testing.T) {
	target := newGeneratedColumnDB("target_db", "STORED GENERATED", false)
	sourceCols := append(
		generatedColumnColumns("VIRTUAL GENERATED", false),
		connection.ColumnDefinition{Name: "EXTRA_NOTE", Type: "varchar(64)", Nullable: "YES"},
	)
	config := generatedColumnSyncConfig()
	config.Content = "both"
	config.AutoAddColumns = true
	plan := SchemaMigrationPlan{
		TargetSchema:     "target_db",
		TargetTable:      "crm_filing_offline",
		TargetQueryTable: "target_db.crm_filing_offline",
	}

	writableSet, resolvedCols, err := NewSyncEngine(Reporter{}).prepareDirectImportTargetColumns(
		config,
		&SyncResult{},
		target,
		plan,
		"mysql",
		"mysql",
		sourceCols,
		nil,
	)
	if err != nil {
		t.Fatalf("prepareDirectImportTargetColumns failed: %v", err)
	}
	if _, ok := writableSet["extra_note"]; !ok {
		t.Fatalf("expected extra_note in writableSet, got %#v", writableSet)
	}
	foundExtra := false
	foundID := false
	for _, col := range resolvedCols {
		if strings.EqualFold(col.Name, "EXTRA_NOTE") {
			foundExtra = true
		}
		if strings.EqualFold(col.Name, "id") {
			foundID = true
		}
	}
	if !foundID || !foundExtra {
		t.Fatalf("expected resolvedCols to include fetched target columns and auto-added EXTRA_NOTE, got %#v", resolvedCols)
	}
}

func TestDamengSystemGeneratedIndexNameIsSanitizedAndCompositePKStripped(t *testing.T) {
	uniqueSys := groupIndexDefinitions([]connection.IndexDefinition{
		{Name: "INDEX33568146", ColumnName: "BOROUGH_NAME", NonUnique: 0, SeqInIndex: 1},
		{Name: "INDEX33568146", ColumnName: "DAY", NonUnique: 0, SeqInIndex: 2},
	})
	gotUnique := buildCreateIndexSQL("dameng", "YTH.DWM_ESF_BOROUGH_DAY", uniqueSys[0], false)
	wantUnique := `CREATE UNIQUE INDEX "YTH"."UK_DWM_ESF_BOROUGH_DAY_33568146" ON "YTH"."DWM_ESF_BOROUGH_DAY" ("BOROUGH_NAME", "DAY")`
	if gotUnique != wantUnique {
		t.Fatalf("buildCreateIndexSQL(unique sys) = %q, want %q", gotUnique, wantUnique)
	}

	normalSys := groupIndexDefinitions([]connection.IndexDefinition{
		{Name: "INDEX33570001", ColumnName: "DAY", NonUnique: 1, SeqInIndex: 1},
	})
	gotNormal := buildCreateIndexSQL("dameng", "YTH.DWM_ESF_BOROUGH_DAY", normalSys[0], false)
	wantNormal := `CREATE INDEX "YTH"."IDX_DWM_ESF_BOROUGH_DAY_33570001" ON "YTH"."DWM_ESF_BOROUGH_DAY" ("DAY")`
	if gotNormal != wantNormal {
		t.Fatalf("buildCreateIndexSQL(normal sys) = %q, want %q", gotNormal, wantNormal)
	}

	// Composite PK columns returned in table order (DAY, BOROUGH_NAME) while system unique index
	// reports (BOROUGH_NAME, DAY) must still be stripped as the PK's implicit index.
	sourceCols := []connection.ColumnDefinition{
		{Name: "DAY", Type: "DATE", Nullable: "NO", Key: "PRI"},
		{Name: "BOROUGH_NAME", Type: "VARCHAR(64)", Nullable: "NO", Key: "PRI"},
		{Name: "CNT", Type: "INT", Nullable: "YES"},
	}
	rawIndexes := []connection.IndexDefinition{
		{Name: "INDEX33568146", ColumnName: "BOROUGH_NAME", NonUnique: 0, SeqInIndex: 1},
		{Name: "INDEX33568146", ColumnName: "DAY", NonUnique: 0, SeqInIndex: 2},
		{Name: "IDX_CNT", ColumnName: "CNT", NonUnique: 1, SeqInIndex: 1},
	}
	kept := stripPrimaryKeyImplicitIndexes(rawIndexes, sourceCols)
	if len(kept) != 1 || kept[0].Name != "IDX_CNT" {
		t.Fatalf("expected composite PK Dameng system index to be stripped, kept=%+v", kept)
	}
}
