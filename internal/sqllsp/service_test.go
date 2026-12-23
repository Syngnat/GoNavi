package sqllsp

import (
	"context"
	"strings"
	"testing"
)

func sampleCatalog() CatalogSnapshot {
	return CatalogSnapshot{
		CurrentDatabase: "appdb",
		VisibleDBs:      []string{"appdb", "analytics"},
		TablesLoaded:    true,
		Tables: []CatalogTable{
			{
				Database:      "appdb",
				Name:          "users",
				Kind:          "table",
				ColumnsLoaded: true,
				Columns: []CatalogColumn{
					{Name: "id", Type: "BIGINT", Comment: "User ID"},
					{Name: "username", Type: "VARCHAR(64)", Comment: "Login name"},
					{Name: "email", Type: "VARCHAR(128)"},
				},
			},
			{
				Database:      "appdb",
				Name:          "orders",
				Kind:          "table",
				ColumnsLoaded: true,
				Columns: []CatalogColumn{
					{Name: "id", Type: "BIGINT", Comment: "Order ID"},
					{Name: "order_no", Type: "VARCHAR(32)"},
					{Name: "amount", Type: "DECIMAL(10,2)"},
					{Name: "user_id", Type: "BIGINT"},
				},
			},
			{
				Database:      "appdb",
				Name:          "/1000323d_DelegateInvocationHa",
				Kind:          "synonym",
				ColumnsLoaded: false,
			},
		},
	}
}

func TestResolveDialectCoversAllGoNaviDataSources(t *testing.T) {
	cases := []struct {
		rawType  string
		driver   string
		obProto  string
		wantFam  DialectFamily
		wantSQL  bool
	}{
		{"mysql", "", "", FamilyMySQL, true},
		{"mariadb", "", "", FamilyMySQL, true},
		{"tidb", "", "", FamilyMySQL, true},
		{"oceanbase", "", "mysql", FamilyMySQL, true},
		{"oceanbase", "", "oracle", FamilyOracle, true},
		{"diros", "", "", FamilyMySQL, true},
		{"doris", "", "", FamilyMySQL, true},
		{"starrocks", "", "", FamilyMySQL, true},
		{"goldendb", "", "", FamilyMySQL, true},
		{"sphinx", "", "", FamilyMySQL, true},
		{"gbase8a", "", "", FamilyMySQL, true},
		{"greptimedb", "", "", FamilyMySQL, true},
		{"postgres", "", "", FamilyPostgres, true},
		{"postgresql", "", "", FamilyPostgres, true},
		{"kingbase", "", "", FamilyPostgres, true},
		{"highgo", "", "", FamilyPostgres, true},
		{"vastbase", "", "", FamilyPostgres, true},
		{"opengauss", "", "", FamilyPostgres, true},
		{"gaussdb", "", "", FamilyPostgres, true},
		{"cockroachdb", "", "", FamilyPostgres, true},
		{"timescaledb", "", "", FamilyPostgres, true},
		{"kwdb", "", "", FamilyPostgres, true},
		{"gbase8c", "", "", FamilyPostgres, true},
		{"oracle", "", "", FamilyOracle, true},
		{"dameng", "", "", FamilyOracle, true},
		{"yashandb", "", "", FamilyOracle, true},
		{"gbase8s", "", "", FamilyOracle, true},
		{"sqlserver", "", "", FamilySQLServer, true},
		{"sqlite", "", "", FamilySQLite, true},
		{"duckdb", "", "", FamilyDuckDB, true},
		{"clickhouse", "", "", FamilyClickHouse, true},
		{"hive", "", "", FamilyHive, true},
		{"trino", "", "", FamilyTrino, true},
		{"presto", "", "", FamilyTrino, true},
		{"firebird", "", "", FamilyFirebird, true},
		{"iris", "", "", FamilyIRIS, true},
		{"cache", "", "", FamilyIRIS, true},
		{"tdengine", "", "", FamilyTimeSeries, true},
		{"iotdb", "", "", FamilyTimeSeries, true},
		{"questdb", "", "", FamilyTimeSeries, true},
		{"influxdb", "", "", FamilyTimeSeries, true},
		{"custom", "oracle", "", FamilyOracle, true},
		{"plugin:vendor:my_ansi_db", "", "", FamilyANSI, true},
		{"mongodb", "", "", FamilyNonSQL, false},
		{"redis", "", "", FamilyNonSQL, false},
		{"elasticsearch", "", "", FamilyNonSQL, false},
		{"opensearch", "", "", FamilyNonSQL, false},
		{"meilisearch", "", "", FamilyNonSQL, false},
		{"typesense", "", "", FamilyNonSQL, false},
		{"weaviate", "", "", FamilyNonSQL, false},
		{"chroma", "", "", FamilyNonSQL, false},
		{"qdrant", "", "", FamilyNonSQL, false},
		{"milvus", "", "", FamilyNonSQL, false},
		{"kafka", "", "", FamilyNonSQL, false},
		{"rocketmq", "", "", FamilyNonSQL, false},
		{"pulsar", "", "", FamilyNonSQL, false},
		{"rabbitmq", "", "", FamilyNonSQL, false},
		{"mqtt", "", "", FamilyNonSQL, false},
		{"nacos", "", "", FamilyNonSQL, false},
		{"etcd", "", "", FamilyNonSQL, false},
		{"zookeeper", "", "", FamilyNonSQL, false},
		{"jvm", "", "", FamilyNonSQL, false},
		{"xxljob", "", "", FamilyNonSQL, false},
		{"codex", "", "", FamilyNonSQL, false},
		{"claude", "", "", FamilyNonSQL, false},
	}

	for _, tc := range cases {
		t.Run(tc.rawType+"_"+tc.driver+"_"+tc.obProto, func(t *testing.T) {
			got := ResolveDialect(tc.rawType, tc.driver, tc.obProto)
			if got.Family != tc.wantFam || got.IsSQL != tc.wantSQL {
				t.Fatalf("ResolveDialect(%q,%q,%q) = (%s, sql=%v), want (%s, sql=%v)",
					tc.rawType, tc.driver, tc.obProto, got.Family, got.IsSQL, tc.wantFam, tc.wantSQL)
			}
		})
	}
}

