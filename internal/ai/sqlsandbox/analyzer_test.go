package sqlsandbox

import (
	"math"
	"strings"
	"testing"
)

func TestParseDMLPreviewPlanAndUndoGeneration(t *testing.T) {
	updatePlan, err := ParseDMLPreviewPlan("mysql", "UPDATE t_orders o SET o.pay_status = 2, o.amount = o.amount * 0.9 WHERE o.id IN (101, 102);", 10)
	if err != nil {
		t.Fatalf("ParseDMLPreviewPlan UPDATE: %v", err)
	}
	if updatePlan.TableName != "t_orders" || !updatePlan.HasWhere || len(updatePlan.Assignments) != 2 {
		t.Fatalf("unexpected update plan: %+v", updatePlan)
	}
	if !strings.Contains(updatePlan.PreviewSQL, "__gn_after_0") || !strings.Contains(updatePlan.PreviewSQL, "LIMIT 10") {
		t.Fatalf("unexpected preview SQL: %s", updatePlan.PreviewSQL)
	}

	diffs, undo := BuildDiffAndUndoFromProjectedRows("mysql", updatePlan, []string{"id"}, []map[string]any{
		{
			"id":           int64(101),
			"pay_status":   int64(1),
			"amount":       int64(1000),
			"__gn_after_0": int64(2),
			"__gn_after_1": int64(900),
		},
	})
	if len(diffs) != 1 || len(diffs[0].Changes) != 2 {
		t.Fatalf("expected 1 row diff with 2 changed columns, got %+v", diffs)
	}
	if len(undo) != 1 || !strings.Contains(undo[0], "UPDATE `t_orders` SET `pay_status` = 1, `amount` = 1000 WHERE `id` = 101;") {
		t.Fatalf("unexpected UPDATE undo SQL: %v", undo)
	}

	deletePlan, err := ParseDMLPreviewPlan("postgres", "DELETE FROM public.t_sessions WHERE expired = true", 5)
	if err != nil {
		t.Fatalf("ParseDMLPreviewPlan DELETE: %v", err)
	}
	delDiffs, delUndo := BuildDiffAndUndoFromProjectedRows("postgres", deletePlan, []string{"id"}, []map[string]any{
		{"id": "sess-9", "owner": "O'Reilly"},
	})
	if len(delDiffs) != 1 || delDiffs[0].Action != "DELETE" {
		t.Fatalf("unexpected DELETE diffs: %+v", delDiffs)
	}
	if len(delUndo) != 1 || !strings.Contains(delUndo[0], `'O''Reilly'`) || !strings.HasPrefix(delUndo[0], `INSERT INTO "public"."t_sessions"`) {
		t.Fatalf("unexpected DELETE undo SQL: %v", delUndo)
	}
}

func TestAnalyzeSQLRiskDetectsLockAndBlastRadiusHazards(t *testing.T) {
	cases := []struct {
		name         string
		dialect      string
		sql          string
		rows         int64
		wantSeverity RiskSeverity
		wantCode     string
	}{
		{
			name:         "update without where is critical",
			dialect:      "mysql",
			sql:          "UPDATE users SET active = 0",
			rows:         0,
			wantSeverity: RiskCritical,
			wantCode:     "MISSING_WHERE_CLAUSE",
		},
		{
			name:         "postgres create index without concurrently is high",
			dialect:      "postgres",
			sql:          "CREATE INDEX idx_orders_buyer ON t_orders(buyer_id)",
			rows:         50000,
			wantSeverity: RiskHigh,
			wantCode:     "PG_INDEX_NOT_CONCURRENT",
		},
		{
			name:         "mysql alter table without algorithm on large table is high",
			dialect:      "mysql",
			sql:          "ALTER TABLE t_orders ADD COLUMN ext_note VARCHAR(64)",
			rows:         250000,
			wantSeverity: RiskHigh,
			wantCode:     "MYSQL_ONLINE_DDL_UNSPECIFIED",
		},
		{
			name:         "bounded indexed update is low",
			dialect:      "mysql",
			sql:          "UPDATE t_orders SET pay_status = 2 WHERE id = 42",
			rows:         1,
			wantSeverity: RiskLow,
			wantCode:     "LOW_RISK_STATEMENT",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rep := AnalyzeSQLRisk(tc.dialect, tc.sql, tc.rows)
			if rep.Severity != tc.wantSeverity {
				t.Fatalf("severity = %s, want %s (findings=%+v)", rep.Severity, tc.wantSeverity, rep.Findings)
			}
			found := false
			for _, f := range rep.Findings {
				if f.Code == tc.wantCode {
					found = true
					break
				}
			}
			if !found {
				t.Fatalf("expected finding code %q in %+v", tc.wantCode, rep.Findings)
			}
		})
	}
}

