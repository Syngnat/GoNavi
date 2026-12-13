//go:build gonavi_full_drivers || gonavi_kafka_driver

package db

import (
	"context"
	"testing"
	"time"

	kafka "github.com/segmentio/kafka-go"
)

// fakeKafkaFetcher 用内存日志模拟 broker：records 按 offset 递增，时间也递增。
type fakeKafkaFetcher struct {
	records []kafka.Record
	fetches int
}

func (f *fakeKafkaFetcher) fetchPartition(_ context.Context, request kafkaPartitionFetch) (kafkaPartitionBatch, error) {
	f.fetches++
	batch := make([]kafka.Record, 0, len(f.records))
	for _, record := range f.records {
		if record.Offset >= request.Offset {
			batch = append(batch, record)
		}
	}
	return kafkaPartitionBatch{
		HighWatermark: int64(len(f.records)),
		Records:       kafka.NewRecordReader(batch...),
	}, nil
}

func TestReadKafkaPartitionStopsAtTimeUpperBound(t *testing.T) {
	base := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
	records := make([]kafka.Record, 0, 10)
	for i := 0; i < 10; i++ {
		records = append(records, kafka.Record{
			Offset: int64(i),
			Time:   base.Add(time.Duration(i) * time.Minute),
		})
	}
	// 上界设在第 3 分钟：只应返回 offset 0..2。
	window := kafkaPartitionWindow{
		Topic:     "orders",
		Partition: 0,
		Start:     0,
		End:       10,
		Target:    10,
		TimeTo:    base.Add(2 * time.Minute).UnixMilli(),
	}
	got, _, err := readKafkaPartition(context.Background(), &fakeKafkaFetcher{records: records}, window)
	if err != nil {
		t.Fatalf("readKafkaPartition: %v", err)
	}
	if len(got) != 3 {
		t.Fatalf("expected 3 records within the time bound, got %d", len(got))
	}
	for _, record := range got {
		if record.Message.Time.After(base.Add(2 * time.Minute)) {
			t.Fatalf("record at %s is past the upper bound", record.Message.Time)
		}
	}
}

// 没有上界时不应提前停止。
func TestReadKafkaPartitionWithoutTimeUpperBoundReadsAll(t *testing.T) {
	base := time.Now()
	records := []kafka.Record{
		{Offset: 0, Time: base},
		{Offset: 1, Time: base.Add(time.Hour)},
	}
	window := kafkaPartitionWindow{
		Topic: "orders", Partition: 0, Start: 0, End: 2, Target: 2,
	}
	got, _, err := readKafkaPartition(context.Background(), &fakeKafkaFetcher{records: records}, window)
	if err != nil {
		t.Fatalf("readKafkaPartition: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("expected all records without a time bound, got %d", len(got))
	}
}

// broker 未提供时间戳时不能因为无法判定就丢弃消息。
func TestKafkaRecordAfterTimeLimitIgnoresZeroTimestamp(t *testing.T) {
	window := kafkaPartitionWindow{TimeTo: time.Now().UnixMilli()}
	if kafkaRecordAfterTimeLimit(window, &kafka.Record{}) {
		t.Fatal("a record without a timestamp must not be treated as past the bound")
	}
}

func TestKafkaLatestWindowStartRespectsSeekFloor(t *testing.T) {
	// 时间下界已经把 first 推到 100，"最新 50 条" 只能从 100 起，不能回到 950。
	floor := int64(100)
	if got := kafkaLatestWindowStart(floor, 1000, 50); got < floor {
		t.Fatalf("latest window start %d dropped below the time-seek floor %d", got, floor)
	}
}

func TestApplyKafkaTimeLowerBound(t *testing.T) {
	tests := []struct {
		name   string
		seeked map[int]int64
		want   kafkaOffsetBounds
	}{
		{name: "seek forward", seeked: map[int]int64{0: 120}, want: kafkaOffsetBounds{first: 120, last: 500}},
		{name: "seek behind first keeps first", seeked: map[int]int64{0: 3}, want: kafkaOffsetBounds{first: 10, last: 500}},
		{name: "no match empties the window", seeked: map[int]int64{0: -1}, want: kafkaOffsetBounds{first: 500, last: 500}},
		{name: "partition absent is untouched", seeked: map[int]int64{}, want: kafkaOffsetBounds{first: 10, last: 500}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ranges := map[int]kafkaOffsetBounds{0: {first: 10, last: 500}}
			applyKafkaTimeLowerBound(ranges, []int{0}, tt.seeked)
			if got := ranges[0]; got != tt.want {
				t.Fatalf("bounds = %#v, want %#v", got, tt.want)
			}
		})
	}
}

