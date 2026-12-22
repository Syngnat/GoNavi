package app

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

func TestInspectSQLBlocksSideEffectFunctions(t *testing.T) {
	t.Parallel()

	blocked := []struct {
		name   string
		dbType string
		sql    string
	}{
		{name: "postgres setval", dbType: "postgres", sql: "SELECT setval('orders_id_seq', 999)"},
		{name: "postgres nextval", dbType: "postgres", sql: "SELECT nextval('orders_id_seq')"},
		{name: "postgres schema qualified setval", dbType: "postgres", sql: "SELECT pg_catalog.setval('orders_id_seq', 1, true)"},
		{name: "postgres no-space quoted setval", dbType: "postgres", sql: `SELECT"setval"('orders_id_seq', 999)`},
		{name: "postgres quoted and commented nextval", dbType: "postgres", sql: `SELECT "pg_catalog"."nextval" /* bypass */ ('orders_id_seq')`},
		{name: "postgres cte setval", dbType: "postgres", sql: "WITH s AS (SELECT setval('orders_id_seq', 1)) SELECT * FROM s"},
		{name: "postgres pg_terminate_backend", dbType: "postgres", sql: "SELECT pg_terminate_backend(42)"},
		{name: "postgres pg_cancel_backend", dbType: "postgres", sql: "SELECT pg_cancel_backend(42)"},
		{name: "postgres set_config", dbType: "postgres", sql: "SELECT set_config('default_transaction_read_only', 'off', false)"},
		{name: "postgres pg_read_file", dbType: "postgres", sql: "SELECT pg_read_file('/etc/passwd')"},
		{name: "postgres pg_read_binary_file", dbType: "postgres", sql: "SELECT pg_read_binary_file('postgresql.conf')"},
		{name: "postgres pg_ls_dir", dbType: "postgres", sql: "SELECT pg_ls_dir('.')"},
		{name: "postgres pg_stat_file", dbType: "postgres", sql: "SELECT pg_stat_file('PG_VERSION')"},
		{name: "postgres lo_create", dbType: "postgres", sql: "SELECT pg_catalog.lo_create(0)"},
		{name: "postgres lo_unlink", dbType: "postgres", sql: "SELECT lo_unlink(42)"},
		{name: "postgres lo_import", dbType: "postgres", sql: "SELECT lo_import('/etc/passwd')"},
		{name: "postgres lo_export", dbType: "postgres", sql: "SELECT lo_export(42, '/tmp/out')"},
		{name: "postgres lo_from_bytea", dbType: "postgres", sql: "SELECT lo_from_bytea(0, '\\x01')"},
		{name: "postgres lo_write", dbType: "postgres", sql: "SELECT lo_write(0, '\\x01')"},
		{name: "postgres dblink_exec", dbType: "postgres", sql: "SELECT dblink_exec('dbname=app', 'DELETE FROM orders')"},
		{name: "postgres dblink", dbType: "postgres", sql: "SELECT * FROM dblink('conn', 'SELECT 1') AS t(a int)"},
		{name: "postgres dblink_connect", dbType: "postgres", sql: "SELECT dblink_connect('c', 'host=127.0.0.1')"},
		{name: "postgres pg_reload_conf", dbType: "postgres", sql: "SELECT pg_reload_conf()"},
		{name: "postgres pg_advisory_lock", dbType: "postgres", sql: "SELECT pg_advisory_lock(1)"},
		{name: "postgres pg_notify", dbType: "postgres", sql: "SELECT pg_notify('orders', 'purge')"},
		{name: "mysql load_file", dbType: "mysql", sql: "SELECT LOAD_FILE('/etc/passwd')"},
		{name: "mysql get_lock", dbType: "mysql", sql: "SELECT GET_LOCK('k', 5)"},
		{name: "sqlite load_extension", dbType: "sqlite", sql: "SELECT load_extension('/tmp/evil.so')"},
		{name: "values with setval", dbType: "postgres", sql: "VALUES (setval('orders_id_seq', 1))"},
		{name: "postgres unicode escaped dblink_exec", dbType: "postgres", sql: `SELECT U&"\0064blink_exec"('dbname=app', 'DELETE FROM orders')`},
		{name: "postgres unicode uescape setval", dbType: "postgres", sql: `SELECT U&"!0073etval" /* trick */ UESCAPE '!' ('orders_id_seq', 1)`},
		{name: "postgres unicode 6-hex setval", dbType: "postgres", sql: `SELECT U&"\+000073etval"('orders_id_seq', 1)`},
		{name: "postgres malformed unicode ident fails closed", dbType: "postgres", sql: `SELECT U&"\ZZZZ"()`},
		{name: "postgres E-string backslash smuggle dblink", dbType: "postgres", sql: `SELECT E'\'' , dblink_exec(chr(100), chr(101)) -- '`},
		{name: "postgres E-string backslash smuggle setval", dbType: "postgres", sql: `SELECT E'\'' , setval('orders_id_seq', 999) -- '`},
		{name: "postgres standard_conforming_strings rollback breakout", dbType: "postgres", sql: `SELECT 'foo\' ; ROLLBACK; SET default_transaction_read_only = off; SELECT purge_orders() -- '`},
		{name: "postgres multi-statement rollback breakout", dbType: "postgres", sql: `SELECT 1; ROLLBACK; SELECT purge_orders()`},
		{name: "mysql single-quote backslash smuggle load_file", dbType: "mysql", sql: `SELECT '\'' , LOAD_FILE(CHAR(47,101,116,99,47,112,97,115,115,119,100)) -- '`},
		{name: "mysql double-quote backslash smuggle delete", dbType: "mysql", sql: `SELECT "\"" , DELETE FROM orders -- "`},
		{name: "mysql backslash smuggle rollback breakout", dbType: "mysql", sql: `SELECT '\'' ; ROLLBACK; SELECT purge_orders() -- '`},
		{name: "postgres query_to_xml dynamic sql", dbType: "postgres", sql: `SELECT query_to_xml('SELECT dblink_exec(''conn'', ''DELETE FROM orders'')', false, true, '')`},
		{name: "postgres adminpack pg_file_write", dbType: "postgres", sql: `SELECT pg_file_write('/tmp/pwn', 'x', false)`},
		{name: "postgres crosstab dynamic sql", dbType: "postgres", sql: `SELECT * FROM crosstab('SELECT 1') AS ct(a int)`},
	}

	for _, tc := range blocked {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if isReadOnlySQLQuery(tc.dbType, tc.sql) {
				t.Fatalf("isReadOnlySQLQuery(%q, %q) = true, want false", tc.dbType, tc.sql)
			}
			inspection := InspectSQL(tc.dbType, tc.sql)
			if inspection.ReadOnly {
				t.Fatalf("InspectSQL(%q, %q).ReadOnly = true, want false", tc.dbType, tc.sql)
			}
			cfg := connection.ConnectionConfig{Type: tc.dbType, ReadOnly: true}
			if err := ensureConnectionAllowsQuery(cfg, tc.sql); err == nil {
				t.Fatalf("ensureConnectionAllowsQuery allowed %q on readonly %s connection", tc.sql, tc.dbType)
			}
		})
	}

	allowed := []struct {
		name   string
		dbType string
		sql    string
	}{
		{name: "normal aggregates", dbType: "postgres", sql: "SELECT COUNT(*), NOW(), COALESCE(name, 'setval(1)') FROM orders"},
		{name: "string literal and comment", dbType: "postgres", sql: "SELECT 'lo_unlink(42)' AS note -- set_config('a', 'b', false)"},
		{name: "dollar quoted literal", dbType: "postgres", sql: "SELECT $$dblink_exec('conn', 'DELETE FROM orders')$$ AS note"},
		{name: "column named setval without call", dbType: "postgres", sql: "SELECT setval, nextval FROM audit_columns"},
		{name: "postgres benign unicode identifier", dbType: "postgres", sql: `SELECT U&"\0069d" FROM orders`},
	}

	for _, tc := range allowed {
		tc := tc
		t.Run("allow/"+tc.name, func(t *testing.T) {
			t.Parallel()
			if !isReadOnlySQLQuery(tc.dbType, tc.sql) {
				t.Fatalf("isReadOnlySQLQuery(%q, %q) = false, want true", tc.dbType, tc.sql)
			}
			if !InspectSQL(tc.dbType, tc.sql).ReadOnly {
				t.Fatalf("InspectSQL(%q, %q).ReadOnly = false, want true", tc.dbType, tc.sql)
			}
		})
	}
}

