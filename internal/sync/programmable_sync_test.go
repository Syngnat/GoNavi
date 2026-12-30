package sync

import (
	"context"
	"errors"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

type progFakeDB struct {
	queryHandler func(sql string) ([]map[string]interface{}, error)
	execHandler  func(sql string) error
	createStmt   map[string]string
	execHistory  []string
}

func (f *progFakeDB) Connect(connection.ConnectionConfig) error { return nil }
func (f *progFakeDB) Close() error                              { return nil }
func (f *progFakeDB) Ping() error                               { return nil }
func (f *progFakeDB) Query(sql string) ([]map[string]interface{}, []string, error) {
	if f.queryHandler == nil {
		return nil, nil, nil
	}
	rows, err := f.queryHandler(sql)
	return rows, nil, err
}
func (f *progFakeDB) Exec(sql string) (int64, error) {
	f.execHistory = append(f.execHistory, sql)
	if f.execHandler != nil {
		if err := f.execHandler(sql); err != nil {
			return 0, err
		}
	}
	return 1, nil
}
func (f *progFakeDB) GetDatabases() ([]string, error)                                    { return nil, nil }
func (f *progFakeDB) GetTables(string) ([]string, error)                                 { return nil, nil }
func (f *progFakeDB) GetColumns(string, string) ([]connection.ColumnDefinition, error)   { return nil, nil }
func (f *progFakeDB) GetAllColumns(string) ([]connection.ColumnDefinitionWithTable, error) { return nil, nil }
func (f *progFakeDB) GetIndexes(string, string) ([]connection.IndexDefinition, error)    { return nil, nil }
func (f *progFakeDB) GetForeignKeys(string, string) ([]connection.ForeignKeyDefinition, error) {
	return nil, nil
}
func (f *progFakeDB) GetTriggers(string, string) ([]connection.TriggerDefinition, error) { return nil, nil }
func (f *progFakeDB) GetCreateStatement(_ string, name string) (string, error) {
	if ddl, ok := f.createStmt[name]; ok {
		return ddl, nil
	}
	return "", errors.New("not found")
}

func TestResolveProgrammableObjectCapability_AllDatabasesCoverage(t *testing.T) {
	cases := []struct {
		name           string
		source         connection.ConnectionConfig
		target         connection.ConnectionConfig
		wantViews      bool
		wantFunctions  bool
		wantProcedures bool
		wantTriggers   bool
		wantCross      bool
	}{
		{"mysql_to_mysql", connection.ConnectionConfig{Type: "mysql"}, connection.ConnectionConfig{Type: "mysql"}, true, true, true, true, false},
		{"mysql_to_mariadb", connection.ConnectionConfig{Type: "mysql"}, connection.ConnectionConfig{Type: "mariadb"}, true, true, true, true, false},
		{"mysql_to_oceanbase_mysql", connection.ConnectionConfig{Type: "mysql"}, connection.ConnectionConfig{Type: "oceanbase"}, true, true, true, true, false},
		{"mysql_to_tidb", connection.ConnectionConfig{Type: "mysql"}, connection.ConnectionConfig{Type: "tidb"}, true, false, false, false, false},
		{"mysql_to_gbase8a", connection.ConnectionConfig{Type: "mysql"}, connection.ConnectionConfig{Type: "gbase8a"}, true, true, true, false, false},
		{"doris_to_doris", connection.ConnectionConfig{Type: "doris"}, connection.ConnectionConfig{Type: "diros"}, true, false, false, false, false},
		{"starrocks_to_starrocks", connection.ConnectionConfig{Type: "starrocks"}, connection.ConnectionConfig{Type: "starrocks"}, true, false, false, false, false},
		{"greptimedb_to_greptimedb", connection.ConnectionConfig{Type: "greptimedb"}, connection.ConnectionConfig{Type: "greptimedb"}, true, false, false, false, false},
		{"postgres_to_postgres", connection.ConnectionConfig{Type: "postgres"}, connection.ConnectionConfig{Type: "postgres"}, true, true, true, true, false},
		{"postgres_to_kingbase", connection.ConnectionConfig{Type: "postgres"}, connection.ConnectionConfig{Type: "kingbase"}, true, true, true, true, false},
		{"opengauss_to_gaussdb", connection.ConnectionConfig{Type: "opengauss"}, connection.ConnectionConfig{Type: "gaussdb"}, true, true, true, true, false},
		{"gbase8c_to_vastbase", connection.ConnectionConfig{Type: "gbase8c"}, connection.ConnectionConfig{Type: "vastbase"}, true, true, true, true, false},
		{"highgo_to_timescaledb", connection.ConnectionConfig{Type: "highgo"}, connection.ConnectionConfig{Type: "timescaledb"}, true, true, true, true, false},
		{"cockroachdb_to_postgres", connection.ConnectionConfig{Type: "cockroachdb"}, connection.ConnectionConfig{Type: "postgres"}, true, true, false, false, false},
		{"kwdb_to_postgres", connection.ConnectionConfig{Type: "kwdb"}, connection.ConnectionConfig{Type: "postgres"}, true, true, true, true, false},
		{"oracle_to_oracle", connection.ConnectionConfig{Type: "oracle"}, connection.ConnectionConfig{Type: "oracle"}, true, true, true, true, false},
		{"oracle_to_yashandb", connection.ConnectionConfig{Type: "oracle"}, connection.ConnectionConfig{Type: "yashandb"}, true, true, true, true, false},
		{"oracle_to_oceanbase_oracle", connection.ConnectionConfig{Type: "oracle"}, connection.ConnectionConfig{Type: "oceanbase", OceanBaseProtocol: "oracle"}, true, true, true, true, false},
		{"dameng_to_dameng", connection.ConnectionConfig{Type: "dameng"}, connection.ConnectionConfig{Type: "dameng"}, true, true, true, true, false},
		{"oracle_to_dameng_cross_compat", connection.ConnectionConfig{Type: "oracle"}, connection.ConnectionConfig{Type: "dameng"}, true, true, true, true, true},
		{"sqlserver_to_sqlserver", connection.ConnectionConfig{Type: "sqlserver"}, connection.ConnectionConfig{Type: "sqlserver"}, true, true, true, true, false},
		{"sqlite_to_sqlite", connection.ConnectionConfig{Type: "sqlite"}, connection.ConnectionConfig{Type: "sqlite"}, true, false, false, true, false},
		{"duckdb_to_duckdb", connection.ConnectionConfig{Type: "duckdb"}, connection.ConnectionConfig{Type: "duckdb"}, true, true, false, false, false},
		{"clickhouse_to_clickhouse", connection.ConnectionConfig{Type: "clickhouse"}, connection.ConnectionConfig{Type: "clickhouse"}, true, true, false, false, false},
		{"hive_to_hive", connection.ConnectionConfig{Type: "hive"}, connection.ConnectionConfig{Type: "hive"}, true, false, false, false, false},
		{"firebird_to_firebird", connection.ConnectionConfig{Type: "firebird"}, connection.ConnectionConfig{Type: "firebird"}, true, true, true, true, false},
		{"gbase8s_to_gbase8s", connection.ConnectionConfig{Type: "gbase8s"}, connection.ConnectionConfig{Type: "gbase8s"}, true, true, true, true, false},
		{"iris_to_cache", connection.ConnectionConfig{Type: "iris"}, connection.ConnectionConfig{Type: "cache"}, true, true, true, true, false},
		{"trino_to_trino", connection.ConnectionConfig{Type: "trino"}, connection.ConnectionConfig{Type: "trino"}, true, false, false, false, false},
		{"trino_to_presto_readonly", connection.ConnectionConfig{Type: "trino"}, connection.ConnectionConfig{Type: "presto"}, false, false, false, false, false},
		{"questdb_to_questdb", connection.ConnectionConfig{Type: "questdb"}, connection.ConnectionConfig{Type: "questdb"}, true, false, false, false, false},
		{"mysql_to_postgres_cross", connection.ConnectionConfig{Type: "mysql"}, connection.ConnectionConfig{Type: "postgres"}, true, false, false, false, true},
		{"sqlserver_to_oracle_cross", connection.ConnectionConfig{Type: "sqlserver"}, connection.ConnectionConfig{Type: "oracle"}, true, false, false, false, true},
		{"tdengine_unsupported", connection.ConnectionConfig{Type: "tdengine"}, connection.ConnectionConfig{Type: "tdengine"}, false, false, false, false, false},
		{"mongodb_unsupported", connection.ConnectionConfig{Type: "mongodb"}, connection.ConnectionConfig{Type: "mongodb"}, false, false, false, false, false},
		{"redis_unsupported", connection.ConnectionConfig{Type: "redis"}, connection.ConnectionConfig{Type: "redis"}, false, false, false, false, false},
		{"elasticsearch_unsupported", connection.ConnectionConfig{Type: "elasticsearch"}, connection.ConnectionConfig{Type: "elasticsearch"}, false, false, false, false, false},
		{"elastic_alias_unsupported", connection.ConnectionConfig{Type: "elastic"}, connection.ConnectionConfig{Type: "elastic"}, false, false, false, false, false},
		{"kafka_unsupported", connection.ConnectionConfig{Type: "kafka"}, connection.ConnectionConfig{Type: "kafka"}, false, false, false, false, false},
		{"apache_kafka_alias_unsupported", connection.ConnectionConfig{Type: "apache-kafka"}, connection.ConnectionConfig{Type: "apache_kafka"}, false, false, false, false, false},
		{"nacos_unsupported", connection.ConnectionConfig{Type: "nacos"}, connection.ConnectionConfig{Type: "nacos"}, false, false, false, false, false},
		{"jvm_unsupported", connection.ConnectionConfig{Type: "jvm"}, connection.ConnectionConfig{Type: "jvm"}, false, false, false, false, false},
		{"cassandra_unsupported", connection.ConnectionConfig{Type: "cassandra"}, connection.ConnectionConfig{Type: "cassandra"}, false, false, false, false, false},
		{"memcached_unsupported", connection.ConnectionConfig{Type: "memcached"}, connection.ConnectionConfig{Type: "memcached"}, false, false, false, false, false},
		{"hbase_unsupported", connection.ConnectionConfig{Type: "hbase"}, connection.ConnectionConfig{Type: "hbase"}, false, false, false, false, false},
		{"unknown_non_custom_fail_closed", connection.ConnectionConfig{Type: "unknown_middleware"}, connection.ConnectionConfig{Type: "unknown_middleware"}, false, false, false, false, false},
		{"custom_sql_allowed", connection.ConnectionConfig{Type: "custom", Driver: "custom_sql"}, connection.ConnectionConfig{Type: "custom", Driver: "custom_sql"}, true, true, true, true, false},
		{"custom_redis_blocked", connection.ConnectionConfig{Type: "custom", Driver: "redis"}, connection.ConnectionConfig{Type: "custom", Driver: "redis"}, false, false, false, false, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := ResolveProgrammableObjectCapability(tc.source, tc.target)
			if got.Views != tc.wantViews || got.Functions != tc.wantFunctions ||
				got.Procedures != tc.wantProcedures || got.Triggers != tc.wantTriggers ||
				got.CrossDialect != tc.wantCross {
				t.Fatalf("unexpected capability for %s: got %+v", tc.name, got)
			}
		})
	}
}

