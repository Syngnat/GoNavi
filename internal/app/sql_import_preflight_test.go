package app

import (
	"strings"
	"testing"
)

func TestPreflightSQLImportRejectsPostgresCopyFromStdin(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader("COPY public.demo (id, name) FROM STDIN;\n1\talpha\n\\.\n"), "postgres")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if result.Safe || result.Reason == nil {
		t.Fatalf("result = %#v, want a structured rejection", result)
	}
	if result.Reason.Code != SQLImportPreflightPostgresCopyFromStdin {
		t.Fatalf("reason code = %q, want %q", result.Reason.Code, SQLImportPreflightPostgresCopyFromStdin)
	}
}

func TestPreflightSQLImportRejectsPsqlMetaCommand(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader("\\connect reporting\nSELECT 1;\n"), "postgres")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if result.Safe || result.Reason == nil {
		t.Fatalf("result = %#v, want a structured rejection", result)
	}
	if result.Reason.Code != SQLImportPreflightReasonCode("psql_meta_command") {
		t.Fatalf("reason code = %q, want psql_meta_command", result.Reason.Code)
	}
}

func TestPreflightSQLImportRejectsInlinePsqlMetaCommand(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader("SELECT 1 \\g\n"), "postgres")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if result.Safe || result.Reason == nil || result.Reason.Code != SQLImportPreflightPsqlMetaCommand {
		t.Fatalf("result = %#v, want inline psql meta-command rejection", result)
	}
}

func TestPreflightSQLImportRejectsSQLCmdInclude(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader(":r child.sql\nSELECT 1;\n"), "sqlserver")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if result.Safe || result.Reason == nil {
		t.Fatalf("result = %#v, want a structured rejection", result)
	}
	if result.Reason.Code != SQLImportPreflightReasonCode("sqlcmd_command") {
		t.Fatalf("reason code = %q, want sqlcmd_command", result.Reason.Code)
	}
}

func TestPreflightSQLImportRejectsMySQLSourceCommand(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader("SOURCE child.sql;\n"), "mysql")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if result.Safe || result.Reason == nil {
		t.Fatalf("result = %#v, want a structured rejection", result)
	}
	if result.Reason.Code != SQLImportPreflightReasonCode("mysql_client_command") {
		t.Fatalf("reason code = %q, want mysql_client_command", result.Reason.Code)
	}
}

func TestPreflightSQLImportRejectsInlineMySQLClientCommand(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader("SELECT 1 \\G\n"), "mysql")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if result.Safe || result.Reason == nil || result.Reason.Code != SQLImportPreflightMySQLClientCommand {
		t.Fatalf("result = %#v, want inline mysql client-command rejection", result)
	}
}

func TestPreflightSQLImportRejectsSQLPlusInclude(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader("@child.sql\nSELECT 1 FROM dual;\n"), "oracle")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if result.Safe || result.Reason == nil {
		t.Fatalf("result = %#v, want a structured rejection", result)
	}
	if result.Reason.Code != SQLImportPreflightReasonCode("sqlplus_command") {
		t.Fatalf("reason code = %q, want sqlplus_command", result.Reason.Code)
	}
	if result.Reason.Directive != "@" {
		t.Fatalf("directive = %q, want redacted include marker", result.Reason.Directive)
	}
}

func TestPreflightSQLImportRejectsSQLiteDotCommand(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader(".read child.sql\nSELECT 1;\n"), "sqlite")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if result.Safe || result.Reason == nil || result.Reason.Code != SQLImportPreflightReasonCode("sqlite_client_command") {
		t.Fatalf("result = %#v, want sqlite client-command rejection", result)
	}
}

func TestPreflightSQLImportIgnoresClientCommandTextInsidePostgresDollarQuote(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader("SELECT $$line one\n\\connect not_a_command\nline three$$;\n"), "postgres")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if !result.Safe || result.Reason != nil {
		t.Fatalf("result = %#v, want quoted client-command text to remain safe", result)
	}
}

