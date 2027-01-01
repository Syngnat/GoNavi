package notebook

import (
	"encoding/json"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"
)

func TestBuildSessionNotebookExtractsExecutableCellsAndScrubsPII(t *testing.T) {
	ai.DefaultPIIPseudonymVault().Reset()
	toolCalls, _ := json.Marshal([]map[string]any{
		{
			"function": map[string]any{
				"name":      "execute_sql",
				"arguments": `{"connectionId":"conn-1","sql":"SELECT id, pay_amount FROM t_orders WHERE mobile = '13812345678' LIMIT 20"}`,
			},
		},
	})

	nb := BuildSessionNotebook(BuildInput{
		SessionID:    "sess-nb-1",
		Title:        "退款订单复盘",
		ConnectionID: "conn-1",
		PinnedRules:  []string{"金额单位均为分"},
		ScrubPII:     true,
		Messages: []runharness.Message{
			{Role: "user", Content: "排查手机 13812345678 的支付订单"},
			{
				Role:      "assistant",
				ToolCalls: toolCalls,
				Content:   "已核实订单状态，复跑统计查询如下：\n```sql\nSELECT status, COUNT(*) FROM t_orders GROUP BY status;\n```",
			},
		},
	})

	if len(nb.SQLQueries) != 2 {
		t.Fatalf("expected 2 unique SQL queries extracted, got %d (%+v)", len(nb.SQLQueries), nb.SQLQueries)
	}
	if strings.Contains(nb.Markdown, "13812345678") {
		t.Fatalf("raw PII mobile leaked into exported notebook markdown:\n%s", nb.Markdown)
	}
	if !strings.Contains(nb.Markdown, "[PHONE_001]") || !strings.Contains(nb.Markdown, "金额单位均为分") {
		t.Fatalf("expected pseudonym [PHONE_001] and pinned rule in markdown:\n%s", nb.Markdown)
	}
}