func TestBuildProgrammableApplyStatements_MySQLDefinerSchemaAndTriggerRename(t *testing.T) {
	viewDDL := "CREATE ALGORITHM=UNDEFINED DEFINER=`root`@`%` SQL SECURITY DEFINER VIEW `v_orders` AS select `src_db`.`orders`.`id` AS `id`, 'src_db.orders' AS `literal_tag` from `src_db`.`orders`"
	stmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindView, Schema: "src_db", Name: "v_orders"},
		RawDDL:         viewDDL,
		SourceDialect:  "mysql",
		TargetDialect:  "mysql",
		SourceSchema:   "src_db",
		TargetSchema:   "tgt_db",
		ConflictPolicy: ProgrammableConflictReplace,
		StripDefiner:   true,
	})
	if err != nil {
		t.Fatalf("rewrite view failed: %v", err)
	}
	if len(stmts) != 1 {
		t.Fatalf("expected 1 CREATE OR REPLACE VIEW statement, got %d: %v", len(stmts), stmts)
	}
	got := stmts[0]
	if strings.Contains(strings.ToUpper(got), "DEFINER=") {
		t.Fatalf("expected DEFINER to be stripped: %s", got)
	}
	if !strings.Contains(got, "CREATE OR REPLACE VIEW `tgt_db`.`v_orders`") {
		t.Fatalf("expected target qualified view header: %s", got)
	}
	if !strings.Contains(got, "`tgt_db`.`orders`") {
		t.Fatalf("expected source DB qualifier rewritten to target DB: %s", got)
	}
	if !strings.Contains(got, "'src_db.orders'") {
		t.Fatalf("string literal must not be rewritten: %s", got)
	}

	trigDDL := "CREATE DEFINER=`admin`@`localhost` TRIGGER `trg_orders_ins` AFTER INSERT ON `orders` FOR EACH ROW INSERT INTO `src_db`.`audit` VALUES (NEW.id)"
	trigStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindTrigger, Schema: "src_db", Name: "trg_orders_ins", TableName: "orders"},
		RawDDL:         trigDDL,
		SourceDialect:  "mysql",
		TargetDialect:  "mysql",
		SourceSchema:   "src_db",
		TargetSchema:   "tgt_db",
		ConflictPolicy: ProgrammableConflictReplace,
		StripDefiner:   true,
		TableRenames:   map[string]string{"orders": "orders_v2"},
	})
	if err != nil {
		t.Fatalf("rewrite trigger failed: %v", err)
	}
	if len(trigStmts) != 2 || trigStmts[0] != "DROP TRIGGER IF EXISTS `tgt_db`.`trg_orders_ins`" {
		t.Fatalf("expected DROP + CREATE trigger statements, got %v", trigStmts)
	}
	if !strings.Contains(trigStmts[1], "ON `tgt_db`.`orders_v2`") {
		t.Fatalf("expected trigger ON target renamed table: %s", trigStmts[1])
	}
}

