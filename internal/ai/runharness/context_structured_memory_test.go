package runharness

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestStructuredCompactionPreservesConfirmedSchemaAndSQLFindings(t *testing.T) {
	toolPayload := `{"connectionId":"conn-1","dbName":"ecommerce","statements":[{"sql":"SELECT order_id, pay_amount FROM t_orders WHERE status = 2 LIMIT 50"}],"results":[{"columns":["order_id","pay_amount","buyer_id"],"rowCount":50,"rows":[{"order_id":1,"pay_amount":99.5,"buyer_id":10},{"order_id":2,"pay_amount":120,"buyer_id":11}]}],"padding":"` + strings.Repeat("x", 900) + `"}`
	messages := []Message{
		{ID: "u1", Sequence: 1, Role: "user", Content: "查一下已支付订单金额"},
		{ID: "t1", Sequence: 2, Role: "tool", ToolCallID: "call-1", Content: toolPayload},
		{ID: "a1", Sequence: 3, Role: "assistant", Content: strings.Repeat("分析结论如下。", 70) + "\n```sql\nSELECT SUM(pay_amount) FROM t_orders WHERE status = 2\n```"},
		{ID: "u2", Sequence: 4, Role: "user", Content: "现在按买家分组统计"},
	}

	built, err := NewDeterministicContextBuilder().Build(context.Background(), ContextBuildRequest{
		Run:                         RunSnapshot{ID: "run-1", SessionID: "s-1"},
		Messages:                    messages,
		ManualCompactBeforeSequence: 3,
		ContextWindowTokens:         100_000,
		ReservedOutputTokens:        2_000,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !built.Compression.ContentCompacted {
		t.Fatalf("expected manual compaction to trigger ContentCompacted: %+v", built.Compression)
	}
	projectedTool := built.Request.Messages[1].Content
	if !strings.Contains(projectedTool, "t_orders") || !strings.Contains(projectedTool, "rows=50") || !strings.Contains(projectedTool, "pay_amount") {
		t.Fatalf("expected structured tool digest to retain SQL and columns, got %s", projectedTool)
	}
	if len(projectedTool) >= len(toolPayload)/2 {
		t.Fatalf("expected tool payload shortened substantially: got %d vs %d", len(projectedTool), len(toolPayload))
	}

	digest := BuildStructuredSessionDigest(messages[:3])
	if !strings.Contains(digest, "Confirmed Schema") && !strings.Contains(digest, "Verified Queries") {
		t.Fatalf("unexpected digest: %s", digest)
	}
}

func TestPromptCacheStabilizerProducesByteIdenticalSystemPromptAcrossHeartbeats(t *testing.T) {
	snap1 := WorkspaceSnapshot{
		SchemaVersion:    1,
		SourceKind:       WorkspaceDesktop,
		SourceID:         "desktop",
		SourceInstanceID: "inst-1",
		Revision:         10,
		CapturedAt:       time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC),
		ActiveContext:    map[string]any{"connectionId": "conn-1", "dbName": "orders"},
		Tabs:             []WorkspaceTab{{ID: "tab-1", Kind: "query", Draft: "SELECT 1"}},
	}
	_ = snap1.Normalize()
	snap2 := snap1
	snap2.Revision = 42
	snap2.CapturedAt = time.Date(2026, 12, 26, 10, 15, 30, 0, time.UTC)
	_ = snap2.Normalize()

	msg1, _, err := workspaceContextMessage(&snap1, workspaceSnapshotReference(snap1), "")
	if err != nil {
		t.Fatal(err)
	}
	msg2, _, err := workspaceContextMessage(&snap2, workspaceSnapshotReference(snap2), "")
	if err != nil {
		t.Fatal(err)
	}
	if msg1.Content == msg2.Content {
		t.Fatal("raw workspace messages with different timestamps/revisions should differ before stabilization")
	}

	ai1, err := toAIMessages([]Message{msg1})
	if err != nil {
		t.Fatal(err)
	}
	ai2, err := toAIMessages([]Message{msg2})
	if err != nil {
		t.Fatal(err)
	}
	if ai1[0].Content != ai2[0].Content {
		t.Fatalf("expected byte-identical provider system prompt for KV cache hit:\n1=%s\n2=%s", ai1[0].Content, ai2[0].Content)
	}
}
