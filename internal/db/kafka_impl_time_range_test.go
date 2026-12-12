//go:build gonavi_full_drivers || gonavi_kafka_driver

package db

import (
	"strings"
	"testing"
	"time"

	kafka "github.com/segmentio/kafka-go"
)

func TestParseKafkaSQLTimestamp(t *testing.T) {
	local := time.Date(2026, 12, 11, 10, 30, 0, 0, time.Local)
	tests := []struct {
		name  string
		input string
		want  int64
		ok    bool
	}{
		{name: "quoted datetime", input: "'2026-12-11 10:30:00'", want: local.UnixMilli(), ok: true},
		{name: "quoted date only", input: "'2026-12-11'", want: time.Date(2026, 12, 11, 0, 0, 0, 0, time.Local).UnixMilli(), ok: true},
		{name: "epoch seconds", input: "1765417800", want: 1765417800000, ok: true},
		{name: "epoch millis", input: "1765417800000", want: 1765417800000, ok: true},
		{name: "unparseable", input: "'not-a-time'", ok: false},
		{name: "empty", input: "", ok: false},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got, ok := parseKafkaSQLTimestamp(test.input)
			if ok != test.ok {
				t.Fatalf("parseKafkaSQLTimestamp(%q) ok = %v, want %v", test.input, ok, test.ok)
			}
			if ok && got != test.want {
				t.Fatalf("parseKafkaSQLTimestamp(%q) = %d, want %d", test.input, got, test.want)
			}
		})
	}
}

// 时间筛选必须进查询解析结果，否则后端只会读到 earliest 而忽略时间条件。
func TestParseKafkaSQLTimeRange(t *testing.T) {
	parsed, ok := parseKafkaSQL(`SELECT timestamp, partition FROM "orders" EARLIEST WHERE timestamp >= '2026-12-11 10:00:00' AND timestamp <= '2026-12-11 11:00:00' LIMIT 10`, false)
	if !ok {
		t.Fatal("expected the query to parse")
	}
	if parsed.TimeFrom == 0 || parsed.TimeTo == 0 {
		t.Fatalf("time range was dropped: %#v", parsed)
	}
	if parsed.TimeTo <= parsed.TimeFrom {
		t.Fatalf("time bounds out of order: %#v", parsed)
	}
	if parsed.Limit != 10 {
		t.Fatalf("limit = %d, want 10", parsed.Limit)
	}
}

// 只有下界时不应生成上界；只有上界时也不应误判为「从 1970 开始」。
func TestParseKafkaSQLTimeRangePartial(t *testing.T) {
	fromOnly, ok := parseKafkaSQL(`SELECT * FROM "orders" WHERE timestamp >= '2026-12-11 10:00:00'`, false)
	if !ok || fromOnly.TimeFrom == 0 || fromOnly.TimeTo != 0 {
		t.Fatalf("unexpected lower-only range: %#v", fromOnly)
	}
	toOnly, ok := parseKafkaSQL(`SELECT * FROM "orders" WHERE timestamp <= '2026-12-11 10:00:00'`, false)
	if !ok || toOnly.TimeFrom != 0 || toOnly.TimeTo == 0 {
		t.Fatalf("unexpected upper-only range: %#v", toOnly)
	}
}

// 没有时间谓词时必须保持 0，避免驱动无条件走时间定位路径。
func TestParseKafkaSQLWithoutTimeRange(t *testing.T) {
	parsed, ok := parseKafkaSQL(`SELECT * FROM "orders" LATEST LIMIT 5`, true)
	if !ok {
		t.Fatal("expected the query to parse")
	}
	if parsed.TimeFrom != 0 || parsed.TimeTo != 0 {
		t.Fatalf("unexpected time range: %#v", parsed)
	}
}

func TestKafkaOffsetAtOrAfter(t *testing.T) {
	base := time.Now()
	tests := []struct {
		name      string
		offsets   map[int64]time.Time
		wantValue int64
	}{
		{name: "empty map means no match", offsets: nil, wantValue: -1},
		{name: "picks the smallest offset", offsets: map[int64]time.Time{102: base, 100: base, 101: base}, wantValue: 100},
		{name: "ignores negative sentinel", offsets: map[int64]time.Time{-1: base, 7: base}, wantValue: 7},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := kafkaOffsetAtOrAfter(kafka.PartitionOffsets{Offsets: test.offsets})
			if got != test.wantValue {
				t.Fatalf("kafkaOffsetAtOrAfter() = %d, want %d", got, test.wantValue)
			}
		})
	}
}

// 严格比较（> / <）必须与闭区间（>= / <=）区分：边界语义不同。
func TestParseKafkaSQLTimeRangeStrictOperators(t *testing.T) {
	strict, ok := parseKafkaSQL(`SELECT * FROM "orders" WHERE timestamp > '2026-12-11 10:00:00' AND timestamp < '2026-12-11 11:00:00'`, false)
	if !ok {
		t.Fatal("expected the query to parse")
	}
	if !strict.TimeFromExclusive || !strict.TimeToExclusive {
		t.Fatalf("strict operators were not recorded: %#v", strict)
	}
	if strict.TimeFrom == 0 || strict.TimeTo == 0 {
		t.Fatalf("strict bounds were dropped: %#v", strict)
	}

	inclusive, ok := parseKafkaSQL(`SELECT * FROM "orders" WHERE timestamp >= '2026-12-11 10:00:00' AND timestamp <= '2026-12-11 11:00:00'`, false)
	if !ok {
		t.Fatal("expected the query to parse")
	}
	if inclusive.TimeFromExclusive || inclusive.TimeToExclusive {
		t.Fatalf("inclusive operators were misread as strict: %#v", inclusive)
	}
}

// COUNT(*) 无法套用时间窗口：必须报错而不是返回全量数字。
func TestKafkaCountRejectsTimeFilter(t *testing.T) {
	runtime := &fakeKafkaRuntime{}
	client := &KafkaDB{runtime: runtime}
	_, _, err := client.Query(`SELECT COUNT(*) FROM "orders" WHERE timestamp >= '2026-12-11 10:00:00'`)
	if err == nil {
		t.Fatal("expected COUNT(*) with a time filter to fail")
	}
	if !strings.Contains(err.Error(), "COUNT(*)") {
		t.Fatalf("unexpected error: %v", err)
	}
	// 不带时间筛选时 COUNT(*) 仍然可用。
	if _, _, err := client.Query(`SELECT COUNT(*) FROM "orders"`); err != nil {
		t.Fatalf("plain COUNT(*) should still work: %v", err)
	}
}
