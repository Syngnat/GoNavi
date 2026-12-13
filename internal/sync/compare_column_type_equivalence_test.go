package sync

import (
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestCrossDialectColumnTypeEquivalent(t *testing.T) {
	cases := []struct {
		left, right          string
		sourceType, destType string
		expected             bool
	}{
		// 金仓 MySQL 兼容版 → PG 内核的常见无损等价拼写。
		{"varchar(180)", "character varying(180)", "kingbase", "kingbase", true},
		{"datetime", "timestamp without time zone", "kingbase", "kingbase", true},
		{"int", "integer", "kingbase", "kingbase", true},
		{"decimal(10,2)", "numeric(10,2)", "kingbase", "kingbase", true},
		{"longtext", "text", "kingbase", "kingbase", true},
		{"blob", "bytea", "kingbase", "kingbase", true},
		{"double", "double precision", "kingbase", "kingbase", true},
		{"varchar(64)", "text", "kingbase", "kingbase", true}, // 目标为 PG 家族无上限 text，单向放宽
		{"text", "varchar(64)", "kingbase", "kingbase", false},
		// 同引擎 MySQL → MySQL：容量缩水与截断风险必须继续报告，不得静默吞掉。
		{"longtext", "text", "mysql", "mysql", false},
		{"mediumtext", "text", "mysql", "mysql", false},
		{"varchar(20000)", "text", "mysql", "mysql", false},
		{"varchar(64)", "text", "mysql", "mysql", false},
		{"datetime", "timestamp", "mysql", "mysql", false},
		{"int", "bigint", "mysql", "mysql", false},
		{"varchar(64)", "varchar(32)", "mysql", "mysql", false},
		{"char(10)", "varchar(10)", "mysql", "mysql", false},
		// 位宽不同或反向缩水，在任何引擎组合下都绝不能判为等价。
		{"integer", "mediumint", "mysql", "mysql", false},
		{"integer", "mediumint", "kingbase", "kingbase", false},
		{"int2", "tinyint", "kingbase", "kingbase", false},
		{"smallint", "tinyint", "mysql", "mysql", false},
		{"bit(8)", "boolean", "mysql", "mysql", false},
		{"bit(8)", "boolean", "kingbase", "kingbase", false},
		{"bytea", "tinyblob", "kingbase", "mysql", false},
		{"bytea", "tinyblob", "kingbase", "kingbase", false},
	}
	for _, tc := range cases {
		actual := crossDialectColumnTypeEquivalentForEngines(tc.left, tc.right, tc.sourceType, tc.destType)
		if actual != tc.expected {
			t.Fatalf("crossDialectColumnTypeEquivalentForEngines(%q, %q, %q, %q) = %v, want %v",
				tc.left, tc.right, tc.sourceType, tc.destType, actual, tc.expected)
		}
	}
}

// 金仓 MySQL 兼容版与 PG 内核同名表：拼写差异不应被预检当成「不可自动修复的
// 类型差异」阻断同步。
func TestUnsupportedExistingTargetSchemaDiffsIgnoresCrossDialectSpelling(t *testing.T) {
	sourceCols := []connection.ColumnDefinition{
		{Name: "id", Type: "bigint", Nullable: "NO"},
		{Name: "code", Type: "varchar(180)", Nullable: "YES"},
		{Name: "amount", Type: "decimal(18,2)", Nullable: "YES"},
		{Name: "fault_time", Type: "datetime", Nullable: "YES"},
		{Name: "note", Type: "longtext", Nullable: "YES"},
	}
	targetCols := []connection.ColumnDefinition{
		{Name: "id", Type: "bigint", Nullable: "NO"},
		{Name: "code", Type: "character varying(180)", Nullable: "YES"},
		{Name: "amount", Type: "numeric(18,2)", Nullable: "YES"},
		{Name: "fault_time", Type: "timestamp without time zone", Nullable: "YES"},
		{Name: "note", Type: "text", Nullable: "YES"},
	}

	unsupported := UnsupportedExistingTargetSchemaDiffs(sourceCols, targetCols, "kingbase", "kingbase")
	if len(unsupported) != 0 {
		t.Fatalf("expected no unsupported diffs for cross-dialect equivalent types, got %s", DescribeColumnStructureDiffs(unsupported))
	}
}

// MySQL → MySQL 的 longtext → text 必须保留为容量降级（ColumnDiffCapacityDegraded），
// 不得被跨方言等价逻辑吞掉。
func TestMySQLSameEngineLongtextToTextPreservesCapacityDegradedDiff(t *testing.T) {
	sourceCols := []connection.ColumnDefinition{
		{Name: "content", Type: "longtext", Nullable: "YES"},
	}
	targetCols := []connection.ColumnDefinition{
		{Name: "content", Type: "text", Nullable: "YES"},
	}

	diffs := diffColumnStructures(sourceCols, targetCols, "mysql", "mysql")
	if len(diffs) != 1 || diffs[0].Kind != ColumnDiffCapacityDegraded {
		t.Fatalf("expected MySQL longtext -> text to report capacity_degraded, got %#v", diffs)
	}
}

// 真实差异仍然要报告（金仓同驱动，可空性不同）。
func TestUnsupportedExistingTargetSchemaDiffsStillReportsRealChanges(t *testing.T) {
	sourceCols := []connection.ColumnDefinition{
		{Name: "code", Type: "varchar(180)", Nullable: "YES"},
	}
	targetCols := []connection.ColumnDefinition{
		{Name: "code", Type: "character varying(180)", Nullable: "NO"},
	}

	unsupported := UnsupportedExistingTargetSchemaDiffs(sourceCols, targetCols, "kingbase", "kingbase")
	if len(unsupported) != 1 || unsupported[0].Kind != ColumnDiffNullable {
		t.Fatalf("expected a nullable diff for nullable->not null, got %#v", unsupported)
	}
}
