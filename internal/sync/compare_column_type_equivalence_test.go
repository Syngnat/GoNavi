package sync

import (
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestCrossDialectColumnTypeEquivalent(t *testing.T) {
	cases := []struct {
		left, right string
		expected    bool
	}{
		// 金仓 MySQL 兼容版 → PG 内核的常见等价拼写。
		{"varchar(180)", "character varying(180)", true},
		{"datetime", "timestamp without time zone", true},
		{"int", "integer", true},
		{"decimal(10,2)", "numeric(10,2)", true},
		{"longtext", "text", true},
		{"blob", "bytea", true},
		{"double", "double precision", true},
		// 同引擎内的真实差异必须继续报告。
		{"datetime", "timestamp", false},
		{"int", "bigint", false},
		{"varchar(64)", "varchar(32)", false},
		{"char(10)", "varchar(10)", false},
		{"varchar(64)", "text", true}, // 跨方言且写入不会截断：varchar → text 属于放宽
		{"text", "varchar(64)", false}, // 反向是容量收缩，必须报告
	}
	for _, testCase := range cases {
		if actual := crossDialectColumnTypeEquivalent(testCase.left, testCase.right); actual != testCase.expected {
			t.Fatalf("crossDialectColumnTypeEquivalent(%q, %q) = %v, want %v", testCase.left, testCase.right, actual, testCase.expected)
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

// 真实差异仍然要报告（金仓同驱动，varchar 容量缩小）。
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
