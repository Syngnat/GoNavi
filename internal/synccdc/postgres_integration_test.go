package synccdc

import (
	"context"
	"fmt"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"github.com/jackc/pgx/v5/pgconn"
)

// TestPostgresAdapterRealLogicalReplicationEndToEnd runs against a real
// PostgreSQL server when GONAVI_TEST_PG_CDC_PORT is set.
func TestPostgresAdapterRealLogicalReplicationEndToEnd(t *testing.T) {
	portText := strings.TrimSpace(os.Getenv("GONAVI_TEST_PG_CDC_PORT"))
	if portText == "" {
		t.Skip("set GONAVI_TEST_PG_CDC_PORT to run real PostgreSQL logical CDC integration test")
	}
	port, err := strconv.Atoi(portText)
	if err != nil || port <= 0 {
		t.Fatalf("invalid GONAVI_TEST_PG_CDC_PORT=%q", portText)
	}
	host := firstNonEmpty(os.Getenv("GONAVI_TEST_PG_CDC_HOST"), "127.0.0.1")
	user := firstNonEmpty(os.Getenv("GONAVI_TEST_PG_CDC_USER"), "postgres")
	password := os.Getenv("GONAVI_TEST_PG_CDC_PASSWORD")
	database := firstNonEmpty(os.Getenv("GONAVI_TEST_PG_CDC_DB"), "postgres")

	cfg := connection.ConnectionConfig{
		ID:       "real-pg-cdc",
		Type:     "postgres",
		Host:     host,
		Port:     port,
		User:     user,
		Password: password,
		Database: database,
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	pgCfg, err := pgconn.ParseConfig(fmt.Sprintf("host=%s port=%d user=%s dbname=%s sslmode=disable", host, port, user, database))
	if err != nil {
		t.Fatalf("parse pg config: %v", err)
	}
	pgCfg.Password = password
	adminConn, err := pgconn.ConnectConfig(ctx, pgCfg)
	if err != nil {
		t.Fatalf("connect pg admin: %v", err)
	}
	defer func() { _ = adminConn.Close(context.Background()) }()

	mustExec := func(sqlText string) {
		t.Helper()
		if _, execErr := adminConn.Exec(ctx, sqlText).ReadAll(); execErr != nil {
			t.Fatalf("exec %q: %v", sqlText, execErr)
		}
	}
	mustExec("DROP TABLE IF EXISTS public.cdc_orders")
	mustExec(`CREATE TABLE public.cdc_orders (
		id BIGINT PRIMARY KEY,
		title TEXT NOT NULL,
		amount NUMERIC(12,2) NOT NULL,
		paid BOOLEAN NOT NULL,
		raw_bin BYTEA
	)`)

	adapter := NewPostgresAdapter()

	// 1. Probe real PostgreSQL 18 logical replication readiness.
	capReady, err := adapter.Probe(ctx, cfg)
	if err != nil {
		t.Fatalf("Probe error: %v", err)
	}
	if !capReady.Supported || !capReady.Ready || capReady.Adapter != postgresAdapterName {
		t.Fatalf("Probe = %+v, want supported=true ready=true adapter=%s", capReady, postgresAdapterName)
	}

	// 2. BeginSnapshot auto-creates publication + logical slot and returns barrier LSN.
	req := Request{
		Config:   cfg,
		Database: database,
		Schema:   "public",
		Objects:  []ObjectRef{{Schema: "public", Name: "cdc_orders"}},
	}
	barrier, err := adapter.BeginSnapshot(ctx, req)
	if err != nil {
		t.Fatalf("BeginSnapshot error: %v", err)
	}

	// 3. Open logical stream and verify INSERT, UPDATE, PK-change UPDATE, DELETE, and server-side slot ack.
	stream, err := adapter.Open(ctx, req, barrier.Position)
	if err != nil {
		t.Fatalf("Open error: %v", err)
	}

	mustExec(`INSERT INTO public.cdc_orders (id, title, amount, paid, raw_bin) VALUES (1, '你好PG', 123.45, true, E'\\xdeadbeef')`)
	tx1, err := stream.Next(ctx)
	if err != nil {
		_ = stream.Close()
		t.Fatalf("Next(tx1): %v", err)
	}
	if len(tx1.Events) != 1 || tx1.Events[0].Operation != "insert" {
		_ = stream.Close()
		t.Fatalf("tx1 events = %+v", tx1.Events)
	}
	row1 := tx1.Events[0].After
	if row1["id"] != int64(1) || row1["title"] != "你好PG" || row1["amount"] != "123.45" || row1["paid"] != true {
		_ = stream.Close()
		t.Fatalf("tx1 row mismatch: %#v", row1)
	}
	if raw, ok := row1["raw_bin"].([]byte); !ok || len(raw) != 4 || raw[0] != 0xde {
		_ = stream.Close()
		t.Fatalf("tx1 raw_bin mismatch: %#v", row1["raw_bin"])
	}
	if err := stream.Acknowledge(ctx, tx1.Position); err != nil {
		_ = stream.Close()
		t.Fatalf("Acknowledge(tx1): %v", err)
	}

	// Multi-statement transaction: UPDATE + PK change + DELETE.
	mustExec(`BEGIN;
		UPDATE public.cdc_orders SET amount = 250.00 WHERE id = 1;
		UPDATE public.cdc_orders SET id = 2 WHERE id = 1;
		DELETE FROM public.cdc_orders WHERE id = 2;
		COMMIT;`)
	tx2, err := stream.Next(ctx)
	if err != nil {
		_ = stream.Close()
		t.Fatalf("Next(tx2): %v", err)
	}
	// update(1) + delete(1) + insert(2) + delete(2) = 4 events in 1 atomic tx.
	if len(tx2.Events) != 4 {
		_ = stream.Close()
		t.Fatalf("tx2 events = %d (%+v), want 4", len(tx2.Events), tx2.Events)
	}
	if err := stream.Acknowledge(ctx, tx2.Position); err != nil {
		_ = stream.Close()
		t.Fatalf("Acknowledge(tx2): %v", err)
	}
	if err := stream.Close(); err != nil {
		t.Fatalf("Close stream1: %v", err)
	}

	// 4. Insert while disconnected, resume from tx2.Position -> receives ONLY id=99.
	mustExec(`INSERT INTO public.cdc_orders (id, title, amount, paid, raw_bin) VALUES (99, 'resumed', 9.99, false, NULL)`)
	stream2, err := adapter.Open(ctx, req, tx2.Position)
	if err != nil {
		t.Fatalf("Open(resume): %v", err)
	}
	defer func() { _ = stream2.Close() }()

	tx3, err := stream2.Next(ctx)
	if err != nil {
		t.Fatalf("Next(tx3 resumed): %v", err)
	}
	if len(tx3.Events) != 1 || tx3.Events[0].Operation != "insert" || tx3.Events[0].After["id"] != int64(99) {
		t.Fatalf("tx3 resumed events = %+v, want single insert id=99", tx3.Events)
	}
	if err := stream2.Close(); err != nil {
		t.Fatalf("Close stream2: %v", err)
	}

	// 5. Verify auto-managed slot & publication cleanup on task delete.
	if err := adapter.Cleanup(ctx, req, true); err != nil {
		t.Fatalf("Cleanup(dropPub=true): %v", err)
	}
	payload, _, err := decodePostgresPosition(barrier.Position)
	if err != nil {
		t.Fatalf("decodePostgresPosition: %v", err)
	}
	slotCheck, err := adminConn.Exec(ctx, fmt.Sprintf("SELECT COUNT(*) FROM pg_replication_slots WHERE slot_name = %s", quotePGLiteral(payload.SlotName))).ReadAll()
	if err != nil || len(slotCheck) != 1 || string(slotCheck[0].Rows[0][0]) != "0" {
		t.Fatalf("expected auto-managed slot %q to be dropped, check=%v err=%v", payload.SlotName, slotCheck, err)
	}
	pubCheck, err := adminConn.Exec(ctx, fmt.Sprintf("SELECT COUNT(*) FROM pg_publication WHERE pubname = %s", quotePGLiteral(payload.PublicationName))).ReadAll()
	if err != nil || len(pubCheck) != 1 || string(pubCheck[0].Rows[0][0]) != "0" {
		t.Fatalf("expected auto-managed publication %q to be dropped, check=%v err=%v", payload.PublicationName, pubCheck, err)
	}
}