func TestPreflightSQLImportDoesNotTreatQuotedStdinAsCopyProtocol(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader("COPY demo FROM 'stdin';\n"), "postgres")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if !result.Safe || result.Reason != nil {
		t.Fatalf("result = %#v, want quoted filename to remain ordinary SQL", result)
	}
}

func TestPreflightSQLImportDoesNotTreatCopyQueryTableAsStdinProtocol(t *testing.T) {
	result, err := PreflightSQLImport(strings.NewReader("COPY (SELECT * FROM stdin) TO STDOUT;\n"), "postgres")
	if err != nil {
		t.Fatalf("preflight SQL import: %v", err)
	}
	if !result.Safe || result.Reason != nil {
		t.Fatalf("result = %#v, want COPY query to remain ordinary SQL", result)
	}
}

func TestPreflightSQLImportAllowsMySQLSourceIdentifierMidStatement(t *testing.T) {
	cases := []struct {
		name   string
		dbType string
		sql    string
	}{
		{
			name:   "create table unquoted source column",
			dbType: "mysql",
			sql: strings.Join([]string{
				"CREATE TABLE orders (",
				"  id BIGINT NOT NULL AUTO_INCREMENT,",
				"  source VARCHAR(64) DEFAULT NULL COMMENT 'order source',",
				"  PRIMARY KEY (id)",
				") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;",
			}, "\n"),
		},
		{
			name:   "select and where source on continuation lines",
			dbType: "mysql",
			sql: strings.Join([]string{
				"SELECT",
				"  id,",
				"  source",
				"FROM orders",
				"WHERE",
				"  source = 'web';",
			}, "\n"),
		},
		{
			name:   "insert column list with source line",
			dbType: "mysql",
			sql: strings.Join([]string{
				"INSERT INTO orders (",
				"  id,",
				"  source",
				") VALUES (1, 'app');",
			}, "\n"),
		},
		{
			name:   "update set source on continuation line",
			dbType: "mysql",
			sql: strings.Join([]string{
				"UPDATE orders",
				"SET",
				"  source = 'app'",
				"WHERE id = 1;",
			}, "\n"),
		},
		{
			name:   "alter table add source column",
			dbType: "mysql",
			sql: strings.Join([]string{
				"ALTER TABLE orders",
				"  ADD COLUMN",
				"  source VARCHAR(64) DEFAULT '';",
			}, "\n"),
		},
		{
			name:   "stored procedure referencing source column",
			dbType: "mysql",
			sql: strings.Join([]string{
				"DELIMITER ;;",
				"CREATE PROCEDURE p_orders()",
				"BEGIN",
				"  SELECT",
				"    id,",
				"    source",
				"  FROM orders;",
				"END;;",
				"DELIMITER ;",
			}, "\n"),
		},
		{
			name:   "mysql executable version comment before continuation source line",
			dbType: "mysql",
			sql: strings.Join([]string{
				"/*!50001 CREATE VIEW v_orders AS */",
				"SELECT",
				"  id,",
				"  source",
				"FROM orders;",
			}, "\n"),
		},
		{
			name:   "inline block comment before SQL then source column",
			dbType: "mysql",
			sql: strings.Join([]string{
				"/* orders table */ CREATE TABLE orders (",
				"  id INT,",
				"  source VARCHAR(64)",
				");",
			}, "\n"),
		},
		{
			name:   "parenthesized union query with continuation source line",
			dbType: "mysql",
			sql: strings.Join([]string{
				"(SELECT",
				"  id,",
				"  source",
				"FROM orders)",
				"UNION ALL",
				"(SELECT",
				"  id,",
				"  source",
				"FROM archived_orders);",
			}, "\n"),
		},
		{
			name:   "mariadb create table unquoted source column",
			dbType: "mariadb",
			sql:    "CREATE TABLE orders (\n  id INT,\n  source VARCHAR(64)\n);\n",
		},
		{
			name:   "tidb create table unquoted source column",
			dbType: "tidb",
			sql:    "CREATE TABLE orders (\n  id INT,\n  source VARCHAR(64)\n);\n",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result, err := PreflightSQLImport(strings.NewReader(tc.sql), tc.dbType)
			if err != nil {
				t.Fatalf("preflight SQL import: %v", err)
			}
			if !result.Safe || result.Reason != nil {
				t.Fatalf("result = %#v, want ordinary SQL with source identifier to remain safe", result)
			}
		})
	}
}

