package app

import (
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/secretstore"
)

const testSQLServerTempTableBatch = `WITH
  tempDictionary AS (
    SELECT
      t1.Dictionary_value,
      t1.Dictionary_Code,
      t1.ID
    FROM
      LeYanERP..Tb_DictionaryType t1
    WITH
      (nolock)
      LEFT JOIN LeYanERP..Tb_DictionaryType t2
    WITH
      (nolock) ON t1.Dictionary_key = t2.ID
    WHERE
      t2.Dictionary_value = '发货条件'
      AND t1.Is_enable = 1
      AND t2.Is_enable = 1
  )
SELECT DISTINCT
  Catalog_No,
  DeliveryConditionAbroad
INTO
  #tempProductAbroad
FROM
  (
    SELECT
      t1.CatalogNo Catalog_No,
      t5.Dictionary_value DeliveryConditionAbroad
    FROM
      HaoYuanSystem..SpecialProductManagementNew t1
    WITH
      (nolock)
      LEFT JOIN tempDictionary t5
    WITH
      (nolock) ON t5.ID = t1.DeliveryConditionAbroad
    WHERE
      t1.CatalogNo NOT LIKE 'HY-RS%'
    UNION ALL
    SELECT
      t1.Catalog_No,
      t5.Dictionary_value DeliveryConditionAbroad
    FROM
      LeYanERP..Product_ZLCP t1
    WITH
      (nolock)
      LEFT JOIN tempDictionary t5
    WITH
      (nolock) ON t5.ID = t1.DeliveryConditionAbroad
    WHERE
      t1.DeliveryCondition <> ''
  ) tb

SELECT
  (
    CASE
      WHEN b.DeliveryCondition IS NULL THEN c.DeliveryConditionAbroad
      ELSE b.DeliveryCondition
    END
  ) DeliveryCondition
FROM
  SplitTask a
WITH
  (nolock)
  LEFT JOIN SalesOrderDetail b
WITH
  (nolock) ON a.ParentKey = b.IDKEY
  AND b.Closer = ''
  LEFT JOIN #tempProductAbroad c ON a.CatalogNO = c.Catalog_No
WHERE
  (
    b.SCBZ = 0
    OR b.SCBZ IS NULL
  )
  AND a.IDKey = '67A35F70-7155-4DD6-902D-3B0859D9EAAA'

TRUNCATE TABLE #tempProductAbroad

DROP TABLE #tempProductAbroad;`