func TestCompleteIsolatesAliasBPerStatementEvenWithoutSemicolonsOrWithTypo(t *testing.T) {
	svc := NewService()
	catalog := sampleCatalog()

	// Mirrors the user's exact Oracle feedback:
	// Statement 1 has alias b -> users; Statement 2 has typo `selec`, no semicolon, alias b -> orders.
	sql := strings.Join([]string{
		"SELECT b.username FROM users b WHERE b.id = 1",
		"selec * from orders b",
		"where b.id = 2",
		"and b.",
	}, "\n")

	resp := svc.Complete(context.Background(), CompleteRequest{
		SQL:     sql,
		Line:    4,
		Column:  7, // right after `and b.`
		Dialect: "oracle",
		Catalog: catalog,
	})

	if !resp.Handled || !resp.StopFallthrough {
		t.Fatalf("expected handled+stopFallthrough, got %+v", resp)
	}
	if resp.StatementIndex != 1 {
		t.Fatalf("expected statement index 1, got %d", resp.StatementIndex)
	}
	labels := itemLabels(resp.Items)
	if !containsStr(labels, "order_no") || !containsStr(labels, "amount") {
		t.Fatalf("expected orders columns for statement 2 alias b, got %v", labels)
	}
	if containsStr(labels, "username") || containsStr(labels, "email") {
		t.Fatalf("statement 1 users columns leaked into statement 2 alias b: %v", labels)
	}

	// Verify Analyze flags `selec` typo with QuickFix AND incomplete `b.` without false-positive on `b`!
	analysis := svc.Analyze(context.Background(), AnalyzeRequest{
		SQL:     sql,
		Dialect: "oracle",
		Catalog: catalog,
	})
	if !hasDiagCode(analysis.Diagnostics, "keyword_typo") {
		t.Fatalf("expected keyword_typo on 'selec', got %+v", analysis.Diagnostics)
	}
	if hasDiagCode(analysis.Diagnostics, "unknown_qualifier") {
		t.Fatalf("alias b in statement 2 must resolve cleanly, got %+v", analysis.Diagnostics)
	}
}