type readOnlyEnforcedProbeDB struct {
	*fakeBatchWriteDB
	readOnlyCalls     int
	readOnlyArgsCalls int
	readOnlyErr       error
	lastReadOnlyQuery string
	lastReadOnlyArgs  []any
}

func (p *readOnlyEnforcedProbeDB) QueryReadOnlyContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	p.readOnlyCalls++
	p.lastReadOnlyQuery = query
	if p.readOnlyErr != nil {
		return nil, nil, p.readOnlyErr
	}
	return []map[string]interface{}{{"ok": 1}}, []string{"ok"}, nil
}

func (p *readOnlyEnforcedProbeDB) QueryReadOnlyContextWithArgs(ctx context.Context, query string, args []any) ([]map[string]interface{}, []string, error) {
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	p.readOnlyArgsCalls++
	p.lastReadOnlyQuery = query
	p.lastReadOnlyArgs = append([]any(nil), args...)
	if p.readOnlyErr != nil {
		return nil, nil, p.readOnlyErr
	}
	return []map[string]interface{}{{"ok": 1}}, []string{"ok"}, nil
}

func (p *readOnlyEnforcedProbeDB) QueryContextWithArgs(ctx context.Context, query string, _ []any) ([]map[string]interface{}, []string, error) {
	return p.QueryContext(ctx, query)
}