func TestShouldTryQueryResultFirst_SQLServerMultiStatementBatches(t *testing.T) {
	tests := []struct {
		name  string
		query string
		want  bool
	}{
		{
			name:  "cte select into temp then select then truncate drop without semicolons",
			query: testSQLServerTempTableBatch,
			want:  true,
		},
		{
			name:  "select followed by truncate and drop temp table without semicolons",
			query: "SELECT DeliveryCondition FROM #tempProductAbroad\nTRUNCATE TABLE #tempProductAbroad\nDROP TABLE #tempProductAbroad;",
			want:  true,
		},
		{
			name:  "create temp table insert select drop without semicolons",
			query: "CREATE TABLE #t (id INT)\nINSERT INTO #t VALUES (1)\nSELECT * FROM #t\nDROP TABLE #t",
			want:  true,
		},
		{
			name:  "declare variable then select without semicolons",
			query: "DECLARE @x INT = 1\nSELECT @x AS val",
			want:  true,
		},
		{
			name:  "if begin select end without semicolons",
			query: "IF 1 = 1\nBEGIN\nSELECT 1 AS ok\nEND",
			want:  true,
		},
		{
			name:  "insert select followed by standalone select",
			query: "INSERT INTO #t (id) SELECT id FROM src\nSELECT * FROM #t",
			want:  true,
		},
		{
			name:  "standalone select into temp table only",
			query: "SELECT id INTO #t FROM orders WHERE status = 1",
			want:  false,
		},
		{
			name:  "standalone select with unparenthesized case before into temp table",
			query: "SELECT CASE WHEN status = 1 THEN 'A' ELSE 'B' END AS label INTO #t FROM dbo.Orders",
			want:  false,
		},
		{
			name:  "cte update without output",
			query: "WITH cte AS (SELECT id FROM dbo.Src) UPDATE dbo.Orders SET status = 1 FROM dbo.Orders o JOIN cte c ON o.id = c.id",
			want:  false,
		},
		{
			name:  "merge using subquery without output",
			query: "MERGE INTO dbo.Target t USING (SELECT id FROM dbo.Src) s ON t.id = s.id WHEN MATCHED THEN UPDATE SET t.id = s.id;",
			want:  false,
		},
		{
			name:  "merge with output clause",
			query: "MERGE INTO dbo.Target t USING dbo.Src s ON t.id = s.id WHEN MATCHED THEN UPDATE SET t.id = s.id OUTPUT $action, inserted.id;",
			want:  true,
		},
		{
			name:  "declare table variable insert then select",
			query: "DECLARE @t TABLE (id INT)\nINSERT INTO @t VALUES (1)\nSELECT * FROM @t",
			want:  true,
		},
		{
			name:  "create procedure with leading comment containing select",
			query: "-- header comment\nCREATE OR ALTER PROCEDURE dbo.usp_orders AS BEGIN SELECT id FROM dbo.Orders END",
			want:  false,
		},
		{
			name:  "use db followed by create procedure containing select",
			query: "USE LeYanERP;\nCREATE PROCEDURE dbo.usp_orders AS BEGIN SELECT id FROM dbo.Orders END",
			want:  false,
		},
		{
			name:  "execute as context switch without query",
			query: "EXECUTE AS USER = 'app_reader';",
			want:  false,
		},
		{
			name:  "execute as context switch followed by select",
			query: "EXECUTE AS USER = 'app_reader';\nSELECT USER_NAME();",
			want:  true,
		},
		{
			name:  "grant select permission without query",
			query: "GRANT SELECT, INSERT ON dbo.Orders TO app_reader;",
			want:  false,
		},
		{
			name:  "revoke and deny select permission without query",
			query: "REVOKE SELECT ON dbo.Orders FROM app_reader;\nDENY EXECUTE ON dbo.usp_orders TO app_reader;",
			want:  false,
		},
		{
			name:  "declare cursor for select without fetch",
			query: "DECLARE cur CURSOR LOCAL FAST_FORWARD FOR SELECT id FROM dbo.Orders; CLOSE cur; DEALLOCATE cur;",
			want:  false,
		},
		{
			name:  "update output into table variable without client rows",
			query: "UPDATE dbo.Orders SET status = 1 OUTPUT inserted.id INTO @ids WHERE id = 1;",
			want:  false,
		},
		{
			name:  "update output into table variable followed by select",
			query: "UPDATE dbo.Orders SET status = 1 OUTPUT inserted.id INTO @ids WHERE id = 1;\nSELECT id FROM @ids;",
			want:  true,
		},
		{
			name:  "compound assignment to output variable",
			query: "UPDATE dbo.Orders SET output += 1 WHERE id = 1;",
			want:  false,
		},
		{
			name:  "plain insert select",
			query: "INSERT INTO dbo.Orders (id) SELECT id FROM dbo.Staging",
			want:  false,
		},
		{
			name:  "plain insert with table hint select union all select",
			query: "INSERT INTO #t WITH (TABLOCK) SELECT id FROM a UNION ALL SELECT id FROM b",
			want:  false,
		},
		{
			name:  "plain update without output",
			query: "UPDATE dbo.Orders SET status = 1, output = 2 WHERE id = 1",
			want:  false,
		},
		{
			name:  "update with scalar subquery",
			query: "UPDATE dbo.Orders SET total = (SELECT MAX(amount) FROM dbo.Items) WHERE id = 1",
			want:  false,
		},
		{
			name:  "create view containing select",
			query: "CREATE OR ALTER VIEW dbo.v_orders AS SELECT id FROM dbo.Orders",
			want:  false,
		},
		{
			name:  "create procedure containing select",
			query: "CREATE OR ALTER PROCEDURE dbo.usp_orders AS BEGIN SELECT id FROM dbo.Orders END",
			want:  false,
		},
		{
			name:  "truncate and drop only",
			query: "TRUNCATE TABLE #tempProductAbroad\nDROP TABLE #tempProductAbroad;",
			want:  false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := shouldTryQueryResultFirst("sqlserver", tc.query); got != tc.want {
				t.Fatalf("shouldTryQueryResultFirst(sqlserver, %q) = %v, want %v", tc.name, got, tc.want)
			}
		})
	}
}

func TestSQLServerBatchMayReturnRows_MidBatchDDLAndOutputInto(t *testing.T) {
	if sqlServerBatchMayReturnRows("SET NOCOUNT ON;\nCREATE OR ALTER VIEW dbo.v_orders AS SELECT id FROM dbo.Orders") {
		t.Fatal("expected mid-batch CREATE VIEW to return false")
	}
	if sqlServerBatchMayReturnRows("DECLARE @ids TABLE (id INT);\nUPDATE dbo.Orders SET status = 1 OUTPUT inserted.id INTO @ids WHERE id = 1;") {
		t.Fatal("expected OUTPUT ... INTO @ids without trailing SELECT to return false")
	}
	if !sqlServerBatchMayReturnRows("DECLARE @ids TABLE (id INT);\nUPDATE dbo.Orders SET status = 1 OUTPUT inserted.id INTO @ids WHERE id = 1;\nSELECT id FROM @ids;") {
		t.Fatal("expected OUTPUT ... INTO @ids followed by SELECT to return true")
	}
}

