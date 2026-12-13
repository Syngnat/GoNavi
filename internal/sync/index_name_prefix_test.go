package sync

import (
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestSyncIndexNameAppliesPrefix(t *testing.T) {
	tests := []struct {
		name   string
		prefix string
		source string
		want   string
	}{
		{name: "empty prefix keeps source name", prefix: "", source: "idx_create_time", want: "idx_create_time"},
		{name: "blank prefix keeps source name", prefix: "   ", source: "idx_create_time", want: "idx_create_time"},
		{name: "prefix is prepended verbatim", prefix: "LS_IDX_", source: "idx_create_time", want: "LS_IDX_idx_create_time"},
		{name: "table-derived prefix", prefix: "APPLY_MAIN_", source: "idx_no", want: "APPLY_MAIN_idx_no"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := syncIndexName(test.prefix, test.source); got != test.want {
				t.Fatalf("syncIndexName(%q, %q) = %q, want %q", test.prefix, test.source, got, test.want)
			}
		})
	}
}

// 撞名才是加前缀的动机：两张源表的同名索引，加上表级前缀后必须变得互不相同，
// 否则批量同步仍然在第二张表失败。
func TestSyncIndexNameDisambiguatesSameIndexAcrossTables(t *testing.T) {
	a := syncIndexName("T_APPLY_MAIN_", "idx_create_time")
	b := syncIndexName("T_APPLY_ITEM_", "idx_create_time")
	if a == b {
		t.Fatalf("prefixed names still collide: %q", a)
	}
}

func TestSyncIndexNameKeepsWithinIdentifierLimit(t *testing.T) {
	long := strings.Repeat("c", 200)
	got := syncIndexName("LS_IDX_", long)
	limit := oracleLikeIndexNameMaxLength
	if len([]rune(got)) > limit {
		t.Fatalf("prefixed index name exceeds %d chars: %d", limit, len([]rune(got)))
	}
	if !strings.HasPrefix(got, "LS_IDX_") {
		t.Fatalf("prefix was dropped while truncating: %q", got)
	}
	// 两个不同的超长源名在截断后仍必须可区分，否则哈希后缀没起作用。
	other := syncIndexName("LS_IDX_", long+"x")
	if got == other {
		t.Fatalf("truncated names collapsed to the same value: %q", got)
	}
}

func TestSyncIndexNameHandlesOversizedPrefix(t *testing.T) {
	got := syncIndexName(strings.Repeat("P", oracleLikeIndexNameMaxLength+20), "idx_a")
	if len([]rune(got)) > oracleLikeIndexNameMaxLength {
		t.Fatalf("oversized prefix was not trimmed: %d chars", len([]rune(got)))
	}
}

func TestApplyIndexNamePrefixLeavesSourceUntouched(t *testing.T) {
	source := []connection.IndexDefinition{{Name: "idx_a"}, {Name: "idx_b"}}
	prefixed := applyIndexNamePrefix(source, "LS_IDX_")

	if source[0].Name != "idx_a" || source[1].Name != "idx_b" {
		t.Fatalf("applyIndexNamePrefix mutated its input: %#v", source)
	}
	if prefixed[0].Name != "LS_IDX_idx_a" || prefixed[1].Name != "LS_IDX_idx_b" {
		t.Fatalf("unexpected prefixed names: %#v", prefixed)
	}
}

func TestApplyIndexNamePrefixWithoutPrefixReturnsInput(t *testing.T) {
	source := []connection.IndexDefinition{{Name: "idx_a"}}
	if got := applyIndexNamePrefix(source, ""); len(got) != 1 || got[0].Name != "idx_a" {
		t.Fatalf("empty prefix changed the index list: %#v", got)
	}
}