func TestCompleteUnmatchedQualifierStopsFallthroughAndNeverLeaksOracleSynonyms(t *testing.T) {
	svc := NewService()
	sql := "SELECT b.username FROM users b\n\nSELECT * FROM orders o WHERE b."
	resp := svc.Complete(context.Background(), CompleteRequest{
		SQL:     sql,
		Line:    3,
		Column:  32,
		Dialect: "oracle",
		Catalog: sampleCatalog(),
	})
	if !resp.Handled || !resp.StopFallthrough {
		t.Fatalf("unmatched qualifier b. must stop fallthrough, got %+v", resp)
	}
	if len(resp.Items) != 0 {
		t.Fatalf("expected empty items when b is only in statement 1, got %+v", resp.Items)
	}
}

func TestCompleteCTEAndDerivedTableColumns(t *testing.T) {
	svc := NewService()
	sql := strings.Join([]string{
		"WITH recent_orders AS (",
		"  SELECT o.order_no, o.amount AS total_amt FROM orders o",
		")",
		"SELECT r. FROM recent_orders r",
	}, "\n")

	resp := svc.Complete(context.Background(), CompleteRequest{
		SQL:     sql,
		Line:    4,
		Column:  10, // right after `r.`
		Dialect: "postgres",
		Catalog: sampleCatalog(),
	})
	labels := itemLabels(resp.Items)
	if !containsStr(labels, "order_no") || !containsStr(labels, "total_amt") {
		t.Fatalf("expected inferred CTE columns, got %v", labels)
	}

	derivedSQL := "SELECT sub. FROM (SELECT u.username, u.email AS mail FROM users u) sub"
	derivedResp := svc.Complete(context.Background(), CompleteRequest{
		SQL:     derivedSQL,
		Line:    1,
		Column:  12,
		Dialect: "mysql",
		Catalog: sampleCatalog(),
	})
	dLabels := itemLabels(derivedResp.Items)
	if !containsStr(dLabels, "username") || !containsStr(dLabels, "mail") {
		t.Fatalf("expected derived table columns, got %v", dLabels)
	}
}

func TestDiagnosticsSyntaxAndSemanticsWithQuickFixes(t *testing.T) {
	svc := NewService()
	catalog := sampleCatalog()

	cases := []struct {
		name      string
		dialect   string
		sql       string
		wantCode  string
		wantFix   string
	}{
		{"unclosed string", "mysql", "SELECT 'hello FROM users", "unclosed_string", ""},
		{"oracle alt quote unclosed", "oracle", "SELECT q'[hello FROM dual", "unclosed_string", ""},
		{"pg dollar quote unclosed", "postgres", "SELECT $$hello FROM users", "unclosed_string", ""},
		{"unclosed comment", "postgres", "SELECT 1 /* unclosed", "unclosed_comment", ""},
		{"unmatched lparen", "mysql", "SELECT (1 + 2 FROM users", "unmatched_lparen", ""},
		{"unmatched rparen", "mysql", "SELECT 1) FROM users", "unmatched_rparen", ""},
		{"unclosed case", "oracle", "SELECT CASE WHEN id = 1 THEN 'a' FROM users", "unclosed_case", ""},
		{"trailing comma", "mysql", "SELECT id, FROM users", "trailing_comma", ""},
		{"empty select list", "postgres", "SELECT FROM users", "empty_select_list", ""},
		{"group missing by", "mysql", "SELECT id FROM users GROUP id", "incomplete_clause", ""},
		{"where after order by", "postgres", "SELECT id FROM users ORDER BY id WHERE id = 1", "clause_order", ""},
		{"update missing set", "mysql", "UPDATE users WHERE id = 1", "update_missing_set", ""},
		{"insert count mismatch", "mysql", "INSERT INTO users (id, username) VALUES (1)", "insert_column_value_mismatch", ""},
		{"duplicate alias", "oracle", "SELECT * FROM users a JOIN orders a ON a.id = a.user_id", "duplicate_alias", ""},
		{"unknown qualifier with fix", "oracle", "SELECT x.id FROM orders b", "unknown_qualifier", "b"},
		{"unknown column with fix", "mysql", "SELECT u.usernam FROM users u", "unknown_column", "username"},
		{"unknown table with fix", "postgres", "SELECT * FROM usres", "unknown_table", "users"},
		{"ambiguous column with fix", "mysql", "SELECT id FROM users u JOIN orders o ON u.id = o.user_id", "ambiguous_column", "u.id"},
		{"delete without where", "mysql", "DELETE FROM users", "dml_without_where", ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp := svc.Analyze(context.Background(), AnalyzeRequest{
				SQL:     tc.sql,
				Dialect: tc.dialect,
				Catalog: catalog,
			})
			var matched *Diagnostic
			for i := range resp.Diagnostics {
				if resp.Diagnostics[i].Code == tc.wantCode {
					matched = &resp.Diagnostics[i]
					break
				}
			}
			if matched == nil {
				t.Fatalf("expected diagnostic %q for %q, got %+v", tc.wantCode, tc.sql, resp.Diagnostics)
			}
			if tc.wantFix != "" {
				foundFix := false
				for _, qf := range matched.QuickFixes {
					for _, edit := range qf.Edits {
						if edit.NewText == tc.wantFix {
							foundFix = true
						}
					}
				}
				if !foundFix {
					t.Fatalf("expected quick fix %q on %+v", tc.wantFix, matched.QuickFixes)
				}
			}
		})
	}
}