func TestDBQueryMultiPreservesSQLServerSelectResultsInTempTableBatch(t *testing.T) {
	installFakeOptionalDriverRuntime(t)
	originalNewDatabaseFunc := newDatabaseFunc
	t.Cleanup(func() {
		newDatabaseFunc = originalNewDatabaseFunc
	})

	baseDB := &fakeBatchWriteDB{
		multiResult: map[string][]connection.ResultSetData{
			testSQLServerTempTableBatch: {
				{
					Rows:    []map[string]interface{}{{"affectedRows": int64(360258)}},
					Columns: []string{"affectedRows"},
				},
				{
					Rows:    []map[string]interface{}{{"DeliveryCondition": "蓝冰"}},
					Columns: []string{"DeliveryCondition"},
				},
				{
					Rows:    []map[string]interface{}{{"affectedRows": int64(1)}},
					Columns: []string{"affectedRows"},
				},
			},
		},
		execAffected: map[string]int64{
			testSQLServerTempTableBatch: 360258,
		},
		queryErr: map[string]error{},
	}
	fakeDB := &fakeNativeMultiResultDB{fakeBatchWriteDB: baseDB}
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return fakeDB, nil
	}

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	config := connection.ConnectionConfig{Type: "sqlserver", Host: "127.0.0.1", Port: 1433, User: "sa"}

	result := app.DBQueryMulti(config, "LeYanERP", testSQLServerTempTableBatch, "sqlserver-temp-table-batch-test")
	if !result.Success {
		t.Fatalf("expected DBQueryMulti success, got failure: %s", result.Message)
	}
	if fakeDB.multiCalls != 1 {
		t.Fatalf("expected SQL Server temp-table batch to execute via native multi-result query, multiCalls=%d execCalls=%d batchCalls=%d", fakeDB.multiCalls, baseDB.execCalls, baseDB.batchCalls)
	}
	if baseDB.execCalls != 0 || baseDB.batchCalls != 0 {
		t.Fatalf("expected no Exec/ExecBatch bypass that drops SELECT rows, execCalls=%d batchCalls=%d", baseDB.execCalls, baseDB.batchCalls)
	}
	resultSets, ok := result.Data.([]connection.ResultSetData)
	if !ok {
		t.Fatalf("expected []connection.ResultSetData, got %T", result.Data)
	}
	if len(resultSets) != 3 {
		t.Fatalf("expected 3 raw SQL Server result sets, got %#v", resultSets)
	}
	if got := resultSets[1].Rows[0]["DeliveryCondition"]; got != "蓝冰" {
		t.Fatalf("expected DeliveryCondition='蓝冰', got %#v", got)
	}
	if isReadOnlySQLQuery("sqlserver", testSQLServerTempTableBatch) {
		t.Fatal("temp-table batch with SELECT INTO / TRUNCATE / DROP must remain non-read-only")
	}
}

func TestIsReadOnlySQLQuery_SQLServerHashTempTableDoesNotHideTrailingWrite(t *testing.T) {
	if isReadOnlySQLQuery("sqlserver", "SELECT * FROM #temp DELETE FROM dbo.Orders") {
		t.Fatal("SQL Server #temp identifier must not be treated as a # line comment hiding trailing DELETE")
	}
	if !isReadOnlySQLQuery("sqlserver", "SELECT * FROM #temp WHERE id = 1") {
		t.Fatal("plain SQL Server SELECT from #temp should still be read-only")
	}
}

func TestDBQueryMultiTransactionalPreservesSQLServerSelectResultsInTempTableBatch(t *testing.T) {
	installFakeOptionalDriverRuntime(t)
	originalNewDatabaseFunc := newDatabaseFunc
	t.Cleanup(func() {
		newDatabaseFunc = originalNewDatabaseFunc
	})

	stmt := "SELECT id INTO #t FROM orders\nUPDATE #t SET id = id\nSELECT '蓝冰' AS DeliveryCondition FROM #t\nDROP TABLE #t"
	query := stmt + ";"
	baseDB := &fakeBatchWriteDB{
		multiResult: map[string][]connection.ResultSetData{
			stmt: {
				{Rows: []map[string]interface{}{{"affectedRows": int64(10)}}, Columns: []string{"affectedRows"}},
				{Rows: []map[string]interface{}{{"DeliveryCondition": "蓝冰"}}, Columns: []string{"DeliveryCondition"}},
			},
		},
		execAffected: map[string]int64{stmt: 10},
		queryErr:     map[string]error{},
	}
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return baseDB, nil
	}

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	config := connection.ConnectionConfig{Type: "sqlserver", Host: "127.0.0.1", Port: 1433, User: "sa"}
	result := app.DBQueryMultiTransactional(config, "LeYanERP", query, "sqlserver-tx-temp-batch")
	if !result.Success {
		t.Fatalf("expected DBQueryMultiTransactional success, got failure: %s", result.Message)
	}
	t.Cleanup(func() {
		if result.TransactionID != "" {
			_ = app.DBRollbackTransaction(result.TransactionID)
		}
	})
	resultSets, ok := result.Data.([]connection.ResultSetData)
	if !ok || len(resultSets) != 2 {
		t.Fatalf("expected 2 result sets from transactional multi-result query, got %#v", result.Data)
	}
	if got := resultSets[1].Rows[0]["DeliveryCondition"]; got != "蓝冰" {
		t.Fatalf("expected DeliveryCondition='蓝冰', got %#v", got)
	}
}