func TestPreflightSQLImportStillRejectsMySQLClientDirectives(t *testing.T) {
	cases := []struct {
		name          string
		sql           string
		wantDirective string
		wantStmtIndex int
	}{
		{
			name:          "leading dash comment then lowercase source",
			sql:           "-- init script\nsource child.sql;\n",
			wantDirective: "source",
			wantStmtIndex: 0,
		},
		{
			name:          "leading hash comment then SOURCE",
			sql:           "# init script\nSOURCE child.sql\n",
			wantDirective: "SOURCE",
			wantStmtIndex: 0,
		},
		{
			name:          "leading multiline block comment then source",
			sql:           "/*\n * header\n */\nsource ./child.sql;\n",
			wantDirective: "source",
			wantStmtIndex: 0,
		},
		{
			name:          "source statement after terminated SQL",
			sql:           "SET NAMES utf8mb4;\nsource child.sql;\n",
			wantDirective: "source",
			wantStmtIndex: 1,
		},
		{
			name:          "leading unicode blank line then source",
			sql:           "\u3000\n\u00a0-- comment\nsource child.sql;\n",
			wantDirective: "source",
			wantStmtIndex: 0,
		},
		{
			name:          "leading UTF-8 BOM then SOURCE",
			sql:           "\ufeffSOURCE child.sql;\n",
			wantDirective: "SOURCE",
			wantStmtIndex: 0,
		},
		{
			name:          "mid-statement dot include command",
			sql:           "SELECT 1\n\\. child.sql\n",
			wantDirective: "\\.",
			wantStmtIndex: 0,
		},
		{
			name:          "unspaced dot include path is redacted",
			sql:           "\\./secret/child.sql\n",
			wantDirective: "\\.",
			wantStmtIndex: 0,
		},
		{
			name:          "inline unspaced dot include path is redacted",
			sql:           "SELECT 1 \\./secret/child.sql\n",
			wantDirective: "\\.",
			wantStmtIndex: 0,
		},
		{
			name:          "mid-statement shell escape command",
			sql:           "SELECT 1\n\\! id\n",
			wantDirective: "\\!",
			wantStmtIndex: 0,
		},
		{
			name:          "unspaced shell escape command is redacted",
			sql:           "\\!whoami\n",
			wantDirective: "\\!",
			wantStmtIndex: 0,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result, err := PreflightSQLImport(strings.NewReader(tc.sql), "mysql")
			if err != nil {
				t.Fatalf("preflight SQL import: %v", err)
			}
			if result.Safe || result.Reason == nil {
				t.Fatalf("result = %#v, want mysql client-command rejection", result)
			}
			if result.Reason.Code != SQLImportPreflightMySQLClientCommand {
				t.Fatalf("reason code = %q, want %q", result.Reason.Code, SQLImportPreflightMySQLClientCommand)
			}
			if result.Reason.Directive != tc.wantDirective {
				t.Fatalf("directive = %q, want %q", result.Reason.Directive, tc.wantDirective)
			}
			if result.Reason.StatementIndex != tc.wantStmtIndex {
				t.Fatalf("statementIndex = %d, want %d", result.Reason.StatementIndex, tc.wantStmtIndex)
			}
		})
	}
}