func TestParseDMLPreviewPlanLexerCommentsOracleAndDialectLiterals(t *testing.T) {
	// 1. Newlines after verb, inline comment with semicolon, Oracle qualified star, and trailing ORDER BY / LIMIT stripping.
	oraPlan, err := ParseDMLPreviewPlan(
		"oracle",
		"UPDATE\n\torders SET note = 'a;b' /* inline ; comment */, active = 1 WHERE id = 7 ORDER BY id DESC",
		5,
	)
	if err != nil {
		t.Fatalf("ParseDMLPreviewPlan oracle multiline: %v", err)
	}
	if !strings.Contains(oraPlan.PreviewSQL, "SELECT orders.*,") || strings.Contains(oraPlan.CountSQL, "ORDER BY") {
		t.Fatalf("expected qualified orders.* and stripped ORDER BY, got count=%q preview=%q", oraPlan.CountSQL, oraPlan.PreviewSQL)
	}

	// 2. Numeric int64 vs float64 equality avoids false diff, and Oracle/MSSQL bool formats as 1/0 while MySQL escapes backslashes.
	diffs, undoOra := BuildDiffAndUndoFromProjectedRows("oracle", oraPlan, []string{"id"}, []map[string]any{
		{
			"id":           int64(7),
			"note":         `path\to\file`,
			"active":       true,
			"__gn_after_0": "a;b",
			"__gn_after_1": float64(1),
		},
	})
	// active was bool(true) vs float64(1), note changed -> note must be in Changes; Undo for Oracle bool(true) must emit = 1.
	if len(diffs) != 1 || len(undoOra) != 1 || !strings.Contains(undoOra[0], `"active" = 1`) {
		t.Fatalf("expected Oracle numeric bool literal 1 in undo, got diffs=%+v undo=%v", diffs, undoOra)
	}

	// Check int64(1000000) vs float64(1000000) produces zero false diff and MySQL escapes backslashes.
	myPlan, err := ParseDMLPreviewPlan("mysql", "UPDATE\tlogs SET amount = 1000000, path = 'x' WHERE id = 1 LIMIT 5", 5)
	if err != nil {
		t.Fatalf("ParseDMLPreviewPlan mysql tab: %v", err)
	}
	if strings.Contains(myPlan.CountSQL, "LIMIT") {
		t.Fatalf("expected trailing LIMIT stripped from CountSQL: %s", myPlan.CountSQL)
	}
	myDiffs, myUndo := BuildDiffAndUndoFromProjectedRows("mysql", myPlan, []string{"id"}, []map[string]any{
		{
			"id":           int64(1),
			"amount":       int64(1000000),
			"path":         `C:\temp\a.log`,
			"__gn_after_0": float64(1000000),
			"__gn_after_1": "x",
		},
	})
	if len(myDiffs) != 1 || len(myDiffs[0].Changes) != 1 || myDiffs[0].Changes[0].Column != "path" {
		t.Fatalf("expected int64(1000000) == float64(1000000) without false diff, got %+v", myDiffs)
	}
	if len(myUndo) != 1 || !strings.Contains(myUndo[0], `'C:\\temp\\a.log'`) {
		t.Fatalf("expected MySQL backslash escaping in undo SQL, got %v", myUndo)
	}
}

func TestBuildDiffAndUndoNonFiniteFloats(t *testing.T) {
	pgPlan, err := ParseDMLPreviewPlan("postgres", "UPDATE events SET ratio = 0.5, unchanged_nan = unchanged_nan, unchanged_inf = unchanged_inf WHERE id = 1", 5)
	if err != nil {
		t.Fatalf("ParseDMLPreviewPlan postgres: %v", err)
	}
	diffs, undo := BuildDiffAndUndoFromProjectedRows("postgres", pgPlan, []string{"id"}, []map[string]any{
		{
			"id":            int64(1),
			"ratio":         math.NaN(),
			"unchanged_nan": math.NaN(),
			"unchanged_inf": math.Inf(1),
			"__gn_after_0":  0.5,
			"__gn_after_1":  math.NaN(),
			"__gn_after_2":  math.Inf(1),
		},
	})
	if len(diffs) != 1 || len(diffs[0].Changes) != 1 || diffs[0].Changes[0].Column != "ratio" {
		t.Fatalf("expected only ratio changed without false NaN/+Inf diffs, got %+v", diffs)
	}
	if len(undo) != 1 || !strings.Contains(undo[0], `"ratio" = 'NaN'`) {
		t.Fatalf("expected quoted 'NaN' literal in postgres undo SQL, got %v", undo)
	}

	trinoPlan, err := ParseDMLPreviewPlan("trino", "DELETE FROM events WHERE id = 2", 5)
	if err != nil {
		t.Fatalf("ParseDMLPreviewPlan trino: %v", err)
	}
	_, trinoUndo := BuildDiffAndUndoFromProjectedRows("trino", trinoPlan, []string{"id"}, []map[string]any{
		{"id": int64(2), "ratio": math.Inf(-1), "score": math.NaN()},
	})
	if len(trinoUndo) != 1 || !strings.Contains(trinoUndo[0], "-infinity()") || !strings.Contains(trinoUndo[0], "nan()") {
		t.Fatalf("expected presto/trino non-finite float functions in undo SQL, got %v", trinoUndo)
	}
}
