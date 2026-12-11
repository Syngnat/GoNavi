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