func TestBuildProgrammableApplyStatements_CrossDialectViewTranslation(t *testing.T) {
	stmts, warnings, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindView, Schema: "src_db", Name: "v_active"},
		RawDDL:         "CREATE VIEW `v_active` AS SELECT `id`, `name`, '`literal`' FROM `src_db`.`users` WHERE `active` = 1",
		SourceDialect:  "mysql",
		TargetDialect:  "postgres",
		SourceSchema:   "src_db",
		TargetSchema:   "public",
		ConflictPolicy: ProgrammableConflictReplace,
		StripDefiner:   true,
	})
	if err != nil {
		t.Fatalf("cross-dialect view failed: %v", err)
	}
	if len(warnings) == 0 {
		t.Fatalf("expected cross-dialect warning")
	}
	got := stmts[0]
	if !strings.Contains(got, `CREATE OR REPLACE VIEW "public"."v_active" AS`) {
		t.Fatalf("expected PG CREATE OR REPLACE VIEW: %s", got)
	}
	if !strings.Contains(got, `"public"."users"`) || !strings.Contains(got, `'`+"`literal`"+`'`) {
		t.Fatalf("expected PG quoted identifiers and preserved literal: %s", got)
	}
}

func TestBuildProgrammableApplyStatements_SQLServerOracleSQLite(t *testing.T) {
	// SQL Server procedure emits separate IF OBJECT_ID DROP + CREATE statements
	mssqlStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindProcedure, Schema: "src", Name: "sp_sync"},
		RawDDL:         "CREATE PROCEDURE [src].[sp_sync] AS BEGIN SELECT 1; END",
		SourceDialect:  "sqlserver",
		TargetDialect:  "sqlserver",
		SourceSchema:   "src",
		TargetSchema:   "dbo",
		ConflictPolicy: ProgrammableConflictReplace,
	})
	if err != nil {
		t.Fatalf("mssql proc failed: %v", err)
	}
	if len(mssqlStmts) != 2 || !strings.Contains(mssqlStmts[0], "IF OBJECT_ID") || !strings.Contains(mssqlStmts[1], "[dbo].[sp_sync]") {
		t.Fatalf("unexpected sqlserver statements: %v", mssqlStmts)
	}

	// Oracle EDITIONABLE trigger keeps PL/SQL semicolon & uses CREATE OR REPLACE
	oracleStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindTrigger, Schema: "SRC", Name: "TRG_LOG", TableName: "ORDERS"},
		RawDDL:         "CREATE OR REPLACE EDITIONABLE TRIGGER \"SRC\".\"TRG_LOG\" BEFORE INSERT ON \"SRC\".\"ORDERS\" FOR EACH ROW BEGIN NULL; END;\n/",
		SourceDialect:  "oracle",
		TargetDialect:  "oracle",
		SourceSchema:   "SRC",
		TargetSchema:   "TGT",
		ConflictPolicy: ProgrammableConflictReplace,
	})
	if err != nil {
		t.Fatalf("oracle trigger failed: %v", err)
	}
	if len(oracleStmts) != 1 || !strings.HasSuffix(oracleStmts[0], "END;") || !strings.Contains(oracleStmts[0], `"TGT"."TRG_LOG"`) {
		t.Fatalf("unexpected oracle trigger DDL: %v", oracleStmts)
	}

	// SQLite view emits DROP VIEW IF EXISTS + CREATE VIEW
	sqliteStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindView, Name: "v_items"},
		RawDDL:         "CREATE VIEW v_items AS SELECT id FROM items;",
		SourceDialect:  "sqlite",
		TargetDialect:  "sqlite",
		ConflictPolicy: ProgrammableConflictReplace,
	})
	if err != nil {
		t.Fatalf("sqlite view failed: %v", err)
	}
	if len(sqliteStmts) != 2 || sqliteStmts[0] != `DROP VIEW IF EXISTS "v_items"` {
		t.Fatalf("unexpected sqlite statements: %v", sqliteStmts)
	}
}

func TestSyncProgrammableObjectsContext_DependencyOrderAndMultiPass_Postgres(t *testing.T) {
	sourceDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			switch {
			case strings.Contains(sql, "p.prokind = 'f'"):
				// Intentionally return fn_b before fn_a (alphabetical reverse of dependency) + overloaded fn_a
				return []map[string]interface{}{
					{
						"schema_name":   "src",
						"object_name":   "fn_b",
						"identity_args": "integer",
						"definition":    "CREATE OR REPLACE FUNCTION src.fn_b(x integer) RETURNS integer LANGUAGE sql AS $$ SELECT src.fn_a(x) + 1 $$",
					},
					{
						"schema_name":   "src",
						"object_name":   "fn_a",
						"identity_args": "integer",
						"definition":    "CREATE OR REPLACE FUNCTION src.fn_a(x integer) RETURNS integer LANGUAGE sql AS $$ SELECT x * 2 $$",
					},
					{
						"schema_name":   "src",
						"object_name":   "fn_a",
						"identity_args": "text",
						"definition":    "CREATE OR REPLACE FUNCTION src.fn_a(x text) RETURNS text LANGUAGE sql AS $$ SELECT upper(x) $$",
					},
				}, nil
			case strings.Contains(sql, "p.prokind = 'p'"):
				return []map[string]interface{}{
					{
						"schema_name":   "src",
						"object_name":   "sp_refresh",
						"identity_args": "",
						"definition":    "CREATE OR REPLACE PROCEDURE src.sp_refresh() LANGUAGE sql AS $$ SELECT src.fn_b(1) $$",
					},
				}, nil
			case strings.Contains(sql, "c.relkind = 'v'"):
				// Intentionally return v_level2 before v_level1
				return []map[string]interface{}{
					{
						"schema_name": "src",
						"object_name": "v_level2",
						"definition":  "SELECT id FROM src.v_level1",
					},
					{
						"schema_name": "src",
						"object_name": "v_level1",
						"definition":  "SELECT id FROM src.orders",
					},
				}, nil
			case strings.Contains(sql, "c.relkind = 'm'"):
				return nil, nil
			case strings.Contains(sql, "pg_trigger"):
				return []map[string]interface{}{
					{
						"schema_name": "src",
						"table_name":  "orders",
						"object_name": "trg_orders_audit",
						"definition":  "CREATE TRIGGER trg_orders_audit AFTER INSERT ON src.orders FOR EACH ROW EXECUTE FUNCTION src.fn_a(1)",
					},
				}, nil
			default:
				return nil, nil
			}
		},
	}

	targetDB := &progFakeDB{}
	outcome, err := SyncProgrammableObjectsContext(
		context.Background(),
		sourceDB,
		targetDB,
		ProgrammableSyncRequest{
			SourceConfig: connection.ConnectionConfig{Type: "postgres"},
			TargetConfig: connection.ConnectionConfig{Type: "kingbase"},
			SourceSchema: "src",
			TargetSchema: "tgt",
			Options: &ProgrammableObjectOptions{
				IncludeViews:      true,
				IncludeFunctions:  true,
				IncludeProcedures: true,
				IncludeTriggers:   true,
				ConflictPolicy:    ProgrammableConflictReplace,
			},
		},
		nil,
	)
	if err != nil {
		t.Fatalf("sync programmable objects failed: %v", err)
	}
	if outcome.Synced != 7 || outcome.Failed != 0 {
		t.Fatalf("expected 7 synced objects (3 funcs + 1 proc + 2 views + 1 trigger), got %+v", outcome)
	}

	findIdx := func(substr string) int {
		for idx, sql := range targetDB.execHistory {
			if strings.Contains(sql, substr) {
				return idx
			}
		}
		return -1
	}

	idxFnA := findIdx(`FUNCTION "tgt"."fn_a"(x integer)`)
	idxFnB := findIdx(`FUNCTION "tgt"."fn_b"`)
	idxProc := findIdx(`PROCEDURE "tgt"."sp_refresh"`)
	idxV1 := findIdx(`VIEW "tgt"."v_level1"`)
	idxV2 := findIdx(`VIEW "tgt"."v_level2"`)
	idxDropTrig := findIdx(`DROP TRIGGER IF EXISTS "trg_orders_audit" ON "tgt"."orders"`)
	idxCreateTrig := findIdx(`CREATE TRIGGER "trg_orders_audit"`)

	if idxFnA < 0 || idxFnB < 0 || idxProc < 0 || idxV1 < 0 || idxV2 < 0 || idxDropTrig < 0 || idxCreateTrig < 0 {
		t.Fatalf("missing expected statements in exec history:\n%s", strings.Join(targetDB.execHistory, "\n---\n"))
	}
	if !(idxFnA < idxFnB && idxFnB < idxProc && idxProc < idxV1 && idxV1 < idxV2 && idxV2 < idxDropTrig && idxDropTrig < idxCreateTrig) {
		t.Fatalf("unexpected dependency order: fnA=%d fnB=%d proc=%d v1=%d v2=%d dropTrig=%d createTrig=%d",
			idxFnA, idxFnB, idxProc, idxV1, idxV2, idxDropTrig, idxCreateTrig)
	}
}

