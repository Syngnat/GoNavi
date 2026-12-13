package sync

import (
	"strings"
	"testing"
)

func TestParseCreateIndexName(t *testing.T) {
	tests := []struct {
		name      string
		statement string
		want      string
	}{
		{"plain", "CREATE INDEX idx_orders_user ON orders (user_id)", "idx_orders_user"},
		{"unique", "CREATE UNIQUE INDEX accounts_email_key ON accounts (email)", "accounts_email_key"},
		{"quoted pg", `CREATE INDEX "idx_orders_status" ON public.orders (status)`, "idx_orders_status"},
		{"backtick mysql", "CREATE INDEX `idx_users_name` ON `app`.`users` (`name`)", "idx_users_name"},
		{"bracket mssql", "CREATE INDEX [idx_orders_created] ON [dbo].[orders] ([created_at])", "idx_orders_created"},
		{"if not exists", "CREATE INDEX IF NOT EXISTS idx_a ON t (a)", "idx_a"},
		{"not an index", "ALTER TABLE orders ADD COLUMN note TEXT", ""},
		{"too short", "CREATE INDEX", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := parseCreateIndexName(tt.statement); got != tt.want {
				t.Fatalf("parseCreateIndexName(%q) = %q, want %q", tt.statement, got, tt.want)
			}
		})
	}
}

func TestIndexNameUsageReportsCrossTableCollision(t *testing.T) {
	usage := newIndexNameUsage()
	planA := SchemaMigrationPlan{
		TargetSchema: "LS",
		PostDataSQL:  []string{"CREATE INDEX LS_IDX_NAME ON table_a (name)"},
	}
	planB := SchemaMigrationPlan{
		TargetSchema: "LS",
		PostDataSQL:  []string{"CREATE INDEX LS_IDX_NAME ON table_b (name)"},
	}

	if warnings := usage.warningsFor(planA, "table_a"); len(warnings) != 0 {
		t.Fatalf("first table must not warn, got %v", warnings)
	}
	warnings := usage.warningsFor(planB, "table_b")
	if len(warnings) != 1 {
		t.Fatalf("expected one collision warning, got %v", warnings)
	}
	if !strings.Contains(warnings[0], "LS_IDX_NAME") || !strings.Contains(warnings[0], "table_a") {
		t.Fatalf("warning should name the index and the first owner, got %q", warnings[0])
	}
}

func TestIndexNameUsageIgnoresDifferentSchemas(t *testing.T) {
	usage := newIndexNameUsage()
	planA := SchemaMigrationPlan{TargetSchema: "APP", PostDataSQL: []string{"CREATE INDEX idx_name ON a (name)"}}
	planB := SchemaMigrationPlan{TargetSchema: "OPS", PostDataSQL: []string{"CREATE INDEX idx_name ON b (name)"}}

	usage.warningsFor(planA, "a")
	if warnings := usage.warningsFor(planB, "b"); len(warnings) != 0 {
		t.Fatalf("same index name in another schema is legal, got %v", warnings)
	}
}

func TestIndexNameUsageIsCaseInsensitive(t *testing.T) {
	usage := newIndexNameUsage()
	usage.warningsFor(SchemaMigrationPlan{TargetSchema: "LS", PostDataSQL: []string{"CREATE INDEX idx_name ON a (name)"}}, "a")
	warnings := usage.warningsFor(SchemaMigrationPlan{TargetSchema: "ls", PostDataSQL: []string{"CREATE INDEX IDX_NAME ON b (name)"}}, "b")
	if len(warnings) != 1 {
		t.Fatalf("index names collide case-insensitively on Oracle-like targets, got %v", warnings)
	}
}
