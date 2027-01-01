package db

import (
	"context"
	"net/url"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestPostgresDSNEnforcesDefaultTransactionReadOnly(t *testing.T) {
	t.Parallel()

	pg := &PostgresDB{}
	roCfg := connection.ConnectionConfig{
		Type:             "postgres",
		Host:             "127.0.0.1",
		Port:             5432,
		User:             "reader",
		Password:         "secret",
		Database:         "app",
		ReadOnly:         true,
		ConnectionParams: "default_transaction_read_only=off&options=-c default_transaction_read_only=off --default-transaction-read-only=off -cdefault_transaction_read_only=false -c search_path=app",
	}
	parsed, err := url.Parse(pg.getDSN(roCfg))
	if err != nil {
		t.Fatalf("parse postgres DSN failed: %v", err)
	}
	if got := parsed.Query().Get("default_transaction_read_only"); got != "on" {
		t.Fatalf("readonly postgres DSN default_transaction_read_only = %q, want %q", got, "on")
	}
	if opts := parsed.Query().Get("options"); strings.Contains(strings.ToLower(opts), "default_transaction_read_only") ||
		strings.Contains(strings.ToLower(opts), "default-transaction-read-only") ||
		!strings.Contains(opts, "search_path=app") {
		t.Fatalf("readonly postgres DSN options = %q, want default_transaction_read_only stripped and search_path preserved", opts)
	}

	rwCfg := roCfg
	rwCfg.ReadOnly = false
	rwCfg.ConnectionParams = ""
	parsedRW, err := url.Parse(pg.getDSN(rwCfg))
	if err != nil {
		t.Fatalf("parse writable postgres DSN failed: %v", err)
	}
	if got := parsedRW.Query().Get("default_transaction_read_only"); got != "" {
		t.Fatalf("writable postgres DSN should not force default_transaction_read_only, got %q", got)
	}

	questCfg := roCfg
	questCfg.Type = "questdb"
	questCfg.ConnectionParams = ""
	parsedQuest, err := url.Parse(pg.getDSN(questCfg))
	if err != nil {
		t.Fatalf("parse questdb DSN failed: %v", err)
	}
	if got := parsedQuest.Query().Get("default_transaction_read_only"); got != "" {
		t.Fatalf("questdb DSN must not inject default_transaction_read_only, got %q", got)
	}
}

func TestReadOnlyQueryWithArgsUsesReadOnlyTransaction(t *testing.T) {
	type readOnlyArgsQuerier interface {
		QueryReadOnlyContextWithArgs(context.Context, string, []any) ([]map[string]interface{}, []string, error)
	}
	state := &readOnlyDriverState{}
	pg := &PostgresDB{conn: openReadOnlyTestDB(t, state)}
	querier, ok := interface{}(pg).(readOnlyArgsQuerier)
	if !ok {
		t.Fatal("PostgresDB must implement ReadOnlyQueryArgsContexter")
	}
	rows, fields, err := querier.QueryReadOnlyContextWithArgs(context.Background(), "SELECT value FROM items WHERE id = $1", []any{1})
	if err != nil || len(rows) != 5 || len(fields) != 1 {
		t.Fatalf("QueryReadOnlyContextWithArgs rows=%v fields=%v err=%v", rows, fields, err)
	}
	if !state.options.ReadOnly || state.begins != 1 || state.queries != 1 || state.rollbacks != 1 || state.commits != 0 {
		t.Fatalf("unexpected tx state: %+v", state)
	}

	mysqlState := &readOnlyDriverState{}
	mysqlDB := &MySQLDB{conn: openReadOnlyTestDB(t, mysqlState)}
	mysqlQuerier, ok := interface{}(mysqlDB).(readOnlyArgsQuerier)
	if !ok {
		t.Fatal("MySQLDB must implement ReadOnlyQueryArgsContexter")
	}
	if _, _, err := mysqlQuerier.QueryReadOnlyContextWithArgs(context.Background(), "SELECT value FROM items WHERE id = ?", []any{1}); err != nil {
		t.Fatalf("MySQL QueryReadOnlyContextWithArgs failed: %v", err)
	}
	if !mysqlState.options.ReadOnly || mysqlState.rollbacks != 1 || mysqlState.commits != 0 {
		t.Fatalf("unexpected mysql tx state: %+v", mysqlState)
	}

	customState := &readOnlyDriverState{}
	customDB := &CustomDB{conn: openReadOnlyTestDB(t, customState), driver: "postgres"}
	if _, _, err := customDB.QueryReadOnlyContext(context.Background(), "SELECT value FROM items"); err != nil {
		t.Fatalf("CustomDB QueryReadOnlyContext failed: %v", err)
	}
	if _, _, err := customDB.QueryReadOnlyContextWithArgs(context.Background(), "SELECT value FROM items WHERE id = $1", []any{1}); err != nil {
		t.Fatalf("CustomDB QueryReadOnlyContextWithArgs failed: %v", err)
	}
	if !customState.options.ReadOnly || customState.begins != 2 || customState.rollbacks != 2 || customState.commits != 0 {
		t.Fatalf("unexpected custom tx state: %+v", customState)
	}
	_ = strings.TrimSpace("")
}
