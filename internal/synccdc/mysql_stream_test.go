package synccdc

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/go-mysql-org/go-mysql/mysql"
	"github.com/go-mysql-org/go-mysql/replication"
	"github.com/shopspring/decimal"
)

func TestMySQLPositionCodecValidation(t *testing.T) {
	pos, err := mysqlBinlogPosition("scope-1", "uuid-1", "mariadb", "mariadb-bin.000003", 512, "0-1-42")
	if err != nil {
		t.Fatalf("mysqlBinlogPosition: %v", err)
	}
	decoded, err := decodeMySQLPosition(pos)
	if err != nil {
		t.Fatalf("decodeMySQLPosition: %v", err)
	}
	if decoded.File != "mariadb-bin.000003" || decoded.Position != 512 || decoded.Flavor != mysqlFlavorMariaDB {
		t.Fatalf("decoded = %+v", decoded)
	}

	invalidCases := []struct {
		name string
		pos  Position
	}{
		{name: "wrong adapter", pos: Position{Adapter: "mongodb-change-stream", Opaque: pos.Opaque}},
		{name: "unknown field", pos: Position{Adapter: mysqlAdapterName, Opaque: json.RawMessage(`{"version":1,"scopeHash":"s","file":"a.000001","position":4,"extra":1}`)}},
		{name: "position below 4", pos: Position{Adapter: mysqlAdapterName, Opaque: json.RawMessage(`{"version":1,"scopeHash":"s","file":"a.000001","position":3}`)}},
		{name: "path traversal file", pos: Position{Adapter: mysqlAdapterName, Opaque: json.RawMessage(`{"version":1,"scopeHash":"s","file":"../a.000001","position":4}`)}},
		{name: "bad flavor", pos: Position{Adapter: mysqlAdapterName, Opaque: json.RawMessage(`{"version":1,"scopeHash":"s","flavor":"oracle","file":"a.000001","position":4}`)}},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := decodeMySQLPosition(tc.pos); err == nil {
				t.Fatalf("decodeMySQLPosition(%s) unexpectedly succeeded", tc.name)
			}
		})
	}
}

func TestMySQLSchemaConversionHandlesAllTypesAndEnumEscapes(t *testing.T) {
	schema := &mysqlTableSchema{
		Database:    "shop",
		Table:       "items",
		PrimaryKeys: []string{"id"},
		Columns: []mysqlColumnMeta{
			buildMySQLColumnMeta("id", "bigint", "bigint unsigned", "PRI", "", 1),
			buildMySQLColumnMeta("tiny_u", "tinyint", "tinyint unsigned", "", "", 2),
			buildMySQLColumnMeta("med_u", "mediumint", "mediumint unsigned", "", "", 3),
			buildMySQLColumnMeta("price", "decimal", "decimal(12,2)", "", "", 4),
			buildMySQLColumnMeta("note", "text", "text", "", "utf8mb4", 5),
			buildMySQLColumnMeta("payload", "blob", "blob", "", "", 6),
			buildMySQLColumnMeta("status", "enum", "enum('draft','it''s_live','a,b')", "", "utf8mb4", 7),
			buildMySQLColumnMeta("flags", "set", "set('hot','sale','vip')", "", "utf8mb4", 8),
		},
	}

	rawBlob := []byte{0xde, 0xad, 0xbe, 0xef}
	row, key, err := buildMySQLRowAndKey(schema, []any{
		int64(-1), // bigint unsigned -> MaxUint64
		int8(-1),  // tinyint unsigned -> 255
		int32(-1), // mediumint unsigned -> 16777215 (0xffffff)
		decimal.RequireFromString("199.95"),
		[]byte("hello 世界"),
		rawBlob,
		int64(2),     // enum member 2 -> "it's_live"
		int64(0b101), // set bits 0 & 2 -> "hot,vip"
	}, nil)
	if err != nil {
		t.Fatalf("buildMySQLRowAndKey: %v", err)
	}
	if row["id"] != ^uint64(0) || key["id"] != ^uint64(0) {
		t.Fatalf("unsigned bigint id = %v (%T), key = %v", row["id"], row["id"], key["id"])
	}
	if row["tiny_u"] != uint64(255) {
		t.Fatalf("tiny_u = %v, want 255", row["tiny_u"])
	}
	if row["med_u"] != uint64(0x00ffffff) {
		t.Fatalf("med_u = %v, want %d", row["med_u"], uint64(0x00ffffff))
	}
	if row["price"] != "199.95" {
		t.Fatalf("price = %v, want 199.95", row["price"])
	}
	if row["note"] != "hello 世界" {
		t.Fatalf("note = %v", row["note"])
	}
	// Mutating source slice must not affect decoded blob copy.
	rawBlob[0] = 0x00
	if blob, ok := row["payload"].([]byte); !ok || len(blob) != 4 || blob[0] != 0xde {
		t.Fatalf("payload blob = %#v", row["payload"])
	}
	if row["status"] != "it's_live" {
		t.Fatalf("enum status = %q, want it's_live", row["status"])
	}
	if row["flags"] != "hot,vip" {
		t.Fatalf("set flags = %q, want hot,vip", row["flags"])
	}

	// Partial JSON diff must be rejected instead of corrupting target JSON.
	if _, err := convertMySQLBinlogValue(buildMySQLColumnMeta("doc", "json", "json", "", "", 1), &replication.JsonDiff{}); err == nil {
		t.Fatal("JsonDiff must be rejected")
	}
}