func TestPreflightSQLImportAllowsMidStatementKeywordsInSiblingDialects(t *testing.T) {
	cases := []struct {
		name   string
		dbType string
		sql    string
	}{
		{
			name:   "oracle hierarchical start with and connect by",
			dbType: "oracle",
			sql:    "SELECT * FROM emp\nSTART WITH mgr IS NULL\nCONNECT BY PRIOR empno = mgr;\n",
		},
		{
			name:   "dameng sequence start with",
			dbType: "dameng",
			sql:    "CREATE SEQUENCE seq_order\nSTART WITH 1\nINCREMENT BY 1;\n",
		},
		{
			name:   "oracle plsql exit when",
			dbType: "oracle",
			sql:    "BEGIN\n  LOOP\n    EXIT WHEN i > 10;\n  END LOOP;\nEND;\n",
		},
		{
			name:   "oracle create table with sqlplus command column names",
			dbType: "oracle",
			sql:    "CREATE TABLE audit_log (\n  id NUMBER,\n  host VARCHAR2(64),\n  prompt VARCHAR2(200),\n  remark VARCHAR2(500)\n);\n",
		},
		{
			name:   "hive create table with source column",
			dbType: "hive",
			sql:    "CREATE TABLE events (\n  id BIGINT,\n  source STRING\n);\n",
		},
		{
			name:   "sqlite decimal literal on continuation line",
			dbType: "sqlite",
			sql:    "SELECT 1 +\n  .5;\n",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result, err := PreflightSQLImport(strings.NewReader(tc.sql), tc.dbType)
			if err != nil {
				t.Fatalf("preflight SQL import: %v", err)
			}
			if !result.Safe || result.Reason != nil {
				t.Fatalf("result = %#v, want ordinary %s SQL to remain safe", result, tc.dbType)
			}
		})
	}
}

func TestPreflightSQLImportStillRejectsDirectivesInSiblingDialects(t *testing.T) {
	cases := []struct {
		name          string
		dbType        string
		sql           string
		wantCode      SQLImportPreflightReasonCode
		wantDirective string
	}{
		{
			name:          "oracle leading comment then START directive",
			dbType:        "oracle",
			sql:           "-- run child\nSTART child.sql\n",
			wantCode:      SQLImportPreflightSQLPlusCommand,
			wantDirective: "START",
		},
		{
			name:          "oracle at-include after unsemicoloned SET",
			dbType:        "oracle",
			sql:           "SET DEFINE OFF\n@child.sql\n",
			wantCode:      SQLImportPreflightSQLPlusCommand,
			wantDirective: "@",
		},
		{
			name:          "dameng SPOOL directive",
			dbType:        "dameng",
			sql:           "SPOOL out.log\nSELECT 1 FROM dual;\n",
			wantCode:      SQLImportPreflightSQLPlusCommand,
			wantDirective: "SPOOL",
		},
		{
			name:          "hive leading comment then source directive",
			dbType:        "hive",
			sql:           "-- load\nsource child.hql;\n",
			wantCode:      SQLImportPreflightHiveClientCommand,
			wantDirective: "source",
		},
		{
			name:          "hive mid-statement bang command",
			dbType:        "hive",
			sql:           "SELECT 1\n!sh id\n",
			wantCode:      SQLImportPreflightHiveClientCommand,
			wantDirective: "!sh",
		},
		{
			name:          "sqlite leading comment then dot read directive",
			dbType:        "sqlite",
			sql:           "-- import\n.read child.sql\n",
			wantCode:      SQLImportPreflightSQLiteClientCommand,
			wantDirective: ".read",
		},
		{
			name:          "sqlserver mid-batch sqlcmd include",
			dbType:        "sqlserver",
			sql:           "SELECT 1;\n:r child.sql\nGO\n",
			wantCode:      SQLImportPreflightSQLCmdCommand,
			wantDirective: ":r",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result, err := PreflightSQLImport(strings.NewReader(tc.sql), tc.dbType)
			if err != nil {
				t.Fatalf("preflight SQL import: %v", err)
			}
			if result.Safe || result.Reason == nil {
				t.Fatalf("result = %#v, want %s rejection", result, tc.wantCode)
			}
			if result.Reason.Code != tc.wantCode {
				t.Fatalf("reason code = %q, want %q", result.Reason.Code, tc.wantCode)
			}
			if result.Reason.Directive != tc.wantDirective {
				t.Fatalf("directive = %q, want %q", result.Reason.Directive, tc.wantDirective)
			}
		})
	}
}
