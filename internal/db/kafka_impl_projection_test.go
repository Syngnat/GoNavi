//go:build gonavi_full_drivers || gonavi_kafka_driver

package db

import (
	"strings"
	"testing"

	kafka "github.com/segmentio/kafka-go"
)

func TestParseKafkaSQLSelectColumnsAndLocator(t *testing.T) {
	parsed, ok := parseKafkaSQL(`SELECT timestamp, partition, offset, key, value_size FROM "orders" LIMIT 5`, true)
	if !ok {
		t.Fatal("列投影查询应解析成功")
	}
	if strings.Join(parsed.Columns, ",") != "timestamp,partition,offset,key,value_size" {
		t.Fatalf("columns = %v", parsed.Columns)
	}
	if parsed.Limit != 5 {
		t.Fatalf("limit = %d", parsed.Limit)
	}

	locator, ok := parseKafkaSQL(`SELECT * FROM "orders" WHERE partition = 3 AND offset = 42 LIMIT 1`, true)
	if !ok {
		t.Fatal("定位查询应解析成功")
	}
	if locator.Columns != nil {
		t.Fatalf("SELECT * 应为全列，got %v", locator.Columns)
	}
	if locator.Partition == nil || *locator.Partition != 3 {
		t.Fatalf("partition = %v", locator.Partition)
	}
	if locator.MsgOffset == nil || *locator.MsgOffset != 42 {
		t.Fatalf("offset = %v", locator.MsgOffset)
	}
}

// 列表预览只取元数据列：payload 不进入行，帧体积才能与消息大小解耦。
func TestKafkaMessageRowsProjectedDropsPayload(t *testing.T) {
	records := []kafkaMessageRecord{{
		Message: kafka.Message{Topic: "orders", Partition: 0, Offset: 7, Value: []byte(`{"appid":"x","data":"payload"}`)},
		Key:     "k1",
		Value:   map[string]interface{}{"appid": "x", "data": "payload"},
	}}
	rows := kafkaMessageRowsProjected(records, []string{"timestamp", "offset", "value_size"})
	if len(rows) != 1 {
		t.Fatalf("rows = %d", len(rows))
	}
	row := rows[0]
	if _, ok := row["value"]; ok {
		t.Fatal("投影模式不应返回 value")
	}
	if row["offset"] != int64(7) {
		t.Fatalf("offset = %v", row["offset"])
	}
	if _, ok := row["value_size"]; !ok {
		t.Fatal("应返回 value_size")
	}
}

// 列表只带截断后的 value_preview：前端按消息内容搜索不再依赖完整 payload。
func TestKafkaMessageRowsProjectedIncludesValuePreview(t *testing.T) {
	records := []kafkaMessageRecord{{
		Message: kafka.Message{Topic: "orders", Partition: 1, Offset: 9, Value: []byte(`{"batteryVol":"3.58"}`)},
		Value:   map[string]interface{}{"batteryVol": "3.58", "padding": strings.Repeat("x", kafkaValuePreviewMaxRunes+64)},
	}}
	rows := kafkaMessageRowsProjected(records, []string{"offset", kafkaValuePreviewColumn})
	if len(rows) != 1 {
		t.Fatalf("rows = %d", len(rows))
	}
	row := rows[0]
	if _, ok := row["value"]; ok {
		t.Fatal("投影模式不应返回完整 value")
	}
	preview, ok := row[kafkaValuePreviewColumn].(string)
	if !ok || !strings.Contains(preview, "batteryVol") {
		t.Fatalf("preview = %#v", row[kafkaValuePreviewColumn])
	}
	if len([]rune(preview)) > kafkaValuePreviewMaxRunes {
		t.Fatalf("preview length = %d, want <= %d", len([]rune(preview)), kafkaValuePreviewMaxRunes)
	}
}

// 大 payload 不再展开成 value.xxx 列：展开会让同一份内容在行里出现两次。
func TestKafkaMessageRowsSkipsFlatteningOversizedPayload(t *testing.T) {
	big := strings.Repeat("x", kafkaFlattenMaxPayloadBytes+1)
	records := []kafkaMessageRecord{{
		Message: kafka.Message{Topic: "orders", Value: []byte(big)},
		Value:   map[string]interface{}{"data": big},
	}}
	rows := kafkaMessageRows(records)
	if len(rows) != 1 {
		t.Fatalf("rows = %d", len(rows))
	}
	if _, ok := rows[0]["value.data"]; ok {
		t.Fatal("超大 payload 不应展开成 value.xxx 列")
	}
	if _, ok := rows[0]["value"]; !ok {
		t.Fatal("全列模式仍应返回 value")
	}
}

// 预览前缀优先用原始字节：只取预览列时不需要把 payload 解码成结构体。
func TestKafkaMessageRowsProjectedUsesRawPreview(t *testing.T) {
	raw := `{"batteryVol":"3.58","padding":"` + strings.Repeat("x", kafkaValuePreviewMaxRunes+64) + `"}`
	records := []kafkaMessageRecord{{
		Message: kafka.Message{Topic: "orders", Partition: 0, Offset: 3, Value: []byte(raw)},
		Preview: kafkaRawValuePreview([]byte(raw), kafkaValuePreviewMaxRunes),
	}}
	rows := kafkaMessageRowsProjected(records, []string{"offset", kafkaValuePreviewColumn})
	if len(rows) != 1 {
		t.Fatalf("rows = %d", len(rows))
	}
	preview, ok := rows[0][kafkaValuePreviewColumn].(string)
	if !ok || !strings.Contains(preview, "batteryVol") {
		t.Fatalf("preview = %#v", rows[0][kafkaValuePreviewColumn])
	}
	if len([]rune(preview)) > kafkaValuePreviewMaxRunes {
		t.Fatalf("preview length = %d, want <= %d", len([]rune(preview)), kafkaValuePreviewMaxRunes)
	}
}

// 二进制 payload 不走 UTF-8 截断，回退到按字节展示，避免乱码。
func TestKafkaRawValuePreviewFallsBackForBinary(t *testing.T) {
	preview := kafkaRawValuePreview([]byte{0xff, 0xfe, 0x00, 0x01}, kafkaValuePreviewMaxRunes)
	if preview == "" {
		t.Fatal("binary payload should still produce a displayable preview")
	}
}