func TestApplyKafkaTimeUpperBound(t *testing.T) {
	tests := []struct {
		name   string
		seeked map[int]int64
		want   kafkaOffsetBounds
	}{
		// 上界对应 offset 180：180 之后的消息全都越界，终点压到 180。
		{name: "seek cut tail", seeked: map[int]int64{0: 180}, want: kafkaOffsetBounds{first: 10, last: 180}},
		{name: "no record past bound keeps end", seeked: map[int]int64{0: -1}, want: kafkaOffsetBounds{first: 10, last: 500}},
		{name: "offset at end keeps end", seeked: map[int]int64{0: 500}, want: kafkaOffsetBounds{first: 10, last: 500}},
		// 整个分区都在窗口之后（offset <= first）：收窄为空窗口 [first, first)，
		// 既不会形成负窗口，也避免继续发起无用 fetch 或让 latest 模式跳到尾部。
		{name: "bound at first collapses empty", seeked: map[int]int64{0: 10}, want: kafkaOffsetBounds{first: 10, last: 10}},
		{name: "bound before first collapses empty", seeked: map[int]int64{0: 5}, want: kafkaOffsetBounds{first: 10, last: 10}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ranges := map[int]kafkaOffsetBounds{0: {first: 10, last: 500}}
			applyKafkaTimeUpperBound(ranges, []int{0}, tt.seeked)
			if got := ranges[0]; got != tt.want {
				t.Fatalf("bounds = %#v, want %#v", got, tt.want)
			}
		})
	}
}

func TestApplyKafkaTimeUpperBoundNeverInvertsWindow(t *testing.T) {
	// 下界 seek 已经把窗口推到 first == last（该分区无匹配消息），
	// 上界 seek 不能把它翻成 last < first 的负窗口。
	ranges := map[int]kafkaOffsetBounds{0: {first: 300, last: 300}}
	applyKafkaTimeUpperBound(ranges, []int{0}, map[int]int64{0: 200})
	if got := ranges[0]; got.first != 300 || got.last != 300 {
		t.Fatalf("an empty window must stay empty, got %#v", got)
	}
}

// 下界要逐条兜底：ListOffsets 只保证起点近似，分区内时间戳可能乱序，
// 早于下界的记录必须被丢弃（而不是停止，否则会漏掉后面的窗口内消息）。
func TestReadKafkaPartitionSkipsRecordsBeforeLowerBound(t *testing.T) {
	base := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
	records := []kafka.Record{
		{Offset: 0, Time: base.Add(-2 * time.Minute)},
		{Offset: 1, Time: base.Add(1 * time.Minute)},
		{Offset: 2, Time: base.Add(-1 * time.Minute)},
		{Offset: 3, Time: base.Add(2 * time.Minute)},
	}
	window := kafkaPartitionWindow{
		Topic: "orders", Partition: 0, Start: 0, End: 4, Target: 10,
		TimeFrom: base.UnixMilli(),
	}
	got, _, err := readKafkaPartition(context.Background(), &fakeKafkaFetcher{records: records}, window)
	if err != nil {
		t.Fatalf("readKafkaPartition: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("expected 2 in-window records, got %d", len(got))
	}
	for _, record := range got {
		if record.Message.Offset != 1 && record.Message.Offset != 3 {
			t.Fatalf("unexpected record offset %d", record.Message.Offset)
		}
	}
}

// 严格上界 < 要排除与上界同毫秒的记录。
func TestReadKafkaPartitionExclusiveUpperBound(t *testing.T) {
	base := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
	records := []kafka.Record{
		{Offset: 0, Time: base},
		{Offset: 1, Time: base.Add(time.Minute)},
		{Offset: 2, Time: base.Add(2 * time.Minute)},
	}
	window := kafkaPartitionWindow{
		Topic: "orders", Partition: 0, Start: 0, End: 3, Target: 10,
		TimeTo: base.Add(time.Minute).UnixMilli(), TimeToExclusive: true,
	}
	got, _, err := readKafkaPartition(context.Background(), &fakeKafkaFetcher{records: records}, window)
	if err != nil {
		t.Fatalf("readKafkaPartition: %v", err)
	}
	if len(got) != 1 || got[0].Message.Offset != 0 {
		t.Fatalf("expected only offset 0 below the strict upper bound, got %#v", got)
	}
}

func TestKafkaConsumerGroupRejectsTimeWindow(t *testing.T) {
	rt := &kafkaGoRuntime{brokers: []string{"127.0.0.1:9092"}}
	_, err := rt.fetchMessagesWithGroup(context.Background(), kafkaFetchRequest{
		Topic:    "orders",
		GroupID:  "cg-1",
		TimeFrom: 1_765_300_000_000,
	})
	if err == nil {
		t.Fatal("expected consumer group fetch with TimeFrom to fail instead of silently ignoring time window")
	}
}
