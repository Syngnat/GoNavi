package app

import (
	"reflect"
	"strings"
	"testing"
)

func TestPlanSQLImportRollbackScopesCreateOnlyFile(t *testing.T) {
	plan, err := planSQLImportRollbackReader(strings.NewReader(`
-- 14 条建表语句不应触发整库导出
CREATE TABLE `+"`users`"+` (id BIGINT);
CREATE TABLE IF NOT EXISTS `+"`orders`"+` (id BIGINT);
CREATE INDEX idx_users_id ON `+"`users`"+` (id);
CREATE VIEW `+"`active_users`"+` AS SELECT * FROM `+"`users`"+`;
`), "mysql", DefaultSQLImportMaxStatementBytes)
	if err != nil {
		t.Fatal(err)
	}
	if plan.WholeDatabase {
		t.Fatalf("CREATE-only file requested a whole database snapshot: %+v", plan)
	}
	if !plan.AdditiveOnly {
		t.Fatalf("CREATE-only file was not marked additive: %+v", plan)
	}
	want := []string{"users", "orders", "active_users"}
	if !reflect.DeepEqual(plan.Tables, want) {
		t.Fatalf("tables = %#v, want %#v", plan.Tables, want)
	}
}

func TestPlanSQLImportRollbackScopesDMLTargets(t *testing.T) {
	plan, err := planSQLImportRollbackReader(strings.NewReader(`
INSERT INTO users (id) VALUES (1);
UPDATE orders SET status = 'paid' WHERE id = 1;
DELETE FROM users WHERE id = 1;
ALTER TABLE orders ADD COLUMN note VARCHAR(20);
`), "mysql", DefaultSQLImportMaxStatementBytes)
	if err != nil {
		t.Fatal(err)
	}
	if plan.WholeDatabase {
		t.Fatalf("known DML requested a whole database snapshot: %+v", plan)
	}
	if plan.AdditiveOnly {
		t.Fatalf("DML file was incorrectly marked additive: %+v", plan)
	}
	want := []string{"users", "orders"}
	if !reflect.DeepEqual(plan.Tables, want) {
		t.Fatalf("tables = %#v, want %#v", plan.Tables, want)
	}
}

func TestPlanSQLImportRollbackFallsBackForUnknownStatements(t *testing.T) {
	cases := []string{
		"CALL refresh_sales();",
		"DROP DATABASE app;",
		"WITH changed AS (SELECT 1) UPDATE users SET id = 1;",
	}
	for _, sql := range cases {
		plan, err := planSQLImportRollbackReader(strings.NewReader(sql), "mysql", DefaultSQLImportMaxStatementBytes)
		if err != nil {
			t.Fatalf("%q: %v", sql, err)
		}
		if !plan.WholeDatabase {
			t.Fatalf("%q did not fall back to a whole database snapshot: %+v", sql, plan)
		}
		if plan.AdditiveOnly {
			t.Fatalf("%q was incorrectly marked additive: %+v", sql, plan)
		}
	}
}

func TestPlanSQLImportRollbackScopesCreateOrReplaceView(t *testing.T) {
	for _, sql := range []string{
		"CREATE OR REPLACE VIEW v_files AS SELECT 1;",
		"CREATE OR REPLACE FORCE VIEW v_files AS SELECT 1;",
	} {
		plan, err := planSQLImportRollbackReader(strings.NewReader(sql), "postgres", DefaultSQLImportMaxStatementBytes)
		if err != nil {
			t.Fatalf("%q: %v", sql, err)
		}
		if plan.WholeDatabase {
			t.Fatalf("%q incorrectly requested a whole database snapshot: %+v", sql, plan)
		}
		if plan.AdditiveOnly {
			t.Fatalf("%q was incorrectly marked additive: %+v", sql, plan)
		}
		if !reflect.DeepEqual(plan.Tables, []string{"v_files"}) {
			t.Fatalf("%q tables = %#v, want [v_files]", sql, plan.Tables)
		}
	}
}

