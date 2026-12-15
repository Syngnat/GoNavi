package sync

import (
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestBuildWatermarkTargetLookupQueryUsesInClauseForSingleTieColumn(t *testing.T) {
	plan := watermarkRuntimePlan{
		targetType:       "mysql",
		targetQueryTable: "app.orders",
		targetColumns: []connection.ColumnDefinition{
			{Name: "id", Type: "bigint"},
			{Name: "name", Type: "varchar(64)"},
		},
		targetTieColumns: []string{"id"},
	}
	rows := []map[string]interface{}{
		{"id": int64(10), "name": "a"},
		{"id": int64(20), "name": "b"},
		{"id": int64(10), "name": "dup"},
	}
	query, err := buildWatermarkTargetLookupQuery(plan, rows)
	if err != nil {
		t.Fatalf("buildWatermarkTargetLookupQuery returned error: %v", err)
	}
	if !strings.Contains(query, "WHERE `id` IN (10, 20)") {
		t.Fatalf("expected single-column IN clause, got: %s", query)
	}
	if strings.Contains(query, " OR ") {
		t.Fatalf("did not expect OR chain for single tie column: %s", query)
	}
}

func TestSyncComparableValuesEqualAndFastSingleKey(t *testing.T) {
	if !syncComparableValuesEqual(int64(42), int(42)) {
		t.Fatalf("expected int64(42) == int(42)")
	}
	if !syncComparableValuesEqual([]byte("hello"), "hello") {
		t.Fatalf("expected []byte == string")
	}
	if syncComparableValuesEqual("a", "b") {
		t.Fatalf("expected different strings not equal")
	}
	if syncComparableValuesEqual(nil, "a") || !syncComparableValuesEqual(nil, nil) {
		t.Fatalf("unexpected nil comparison result")
	}

	k1, ok1 := syncRowKey(map[string]interface{}{"id": int64(100)}, []string{"id"})
	k2, ok2 := syncRowKey(map[string]interface{}{"id": int(100)}, []string{"id"})
	if !ok1 || !ok2 || k1 != k2 {
		t.Fatalf("expected matching fast int keys: k1=%q(%v) k2=%q(%v)", k1, ok1, k2, ok2)
	}
}
