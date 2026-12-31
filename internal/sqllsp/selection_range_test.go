package sqllsp

import (
	"context"
	"strings"
	"testing"
)

func sliceRange(sql string, r Range) string {
	lines := strings.Split(sql, "\n")
	if r.StartLine < 1 || r.EndLine > len(lines) {
		return ""
	}
	if r.StartLine == r.EndLine {
		line := lines[r.StartLine-1]
		if r.StartColumn-1 < 0 || r.EndColumn-1 > len(line) {
			return ""
		}
		return line[r.StartColumn-1 : r.EndColumn-1]
	}
	var b strings.Builder
	b.WriteString(lines[r.StartLine-1][r.StartColumn-1:])
	for l := r.StartLine; l < r.EndLine-1; l++ {
		b.WriteByte('\n')
		b.WriteString(lines[l])
	}
	b.WriteByte('\n')
	b.WriteString(lines[r.EndLine-1][:r.EndColumn-1])
	return b.String()
}

func TestSelectionRangeNestedSubqueryAndFunctionCalls(t *testing.T) {
	svc := NewService()
	sql := "select * from (select t.company_code, round(decode(a.status, '5', 0, 1)) from orders t)"
	// Cursor inside "status" of a.status
	statusIdx := strings.Index(sql, "status")
	pos := Position{Line: 1, Column: statusIdx + 2}

	resp := svc.SelectionRange(context.Background(), SelectionRangeRequest{
		SQL:       sql,
		Positions: []Position{pos},
		Dialect:   "oracle",
	})
	if !resp.Supported {
		t.Fatalf("expected Oracle dialect to be supported")
	}
	if len(resp.Chains) != 1 {
		t.Fatalf("expected 1 chain, got %d", len(resp.Chains))
	}

	got := make([]string, 0, len(resp.Chains[0]))
	for _, node := range resp.Chains[0] {
		got = append(got, sliceRange(sql, node.Range))
	}

	expected := []string{
		"status",
		"a.status",
		"a.status, '5', 0, 1",
		"(a.status, '5', 0, 1)",
		"decode(a.status, '5', 0, 1)",
		"(decode(a.status, '5', 0, 1))",
		"round(decode(a.status, '5', 0, 1))",
		"select t.company_code, round(decode(a.status, '5', 0, 1)) from orders t",
		"(select t.company_code, round(decode(a.status, '5', 0, 1)) from orders t)",
		sql,
	}
	if len(got) != len(expected) {
		t.Fatalf("chain length mismatch:\n got (%d): %#v\nwant (%d): %#v", len(got), got, len(expected), expected)
	}
	for i := range expected {
		if got[i] != expected[i] {
			t.Fatalf("chain[%d] mismatch:\n got: %q\nwant: %q", i, got[i], expected[i])
		}
	}
}

func TestSelectionRangeRespectsQuotesCommentsAndBrackets(t *testing.T) {
	svc := NewService()
	tests := []struct {
		name     string
		dialect  string
		sql      string
		needle   string
		expected []string
	}{
		{
			name:    "skips fake parens in string literal and comment",
			dialect: "oracle",
			sql:     "select (/* (fake */ q'[hello)world]', t.col) from dual",
			needle:  "col",
			expected: []string{
				"col",
				"t.col",
				"/* (fake */ q'[hello)world]', t.col",
				"(/* (fake */ q'[hello)world]', t.col)",
			},
		},
		{
			name:    "supports array square brackets and json braces",
			dialect: "postgres",
			sql:     "SELECT arr[1 + idx] FROM t WHERE payload = '{a}'",
			needle:  "idx",
			expected: []string{
				"idx",
				"1 + idx",
				"[1 + idx]",
			},
		},
		{
			name:    "expands SQL Server bracket identifier inner to outer",
			dialect: "sqlserver",
			sql:     "SELECT [order_no] FROM [dbo].[orders]",
			needle:  "order_no",
			expected: []string{
				"order_no",
				"[order_no]",
			},
		},
		{
			name:    "expands quoted string inner to outer",
			dialect: "mysql",
			sql:     "SELECT 'active' FROM users",
			needle:  "active",
			expected: []string{
				"active",
				"'active'",
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			idx := strings.Index(tc.sql, tc.needle)
			if idx < 0 {
				t.Fatalf("needle %q not found", tc.needle)
			}
			resp := svc.SelectionRange(context.Background(), SelectionRangeRequest{
				SQL:       tc.sql,
				Positions: []Position{{Line: 1, Column: idx + 2}},
				Dialect:   tc.dialect,
			})
			if !resp.Supported || len(resp.Chains) != 1 {
				t.Fatalf("unexpected response: %+v", resp)
			}
			got := make([]string, 0, len(resp.Chains[0]))
			for _, node := range resp.Chains[0] {
				got = append(got, sliceRange(tc.sql, node.Range))
			}
			for _, want := range tc.expected {
				found := false
				for _, item := range got {
					if item == want {
						found = true
						break
					}
				}
				if !found {
					t.Fatalf("expected %q in chain %#v", want, got)
				}
			}
		})
	}
}

func TestSelectionRangeMultiStatementAndCancelledContext(t *testing.T) {
	svc := NewService()
	sql := "SELECT (1 + 2);\nSELECT (3 + 4);"
	idx := strings.Index(sql, "3")
	resp := svc.SelectionRange(context.Background(), SelectionRangeRequest{
		SQL:       sql,
		Positions: []Position{{Line: 2, Column: idx - strings.Index(sql, "\n")}},
		Dialect:   "postgres",
	})
	if len(resp.Chains) != 1 || len(resp.Chains[0]) < 4 {
		t.Fatalf("expected multi-level chain, got %+v", resp.Chains)
	}
	last := sliceRange(sql, resp.Chains[0][len(resp.Chains[0])-1].Range)
	if last != sql {
		t.Fatalf("expected outermost range to be full document, got %q", last)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	cancelledResp := svc.SelectionRange(ctx, SelectionRangeRequest{
		SQL:       sql,
		Positions: []Position{{Line: 1, Column: 1}},
		Dialect:   "postgres",
	})
	if cancelledResp.Supported {
		t.Fatalf("expected cancelled context to abort early")
	}
}
