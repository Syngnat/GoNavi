package app

import (
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/syncjob"
)

func TestNormalizeTableExistsLookupQualifiesDamengAndOracle(t *testing.T) {
	for _, dbType := range []string{"dameng", "oracle"} {
		cfg := connection.ConnectionConfig{Type: dbType, Database: "APP_TEST"}
		dbName, tableName := normalizeTableExistsLookup(cfg, "APP_TEST", "ORDERS")
		if dbName != "APP_TEST" || tableName != "APP_TEST.ORDERS" {
			t.Fatalf("%s bare lookup = (%q, %q), want (APP_TEST, APP_TEST.ORDERS)", dbType, dbName, tableName)
		}
		dbName2, tableName2 := normalizeTableExistsLookup(cfg, "APP_TEST", "APP_TEST.ORDERS")
		if dbName2 != "APP_TEST" || tableName2 != "APP_TEST.ORDERS" {
			t.Fatalf("%s qualified lookup = (%q, %q), want (APP_TEST, APP_TEST.ORDERS)", dbType, dbName2, tableName2)
		}
	}
}

func TestReconcileExplicitSchemaContentEnablesStructureSync(t *testing.T) {
	def := syncjob.JobDefinition{
		Kind:    syncjob.JobKindReconcile,
		Options: syncjob.ExecutionOptions{Content: "schema"},
	}
	if !dataSyncJobStructureSyncEnabled(def) {
		t.Fatal("expected reconcile with Content=schema to enable structure sync")
	}
	defBoth := syncjob.JobDefinition{
		Kind:    syncjob.JobKindReconcile,
		Options: syncjob.ExecutionOptions{Content: "both"},
	}
	if !dataSyncJobStructureSyncEnabled(defBoth) {
		t.Fatal("expected reconcile with Content=both to enable structure sync")
	}
}