func TestMySQLBinlogStreamStreamsTransactionsRotationPKUpdateAndDDLReload(t *testing.T) {
	scopeHash := "scope-orders"
	tables := []mysqlTableRef{{Database: "shop", Table: "orders"}}
	initialSchema := &mysqlTableSchema{
		Database:    "shop",
		Table:       "orders",
		PrimaryKeys: []string{"id"},
		Columns: []mysqlColumnMeta{
			buildMySQLColumnMeta("id", "bigint", "bigint", "PRI", "", 1),
			buildMySQLColumnMeta("amount", "decimal", "decimal(10,2)", "", "", 2),
		},
	}
	reloadedSchema := &mysqlTableSchema{
		Database:    "shop",
		Table:       "orders",
		PrimaryKeys: []string{"id"},
		Columns: []mysqlColumnMeta{
			buildMySQLColumnMeta("id", "bigint", "bigint", "PRI", "", 1),
			buildMySQLColumnMeta("amount", "decimal", "decimal(10,2)", "", "", 2),
			buildMySQLColumnMeta("memo", "varchar", "varchar(64)", "", "utf8mb4", 3),
		},
	}

	ordersMap := &replication.TableMapEvent{TableID: 101, Schema: []byte("shop"), Table: []byte("orders")}
	otherMap := &replication.TableMapEvent{TableID: 202, Schema: []byte("shop"), Table: []byte("audit_log")}
	ts := uint32(1700000000)

	events := []*replication.BinlogEvent{
		// Transaction 1: watched insert + unwatched table + PK-changing update + delete -> XID
		{Header: &replication.EventHeader{EventType: replication.MARIADB_GTID_EVENT, Timestamp: ts, LogPos: 120}, Event: &replication.MariadbGTIDEvent{GTID: mysql.MariadbGTID{DomainID: 0, ServerID: 1, SequenceNumber: 10}}},
		{Header: &replication.EventHeader{EventType: replication.QUERY_EVENT, Timestamp: ts, LogPos: 160}, Event: &replication.QueryEvent{Query: []byte("BEGIN")}},
		{Header: &replication.EventHeader{EventType: replication.TABLE_MAP_EVENT, Timestamp: ts, LogPos: 200}, Event: ordersMap},
		{Header: &replication.EventHeader{EventType: replication.WRITE_ROWS_EVENTv2, Timestamp: ts, LogPos: 260}, Event: &replication.RowsEvent{Table: ordersMap, TableID: 101, Rows: [][]any{{int64(1), decimal.RequireFromString("10.00")}}}},
		{Header: &replication.EventHeader{EventType: replication.TABLE_MAP_EVENT, Timestamp: ts, LogPos: 300}, Event: otherMap},
		{Header: &replication.EventHeader{EventType: replication.WRITE_ROWS_EVENTv2, Timestamp: ts, LogPos: 340}, Event: &replication.RowsEvent{Table: otherMap, TableID: 202, Rows: [][]any{{int64(99)}}}},
		{Header: &replication.EventHeader{EventType: replication.UPDATE_ROWS_EVENTv2, Timestamp: ts, LogPos: 420}, Event: &replication.RowsEvent{Table: ordersMap, TableID: 101, Rows: [][]any{
			{int64(1), decimal.RequireFromString("10.00")},
			{int64(2), decimal.RequireFromString("12.50")},
		}}},
		{Header: &replication.EventHeader{EventType: replication.DELETE_ROWS_EVENTv2, Timestamp: ts, LogPos: 480}, Event: &replication.RowsEvent{Table: ordersMap, TableID: 101, Rows: [][]any{{int64(3), decimal.RequireFromString("5.00")}}}},
		{Header: &replication.EventHeader{EventType: replication.XID_EVENT, Timestamp: ts, LogPos: 512}, Event: &replication.XIDEvent{XID: 42}},

		// Rolled-back transaction must be discarded completely.
		{Header: &replication.EventHeader{EventType: replication.QUERY_EVENT, Timestamp: ts, LogPos: 540}, Event: &replication.QueryEvent{Query: []byte("BEGIN")}},
		{Header: &replication.EventHeader{EventType: replication.WRITE_ROWS_EVENTv2, Timestamp: ts, LogPos: 580}, Event: &replication.RowsEvent{Table: ordersMap, TableID: 101, Rows: [][]any{{int64(999), decimal.RequireFromString("1.00")}}}},
		{Header: &replication.EventHeader{EventType: replication.QUERY_EVENT, Timestamp: ts, LogPos: 610}, Event: &replication.QueryEvent{Query: []byte("ROLLBACK")}},

		// Rotate to next binlog file + compressed TransactionPayloadEvent with 3 columns after ALTER TABLE.
		{Header: &replication.EventHeader{EventType: replication.ROTATE_EVENT, Timestamp: ts, LogPos: 650}, Event: &replication.RotateEvent{Position: 4, NextLogName: []byte("mysql-bin.000002")}},
		{
			Header: &replication.EventHeader{EventType: replication.TRANSACTION_PAYLOAD_EVENT, Timestamp: ts + 5, LogPos: 240},
			Event: &replication.TransactionPayloadEvent{
				Events: []*replication.BinlogEvent{
					{Header: &replication.EventHeader{EventType: replication.QUERY_EVENT, Timestamp: ts + 5}, Event: &replication.QueryEvent{Query: []byte("BEGIN")}},
					{Header: &replication.EventHeader{EventType: replication.TABLE_MAP_EVENT, Timestamp: ts + 5}, Event: ordersMap},
					{Header: &replication.EventHeader{EventType: replication.WRITE_ROWS_EVENTv2, Timestamp: ts + 5}, Event: &replication.RowsEvent{Table: ordersMap, TableID: 101, Rows: [][]any{{int64(4), decimal.RequireFromString("88.00"), []byte("compressed")}}}},
					{Header: &replication.EventHeader{EventType: replication.XID_EVENT, Timestamp: ts + 5}, Event: &replication.XIDEvent{XID: 43}},
				},
			},
		},
	}

	reloadCalls := 0
	conn := &fakeMySQLConnection{
		loadSchemaHook: func(database, table string) (*mysqlTableSchema, error) {
			reloadCalls++
			return reloadedSchema, nil
		},
	}
	source := &fakeMySQLBinlogSource{events: events}
	stream := newMySQLBinlogStream(
		conn,
		source,
		tables,
		map[string]*mysqlTableSchema{mysqlTableKey("shop", "orders"): initialSchema},
		scopeHash,
		"uuid-1",
		mysqlFlavorMySQL,
		"mysql-bin.000001",
	)
	defer func() { _ = stream.Close() }()

	// Tx 1: insert(1) + delete(1) + insert(2) [PK change] + delete(3) = 4 events
	tx1, err := stream.Next(context.Background())
	if err != nil {
		t.Fatalf("Next tx1: %v", err)
	}
	if len(tx1.Events) != 4 {
		t.Fatalf("tx1 event count = %d, want 4: %+v", len(tx1.Events), tx1.Events)
	}
	wantOps := []string{"insert", "delete", "insert", "delete"}
	for i, want := range wantOps {
		if tx1.Events[i].Operation != want {
			t.Fatalf("tx1.Events[%d].Operation = %q, want %q", i, tx1.Events[i].Operation, want)
		}
		if tx1.Events[i].SourceTxID != "0-1-10" {
			t.Fatalf("tx1.Events[%d].SourceTxID = %q, want 0-1-10", i, tx1.Events[i].SourceTxID)
		}
	}
	pos1, err := decodeMySQLPosition(tx1.Position)
	if err != nil {
		t.Fatalf("decode pos1: %v", err)
	}
	if pos1.File != "mysql-bin.000001" || pos1.Position != 512 {
		t.Fatalf("pos1 = %+v, want mysql-bin.000001:512", pos1)
	}
	if err := stream.Acknowledge(context.Background(), tx1.Position); err != nil {
		t.Fatalf("Acknowledge tx1: %v", err)
	}
	// Idempotent re-ack of the latest delivered position succeeds.
	if err := stream.Acknowledge(context.Background(), tx1.Position); err != nil {
		t.Fatalf("Acknowledge tx1 twice: %v", err)
	}

	// Tx 2: rolled-back tx skipped, file rotated to mysql-bin.000002, schema reloaded once, compressed tx delivered!
	tx2, err := stream.Next(context.Background())
	if err != nil {
		t.Fatalf("Next tx2: %v", err)
	}
	if reloadCalls != 1 {
		t.Fatalf("schema reload calls = %d, want 1", reloadCalls)
	}
	if len(tx2.Events) != 1 || tx2.Events[0].After["memo"] != "compressed" {
		t.Fatalf("unexpected tx2 events: %+v", tx2.Events)
	}
	pos2, err := decodeMySQLPosition(tx2.Position)
	if err != nil {
		t.Fatalf("decode pos2: %v", err)
	}
	if pos2.File != "mysql-bin.000002" || pos2.Position != 240 {
		t.Fatalf("pos2 = %+v, want mysql-bin.000002:240", pos2)
	}
	// Stale position ack must be rejected.
	if err := stream.Acknowledge(context.Background(), tx1.Position); err == nil {
		t.Fatal("Acknowledge must reject stale position")
	}
	if err := stream.Acknowledge(context.Background(), tx2.Position); err != nil {
		t.Fatalf("Acknowledge tx2: %v", err)
	}
}