func TestSyncProgrammableObjectsContext_SkipExistingAndMultiPassRetry(t *testing.T) {
	sourceDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			if strings.Contains(sql, "type = 'view'") {
				// v_a is alphabetically before v_z and does not literally mention "v_z" in its DDL,
				// forcing pass 1 to try v_a first, fail, succeed on v_z, and converge v_a on pass 2.
				return []map[string]interface{}{
					{"name": "v_existing", "sql": "CREATE VIEW v_existing AS SELECT 1"},
					{"name": "v_a", "sql": "CREATE VIEW v_a AS SELECT 1 AS id"},
					{"name": "v_z", "sql": "CREATE VIEW v_z AS SELECT 2 AS id"},
				}, nil
			}
			return nil, nil
		},
	}

	vzCreated := false
	vaAttempts := 0
	targetDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			if strings.Contains(sql, "type = 'view'") {
				return []map[string]interface{}{
					{"name": "v_existing", "sql": "CREATE VIEW v_existing AS SELECT 1"},
				}, nil
			}
			return nil, nil
		},
		execHandler: func(sql string) error {
			if strings.Contains(sql, "CREATE VIEW v_a") {
				vaAttempts++
				if !vzCreated {
					return errors.New("no such table: prerequisite_from_v_z")
				}
			}
			if strings.Contains(sql, "CREATE VIEW v_z") {
				vzCreated = true
			}
			return nil
		},
	}

	outcome, err := SyncProgrammableObjectsContext(
		context.Background(),
		sourceDB,
		targetDB,
		ProgrammableSyncRequest{
			SourceConfig: connection.ConnectionConfig{Type: "sqlite"},
			TargetConfig: connection.ConnectionConfig{Type: "sqlite"},
			Options: &ProgrammableObjectOptions{
				IncludeViews:   true,
				ConflictPolicy: ProgrammableConflictSkipExisting,
			},
		},
		nil,
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if outcome.Synced != 2 || outcome.Skipped != 1 {
		t.Fatalf("expected 2 synced + 1 skipped, got %+v", outcome)
	}
	if vaAttempts != 2 {
		t.Fatalf("expected v_a to genuinely retry across 2 passes, got %d attempt(s)", vaAttempts)
	}
}

func TestAnalyzeProgrammableObjectsContext_FirebirdAndGBase8s(t *testing.T) {
	fbSource := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			switch {
			case strings.Contains(sql, "RDB$RELATIONS"):
				return []map[string]interface{}{{"object_name": "V_SALES"}}, nil
			case strings.Contains(sql, "RDB$PROCEDURES"):
				return []map[string]interface{}{{"object_name": "SP_CALC"}}, nil
			default:
				return nil, nil
			}
		},
		createStmt: map[string]string{
			"V_SALES": `CREATE VIEW "V_SALES" ("ID") AS SELECT ID FROM SALES;`,
			"SP_CALC": `CREATE OR ALTER PROCEDURE "SP_CALC" AS BEGIN END`,
		},
	}
	fbTarget := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			if strings.Contains(sql, "RDB$RELATIONS") {
				return []map[string]interface{}{{"object_name": "V_SALES"}}, nil
			}
			return nil, nil
		},
		createStmt: map[string]string{
			"V_SALES": `CREATE VIEW "V_SALES" ("ID") AS SELECT ID FROM SALES;`,
		},
	}

	diffs, err := AnalyzeProgrammableObjectsContext(
		context.Background(),
		fbSource,
		fbTarget,
		ProgrammableSyncRequest{
			SourceConfig: connection.ConnectionConfig{Type: "firebird"},
			TargetConfig: connection.ConnectionConfig{Type: "firebird"},
			Options: &ProgrammableObjectOptions{
				IncludeViews:      true,
				IncludeProcedures: true,
			},
		},
	)
	if err != nil {
		t.Fatalf("firebird analyze failed: %v", err)
	}
	if len(diffs) != 2 {
		t.Fatalf("expected 2 firebird diffs, got %+v", diffs)
	}
	statusByName := make(map[string]string, len(diffs))
	for _, d := range diffs {
		statusByName[d.Name] = d.Status
	}
	if statusByName["V_SALES"] != "identical" || statusByName["SP_CALC"] != "missing_in_target" {
		t.Fatalf("unexpected firebird statuses: %+v", statusByName)
	}

	// Real GBase 8s test: must not emit dot-qualified "db"."obj" in CREATE or DROP.
	gbaseSource := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			switch {
			case strings.Contains(sql, "systables"):
				return []map[string]interface{}{{"object_name": "v_gbase"}}, nil
			case strings.Contains(sql, "sysprocedures") && strings.Contains(sql, "isproc = 't'"):
				return []map[string]interface{}{{"object_name": "sp_gbase"}}, nil
			default:
				return nil, nil
			}
		},
		createStmt: map[string]string{
			"v_gbase":  `CREATE VIEW v_gbase AS SELECT id FROM orders`,
			"sp_gbase": `CREATE PROCEDURE sp_gbase() END PROCEDURE;`,
		},
	}
	gbaseTarget := &progFakeDB{}
	gbaseDiffs, err := AnalyzeProgrammableObjectsContext(
		context.Background(),
		gbaseSource,
		gbaseTarget,
		ProgrammableSyncRequest{
			SourceConfig:   connection.ConnectionConfig{Type: "gbase8s"},
			TargetConfig:   connection.ConnectionConfig{Type: "gbase8s"},
			SourceDatabase: "srcdb",
			TargetDatabase: "tgtdb",
			Options: &ProgrammableObjectOptions{
				IncludeViews:      true,
				IncludeProcedures: true,
			},
		},
	)
	if err != nil {
		t.Fatalf("gbase8s analyze failed: %v", err)
	}
	if len(gbaseDiffs) != 2 {
		t.Fatalf("expected 2 gbase8s diffs, got %+v", gbaseDiffs)
	}
	for _, diff := range gbaseDiffs {
		for _, stmt := range diff.Statements {
			if strings.Contains(stmt, `"tgtdb".`) {
				t.Fatalf("gbase8s statement must not use dot schema qualification: %s", stmt)
			}
		}
	}
}