func TestZeroFalsePositivesOnValidMultiDialectVendorSQL(t *testing.T) {
	svc := NewService()
	catalog := sampleCatalog()

	validCases := []struct {
		name    string
		dialect string
		sql     string
	}{
		{"mysql backticks and hash comment", "mysql", "# list users\nSELECT `u`.`id`, `u`.`username` FROM `users` AS u WHERE u.id > 0 LIMIT 0, 20;"},
		{"oracle outer join dual rownum alt quote", "oracle", "SELECT u.username, q'[it's ok]' AS note FROM users u, orders o WHERE u.id = o.user_id(+) AND ROWNUM <= 10"},
		{"oracle within group listagg", "oracle", "SELECT u.id, LISTAGG(o.order_no, ',') WITHIN GROUP (ORDER BY o.order_no) FROM users u JOIN orders o ON u.id = o.user_id GROUP BY u.id"},
		{"postgres dollar quote cast ctid", "postgres", "SELECT u.ctid, u.id::text, $$body$$ FROM users u WHERE u.username ILIKE '%a%' ORDER BY u.id DESC"},
		{"sqlserver brackets top go", "sqlserver", "SELECT TOP (10) [u].[id] FROM [users] u WHERE [u].[id] = 1\nGO\nSELECT [o].[order_no] FROM [orders] o"},
		{"duckdb from-first syntax", "duckdb", "FROM users u SELECT u.id, u.username WHERE u.id = 1"},
		{"clickhouse prewhere settings", "clickhouse", "SELECT u.id FROM users u PREWHERE u.id > 0 SETTINGS max_threads = 4"},
		{"sqlite rowid", "sqlite", "SELECT u.rowid, u.username FROM users u WHERE u.id = 1"},
		{"mongodb non-sql passthrough", "mongodb", "db.users.find({ invalid sql ))) '''"},
		{"redis non-sql passthrough", "redis", "GET user:123 ((( unclosed"},
	}

	for _, tc := range validCases {
		t.Run(tc.name, func(t *testing.T) {
			resp := svc.Analyze(context.Background(), AnalyzeRequest{
				SQL:     tc.sql,
				Dialect: tc.dialect,
				Catalog: catalog,
			})
			if len(resp.Diagnostics) != 0 {
				t.Fatalf("expected 0 diagnostics for valid %s SQL, got %+v", tc.dialect, resp.Diagnostics)
			}
		})
	}
}

