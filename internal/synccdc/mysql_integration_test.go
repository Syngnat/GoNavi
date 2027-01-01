package synccdc

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	mysqldrv "github.com/go-sql-driver/mysql"
)

// TestMySQLAdapterRealBinlogEndToEnd runs against a real MySQL/MariaDB server
// when GONAVI_TEST_MYSQL_CDC_PORT (and optionally HOST/USER/PASSWORD) is set.
func TestMySQLAdapterRealBinlogEndToEnd(t *testing.T) {
	portText := strings.TrimSpace(os.Getenv("GONAVI_TEST_MYSQL_CDC_PORT"))
	if portText == "" {
		t.Skip("set GONAVI_TEST_MYSQL_CDC_PORT to run real MySQL binlog CDC integration test")
	}
	port, err := strconv.Atoi(portText)
	if err != nil || port <= 0 {
		t.Fatalf("invalid GONAVI_TEST_MYSQL_CDC_PORT=%q", portText)
	}
	host := firstNonEmpty(os.Getenv("GONAVI_TEST_MYSQL_CDC_HOST"), "127.0.0.1")
	user := firstNonEmpty(os.Getenv("GONAVI_TEST_MYSQL_CDC_USER"), "root")
	password := os.Getenv("GONAVI_TEST_MYSQL_CDC_PASSWORD")

	rootCfg := connection.ConnectionConfig{
		ID:       "real-mysql-cdc",
		Type:     "mysql",
		Host:     host,
		Port:     port,
		User:     user,
		Password: password,
		Database: "cdc_test",
	}

	// Setup test database and table via standard SQL driver.
	dsnCfg := mysqldrv.NewConfig()
	dsnCfg.User = user
	dsnCfg.Passwd = password
	dsnCfg.Net = "tcp"
	dsnCfg.Addr = fmt.Sprintf("%s:%d", host, port)
	dsnCfg.TLSConfig = "false"
	dsnCfg.AllowNativePasswords = true
	sqlDB, err := sql.Open("mysql", dsnCfg.FormatDSN())
	if err != nil {
		t.Fatalf("open sql db: %v", err)
	}
	defer func() { _ = sqlDB.Close() }()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	setupSQLs := []string{
		"DROP DATABASE IF EXISTS cdc_test",
		"CREATE DATABASE cdc_test CHARACTER SET utf8mb4",
		`CREATE TABLE cdc_test.orders (
			id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
			amount DECIMAL(12,2) NOT NULL,
			note TEXT,
			meta JSON,
			status ENUM('draft','paid','void') NOT NULL,
			flags SET('hot','vip') NOT NULL DEFAULT '',
			raw_bin VARBINARY(16)
		) ENGINE=InnoDB`,
		"CREATE TABLE cdc_test.ignored_tbl (id INT PRIMARY KEY) ENGINE=InnoDB",
		"DROP USER IF EXISTS 'cdc_nopriv'@'127.0.0.1'",
		"CREATE USER 'cdc_nopriv'@'127.0.0.1' IDENTIFIED BY 'nopriv123'",
		"GRANT SELECT ON cdc_test.* TO 'cdc_nopriv'@'127.0.0.1'",
		"FLUSH PRIVILEGES",
	}
	for _, stmt := range setupSQLs {
		if _, execErr := sqlDB.ExecContext(ctx, stmt); execErr != nil {
			t.Fatalf("setup SQL %q failed: %v", stmt, execErr)
		}
	}

	adapter := NewMySQLAdapter()

	// 1. Probe with root (has full replication privileges) must be supported & ready.
	capReady, err := adapter.Probe(ctx, rootCfg)
	if err != nil {
		t.Fatalf("Probe(root) error: %v", err)
	}
	if !capReady.Supported || !capReady.Ready || capReady.Adapter != mysqlAdapterName {
		t.Fatalf("Probe(root) = %+v, want supported=true ready=true adapter=%s", capReady, mysqlAdapterName)
	}

	// 2. Probe with unprivileged user must return supported=true, ready=false.
	noPrivCfg := rootCfg
	noPrivCfg.User = "cdc_nopriv"
	noPrivCfg.Password = "nopriv123"
	capDenied, err := adapter.Probe(ctx, noPrivCfg)
	if err != nil {
		t.Fatalf("Probe(nopriv) error: %v", err)
	}
	if !capDenied.Supported || capDenied.Ready {
		t.Fatalf("Probe(nopriv) = %+v, want supported=true ready=false", capDenied)
	}

	// 3. BeginSnapshot captures current binlog coordinate.
	req := Request{
		Config:   rootCfg,
		Database: "cdc_test",
		Objects:  []ObjectRef{{Database: "cdc_test", Name: "orders"}},
	}
	barrier, err := adapter.BeginSnapshot(ctx, req)
	if err != nil {
		t.Fatalf("BeginSnapshot error: %v", err)
	}

	// 4. Open stream and emit real INSERT, unwatched table insert, UPDATE, PK-change UPDATE, ROLLBACK, DELETE.
	stream, err := adapter.Open(ctx, req, barrier.Position)
	if err != nil {
		t.Fatalf("Open error: %v", err)
	}

	mustExec := func(query string) {
		t.Helper()
		if _, execErr := sqlDB.ExecContext(ctx, query); execErr != nil {
			t.Fatalf("exec %q: %v", query, execErr)
		}
	}
	mustExec(`INSERT INTO cdc_test.ignored_tbl VALUES (1)`)
	mustExec(`INSERT INTO cdc_test.orders VALUES (100, 123.45, '你好MySQL', '{"k":"v"}', 'paid', 'hot,vip', 0xAABBCC)`)

	tx1, err := stream.Next(ctx)
	if err != nil {
		_ = stream.Close()
		t.Fatalf("Next(tx1) error: %v", err)
	}
	if len(tx1.Events) != 1 || tx1.Events[0].Operation != "insert" {
		_ = stream.Close()
		t.Fatalf("tx1 events = %+v, want 1 insert", tx1.Events)
	}
	row1 := tx1.Events[0].After
	if row1["id"] != uint64(100) || row1["amount"] != "123.45" || row1["note"] != "你好MySQL" || row1["status"] != "paid" || row1["flags"] != "hot,vip" {
		_ = stream.Close()
		t.Fatalf("tx1 decoded row mismatch: %#v", row1)
	}
	if err := stream.Acknowledge(ctx, tx1.Position); err != nil {
		_ = stream.Close()
		t.Fatalf("Acknowledge(tx1): %v", err)
	}

	// Multi-statement transaction with UPDATE + PK change + DELETE.
	txSQL, err := sqlDB.BeginTx(ctx, nil)
	if err != nil {
		_ = stream.Close()
		t.Fatalf("BeginTx: %v", err)
	}
	if _, err := txSQL.ExecContext(ctx, `UPDATE cdc_test.orders SET amount = 200.00 WHERE id = 100`); err != nil {
		_ = txSQL.Rollback()
		_ = stream.Close()
		t.Fatalf("UPDATE: %v", err)
	}
	if _, err := txSQL.ExecContext(ctx, `UPDATE cdc_test.orders SET id = 101 WHERE id = 100`); err != nil {
		_ = txSQL.Rollback()
		_ = stream.Close()
		t.Fatalf("PK UPDATE: %v", err)
	}
	if _, err := txSQL.ExecContext(ctx, `DELETE FROM cdc_test.orders WHERE id = 101`); err != nil {
		_ = txSQL.Rollback()
		_ = stream.Close()
		t.Fatalf("DELETE: %v", err)
	}
	if err := txSQL.Commit(); err != nil {
		_ = stream.Close()
		t.Fatalf("Commit: %v", err)
	}

	tx2, err := stream.Next(ctx)
	if err != nil {
		_ = stream.Close()
		t.Fatalf("Next(tx2) error: %v", err)
	}
	// update(100) + delete(100) + insert(101) + delete(101) = 4 events in 1 atomic tx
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

	// 5. Insert while disconnected, then resume from tx2.Position -> must receive ONLY id=200.
	mustExec(`INSERT INTO cdc_test.orders VALUES (200, 9.99, 'resumed', '{}', 'draft', '', NULL)`)
	stream2, err := adapter.Open(ctx, req, tx2.Position)
	if err != nil {
		t.Fatalf("Open(resume) error: %v", err)
	}
	defer func() { _ = stream2.Close() }()

	tx3, err := stream2.Next(ctx)
	if err != nil {
		t.Fatalf("Next(tx3 resumed) error: %v", err)
	}
	if len(tx3.Events) != 1 || tx3.Events[0].Operation != "insert" || tx3.Events[0].After["id"] != uint64(200) {
		t.Fatalf("tx3 resumed events = %+v, want single insert id=200", tx3.Events)
	}
}