func TestBuildProgrammableApplyStatements_BackslashEscapingAndLeadingComments(t *testing.T) {
	// Non-MySQL (Postgres) single-quoted literal ending in backslash must NOT swallow following SQL.
	pgDDL := `CREATE OR REPLACE VIEW src.v_paths AS SELECT 'C:\' AS root_dir, src.files.path FROM src.files`
	pgStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindView, Schema: "src", Name: "v_paths"},
		RawDDL:         pgDDL,
		SourceDialect:  "postgres",
		TargetDialect:  "postgres",
		SourceSchema:   "src",
		TargetSchema:   "tgt",
		ConflictPolicy: ProgrammableConflictReplace,
	})
	if err != nil {
		t.Fatalf("pg backslash rewrite failed: %v", err)
	}
	if !strings.Contains(pgStmts[0], `'C:\'`) || !strings.Contains(pgStmts[0], `"tgt".files`) {
		t.Fatalf("expected PG literal preserved and trailing schema rewritten, got: %s", pgStmts[0])
	}

	// MySQL escaped quote inside literal must NOT be rewritten.
	mysqlDDL := "CREATE VIEW `v_esc` AS SELECT 'it\\'s src_db.orders' AS note, `src_db`.`orders`.`id` FROM `src_db`.`orders`"
	mysqlStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindView, Schema: "src_db", Name: "v_esc"},
		RawDDL:         mysqlDDL,
		SourceDialect:  "mysql",
		TargetDialect:  "postgres",
		SourceSchema:   "src_db",
		TargetSchema:   "public",
		ConflictPolicy: ProgrammableConflictReplace,
	})
	if err != nil {
		t.Fatalf("mysql->pg escaped quote rewrite failed: %v", err)
	}
	if !strings.Contains(mysqlStmts[0], `'it\'s src_db.orders'`) || !strings.Contains(mysqlStmts[0], `"public"."orders"`) {
		t.Fatalf("expected MySQL escaped literal preserved and table schema rewritten, got: %s", mysqlStmts[0])
	}

	// SQL Server leading comments + CREATE PROC abbreviation.
	mssqlDDL := "-- header comment\n/* block */\nCREATE PROC [src].[sp_fast] AS BEGIN SELECT 1; END"
	mssqlStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindProcedure, Schema: "src", Name: "sp_fast"},
		RawDDL:         mssqlDDL,
		SourceDialect:  "sqlserver",
		TargetDialect:  "sqlserver",
		SourceSchema:   "src",
		TargetSchema:   "dbo",
		ConflictPolicy: ProgrammableConflictReplace,
	})
	if err != nil {
		t.Fatalf("mssql leading comment PROC failed: %v", err)
	}
	if len(mssqlStmts) != 2 || !strings.Contains(mssqlStmts[1], "CREATE PROC [dbo].[sp_fast]") {
		t.Fatalf("expected CREATE PROC target schema rewritten, got: %v", mssqlStmts)
	}

	// MySQL literal escaper must escape backslash, Postgres must not.
	if got := progEscapeLiteralForDialect("mysql", `a\b'c`); got != `a\\b''c` {
		t.Fatalf("unexpected mysql literal escape: %q", got)
	}
	if got := progEscapeLiteralForDialect("postgres", `a\b'c`); got != `a\b''c` {
		t.Fatalf("unexpected postgres literal escape: %q", got)
	}
}

func TestBuildProgrammableApplyStatements_ClickHouseDuckDBAndInvalidPolicy(t *testing.T) {
	// ClickHouse global UDF must NOT be schema-qualified in DROP or CREATE.
	chFnStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindFunction, Name: "double_val"},
		RawDDL:         "CREATE FUNCTION double_val AS (x) -> x * 2",
		SourceDialect:  "clickhouse",
		TargetDialect:  "clickhouse",
		TargetSchema:   "analytics",
		ConflictPolicy: ProgrammableConflictDropRecreate,
	})
	if err != nil {
		t.Fatalf("clickhouse function rewrite failed: %v", err)
	}
	if len(chFnStmts) != 2 || chFnStmts[0] != "DROP FUNCTION IF EXISTS `double_val`" {
		t.Fatalf("expected unqualified ClickHouse DROP FUNCTION, got: %v", chFnStmts)
	}
	if strings.Contains(chFnStmts[1], "`analytics`.`double_val`") {
		t.Fatalf("ClickHouse UDF header must remain global: %s", chFnStmts[1])
	}

	// ClickHouse LiveView must DROP + CREATE (does not support CREATE OR REPLACE VIEW).
	liveStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindView, Schema: "analytics", Name: "lv_events", NativeKey: "LiveView"},
		RawDDL:         "CREATE LIVE VIEW analytics.lv_events AS SELECT count() FROM analytics.events",
		SourceDialect:  "clickhouse",
		TargetDialect:  "clickhouse",
		SourceSchema:   "analytics",
		TargetSchema:   "analytics_tgt",
		ConflictPolicy: ProgrammableConflictReplace,
	})
	if err != nil {
		t.Fatalf("clickhouse live view rewrite failed: %v", err)
	}
	if len(liveStmts) != 2 || liveStmts[0] != "DROP VIEW IF EXISTS `analytics_tgt`.`lv_events`" {
		t.Fatalf("expected ClickHouse LiveView DROP + CREATE, got: %v", liveStmts)
	}

	// DuckDB table_macro uses DROP MACRO TABLE IF EXISTS; scalar macro uses DROP MACRO IF EXISTS.
	tblMacroStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindFunction, Schema: "main", Name: "recent_rows", NativeKey: "table_macro"},
		RawDDL:         `CREATE OR REPLACE MACRO "main"."recent_rows"(lim) AS TABLE SELECT * FROM logs LIMIT lim`,
		SourceDialect:  "duckdb",
		TargetDialect:  "duckdb",
		TargetSchema:   "main",
		ConflictPolicy: ProgrammableConflictDropRecreate,
	})
	if err != nil {
		t.Fatalf("duckdb table_macro rewrite failed: %v", err)
	}
	if tblMacroStmts[0] != `DROP MACRO TABLE IF EXISTS "main"."recent_rows"` {
		t.Fatalf("expected DROP MACRO TABLE IF EXISTS, got: %v", tblMacroStmts)
	}
	if got := normalizeDuckDBMacroParams([]string{"a", "b"}); got != "a, b" {
		t.Fatalf("unexpected slice param normalization: %q", got)
	}
	if got := normalizeDuckDBMacroParams("[x y]"); got != "x, y" {
		t.Fatalf("unexpected whitespace bracket param normalization: %q", got)
	}

	// Unrecognized ConflictPolicy must return explicit error (never silently fall back to replace).
	if _, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindView, Name: "v1"},
		RawDDL:         "CREATE VIEW v1 AS SELECT 1",
		SourceDialect:  "mysql",
		TargetDialect:  "mysql",
		ConflictPolicy: "overwrite_everything",
	}); err == nil {
		t.Fatal("expected error for unrecognized conflict policy")
	}

	// Bare DML statement must NEVER pass buildProgrammableApplyStatements.
	if _, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindTrigger, Name: "t_bad"},
		RawDDL:         "DELETE FROM audit_log WHERE id > 0",
		SourceDialect:  "iris",
		TargetDialect:  "iris",
		ConflictPolicy: ProgrammableConflictReplace,
	}); err == nil {
		t.Fatal("expected error refusing non-CREATE statement")
	}
}