func TestDefinitionHoverAndStatementScopedRename(t *testing.T) {
	svc := NewService()
	sql := strings.Join([]string{
		"SELECT b.username FROM users b WHERE b.id = 1;",
		"SELECT b.order_no FROM orders b WHERE b.amount > 10;",
	}, "\n")

	// Definition on `b` in line 2 col 8 (`SELECT b.order_no`) must jump to line 2's `b`, NOT line 1!
	def := svc.Definition(context.Background(), PositionRequest{
		SQL:     sql,
		Line:    2,
		Column:  8,
		Dialect: "oracle",
		Catalog: sampleCatalog(),
	})
	if !def.Found || def.TargetRange.StartLine != 2 || def.TargetTable != "orders" {
		t.Fatalf("expected definition in statement 2 orders, got %+v", def)
	}

	// Hover on `b` in line 2 col 8 must show orders columns, not users.
	hov := svc.Hover(context.Background(), PositionRequest{
		SQL:     sql,
		Line:    2,
		Column:  8,
		Dialect: "oracle",
		Catalog: sampleCatalog(),
	})
	if !hov.Found || hov.TargetTable != "orders" || !containsStr(hov.Columns, "order_no") {
		t.Fatalf("expected hover for orders alias b, got %+v", hov)
	}

	// Rename `b` -> `ord` in statement 2 must emit edits ONLY on line 2 (never touching statement 1's `b`!).
	ren := svc.Rename(context.Background(), RenameRequest{
		SQL:     sql,
		Line:    2,
		Column:  8,
		NewName: "ord",
		Dialect: "oracle",
	})
	if !ren.Found || len(ren.Edits) != 3 {
		t.Fatalf("expected 3 edits in statement 2 (decl + 2 refs), got %+v", ren)
	}
	for _, e := range ren.Edits {
		if e.Range.StartLine != 2 {
			t.Fatalf("rename leaked into statement 1: %+v", e)
		}
	}
}

func TestUTF16ColumnAccuracyWithCJK(t *testing.T) {
	svc := NewService()
	// `SELECT '中文' AS 备注, u.bad_col FROM users u`
	sql := "SELECT '中文' AS 备注, u.bad_col FROM users u"
	resp := svc.Analyze(context.Background(), AnalyzeRequest{
		SQL:     sql,
		Dialect: "mysql",
		Catalog: sampleCatalog(),
	})
	if len(resp.Diagnostics) == 0 || resp.Diagnostics[0].Code != "unknown_column" {
		t.Fatalf("expected unknown_column diagnostic, got %+v", resp.Diagnostics)
	}
	// Count UTF-16 units before `bad_col`: "SELECT '中文' AS 备注, u." = 21 BMP chars -> column 22!
	if resp.Diagnostics[0].Range.StartColumn != 22 {
		t.Fatalf("expected UTF-16 start column 22, got %d", resp.Diagnostics[0].Range.StartColumn)
	}
}

