package app

import (
	"bufio"
	"bytes"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/secretstore"
)

func discoverWindowsServicePostgresBinDirs() []string {
	out, err := exec.Command("reg", "query", `HKLM\SYSTEM\CurrentControlSet\Services`, "/s", "/v", "ImagePath").Output()
	if err != nil {
		return nil
	}
	var dirs []string
	for _, line := range strings.Split(string(out), "\n") {
		lower := strings.ToLower(line)
		if !strings.Contains(lower, "pg_ctl.exe") && !strings.Contains(lower, "postgres.exe") {
			continue
		}
		for _, part := range strings.Split(line, `"`) {
			trimmed := strings.TrimSpace(part)
			lowerPart := strings.ToLower(trimmed)
			if strings.HasSuffix(lowerPart, "pg_ctl.exe") || strings.HasSuffix(lowerPart, "postgres.exe") {
				dirs = append(dirs, filepath.Dir(trimmed))
			}
		}
	}
	return dirs
}

func locateEphemeralPostgresBinaries(t *testing.T) (string, string) {
	t.Helper()
	if runtime.GOOS != "windows" && os.Geteuid() == 0 {
		t.Skip("initdb cannot run as root; skipping ephemeral PostgreSQL test")
	}

	exeSuffix := ""
	if runtime.GOOS == "windows" {
		exeSuffix = ".exe"
	}

	candidateDirs := make([]string, 0, 8)
	if envDir := strings.TrimSpace(os.Getenv("GONAVI_PG_BIN_DIR")); envDir != "" {
		candidateDirs = append(candidateDirs, envDir)
	}
	if initdbPath, err := exec.LookPath("initdb" + exeSuffix); err == nil {
		candidateDirs = append(candidateDirs, filepath.Dir(initdbPath))
	}
	if runtime.GOOS == "windows" {
		if matches, err := filepath.Glob(`C:\Program Files\PostgreSQL\*\bin`); err == nil {
			slices.Sort(matches)
			slices.Reverse(matches)
			candidateDirs = append(candidateDirs, matches...)
		}
		candidateDirs = append(candidateDirs, discoverWindowsServicePostgresBinDirs()...)
	} else {
		for _, pattern := range []string{
			"/usr/lib/postgresql/*/bin",
			"/usr/pgsql-*/bin",
			"/opt/homebrew/opt/postgresql@*/bin",
			"/usr/local/opt/postgresql@*/bin",
		} {
			if matches, err := filepath.Glob(pattern); err == nil {
				slices.Sort(matches)
				slices.Reverse(matches)
				candidateDirs = append(candidateDirs, matches...)
			}
		}
	}

	for _, dir := range candidateDirs {
		initdbBin := filepath.Join(dir, "initdb"+exeSuffix)
		postgresBin := filepath.Join(dir, "postgres"+exeSuffix)
		if info, err := os.Stat(initdbBin); err == nil && !info.IsDir() {
			if pgInfo, pgErr := os.Stat(postgresBin); pgErr == nil && !pgInfo.IsDir() {
				return initdbBin, postgresBin
			}
		}
	}

	t.Skip("PostgreSQL initdb/postgres binaries not found; skipping ephemeral PostgreSQL test")
	return "", ""
}

func reserveEphemeralLoopbackPort(t *testing.T) int {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("reserve loopback port: %v", err)
	}
	defer ln.Close()
	addr, ok := ln.Addr().(*net.TCPAddr)
	if !ok || addr.Port <= 0 {
		t.Fatalf("unexpected loopback listener address: %v", ln.Addr())
	}
	return addr.Port
}