func TestPlanSQLImportRollbackScopesUpdateJoinOnlyModifiedTable(t *testing.T) {
	sql := `
-- 批量疫苗状态修复
UPDATE vaccine_plan_record r
INNER JOIN employee e
        ON r.user_id = e.id
       AND e.is_delete = 0
       AND e.id_card = '142202'
INNER JOIN (
    SELECT o.physical_idcard,
           o.order_no,
           o.create_time AS order_time,
           o.arrive_time,
           o.complete_time,
           o.` + "`status`" + ` AS order_status,
           ROW_NUMBER() OVER (PARTITION BY o.physical_idcard ORDER BY o.create_time DESC) AS rn
    FROM orders o
    WHERE o.category = 5
) latest ON latest.physical_idcard = e.id_card AND latest.rn = 1
SET r.is_order = 1,
    r.vaccination_way = 1,
    r.is_write_off = CASE WHEN latest.order_status IN (3, 4) THEN 1 ELSE 0 END,
    r.write_off_time = CASE WHEN latest.order_status IN (3, 4)
                            THEN COALESCE(latest.arrive_time, latest.complete_time)
                            ELSE NULL END
WHERE r.plan_year = 2026;
`
	plan, err := planSQLImportRollbackReader(strings.NewReader(sql), "mysql", DefaultSQLImportMaxStatementBytes)
	if err != nil {
		t.Fatal(err)
	}
	if plan.WholeDatabase {
		t.Fatalf("UPDATE INNER JOIN fell back to whole database snapshot: %+v", plan)
	}
	if plan.AdditiveOnly {
		t.Fatalf("UPDATE INNER JOIN was incorrectly marked additive: %+v", plan)
	}
	want := []string{"vaccine_plan_record"}
	if !reflect.DeepEqual(plan.Tables, want) {
		t.Fatalf("tables = %#v, want %#v", plan.Tables, want)
	}
}