func TestCodeReviewRegressions(t *testing.T) {
	svc := NewService()

	t.Run("BEGIN transaction does not swallow following statements", func(t *testing.T) {
		sql := "BEGIN;\nSELECT * FROM users b;\nSELECT * FROM orders b WHERE b.;\nCOMMIT;"
		resp := svc.Complete(context.Background(), CompleteRequest{
			SQL:     sql,
			Line:    3,
			Column:  len("SELECT * FROM orders b WHERE b.") + 1,
			Dialect: "postgres",
			Catalog: sampleCatalog(),
		})
		labels := itemLabels(resp.Items)
		if !containsStr(labels, "order_no") || containsStr(labels, "email") {
			t.Fatalf("expected statement 3 orders columns isolated after BEGIN;, got %v", labels)
		}
	})

	t.Run("keyword-named columns after dot or AS, decimal literals, and form alias produce zero false positives", func(t *testing.T) {
		cat := sampleCatalog()
		cat.Tables = append(cat.Tables, CatalogTable{
			Database: "appdb", Name: "forms", ColumnsLoaded: true,
			Columns: []CatalogColumn{
				{Name: "order"}, {Name: "group"}, {Name: "from"}, {Name: "where"}, {Name: "and"}, {Name: "id"},
			},
		})
		cases := []string{
			"SELECT f.order, f.group, f.from, f.where, f.and FROM forms f",
			"SELECT 1. + .5 AS from, f.id form FROM forms f",
			"SELECT appdb.forms.from FROM appdb.forms",
		}
		for _, sql := range cases {
			resp := svc.Analyze(context.Background(), AnalyzeRequest{
				SQL:     sql,
				Dialect: "postgres",
				Catalog: cat,
			})
			if len(resp.Diagnostics) != 0 {
				t.Fatalf("expected zero diagnostics for valid SQL %q, got %+v", sql, resp.Diagnostics)
			}
		}
	})

	t.Run("trailing comma at EOF emits trailing_comma_eof without missing placeholder", func(t *testing.T) {
		resp := svc.Analyze(context.Background(), AnalyzeRequest{
			SQL:     "SELECT id,",
			Dialect: "mysql",
		})
		if !hasDiagCode(resp.Diagnostics, "trailing_comma_eof") {
			t.Fatalf("expected trailing_comma_eof, got %+v", resp.Diagnostics)
		}
	})

	t.Run("comma-separated FROM list recognizes table-source qualifier completion", func(t *testing.T) {
		sql := "SELECT * FROM users u, appdb."
		resp := svc.Complete(context.Background(), CompleteRequest{
			SQL:     sql,
			Line:    1,
			Column:  len(sql) + 1,
			Dialect: "mysql",
			Catalog: sampleCatalog(),
		})
		labels := itemLabels(resp.Items)
		if !containsStr(labels, "orders") || !containsStr(labels, "users") {
			t.Fatalf("expected tables in comma-separated FROM qualifier `appdb.`, got %v", labels)
		}
	})

	t.Run("hover response populates structured Name field", func(t *testing.T) {
		hov := svc.Hover(context.Background(), PositionRequest{
			SQL:     "SELECT b.order_no FROM orders b",
			Line:    1,
			Column:  8,
			Dialect: "mysql",
			Catalog: sampleCatalog(),
		})
		if !hov.Found || hov.Name != "b" {
			t.Fatalf("expected structured hover Name='b', got %+v", hov)
		}
	})

	t.Run("SQL Server db..table, WITH (NOLOCK), and SELECT INTO produce zero false positives and resolve alias columns", func(t *testing.T) {
		cat := CatalogSnapshot{
			CurrentDatabase: "OtherDB",
			CurrentSchema:   "dbo",
			VisibleDBs:      []string{"OtherDB", "LeYanERP"},
			TablesLoaded:    true,
			Tables: []CatalogTable{
				{
					Database:      "LeYanERP",
					Schema:        "dbo",
					Name:          "Tb_DictionaryType",
					Kind:          "table",
					ColumnsLoaded: true,
					Columns: []CatalogColumn{
						{Name: "ID", Type: "int"},
						{Name: "Dictionary_key", Type: "nvarchar(64)"},
						{Name: "Dictionary_value", Type: "nvarchar(128)"},
						{Name: "Dictionary_Code", Type: "nvarchar(64)"},
						{Name: "Is_enable", Type: "bit"},
					},
				},
			},
		}
		sql := strings.Join([]string{
			"WITH tempDictionary AS (",
			"  SELECT",
			"    t1.Dictionary_value,",
			"    t1.Dictionary_Code,",
			"    t1.ID",
			"  FROM",
			"    LeYanERP..Tb_DictionaryType t1",
			"  WITH",
			"    (nolock)",
			"    LEFT JOIN LeYanERP..Tb_DictionaryType t2",
			"  WITH",
			"    (nolock) ON t1.Dictionary_key = t2.ID",
			"  WHERE",
			"    t2.Dictionary_value = '发货条件'",
			"    AND t1.Is_enable = 1",
			"    AND t2.Is_enable = 1",
			")",
			"SELECT DISTINCT",
			"  Catalog_No,",
			"  DeliveryConditionAbroad",
			"INTO dbo.TempExportResult",
			"FROM tempDictionary",
		}, "\n")

		resp := svc.Analyze(context.Background(), AnalyzeRequest{
			SQL:     sql,
			Dialect: "sqlserver",
			Catalog: cat,
		})
		if len(resp.Diagnostics) != 0 {
			t.Fatalf("expected zero diagnostics for valid SQL Server db..table + WITH (nolock) + SELECT INTO query, got %+v", resp.Diagnostics)
		}

		// Also verify top-level (depth=0) query with line-leading `WITH (nolock)` does not split statement and completes t1./t2.
		topLevel := strings.Join([]string{
			"SELECT t1.ID",
			"FROM LeYanERP..Tb_DictionaryType t1",
			"WITH (nolock)",
			"LEFT JOIN LeYanERP..Tb_DictionaryType (nolock) t2 ON t1.Dictionary_key = t2.ID",
			"WHERE t1.",
		}, "\n")
		comp := svc.Complete(context.Background(), CompleteRequest{
			SQL:     topLevel,
			Line:    5,
			Column:  len("WHERE t1.") + 1,
			Dialect: "sqlserver",
			Catalog: cat,
		})
		labels := itemLabels(comp.Items)
		if !containsStr(labels, "Dictionary_value") || !containsStr(labels, "Is_enable") {
			t.Fatalf("expected t1. columns from LeYanERP..Tb_DictionaryType, got %v", labels)
		}

		// Verify multi-statement T-SQL script with IF...BEGIN...END, #temp table, @tableVar, UPDATE alias FROM, and db..fn(...).
		tsqlScript := strings.Join([]string{
			"IF OBJECT_ID('tempdb..#tempProductAbroad') IS NOT NULL",
			"BEGIN",
			"  DROP TABLE #tempProductAbroad",
			"END",
			"",
			"SELECT DISTINCT t1.ID, LeYanERP..fn_GetVal(t1.ID) AS Val",
			"INTO #tempProductAbroad",
			"FROM LeYanERP..Tb_DictionaryType t1 WITH (nolock)",
			"",
			"SELECT a.ID, c.Val",
			"FROM LeYanERP..Tb_DictionaryType a WITH (nolock)",
			"LEFT JOIN #tempProductAbroad c ON a.ID = c.ID",
			"LEFT JOIN @tmpVar v ON a.ID = v.ID",
			"WHERE a.Is_enable = 1",
			"",
			"UPDATE a",
			"SET a.Is_enable = 0",
			"FROM LeYanERP..Tb_DictionaryType a",
			"WHERE a.ID = 1",
		}, "\n")
		scriptResp := svc.Analyze(context.Background(), AnalyzeRequest{
			SQL:     tsqlScript,
			Dialect: "sqlserver",
			Catalog: cat,
		})
		if len(scriptResp.Diagnostics) != 0 {
			t.Fatalf("expected zero diagnostics for valid T-SQL temp table / table var / IF BEGIN END / UPDATE alias script, got %+v", scriptResp.Diagnostics)
		}

		// Verify schema-prefixed catalog entry (`dbo.SalesOrderDetail` in Name) also matches bare `SalesOrderDetail`.
		prefixedCat := CatalogSnapshot{
			CurrentDatabase: "LeYanERP",
			CurrentSchema:   "dbo",
			TablesLoaded:    true,
			Tables: []CatalogTable{
				{Database: "LeYanERP", Name: "dbo.SplitTask", Kind: "table"},
				{Database: "LeYanERP", Name: "dbo.SalesOrderDetail", Kind: "table"},
			},
		}
		prefixedResp := svc.Analyze(context.Background(), AnalyzeRequest{
			SQL:     "SELECT a.ID FROM SplitTask a WITH (nolock) LEFT JOIN SalesOrderDetail b WITH (nolock) ON a.ID = b.ID",
			Dialect: "sqlserver",
			Catalog: prefixedCat,
		})
		if len(prefixedResp.Diagnostics) != 0 {
			t.Fatalf("expected zero diagnostics when catalog carries dbo-prefixed names, got %+v", prefixedResp.Diagnostics)
		}
	})
}

func itemLabels(items []CompletionItem) []string {
	out := make([]string, 0, len(items))
	for _, it := range items {
		out = append(out, it.Label)
	}
	return out
}

func containsStr(list []string, target string) bool {
	for _, s := range list {
		if s == target {
			return true
		}
	}
	return false
}

func hasDiagCode(diags []Diagnostic, code string) bool {
	for _, d := range diags {
		if d.Code == code {
			return true
		}
	}
	return false
}