func startEphemeralPostgresCluster(t *testing.T) connection.ConnectionConfig {
	t.Helper()
	initdbBin, postgresBin := locateEphemeralPostgresBinaries(t)

	rootDir := t.TempDir()
	dataDir := filepath.Join(rootDir, "pgdata")
	logPath := filepath.Join(rootDir, "postgres.log")

	initCmd := exec.Command(initdbBin, "-D", dataDir, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-locale", "--no-sync")
	initCmd.Env = append(os.Environ(), "LC_ALL=C", "LANG=C")
	if out, err := initCmd.CombinedOutput(); err != nil {
		t.Skipf("initdb unavailable in current environment (%v): %s", err, strings.TrimSpace(string(out)))
	}

	port := reserveEphemeralLoopbackPort(t)
	logFile, err := os.Create(logPath)
	if err != nil {
		t.Fatalf("create postgres log file: %v", err)
	}

	// Disable Unix-domain sockets on all platforms: we connect exclusively over
	// 127.0.0.1 TCP, avoiding macOS sun_path 103-byte limit under long $TMPDIR paths.
	pgCmd := exec.Command(
		postgresBin,
		"-D", dataDir,
		"-F",
		"-h", "127.0.0.1",
		"-p", strconv.Itoa(port),
		"-c", "unix_socket_directories=",
	)
	pgCmd.Env = append(os.Environ(), "LC_ALL=C", "LANG=C")
	pgCmd.Stdout = logFile
	pgCmd.Stderr = logFile
	if err := pgCmd.Start(); err != nil {
		_ = logFile.Close()
		t.Fatalf("start ephemeral postgres: %v", err)
	}

	pgCtlBin := filepath.Join(filepath.Dir(postgresBin), "pg_ctl")
	if runtime.GOOS == "windows" {
		pgCtlBin += ".exe"
	}
	t.Cleanup(func() {
		if _, statErr := os.Stat(pgCtlBin); statErr == nil {
			_ = exec.Command(pgCtlBin, "-D", dataDir, "-m", "immediate", "-w", "stop").Run()
		} else if pgCmd.Process != nil {
			_ = pgCmd.Process.Kill()
		}
		if pgCmd.Process != nil {
			_, _ = pgCmd.Process.Wait()
		}
		_ = logFile.Close()
	})

	cfg := connection.ConnectionConfig{
		Type: "postgres", Host: "127.0.0.1", Port: port, User: "postgres", Database: "postgres", SSLMode: "disable", Timeout: 3,
	}
	deadline := time.Now().Add(15 * time.Second)
	var lastErr error
	for time.Now().Before(deadline) {
		probe := &db.PostgresDB{}
		if err := probe.Connect(cfg); err == nil {
			_ = probe.Close()
			cfg.Timeout = 10
			return cfg
		} else {
			lastErr = err
		}
		time.Sleep(100 * time.Millisecond)
	}
	logBytes, _ := os.ReadFile(logPath)
	t.Fatalf("ephemeral postgres did not become ready (%v)\nlog:\n%s", lastErr, string(logBytes))
	return connection.ConnectionConfig{}
}

func seedIssue1816Schema(t *testing.T, config connection.ConnectionConfig) {
	t.Helper()
	setupClient := &db.PostgresDB{}
	if err := setupClient.Connect(config); err != nil {
		t.Fatalf("connect setup client: %v", err)
	}
	defer func() { _ = setupClient.Close() }()

	setupSQL := []string{
		`CREATE SCHEMA sales`,
		`CREATE TYPE sales.fulfillment_mode AS ENUM ('standard', 'express')`,
		`CREATE TABLE public.customers (
			id serial PRIMARY KEY,
			name text NOT NULL,
			email text,
			city text,
			country char(2),
			status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived','deleted'))
		)`,
		`CREATE UNIQUE INDEX customers_email_active_uq ON public.customers (lower(email)) WHERE status = 'active'`,
		`CREATE INDEX customers_city_country_idx ON public.customers (country, city DESC NULLS LAST)`,
		`CREATE TABLE sales.orders (
			order_id bigserial PRIMARY KEY,
			customer_id int REFERENCES public.customers(id) ON DELETE RESTRICT,
			ordered_at timestamptz NOT NULL,
			amount numeric(12,2) NOT NULL CHECK (amount > -1000000),
			mode sales.fulfillment_mode NOT NULL DEFAULT 'standard',
			external_ref text UNIQUE
		)`,
		`ALTER TABLE sales.orders ADD CONSTRAINT orders_legacy_positive_chk CHECK (amount <> 0) NOT VALID`,
		`CREATE INDEX orders_ordered_at_idx ON sales.orders (ordered_at DESC)`,
		`CREATE TABLE sales.order_items (
			item_id bigserial PRIMARY KEY,
			order_id bigint NOT NULL REFERENCES sales.orders(order_id) ON DELETE CASCADE,
			sku text NOT NULL
		)`,
		`CREATE UNLOGGED TABLE sales.audit_events (
			event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
			payload text NOT NULL CHECK (payload <> '')
		)`,
		`CREATE VIEW sales.active_customers AS SELECT id, name, email FROM public.customers WHERE status = 'active'`,
		`COMMENT ON TABLE public.customers IS 'Customer master table'`,
		`COMMENT ON COLUMN public.customers.email IS 'Primary contact email'`,
	}
	for _, stmt := range setupSQL {
		if _, err := setupClient.Exec(stmt); err != nil {
			t.Fatalf("setup SQL failed (%s): %v", stmt, err)
		}
	}
}

func verifyIssue1816Indexes(t *testing.T, client *db.PostgresDB) {
	t.Helper()
	customersIndexes, err := client.GetIndexes("public", "customers")
	if err != nil {
		t.Fatalf("GetIndexes(public.customers): %v", err)
	}
	var sawEmailActiveUnique, sawCityDescNullsLast bool
	for _, idx := range customersIndexes {
		if idx.Name == "customers_email_active_uq" {
			sawEmailActiveUnique = true
			if idx.NonUnique != 0 || !idx.IsExpression || !strings.Contains(strings.ToLower(idx.ColumnName), "lower(email)") || !strings.Contains(idx.FilterPredicate, "active") {
				t.Errorf("unexpected customers_email_active_uq metadata: %+v", idx)
			}
		}
		if idx.Name == "customers_city_country_idx" && idx.ColumnName == "city" {
			sawCityDescNullsLast = true
			if idx.SortOrder != "DESC NULLS LAST" {
				t.Errorf("customers_city_country_idx(city) SortOrder = %q, want DESC NULLS LAST", idx.SortOrder)
			}
		}
	}
	if !sawEmailActiveUnique || !sawCityDescNullsLast {
		t.Errorf("GetIndexes(public.customers) incomplete: %+v", customersIndexes)
	}

	ordersIndexes, err := client.GetIndexes("sales", "orders")
	if err != nil {
		t.Fatalf("GetIndexes(sales.orders): %v", err)
	}
	var sawOrderedAtDesc bool
	for _, idx := range ordersIndexes {
		if idx.Name == "orders_ordered_at_idx" && idx.ColumnName == "ordered_at" && idx.SortOrder == "DESC" {
			sawOrderedAtDesc = true
		}
	}
	if !sawOrderedAtDesc {
		t.Errorf("GetIndexes(sales.orders) missing DESC order: %+v", ordersIndexes)
	}
}

func verifyIssue1816DDLAndRoundTrip(t *testing.T, client *db.PostgresDB, config connection.ConnectionConfig) {
	t.Helper()
	customersDDL, err := resolveCreateStatementWithFallback(client, config, config.Database, "public.customers")
	if err != nil {
		t.Fatalf("resolveCreateStatementWithFallback(public.customers): %v", err)
	}
	for _, want := range []string{
		"customers_status_check", "customers_email_active_uq", "lower(email)", "WHERE", "DESC NULLS LAST",
		`COMMENT ON TABLE "public"."customers" IS 'Customer master table';`,
		`COMMENT ON COLUMN "public"."customers"."email" IS 'Primary contact email';`,
	} {
		if !strings.Contains(customersDDL, want) {
			t.Errorf("public.customers DDL missing %q:\n%s", want, customersDDL)
		}
	}

	ordersDDL, err := resolveCreateStatementWithFallback(client, config, config.Database, "sales.orders")
	if err != nil {
		t.Fatalf("resolveCreateStatementWithFallback(sales.orders): %v", err)
	}
	for _, want := range []string{
		"sales.orders_order_id_seq", "sales.fulfillment_mode", "orders_amount_check",
		"FOREIGN KEY", "orders_customer_id_fkey", "orders_ordered_at_idx", "ordered_at DESC", "NOT VALID",
	} {
		if !strings.Contains(ordersDDL, want) {
			t.Errorf("sales.orders DDL missing %q:\n%s", want, ordersDDL)
		}
	}

	itemsDDL, err := resolveCreateStatementWithFallback(client, config, config.Database, "sales.order_items")
	if err != nil {
		t.Fatalf("resolveCreateStatementWithFallback(sales.order_items): %v", err)
	}
	if !strings.Contains(itemsDDL, "REFERENCES sales.orders(order_id)") {
		t.Errorf("expected cross-schema FK to preserve sales.orders qualification:\n%s", itemsDDL)
	}

	unloggedDDL, err := resolveCreateStatementWithFallback(client, config, config.Database, "sales.audit_events")
	if err != nil {
		t.Fatalf("resolveCreateStatementWithFallback(sales.audit_events): %v", err)
	}
	if !strings.HasPrefix(strings.TrimSpace(unloggedDDL), `CREATE UNLOGGED TABLE "sales"."audit_events"`) {
		t.Errorf("UNLOGGED table DDL fell back or lost UNLOGGED:\n%s", unloggedDDL)
	}

	viewDDL, err := resolveCreateStatementWithFallback(client, config, config.Database, "sales.active_customers")
	if err != nil || !strings.HasPrefix(strings.TrimSpace(viewDDL), `CREATE VIEW "sales"."active_customers" AS`) {
		t.Errorf("expected CREATE VIEW DDL, got err=%v ddl:\n%s", err, viewDDL)
	}

	var dumpBuf bytes.Buffer
	dumpWriter := bufio.NewWriter(&dumpBuf)
	if err := dumpTableSQL(t.Context(), dumpWriter, client, config, config.Database, "sales.orders", true, false, map[string]string{}); err != nil || dumpWriter.Flush() != nil {
		t.Fatalf("dumpTableSQL(sales.orders) failed: %v", err)
	}
	if !strings.Contains(dumpBuf.String(), "FOREIGN KEY") || !strings.Contains(dumpBuf.String(), "ordered_at DESC") {
		t.Errorf("SQL dump missing FOREIGN KEY or DESC:\n%s", dumpBuf.String())
	}

	replayIssue1816DDLInCleanDatabase(t, client, config, customersDDL, ordersDDL, itemsDDL, unloggedDDL)
}

func replayIssue1816DDLInCleanDatabase(
	t *testing.T,
	sourceClient *db.PostgresDB,
	baseConfig connection.ConnectionConfig,
	customersDDL, ordersDDL, itemsDDL, unloggedDDL string,
) {
	t.Helper()
	if _, err := sourceClient.Exec(`CREATE DATABASE issue1816_verify`); err != nil {
		t.Fatalf("CREATE DATABASE issue1816_verify: %v", err)
	}
	verifyConfig := baseConfig
	verifyConfig.Database = "issue1816_verify"
	verifyClient := &db.PostgresDB{}
	if err := verifyClient.Connect(verifyConfig); err != nil {
		t.Fatalf("connect issue1816_verify: %v", err)
	}
	t.Cleanup(func() { _ = verifyClient.Close() })

	for _, preStmt := range []string{
		`SET search_path = "$user", public`,
		`CREATE SCHEMA sales`,
		`CREATE TYPE sales.fulfillment_mode AS ENUM ('standard', 'express')`,
		`CREATE SEQUENCE public.customers_id_seq`,
		`CREATE SEQUENCE sales.orders_order_id_seq`,
		`CREATE SEQUENCE sales.order_items_item_id_seq`,
	} {
		if _, err := verifyClient.Exec(preStmt); err != nil {
			t.Fatalf("prepare verify database (%s): %v", preStmt, err)
		}
	}
	for _, ddl := range []string{customersDDL, ordersDDL, itemsDDL, unloggedDDL} {
		if _, err := verifyClient.Exec(ddl); err != nil {
			t.Fatalf("replaying DDL failed: %v\nDDL:\n%s", err, ddl)
		}
	}

	verifyReader := &db.PostgresDB{}
	if err := verifyReader.Connect(verifyConfig); err != nil {
		t.Fatalf("connect verifyReader: %v", err)
	}
	t.Cleanup(func() { _ = verifyReader.Close() })

	for _, target := range [][2]string{{"public", "customers"}, {"sales", "orders"}, {"sales", "order_items"}, {"sales", "audit_events"}} {
		assertPostgresTableCatalogMatches(t, sourceClient, verifyReader, target[0], target[1])
		srcDDL, srcErr := sourceClient.GetCreateStatement(target[0], target[1])
		dstDDL, dstErr := verifyReader.GetCreateStatement(target[0], target[1])
		if srcErr != nil || dstErr != nil || srcDDL != dstDDL {
			t.Errorf("idempotent DDL mismatch for %s.%s (srcErr=%v dstErr=%v):\nsrc:\n%s\ndst:\n%s", target[0], target[1], srcErr, dstErr, srcDDL, dstDDL)
		}
	}
}

func assertPostgresTableCatalogMatches(t *testing.T, src, dst *db.PostgresDB, schemaName, tableName string) {
	t.Helper()
	catQuery := fmt.Sprintf(`
SELECT 'constraint:' || c.conname AS key, pg_catalog.pg_get_constraintdef(c.oid, true) AS def
FROM pg_catalog.pg_constraint c
JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = '%[1]s' AND t.relname = '%[2]s' AND c.contype IN ('p', 'u', 'c', 'f', 'x')
UNION ALL
SELECT 'index:' || indexname AS key, indexdef AS def
FROM pg_catalog.pg_indexes
WHERE schemaname = '%[1]s' AND tablename = '%[2]s'
ORDER BY 1`, schemaName, tableName)

	origRows, _, err := src.Query(catQuery)
	if err != nil {
		t.Fatalf("query source catalog for %s.%s: %v", schemaName, tableName, err)
	}
	gotRows, _, err := dst.Query(catQuery)
	if err != nil {
		t.Fatalf("query recreated catalog for %s.%s: %v", schemaName, tableName, err)
	}
	if len(origRows) != len(gotRows) {
		t.Fatalf("catalog count mismatch for %s.%s: want %d (%v), got %d (%v)", schemaName, tableName, len(origRows), origRows, len(gotRows), gotRows)
	}
	for i := range origRows {
		if fmt.Sprint(origRows[i]["key"]) != fmt.Sprint(gotRows[i]["key"]) || fmt.Sprint(origRows[i]["def"]) != fmt.Sprint(gotRows[i]["def"]) {
			t.Errorf("catalog entry[%d] mismatch for %s.%s:\nwant: %v\ngot:  %v", i, schemaName, tableName, origRows[i], gotRows[i])
		}
	}
}

func verifyIssue1816DatabaseExportDeferForeignKeys(t *testing.T, adminClient *db.PostgresDB, baseConfig connection.ConnectionConfig) {
	t.Helper()
	if _, err := adminClient.Exec(`CREATE DATABASE issue1816_dump_src`); err != nil {
		t.Fatalf("CREATE DATABASE issue1816_dump_src: %v", err)
	}
	if _, err := adminClient.Exec(`CREATE DATABASE issue1816_dump_dst`); err != nil {
		t.Fatalf("CREATE DATABASE issue1816_dump_dst: %v", err)
	}

	srcCfg := baseConfig
	srcCfg.Database = "issue1816_dump_src"
	srcClient := &db.PostgresDB{}
	if err := srcClient.Connect(srcCfg); err != nil {
		t.Fatalf("connect issue1816_dump_src: %v", err)
	}
	defer func() { _ = srcClient.Close() }()

	// "accounts" sorts alphabetically before "users", and references "users(id)".
	for _, stmt := range []string{
		`CREATE TABLE public.users (id integer PRIMARY KEY, username text NOT NULL)`,
		`CREATE TABLE public.accounts (account_id integer PRIMARY KEY, user_id integer NOT NULL REFERENCES public.users(id))`,
		`INSERT INTO public.users (id, username) VALUES (1, 'alice')`,
		`INSERT INTO public.accounts (account_id, user_id) VALUES (100, 1)`,
	} {
		if _, err := srcClient.Exec(stmt); err != nil {
			t.Fatalf("seed dump_src (%s): %v", stmt, err)
		}
	}

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	dumpFile := filepath.Join(t.TempDir(), "dump.sql")
	res := app.exportDatabaseSQLToFile(t.Context(), srcCfg, srcCfg.Database, true, dumpFile, ExportFileOptions{})
	if !res.Success {
		t.Fatalf("exportDatabaseSQLToFile failed: %s", res.Message)
	}
	sqlBytes, err := os.ReadFile(dumpFile)
	if err != nil {
		t.Fatalf("read exported dump.sql: %v", err)
	}

	dstCfg := baseConfig
	dstCfg.Database = "issue1816_dump_dst"
	dstClient := &db.PostgresDB{}
	if err := dstClient.Connect(dstCfg); err != nil {
		t.Fatalf("connect issue1816_dump_dst: %v", err)
	}
	defer func() { _ = dstClient.Close() }()

	if _, err := dstClient.Exec(string(sqlBytes)); err != nil {
		t.Fatalf("replaying multi-table database dump with reverse-alphabetical FK failed: %v\nSQL:\n%s", err, string(sqlBytes))
	}
	assertPostgresTableCatalogMatches(t, srcClient, dstClient, "public", "accounts")
}

func TestPostgresIssue1816LiveReproduction(t *testing.T) {
	config := startEphemeralPostgresCluster(t)
	seedIssue1816Schema(t, config)

	// Connect AFTER "sales" schema exists so ensureSearchPath populates multi-schema search_path ("public", "sales"),
	// matching real-world MCP / desktop sessions.
	client := &db.PostgresDB{}
	if err := client.Connect(config); err != nil {
		t.Fatalf("connect to ephemeral PostgreSQL with multi-schema search_path: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	t.Run("GetIndexes", func(t *testing.T) {
		verifyIssue1816Indexes(t, client)
	})
	t.Run("GetCreateStatementAndRoundTrip", func(t *testing.T) {
		verifyIssue1816DDLAndRoundTrip(t, client, config)
	})
	t.Run("MultiTableDatabaseExportForeignKeyOrder", func(t *testing.T) {
		verifyIssue1816DatabaseExportDeferForeignKeys(t, client, config)
	})
}