func TestMySQLBinlogStreamPurgedErrorAndCloseCancellation(t *testing.T) {
	purgedSource := &fakeMySQLBinlogSource{
		err: errors.New("ERROR 1236 (HY000): Could not find first log file name in binary log index file"),
	}
	stream := newMySQLBinlogStream(
		&fakeMySQLConnection{},
		purgedSource,
		[]mysqlTableRef{{Database: "shop", Table: "orders"}},
		nil,
		"scope",
		"",
		mysqlFlavorMySQL,
		"mysql-bin.000001",
	)
	if _, err := stream.Next(context.Background()); !errors.Is(err, ErrMySQLResnapshotRequired) {
		t.Fatalf("purged binlog error = %v, want ErrMySQLResnapshotRequired", err)
	}
	_ = stream.Close()

	// Closing a stream unblocks a waiting Next call cleanly.
	blockingStream := newMySQLBinlogStream(
		&fakeMySQLConnection{},
		&fakeMySQLBinlogSource{},
		[]mysqlTableRef{{Database: "shop", Table: "orders"}},
		nil,
		"scope",
		"",
		mysqlFlavorMySQL,
		"mysql-bin.000001",
	)
	done := make(chan error, 1)
	go func() {
		_, err := blockingStream.Next(context.Background())
		done <- err
	}()
	time.Sleep(20 * time.Millisecond)
	if err := blockingStream.Close(); err != nil {
		t.Fatalf("Close error: %v", err)
	}
	select {
	case err := <-done:
		if !errors.Is(err, ErrMySQLStreamClosed) {
			t.Fatalf("Next after Close = %v, want ErrMySQLStreamClosed", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Next did not unblock after Close")
	}
}