func TestDialectExtractors_IRISTrinoOracleMySQLHiveQuestDBAndFailures(t *testing.T) {
	// 1. IRIS: views succeed, triggers with header metadata synthesize CREATE TRIGGER, bare routine/trigger bodies fail safely without executing DML!
	irisSource := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			switch {
			case strings.Contains(sql, "INFORMATION_SCHEMA.VIEWS"):
				return []map[string]interface{}{
					{"schema_name": "SQLUser", "object_name": "v_patients", "definition": "SELECT id FROM SQLUser.patients"},
				}, nil
			case strings.Contains(sql, "INFORMATION_SCHEMA.TRIGGERS"):
				return []map[string]interface{}{
					{
						"schema_name":        "SQLUser",
						"object_name":        "trg_good",
						"table_schema":       "SQLUser",
						"table_name":         "patients",
						"action_timing":      "AFTER",
						"event_manipulation": "INSERT",
						"action_orientation": "ROW",
						"definition":         "INSERT INTO SQLUser.audit VALUES (1)",
					},
					{
						"schema_name": "SQLUser",
						"object_name": "trg_bare_dml",
						"table_name":  "patients",
						"definition":  "DELETE FROM SQLUser.patients",
					},
				}, nil
			case strings.Contains(sql, "INFORMATION_SCHEMA.ROUTINES"):
				return []map[string]interface{}{
					{"schema_name": "SQLUser", "object_name": "sp_bare", "definition": "RETURN 1"},
				}, nil
			default:
				return nil, nil
			}
		},
	}
	irisTarget := &progFakeDB{}
	irisOutcome, irisErr := SyncProgrammableObjectsContext(
		context.Background(),
		irisSource,
		irisTarget,
		ProgrammableSyncRequest{
			SourceConfig: connection.ConnectionConfig{Type: "iris"},
			TargetConfig: connection.ConnectionConfig{Type: "iris"},
			Options: &ProgrammableObjectOptions{
				IncludeViews:      true,
				IncludeProcedures: true,
				IncludeTriggers:   true,
			},
		},
		nil,
	)
	if irisErr == nil {
		t.Fatal("expected error when IRIS returns bare non-CREATE routine and trigger bodies")
	}
	if irisOutcome.Synced != 2 || irisOutcome.Failed != 2 {
		t.Fatalf("expected 2 synced (view + synthesized trigger) and 2 failed (bare routine + bare trigger), got %+v", irisOutcome)
	}
	for _, executed := range irisTarget.execHistory {
		if strings.HasPrefix(strings.ToUpper(strings.TrimSpace(executed)), "DELETE ") ||
			strings.HasPrefix(strings.ToUpper(strings.TrimSpace(executed)), "RETURN ") {
			t.Fatalf("bare non-CREATE SQL must NEVER execute on target: %s", executed)
		}
	}

	// 2. Trino catalog-qualified information_schema.views
	var trinoQueries []string
	trinoDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			trinoQueries = append(trinoQueries, sql)
			return []map[string]interface{}{
				{"schema_name": "analytics", "object_name": "v_rev", "definition": "SELECT 1"},
			}, nil
		},
	}
	trinoItems, err := listTrinoProgrammableObjects(context.Background(), trinoDB, "hive.analytics", "", ProgrammableKindView)
	if err != nil || len(trinoItems) != 1 {
		t.Fatalf("trino list views failed: %v items=%+v", err, trinoItems)
	}
	if !strings.Contains(trinoQueries[0], `"hive".information_schema.views`) {
		t.Fatalf("expected catalog-qualified Trino information_schema.views, got: %s", trinoQueries[0])
	}

	// 3. Oracle exact-case query tried before uppercase fallback
	var oracleQueries []string
	oracleDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			oracleQueries = append(oracleQueries, sql)
			if strings.Contains(sql, "'MixedView'") && strings.Contains(sql, "ALL_VIEWS") {
				return []map[string]interface{}{{"ddl": "SELECT 1 FROM DUAL"}}, nil
			}
			return nil, nil
		},
	}
	oracleDDL, err := loadOracleFamilyProgrammableDDL(context.Background(), oracleDB, "oracle", "HR", ProgrammableObjectMeta{
		Kind:   ProgrammableKindView,
		Schema: "HR",
		Name:   "MixedView",
	})
	if err != nil || !strings.Contains(oracleDDL, `CREATE OR REPLACE VIEW "HR"."MixedView"`) {
		t.Fatalf("expected Oracle exact-case view DDL, got err=%v ddl=%q queries=%v", err, oracleDDL, oracleQueries)
	}

	// 4. MySQL SelectedViews allowlist + DropRecreate + invalid policy rejection
	mysqlSource := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			switch {
			case strings.Contains(sql, "TABLE_TYPE = 'VIEW'"):
				return []map[string]interface{}{
					{"schema_name": "src", "object_name": "v_keep"},
					{"schema_name": "src", "object_name": "v_skip"},
				}, nil
			case strings.Contains(sql, "SHOW CREATE VIEW"):
				return []map[string]interface{}{
					{"Create View": "CREATE DEFINER=`root`@`%` VIEW `v_keep` AS SELECT 1"},
				}, nil
			default:
				return nil, nil
			}
		},
	}
	mysqlTarget := &progFakeDB{}
	if _, err := SyncProgrammableObjectsContext(context.Background(), mysqlSource, mysqlTarget, ProgrammableSyncRequest{
		SourceConfig: connection.ConnectionConfig{Type: "mysql"},
		TargetConfig: connection.ConnectionConfig{Type: "mysql"},
		Options:      &ProgrammableObjectOptions{IncludeViews: true, ConflictPolicy: "bad_policy"},
	}, nil); err == nil {
		t.Fatal("expected invalid ConflictPolicy to fail SyncProgrammableObjectsContext")
	}
	mysqlOutcome, err := SyncProgrammableObjectsContext(context.Background(), mysqlSource, mysqlTarget, ProgrammableSyncRequest{
		SourceConfig:   connection.ConnectionConfig{Type: "mysql"},
		TargetConfig:   connection.ConnectionConfig{Type: "mysql"},
		SourceDatabase: "src",
		TargetDatabase: "tgt",
		Options: &ProgrammableObjectOptions{
			IncludeViews:   true,
			ConflictPolicy: ProgrammableConflictDropRecreate,
			SelectedViews:  []string{"v_keep"},
		},
	}, nil)
	if err != nil || mysqlOutcome.Synced != 1 {
		t.Fatalf("mysql allowlist drop_recreate failed: err=%v outcome=%+v", err, mysqlOutcome)
	}
	if len(mysqlTarget.execHistory) != 2 || !strings.HasPrefix(mysqlTarget.execHistory[0], "DROP VIEW IF EXISTS `tgt`.`v_keep`") {
		t.Fatalf("expected DROP + CREATE for selected MySQL view, got: %v", mysqlTarget.execHistory)
	}

	// 5. Hive & QuestDB views
	hiveDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			if strings.HasPrefix(sql, "SHOW VIEWS") {
				return []map[string]interface{}{{"tab_name": "v_hive"}}, nil
			}
			return []map[string]interface{}{{"createtab_stmt": "CREATE VIEW `dw`.`v_hive` AS SELECT 1"}}, nil
		},
	}
	hiveItems, err := listHiveProgrammableObjects(context.Background(), hiveDB, "dw", ProgrammableKindView)
	if err != nil || len(hiveItems) != 1 {
		t.Fatalf("hive list failed: %v %+v", err, hiveItems)
	}
	hiveDDL, err := loadHiveProgrammableDDL(context.Background(), hiveDB, "dw", hiveItems[0])
	if err != nil || !strings.Contains(hiveDDL, "CREATE VIEW") {
		t.Fatalf("hive ddl failed: %v %q", err, hiveDDL)
	}

	questDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			if strings.Contains(sql, "materialized_views()") {
				return []map[string]interface{}{{"object_name": "mv_metrics"}}, nil
			}
			return []map[string]interface{}{{"ddl": "CREATE MATERIALIZED VIEW mv_metrics AS SELECT ts FROM metrics"}}, nil
		},
	}
	questItems, err := listQuestDBProgrammableObjects(context.Background(), questDB, ProgrammableKindMaterializedView)
	if err != nil || len(questItems) != 1 {
		t.Fatalf("questdb list failed: %v %+v", err, questItems)
	}
	questDDL, err := loadQuestDBProgrammableDDL(context.Background(), questDB, questItems[0])
	if err != nil || !strings.Contains(questDDL, "CREATE MATERIALIZED VIEW") {
		t.Fatalf("questdb ddl failed: %v %q", err, questDDL)
	}
}

