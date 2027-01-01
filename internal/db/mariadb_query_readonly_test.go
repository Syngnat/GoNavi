//go:build gonavi_full_drivers || gonavi_mariadb_driver

package db

import (
	"context"
	"testing"
)

func TestMariaDBReadOnlyQueryTransaction(t *testing.T) {
	state := &readOnlyDriverState{}
	database := &MariaDB{conn: openReadOnlyTestDB(t, state)}
	if _, _, err := database.QueryReadOnlyContext(context.Background(), "SELECT value"); err != nil {
		t.Fatalf("MariaDB QueryReadOnlyContext failed: %v", err)
	}
	if !state.options.ReadOnly || state.begins != 1 || state.queries != 1 || state.rollbacks != 1 || state.commits != 0 {
		t.Fatalf("MariaDB read-only tx state = %+v", state)
	}

	argsState := &readOnlyDriverState{}
	argsDB := &MariaDB{conn: openReadOnlyTestDB(t, argsState)}
	if _, _, err := argsDB.QueryReadOnlyContextWithArgs(context.Background(), "SELECT value WHERE id = ?", []any{1}); err != nil {
		t.Fatalf("MariaDB QueryReadOnlyContextWithArgs failed: %v", err)
	}
	if !argsState.options.ReadOnly || argsState.rollbacks != 1 || argsState.commits != 0 {
		t.Fatalf("MariaDB read-only args tx state = %+v", argsState)
	}
}
