package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"
)

type sideEffectInspectBackend struct {
	*fakeBackend
	execCalls int
}

func (b *sideEffectInspectBackend) InspectSQL(dbType, sql string) appcore.SQLInspection {
	return appcore.InspectSQL(dbType, sql)
}

func (b *sideEffectInspectBackend) AuthorizeSQLConnection(config connection.ConnectionConfig, sql string) error {
	return appcore.NewApp().AuthorizeMCPConnectionSQL(config, sql)
}

func (b *sideEffectInspectBackend) ExecuteSQLFromMCP(ctx context.Context, config connection.ConnectionConfig, dbName string, query string, maxRows int) connection.QueryResult {
	b.execCalls++
	return b.fakeBackend.ExecuteSQLFromMCP(ctx, config, dbName, query, maxRows)
}

func TestMCPExecuteSQLBlocksSideEffectFunctionsOnReadOnlyConnection(t *testing.T) {
	cases := []struct {
		name string
		sql  string
	}{
		{name: "setval", sql: "SELECT setval('orders_id_seq', 999)"},
		{name: "nextval", sql: "SELECT nextval('orders_id_seq')"},
		{name: "pg_terminate_backend", sql: "SELECT pg_terminate_backend(42)"},
		{name: "pg_cancel_backend", sql: "SELECT pg_cancel_backend(42)"},
		{name: "set_config", sql: "SELECT set_config('default_transaction_read_only', 'off', false)"},
		{name: "lo_unlink", sql: "SELECT pg_catalog.lo_unlink(42)"},
		{name: "dblink_exec", sql: "SELECT dblink_exec('dbname=app', 'DELETE FROM orders')"},
		{name: "pg_read_file", sql: "SELECT pg_read_file('/etc/passwd')"},
		{name: "unicode_escaped_dblink_exec", sql: `SELECT U&"\0064blink_exec"('dbname=app', 'DELETE FROM orders')`},
		{name: "e_string_backslash_dblink", sql: `SELECT E'\'' , dblink_exec(chr(100), chr(101)) -- '`},
		{name: "standard_conforming_rollback_breakout", sql: `SELECT 'foo\' ; ROLLBACK; SET default_transaction_read_only = off; SELECT purge_orders() -- '`},
		{name: "query_to_xml_smuggle", sql: `SELECT query_to_xml('SELECT dblink_exec(''conn'', ''DELETE FROM orders'')', false, true, '')`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			roView := connection.SavedConnectionView{
				ID:   "pg-ro",
				Name: "PG ReadOnly",
				Config: connection.ConnectionConfig{
					ID:       "pg-ro",
					Type:     "postgres",
					Host:     "127.0.0.1",
					Port:     5432,
					Database: "app",
					ReadOnly: true,
				},
			}
			base := &fakeBackend{
				editableConnection: roView,
				safetyLevel:        ai.PermissionFull,
				queryResult: connection.QueryResult{
					Success: true,
					Data: []connection.ResultSetData{{
						Columns: []string{"res"},
						Rows:    []map[string]interface{}{{"res": 999}},
					}},
				},
			}
			backend := &sideEffectInspectBackend{fakeBackend: base}
			service := NewService(backend)

			res, out, err := service.ExecuteSQL(context.Background(), nil, executeSQLArgs{
				ConnectionID: "pg-ro",
				SQL:          tc.sql,
			})
			if err != nil {
				t.Fatalf("unexpected transport error: %v", err)
			}
			if res == nil || !res.IsError {
				t.Fatalf("ExecuteSQL(%q) succeeded on read-only connection: out=%+v", tc.sql, out)
			}
			if backend.execCalls != 0 {
				t.Fatalf("blocked side-effect SQL %q reached backend execution (%d calls)", tc.sql, backend.execCalls)
			}

			// Verify AgentToolCatalog never advertises side-effect functions as ToolEffectReadOnly.
			catalog := NewAgentToolCatalog(backend)
			rawArgs, _ := json.Marshal(executeSQLArgs{ConnectionID: "pg-ro", SQL: tc.sql})
			effect, resolveErr := catalog.ResolveEffect(context.Background(), agentSQLToolName, rawArgs)
			if resolveErr == nil || !errors.Is(resolveErr, ErrAgentToolPolicyDenied) {
				t.Fatalf("ResolveEffect(%q) on read-only connection = (%q, %v), want ErrAgentToolPolicyDenied", tc.sql, effect, resolveErr)
			}
			if effect == runharness.ToolEffectReadOnly {
				t.Fatalf("ResolveEffect(%q) must never classify side-effect call as read-only", tc.sql)
			}
		})
	}
}