func TestRound3CR_LexerQuotesDefinerTriggerRenameAndTargetErrors(t *testing.T) {
	// 1. Oracle q'[...]' literal with apostrophe must not corrupt trailing schema rewrite.
	oracleQDDL := `CREATE OR REPLACE VIEW SRC.V_Q AS SELECT q'[it's SRC.ignored]' AS lbl, SRC.ORDERS.ID FROM SRC.ORDERS`
	oracleQStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindView, Schema: "SRC", Name: "V_Q"},
		RawDDL:         oracleQDDL,
		SourceDialect:  "oracle",
		TargetDialect:  "oracle",
		SourceSchema:   "SRC",
		TargetSchema:   "TGT",
		ConflictPolicy: ProgrammableConflictReplace,
	})
	if err != nil {
		t.Fatalf("oracle q-quote rewrite failed: %v", err)
	}
	if !strings.Contains(oracleQStmts[0], `q'[it's SRC.ignored]'`) || !strings.Contains(oracleQStmts[0], `"TGT".ORDERS`) {
		t.Fatalf("expected Oracle q-quote preserved and trailing schema rewritten, got: %s", oracleQStmts[0])
	}

	// 2. PG view dollar-quoted string literal with apostrophe & double quotes stays intact, while PG array arr[src.idx] rewrites src.idx.
	pgViewDDL := `CREATE OR REPLACE VIEW src.v_dq AS SELECT $$it's "src".literal$$ AS msg, arr[src.idx] FROM src.items`
	pgViewStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindView, Schema: "src", Name: "v_dq"},
		RawDDL:         pgViewDDL,
		SourceDialect:  "postgres",
		TargetDialect:  "mysql",
		SourceSchema:   "src",
		TargetSchema:   "tgt",
		ConflictPolicy: ProgrammableConflictReplace,
	})
	if err != nil {
		t.Fatalf("pg->mysql dollar-quoted view failed: %v", err)
	}
	if !strings.Contains(pgViewStmts[0], `$$it's "src".literal$$`) || !strings.Contains(pgViewStmts[0], "arr[`tgt`.idx]") || !strings.Contains(pgViewStmts[0], "`tgt`.items") {
		t.Fatalf("expected PG dollar-quote preserved and array subscript schema rewritten, got: %s", pgViewStmts[0])
	}

	// 3. MySQL StripDefiner=false still rewrites CREATE DEFINER=... PROCEDURE header to targetSchema.
	definerProc := "CREATE DEFINER=`admin`@`%` PROCEDURE `sp_keep`() BEGIN SELECT 1; END"
	definerStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindProcedure, Schema: "src_db", Name: "sp_keep"},
		RawDDL:         definerProc,
		SourceDialect:  "mysql",
		TargetDialect:  "mysql",
		SourceSchema:   "src_db",
		TargetSchema:   "tgt_db",
		ConflictPolicy: ProgrammableConflictReplace,
		StripDefiner:   false,
	})
	if err != nil {
		t.Fatalf("mysql StripDefiner=false failed: %v", err)
	}
	if !strings.Contains(definerStmts[1], "DEFINER=`admin`@`%`") || !strings.Contains(definerStmts[1], "PROCEDURE `tgt_db`.`sp_keep`") {
		t.Fatalf("expected DEFINER kept and header schema qualified, got: %v", definerStmts)
	}

	// 4. Comment containing "on orders" or "as select" must not hijack trigger ON-table or view AS SELECT extraction.
	commentTrig := "-- trigger on orders\nCREATE TRIGGER `trg_c` AFTER INSERT ON `orders` FOR EACH ROW SET @a = 1"
	commentTrigStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindTrigger, Schema: "src", Name: "trg_c", TableName: "orders"},
		RawDDL:         commentTrig,
		SourceDialect:  "mysql",
		TargetDialect:  "mysql",
		SourceSchema:   "src",
		TargetSchema:   "tgt",
		ConflictPolicy: ProgrammableConflictReplace,
		TableRenames:   map[string]string{"orders": "orders_new"},
	})
	if err != nil || !strings.Contains(commentTrigStmts[1], "-- trigger on orders") || !strings.Contains(commentTrigStmts[1], "ON `tgt`.`orders_new`") {
		t.Fatalf("expected comment untouched and real ON clause rewritten, got err=%v stmts=%v", err, commentTrigStmts)
	}
	commentView := "-- sample as select fake\nCREATE VIEW `v_c` AS /* body */ SELECT `id` FROM `src`.`t`"
	commentViewStmts, _, err := buildProgrammableApplyStatements(programmableRewriteInput{
		Object:         ProgrammableObjectMeta{Kind: ProgrammableKindView, Schema: "src", Name: "v_c"},
		RawDDL:         commentView,
		SourceDialect:  "mysql",
		TargetDialect:  "postgres",
		SourceSchema:   "src",
		TargetSchema:   "public",
		ConflictPolicy: ProgrammableConflictReplace,
	})
	if err != nil || !strings.Contains(commentViewStmts[0], `SELECT "id" FROM "public"."t"`) {
		t.Fatalf("expected comment-safe cross-dialect view body extraction, got err=%v stmts=%v", err, commentViewStmts)
	}

	// 5. Multiline CREATE\nOR\nREPLACE must not duplicate OR REPLACE, and looksLikeSelectBody handles CRLF/VALUES/((SELECT.
	multiReplace := ensureCreateOrReplacePrefix("CREATE\nOR\nREPLACE VIEW v1 AS SELECT 1", "postgres", ProgrammableKindView)
	if strings.Count(strings.ToUpper(multiReplace), "REPLACE") != 1 {
		t.Fatalf("expected single OR REPLACE, got: %s", multiReplace)
	}
	for _, sample := range []string{"SELECT\r\n1", "VALUES (1, 2)", "((SELECT 1))", "-- note\nWITH c AS (SELECT 1) SELECT * FROM c"} {
		if !looksLikeSelectBody(sample) {
			t.Fatalf("expected looksLikeSelectBody(%q) == true", sample)
		}
	}

	// 6. Trigger rename CanonicalKey matching in Analyze and Sync(skip_existing) + target list error propagation.
	srcTrigDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			if strings.Contains(sql, "pg_trigger") {
				return []map[string]interface{}{
					{
						"schema_name": "src",
						"table_name":  "orders",
						"object_name": "trg_audit",
						"definition":  `CREATE TRIGGER "trg_audit" AFTER INSERT ON "src"."orders" FOR EACH ROW EXECUTE FUNCTION "src".fn_log()`,
					},
				}, nil
			}
			return nil, nil
		},
	}
	tgtTrigDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			if strings.Contains(sql, "pg_trigger") {
				return []map[string]interface{}{
					{
						"schema_name": "tgt",
						"table_name":  "orders_v2",
						"object_name": "trg_audit",
						"definition":  `CREATE TRIGGER "trg_audit" AFTER INSERT ON "tgt"."orders_v2" FOR EACH ROW EXECUTE FUNCTION "tgt".fn_log()`,
					},
				}, nil
			}
			return nil, nil
		},
	}
	renameReq := ProgrammableSyncRequest{
		SourceConfig: connection.ConnectionConfig{Type: "postgres"},
		TargetConfig: connection.ConnectionConfig{Type: "postgres"},
		SourceSchema: "src",
		TargetSchema: "tgt",
		TableRenames: map[string]string{"orders": "orders_v2"},
		Options:      &ProgrammableObjectOptions{IncludeTriggers: true, ConflictPolicy: ProgrammableConflictSkipExisting},
	}
	renameDiffs, err := AnalyzeProgrammableObjectsContext(context.Background(), srcTrigDB, tgtTrigDB, renameReq)
	if err != nil || len(renameDiffs) != 1 || renameDiffs[0].Status != "identical" {
		t.Fatalf("expected renamed trigger to match existing target trigger as identical, got err=%v diffs=%+v", err, renameDiffs)
	}
	renameOutcome, err := SyncProgrammableObjectsContext(context.Background(), srcTrigDB, tgtTrigDB, renameReq, nil)
	if err != nil || renameOutcome.Skipped != 1 || renameOutcome.Synced != 0 {
		t.Fatalf("expected skip_existing to skip existing renamed target trigger, got err=%v outcome=%+v", err, renameOutcome)
	}

	errTargetDB := &progFakeDB{
		queryHandler: func(string) ([]map[string]interface{}, error) {
			return nil, errors.New("permission denied for pg_trigger")
		},
	}
	errDiffs, err := AnalyzeProgrammableObjectsContext(context.Background(), srcTrigDB, errTargetDB, renameReq)
	if err != nil || len(errDiffs) != 1 || errDiffs[0].Status != "error" {
		t.Fatalf("expected target list error surfaced in Analyze, got err=%v diffs=%+v", err, errDiffs)
	}
	if _, err := SyncProgrammableObjectsContext(context.Background(), srcTrigDB, errTargetDB, renameReq, nil); err == nil {
		t.Fatal("expected target list error to fail Sync when policy is skip_existing")
	}

	// 7. DuckDB macro loader, Trino catalog-qualified synthesized view, SQL Server NULL OBJECT_DEFINITION fallback, MySQL MV SELECT clear.
	duckDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			if strings.Contains(sql, "duckdb_functions()") {
				return []map[string]interface{}{
					{"function_type": "table_macro", "parameters": []string{"lim"}, "macro_definition": "SELECT 1 LIMIT lim"},
				}, nil
			}
			return nil, nil
		},
	}
	duckDDL, err := loadDuckDBProgrammableDDL(context.Background(), duckDB, ProgrammableObjectMeta{Kind: ProgrammableKindFunction, Schema: "main", Name: "m1"})
	if err != nil || !strings.Contains(duckDDL, "AS TABLE SELECT 1 LIMIT lim") {
		t.Fatalf("duckdb macro loader failed: err=%v ddl=%q", err, duckDDL)
	}

	trinoDB := &progFakeDB{
		queryHandler: func(string) ([]map[string]interface{}, error) {
			return []map[string]interface{}{{"schema_name": "analytics", "object_name": "v_rev", "definition": "SELECT 1"}}, nil
		},
	}
	trinoViews, err := listTrinoProgrammableObjects(context.Background(), trinoDB, "hive.analytics", "", ProgrammableKindView)
	if err != nil || len(trinoViews) != 1 || !strings.Contains(trinoViews[0].Definition, `"hive"."analytics"."v_rev"`) {
		t.Fatalf("expected catalog-qualified Trino view DDL, got err=%v items=%+v", err, trinoViews)
	}

	mssqlDB := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			if strings.Contains(sql, "OBJECT_DEFINITION") {
				return []map[string]interface{}{{"definition": nil}}, nil
			}
			return []map[string]interface{}{{"definition": "CREATE PROCEDURE [dbo].[sp1] AS SELECT 1"}}, nil
		},
	}
	mssqlDDL, err := loadSQLServerProgrammableDDL(context.Background(), mssqlDB, ProgrammableObjectMeta{Kind: ProgrammableKindProcedure, Schema: "dbo", Name: "sp1"})
	if err != nil || !strings.Contains(mssqlDDL, "CREATE PROCEDURE [dbo].[sp1]") {
		t.Fatalf("expected sqlserver fallback to sys.sql_modules on NULL OBJECT_DEFINITION, got err=%v ddl=%q", err, mssqlDDL)
	}

	// 8. Top-level SyncEngine.AnalyzeContext & RunSyncContext 0-table programmable-only entrypoint with SourceSchema.
	var seenSrcSchemas []string
	engineSrc := &progFakeDB{
		queryHandler: func(sql string) ([]map[string]interface{}, error) {
			seenSrcSchemas = append(seenSrcSchemas, sql)
			if strings.Contains(sql, "c.relkind = 'v'") {
				return []map[string]interface{}{
					{"schema_name": "src_s", "object_name": "v_only", "definition": "SELECT 1 FROM src_s.t"},
				}, nil
			}
			return nil, nil
		},
	}
	engineTgt := &progFakeDB{}
	engine := NewSyncEngine(Reporter{})
	cfg := SyncConfig{
		SourceConfig:        connection.ConnectionConfig{Type: "postgres"},
		TargetConfig:        connection.ConnectionConfig{Type: "postgres"},
		SourceSchema:        "src_s",
		TargetSchema:        "tgt_s",
		Content:             "schema",
		ReusableSourceDB:    engineSrc,
		ReusableTargetDB:    engineTgt,
		ProgrammableObjects: &ProgrammableObjectOptions{IncludeViews: true},
	}
	analyzeRes := engine.AnalyzeContext(context.Background(), cfg)
	if !analyzeRes.Success || len(analyzeRes.ProgrammableObjects) != 1 || analyzeRes.ProgrammableObjects[0].TargetObject != "tgt_s.v_only" {
		t.Fatalf("SyncEngine.AnalyzeContext 0-table programmable failed: %+v", analyzeRes)
	}
	if len(seenSrcSchemas) == 0 || !strings.Contains(seenSrcSchemas[0], "n.nspname = 'src_s'") {
		t.Fatalf("expected SourceSchema propagated into SyncEngine.AnalyzeContext, queries=%v", seenSrcSchemas)
	}
	runRes := engine.RunSyncContext(context.Background(), cfg)
	if !runRes.Success || runRes.ProgrammableObjectsSynced != 1 || strings.TrimSpace(runRes.Message) == "" {
		t.Fatalf("SyncEngine.RunSyncContext 0-table programmable failed: %+v", runRes)
	}
}