func (p *readOnlyEnforcedProbeDB) ExecContextWithArgs(ctx context.Context, query string, _ []any) (int64, error) {
	return p.ExecContext(ctx, query)
}

func TestReadOnlyConnectionsEnforceReadOnlyTransactionsForUDFs(t *testing.T) {
	roErr := errors.New("pq: cannot execute DELETE in a read-only transaction")
	roConfig := connection.ConnectionConfig{
		ID:       "pg-ro",
		Type:     "postgres",
		Host:     "127.0.0.1",
		Port:     5432,
		Database: "app",
		ReadOnly: true,
	}

	setupApp := func(t *testing.T, inst db.Database, level ai.SQLPermissionLevel) *App {
		t.Helper()
		orig := newDatabaseFunc
		t.Cleanup(func() { newDatabaseFunc = orig })
		newDatabaseFunc = func(string) (db.Database, error) { return inst, nil }
		a := newSQLAuditTestApp(t)
		saveHeadlessSafetyLevel(t, &HeadlessRuntime{app: a}, level)
		if _, err := a.SaveConnection(connection.SavedConnectionInput{
			ID:     roConfig.ID,
			Name:   "PG RO",
			Config: roConfig,
		}); err != nil {
			t.Fatalf("SaveConnection failed: %v", err)
		}
		return a
	}

	t.Run("MCP read-only connection routes UDF through QueryReadOnlyContext", func(t *testing.T) {
		probe := &readOnlyEnforcedProbeDB{fakeBatchWriteDB: &fakeBatchWriteDB{}, readOnlyErr: roErr}
		a := setupApp(t, probe, ai.PermissionFull)
		res, _ := NewMCPQueryExecutor(a).DBQueryMultiAuthorizedContextWithDialect(
			context.Background(), roConfig, "app", "SELECT purge_orders()", true, 100,
		)
		if res.Success {
			t.Fatalf("expected read-only transaction error, got success: %#v", res)
		}
		if probe.readOnlyCalls != 1 || probe.queryCalls != 0 || probe.execCalls != 0 {
			t.Fatalf("expected QueryReadOnlyContext only, got ro=%d query=%d exec=%d", probe.readOnlyCalls, probe.queryCalls, probe.execCalls)
		}
	})

	t.Run("MCP read-only connection blocks setval before driver", func(t *testing.T) {
		probe := &readOnlyEnforcedProbeDB{fakeBatchWriteDB: &fakeBatchWriteDB{}}
		a := setupApp(t, probe, ai.PermissionFull)
		res, _ := NewMCPQueryExecutor(a).DBQueryMultiAuthorizedContextWithDialect(
			context.Background(), roConfig, "app", "SELECT setval('orders_id_seq', 999)", true, 100,
		)
		if res.Success {
			t.Fatalf("expected static policy block for setval, got success: %#v", res)
		}
		if probe.readOnlyCalls != 0 || probe.queryCalls != 0 || probe.execCalls != 0 {
			t.Fatalf("setval reached driver: ro=%d query=%d exec=%d", probe.readOnlyCalls, probe.queryCalls, probe.execCalls)
		}
	})

	t.Run("MCP writable connection under PermissionReadOnly routes UDF through QueryReadOnlyContext", func(t *testing.T) {
		probe := &readOnlyEnforcedProbeDB{fakeBatchWriteDB: &fakeBatchWriteDB{}, readOnlyErr: roErr}
		a := setupApp(t, probe, ai.PermissionReadOnly)
		rwConfig := roConfig
		rwConfig.ID = "pg-rw"
		rwConfig.ReadOnly = false
		if _, err := a.SaveConnection(connection.SavedConnectionInput{
			ID:     rwConfig.ID,
			Name:   "PG RW",
			Config: rwConfig,
		}); err != nil {
			t.Fatalf("SaveConnection failed: %v", err)
		}
		res, _ := NewMCPQueryExecutor(a).DBQueryMultiAuthorizedContextWithDialect(
			context.Background(), rwConfig, "app", "SELECT purge_orders()", false, 100,
		)
		if res.Success {
			t.Fatalf("expected read-only transaction error under PermissionReadOnly, got success: %#v", res)
		}
		if probe.readOnlyCalls != 1 || probe.queryCalls != 0 || probe.execCalls != 0 {
			t.Fatalf("expected QueryReadOnlyContext only, got ro=%d query=%d exec=%d", probe.readOnlyCalls, probe.queryCalls, probe.execCalls)
		}
	})

	t.Run("MCP fail-closed when postgres driver lacks ReadOnlyQueryContexter", func(t *testing.T) {
		plain := &fakeBatchWriteDB{}
		a := setupApp(t, plain, ai.PermissionFull)
		res, _ := NewMCPQueryExecutor(a).DBQueryMultiAuthorizedContextWithDialect(
			context.Background(), roConfig, "app", "SELECT purge_orders()", true, 100,
		)
		if res.Success || plain.queryCalls != 0 || plain.execCalls != 0 {
			t.Fatalf("expected fail-closed rejection, got success=%t query=%d exec=%d msg=%q", res.Success, plain.queryCalls, plain.execCalls, res.Message)
		}
	})

	t.Run("DBQueryMulti / DBQuery / DBQueryAI / DBQueryIsolated / CLI / Params enforce read-only tx", func(t *testing.T) {
		probe := &readOnlyEnforcedProbeDB{fakeBatchWriteDB: &fakeBatchWriteDB{}}
		a := setupApp(t, probe, ai.PermissionReadOnly)

		if res := a.DBQueryMulti(roConfig, "app", "SELECT 1", "q-multi"); !res.Success {
			t.Fatalf("DBQueryMulti failed: %s", res.Message)
		}
		if res := a.DBQuery(roConfig, "app", "SELECT 1"); !res.Success {
			t.Fatalf("DBQuery failed: %s", res.Message)
		}
		if res := a.DBQueryAI(roConfig, "app", "SELECT 1"); !res.Success {
			t.Fatalf("DBQueryAI failed: %s", res.Message)
		}
		if res := a.DBQueryIsolated(roConfig, "app", "SELECT 1"); !res.Success {
			t.Fatalf("DBQueryIsolated failed: %s", res.Message)
		}
		rt := &HeadlessRuntime{app: a, executor: NewCLIQueryExecutor(a)}
		if res := rt.Query(context.Background(), roConfig, "app", "SELECT 1", HeadlessQueryOptions{}); !res.Success {
			t.Fatalf("CLI Query failed: %s", res.Message)
		}
		if probe.readOnlyCalls != 5 || probe.queryCalls != 0 || probe.execCalls != 0 {
			t.Fatalf("expected 5 read-only tx calls and 0 ordinary calls, got ro=%d query=%d exec=%d", probe.readOnlyCalls, probe.queryCalls, probe.execCalls)
		}

		if res := a.DBQueryMultiWithParams(roConfig, "app", "SELECT purge_orders(:id)", "q-params", []connection.QueryParamBinding{
			{Name: "id", Value: "1", Type: "number"},
		}, true); !res.Success {
			t.Fatalf("DBQueryMultiWithParams failed: %s", res.Message)
		}
		if probe.readOnlyArgsCalls != 1 || probe.queryCalls != 0 || probe.execCalls != 0 {
			t.Fatalf("expected 1 read-only args tx call and 0 ordinary calls, got roArgs=%d query=%d exec=%d", probe.readOnlyArgsCalls, probe.queryCalls, probe.execCalls)
		}
	})

	t.Run("DBQueryAI on writable connection under PermissionReadOnly rejects multi-statement rollback breakout", func(t *testing.T) {
		probe := &readOnlyEnforcedProbeDB{fakeBatchWriteDB: &fakeBatchWriteDB{}}
		a := setupApp(t, probe, ai.PermissionReadOnly)
		rwConfig := roConfig
		rwConfig.ID = ""
		rwConfig.ReadOnly = false

		for _, payload := range []string{
			"SELECT 1; ROLLBACK; SELECT purge_orders()",
			`SELECT 'foo\' ; ROLLBACK; SET default_transaction_read_only = off; SELECT purge_orders() -- '`,
			`SELECT E'\'' ; ROLLBACK; SELECT purge_orders() -- '`,
		} {
			res := a.DBQueryAI(rwConfig, "app", payload)
			if res.Success {
				t.Fatalf("DBQueryAI allowed breakout payload %q: %#v", payload, res)
			}
		}
		if probe.readOnlyCalls != 0 || probe.queryCalls != 0 || probe.execCalls != 0 {
			t.Fatalf("breakout payload reached driver: ro=%d query=%d exec=%d", probe.readOnlyCalls, probe.queryCalls, probe.execCalls)
		}
	})

	t.Run("Headless ExecuteSQLFile fails closed under PermissionReadOnly", func(t *testing.T) {
		probe := &readOnlyEnforcedProbeDB{fakeBatchWriteDB: &fakeBatchWriteDB{}}
		a := setupApp(t, probe, ai.PermissionReadOnly)
		rt := &HeadlessRuntime{app: a, executor: NewCLIQueryExecutor(a)}
		filePath := t.TempDir() + "/udf.sql"
		if err := writeTestFile(filePath, "SELECT purge_orders();\n"); err != nil {
			t.Fatalf("write sql file: %v", err)
		}
		rwConfig := roConfig
		rwConfig.ID = ""
		rwConfig.ReadOnly = false
		res := rt.ExecuteSQLFile(context.Background(), rwConfig, "app", filePath, HeadlessSQLFileOptions{AllowMutating: true})
		if res.Success {
			t.Fatalf("ExecuteSQLFile unexpectedly succeeded under PermissionReadOnly: %#v", res)
		}
		if probe.readOnlyCalls != 0 || probe.queryCalls != 0 || probe.execCalls != 0 {
			t.Fatalf("ExecuteSQLFile reached driver under PermissionReadOnly: ro=%d query=%d exec=%d", probe.readOnlyCalls, probe.queryCalls, probe.execCalls)
		}
	})

	t.Run("Web runtime resolves saved ReadOnly policy even if caller passes ReadOnly=false", func(t *testing.T) {
		probe := &readOnlyEnforcedProbeDB{fakeBatchWriteDB: &fakeBatchWriteDB{}, readOnlyErr: roErr}
		a := setupApp(t, probe, ai.PermissionFull)
		a.webRuntime = true

		spoofed := roConfig
		spoofed.ReadOnly = false
		spoofed.Protection = connection.ConnectionProtectionConfig{}

		if res := a.DBQuery(spoofed, "app", "DELETE FROM orders"); res.Success {
			t.Fatalf("spoofed DBQuery DELETE succeeded on saved read-only connection")
		}
		if probe.readOnlyCalls != 0 || probe.queryCalls != 0 || probe.execCalls != 0 {
			t.Fatalf("spoofed DBQuery DELETE reached driver: ro=%d query=%d exec=%d", probe.readOnlyCalls, probe.queryCalls, probe.execCalls)
		}

		res := a.DBQueryMulti(spoofed, "app", "SELECT purge_orders()", "q-spoof")
		if res.Success {
			t.Fatalf("spoofed DBQueryMulti UDF succeeded on saved read-only connection")
		}
		if probe.readOnlyCalls != 1 || probe.queryCalls != 0 || probe.execCalls != 0 {
			t.Fatalf("spoofed DBQueryMulti did not enforce QueryReadOnlyContext: ro=%d query=%d exec=%d", probe.readOnlyCalls, probe.queryCalls, probe.execCalls)
		}
	})

	t.Run("Writable connection still returns rows for SELECT setval", func(t *testing.T) {
		if !shouldTryQueryResultFirst("postgres", "SELECT setval('orders_id_seq', 1)") {
			t.Fatal("shouldTryQueryResultFirst must return true for writable SELECT setval so rows are not discarded via Exec")
		}
		if strings.TrimSpace(sqlSnippet("SELECT setval('orders_id_seq', 1)")) == "" {
			t.Fatal("unexpected empty snippet")
		}
	})
}

func writeTestFile(path string, content string) error {
	return os.WriteFile(path, []byte(content), 0o600)
}