func TestPlanSQLImportRollbackScopesMultiTableUpdateDeleteAndMySQLComments(t *testing.T) {
	cases := []struct {
		name   string
		dbType string
		sql    string
		want   []string
	}{
		{
			name:   "mysql conditional comment header with update",
			dbType: "mysql",
			sql: `
/*!40101 SET NAMES utf8mb4 */;
/*!40014 SET FOREIGN_KEY_CHECKS=0 */;
UPDATE ` + "`orders`" + ` SET status = 'done' WHERE id = 1;
/*!40014 SET FOREIGN_KEY_CHECKS=1 */;
`,
			want: []string{"orders"},
		},
		{
			name:   "mysql comma multi-table update writing both tables",
			dbType: "mysql",
			sql:    "UPDATE orders o, order_items i SET o.total = 10, i.price = 10 WHERE o.id = i.order_id;",
			want:   []string{"orders", "order_items"},
		},
		{
			name:   "mysql update join with unqualified column falls back to joined base tables only",
			dbType: "mysql",
			sql:    "UPDATE orders o LEFT JOIN customers c ON o.customer_id = c.id SET status = 'vip' WHERE c.tier = 1;",
			want:   []string{"orders", "customers"},
		},
		{
			name:   "mysql multi-table delete by alias",
			dbType: "mysql",
			sql:    "DELETE r FROM vaccine_plan_record r INNER JOIN employee e ON r.user_id = e.id WHERE e.is_delete = 1;",
			want:   []string{"vaccine_plan_record"},
		},
		{
			name:   "mysql delete using multi-table",
			dbType: "mysql",
			sql:    "DELETE FROM t1 USING t1 INNER JOIN t2 ON t1.id = t2.id;",
			want:   []string{"t1"},
		},
		{
			name:   "mysql insert without into",
			dbType: "mysql",
			sql:    "INSERT IGNORE audit_log (id) VALUES (1);",
			want:   []string{"audit_log"},
		},
		{
			name:   "postgres update from keeps target table",
			dbType: "postgres",
			sql:    "UPDATE vaccine_plan_record r SET is_order = 1 FROM employee e WHERE r.user_id = e.id;",
			want:   []string{"vaccine_plan_record"},
		},
		{
			name:   "postgres delete using keeps target table",
			dbType: "postgres",
			sql:    "DELETE FROM vaccine_plan_record r USING employee e WHERE r.user_id = e.id;",
			want:   []string{"vaccine_plan_record"},
		},
		{
			name:   "sqlserver update alias from resolves real table",
			dbType: "sqlserver",
			sql:    "UPDATE r SET r.is_order = 1 FROM dbo.vaccine_plan_record r INNER JOIN dbo.employee e ON r.user_id = e.id;",
			want:   []string{"dbo.vaccine_plan_record"},
		},
		{
			name:   "sqlserver delete from alias from real table resolves real table",
			dbType: "sqlserver",
			sql:    "DELETE FROM r FROM dbo.vaccine_plan_record AS r INNER JOIN dbo.employee e ON r.user_id = e.id WHERE e.is_delete = 1;",
			want:   []string{"dbo.vaccine_plan_record"},
		},
		{
			name:   "sqlite insert or ignore into resolves real table",
			dbType: "sqlite",
			sql:    "INSERT OR IGNORE INTO users (id) VALUES (1);",
			want:   []string{"users"},
		},
		{
			name:   "hive insert overwrite table resolves real table",
			dbType: "hive",
			sql:    "INSERT OVERWRITE TABLE analytics_daily SELECT 1;",
			want:   []string{"analytics_daily"},
		},
		{
			name:   "alter table if exists and only skip modifiers",
			dbType: "postgres",
			sql:    "ALTER TABLE IF EXISTS ONLY users ADD COLUMN note TEXT;",
			want:   []string{"users"},
		},
		{
			name:   "postgres truncate multiple tables with only and options",
			dbType: "postgres",
			sql:    "TRUNCATE TABLE ONLY orders, order_items RESTART IDENTITY CASCADE;",
			want:   []string{"orders", "order_items"},
		},
		{
			name:   "three-part table name normalizes to schema.table",
			dbType: "sqlserver",
			sql:    "INSERT INTO app.dbo.users (id) VALUES (1); ALTER TABLE app.dbo.orders ADD note INT;",
			want:   []string{"dbo.users", "dbo.orders"},
		},
		{
			name:   "mysql mid-statement conditional comment table",
			dbType: "mysql",
			sql:    "/*!40101 SET NAMES utf8mb4 */; INSERT INTO /*!50001 `users` */ (id) VALUES (1);",
			want:   []string{"users"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			plan, err := planSQLImportRollbackReader(strings.NewReader(tc.sql), tc.dbType, DefaultSQLImportMaxStatementBytes)
			if err != nil {
				t.Fatal(err)
			}
			if plan.WholeDatabase {
				t.Fatalf("unexpected whole-database fallback: %+v", plan)
			}
			if plan.AdditiveOnly {
				t.Fatalf("write statement marked additive: %+v", plan)
			}
			if !reflect.DeepEqual(plan.Tables, tc.want) {
				t.Fatalf("tables = %#v, want %#v", plan.Tables, tc.want)
			}
		})
	}

	t.Run("mysql conditional comment with quoted slash-star does not truncate early", func(t *testing.T) {
		var plan sqlImportRollbackPlan
		if err := addSQLImportRollbackStatement(&plan, "/*!40101 SET @tag = '*/' */", "mysql"); err != nil {
			t.Fatalf("quoted slash-star inside conditional comment failed: %v", err)
		}
		if plan.WholeDatabase {
			t.Fatalf("unexpected whole-database fallback: %+v", plan)
		}
	})
}

func TestPlanSQLImportRollbackFailsClosedForDerivedTargetAndUnknownInsertModifier(t *testing.T) {
	cases := []struct {
		name   string
		dbType string
		sql    string
	}{
		{
			name:   "sqlserver update targeting derived alias falls back to whole database",
			dbType: "sqlserver",
			sql:    "UPDATE a SET a.val = 1 FROM (SELECT * FROM real_t) a;",
		},
		{
			name:   "sqlserver delete targeting derived alias falls back to whole database",
			dbType: "sqlserver",
			sql:    "DELETE FROM a FROM (SELECT * FROM real_t) a;",
		},
		{
			name:   "unknown insert modifier before into falls back to whole database",
			dbType: "mysql",
			sql:    "INSERT MYSTERY INTO users (id) VALUES (1);",
		},
		{
			name:   "four-part linked server name falls back to whole database",
			dbType: "sqlserver",
			sql:    "DELETE FROM srv.app.dbo.users WHERE id = 1;",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			plan, err := planSQLImportRollbackReader(strings.NewReader(tc.sql), tc.dbType, DefaultSQLImportMaxStatementBytes)
			if err != nil {
				t.Fatal(err)
			}
			if !plan.WholeDatabase {
				t.Fatalf("%q did not fail closed to whole-database snapshot: %+v", tc.sql, plan)
			}
		})
	}
}
