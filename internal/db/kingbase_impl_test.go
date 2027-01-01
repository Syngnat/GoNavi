//go:build gonavi_full_drivers || gonavi_kingbase_driver

package db

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"
)

const fakeKingbaseDriverName = "gonavi-fake-kingbase"

var (
	registerFakeKingbaseDriverOnce sync.Once
	fakeKingbaseStateMu            sync.Mutex
	fakeKingbaseState              = struct {
		queryErr     error
		queryResults map[string]fakeKingbaseQueryResult
		lastQuery    string
		queries      []string
	}{
		lastQuery:    "",
		queryResults: map[string]fakeKingbaseQueryResult{},
		queries:      nil,
	}
)

type fakeKingbaseQueryResult struct {
	columns []string
	rows    [][]driver.Value
	err     error
}

func TestNormalizeKingbaseIdentifier(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{name: "plain", in: "ldf_server", want: "ldf_server"},
		{name: "quoted", in: `"ldf_server"`, want: "ldf_server"},
		{name: "double quoted", in: `""ldf_server""`, want: "ldf_server"},
		{name: "quad quoted", in: `""""ldf_server""""`, want: "ldf_server"},
		{name: "escaped quoted", in: `\"ldf_server\"`, want: "ldf_server"},
		{name: "double escaped quoted", in: `\\\"ldf_server\\\"`, want: "ldf_server"},
		{name: "backtick quoted", in: "`ldf_server`", want: "ldf_server"},
		{name: "bracket quoted", in: "[ldf_server]", want: "ldf_server"},
		{name: "embedded double quotes", in: `ldf""server`, want: "ldfserver"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := normalizeKingbaseIdentifier(tt.in); got != tt.want {
				t.Fatalf("normalizeKingbaseIdentifier(%q) = %q, want %q", tt.in, got, tt.want)
			}
		})
	}
}

func TestQuoteKingbaseIdent(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		// 纯小写+下划线：不加引号
		{name: "plain lowercase", in: "ldf_server", want: "ldf_server"},
		{name: "plain lowercase 2", in: "bcs_barcode", want: "bcs_barcode"},
		{name: "double quoted input", in: `""ldf_server""`, want: "ldf_server"},
		{name: "escaped quoted input", in: `\"ldf_server\"`, want: "ldf_server"},
		// 含大写字母：加引号
		{name: "uppercase", in: "LDF_Server", want: `"LDF_Server"`},
		{name: "mixed case", in: "myTable", want: `"myTable"`},
		// SQL 保留字：加引号
		{name: "reserved word order", in: "order", want: `"order"`},
		{name: "reserved word user", in: "user", want: `"user"`},
		{name: "reserved word table", in: "table", want: `"table"`},
		{name: "reserved word select", in: "select", want: `"select"`},
		// 含特殊字符：加引号
		{name: "with hyphen", in: "my-table", want: `"my-table"`},
		{name: "with space", in: "my table", want: `"my table"`},
		{name: "with embedded quote", in: `ab"cd`, want: `"ab""cd"`},
		// 空值
		{name: "empty", in: "", want: `""`},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := quoteKingbaseIdent(tt.in); got != tt.want {
				t.Fatalf("quoteKingbaseIdent(%q) = %q, want %q", tt.in, got, tt.want)
			}
		})
	}
}

func TestKingbaseIdentNeedsQuote(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want bool
	}{
		{name: "plain lowercase", in: "ldf_server", want: false},
		{name: "starts with underscore", in: "_col", want: false},
		{name: "with digits", in: "col123", want: false},
		{name: "uppercase", in: "MyTable", want: true},
		{name: "reserved word", in: "order", want: true},
		{name: "with hyphen", in: "my-col", want: true},
		{name: "starts with digit", in: "123col", want: true},
		{name: "empty", in: "", want: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := kingbaseIdentNeedsQuote(tt.in); got != tt.want {
				t.Fatalf("kingbaseIdentNeedsQuote(%q) = %v, want %v", tt.in, got, tt.want)
			}
		})
	}
}

func TestSplitKingbaseQualifiedTable(t *testing.T) {
	tests := []struct {
		name       string
		in         string
		wantSchema string
		wantTable  string
	}{
		{name: "plain qualified", in: "ldf_server.t_user", wantSchema: "ldf_server", wantTable: "t_user"},
		{name: "double quoted qualified", in: `""ldf_server"".""t_user""`, wantSchema: "ldf_server", wantTable: "t_user"},
		{name: "escaped qualified", in: `\"ldf_server\".\"t_user\"`, wantSchema: "ldf_server", wantTable: "t_user"},
		{name: "double escaped qualified", in: `\\\"ldf_server\\\".\\\"t_user\\\"`, wantSchema: "ldf_server", wantTable: "t_user"},
		{name: "bracket qualified", in: "[ldf_server].[t_user]", wantSchema: "ldf_server", wantTable: "t_user"},
		{name: "table only", in: `""t_user""`, wantSchema: "", wantTable: "t_user"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotSchema, gotTable := splitKingbaseQualifiedTable(tt.in)
			if gotSchema != tt.wantSchema || gotTable != tt.wantTable {
				t.Fatalf("splitKingbaseQualifiedTable(%q) = (%q, %q), want (%q, %q)", tt.in, gotSchema, gotTable, tt.wantSchema, tt.wantTable)
			}
		})
	}
}

func TestBuildKingbaseDatabaseForeignKeysQueryUsesOneCatalogSnapshot(t *testing.T) {
	query := buildKingbaseDatabaseForeignKeysQuery()

	if strings.Contains(query, "FROM information_schema") || !strings.Contains(query, "NOT IN ('pg_catalog', 'information_schema', 'sys_catalog', 'sys_toast')") {
		t.Fatalf("expected pg_catalog query excluding system schemas, got %s", query)
	}
	for _, fragment := range []string{
		"pg_catalog.pg_constraint",
		"pg_catalog.generate_subscripts(con.conkey, 1) AS key_position(position)",
		"con.contype = 'f'",
		"source_ns.nspname",
		"target_ns.nspname",
	} {
		if !strings.Contains(query, fragment) {
			t.Fatalf("expected query to contain %q, got %s", fragment, query)
		}
	}
}

func TestBuildKingbaseDatabaseForeignKeysGroupsQualifiedTables(t *testing.T) {
	foreignKeysByTable := buildKingbaseDatabaseForeignKeys([]map[string]interface{}{
		{
			"table_schema":         "ldf_server",
			"table_name":           "orders",
			"constraint_name":      "fk_orders_customer",
			"column_name":          "customer_id",
			"foreign_table_schema": "crm",
			"foreign_table_name":   "customers",
			"foreign_column_name":  "id",
		},
		{
			"table_schema":         "ldf_server",
			"table_name":           "order_items",
			"constraint_name":      "fk_items_order",
			"column_name":          "order_id",
			"foreign_table_schema": "ldf_server",
			"foreign_table_name":   "orders",
			"foreign_column_name":  "id",
		},
	})

	orders := foreignKeysByTable["ldf_server.orders"]
	if len(orders) != 1 {
		t.Fatalf("expected one orders foreign key, got %+v", orders)
	}
	if orders[0].RefTableName != "crm.customers" || orders[0].ColumnName != "customer_id" {
		t.Fatalf("unexpected orders foreign key: %+v", orders[0])
	}
	if len(foreignKeysByTable["ldf_server.order_items"]) != 1 {
		t.Fatalf("expected qualified order_items foreign key, got %+v", foreignKeysByTable)
	}
}

func TestKingbaseGetDatabaseForeignKeysUsesSingleQuery(t *testing.T) {
	registerFakeKingbaseDriverOnce.Do(func() {
		sql.Register(fakeKingbaseDriverName, fakeKingbaseDriver{})
	})

	sqlDB, err := sql.Open(fakeKingbaseDriverName, "")
	if err != nil {
		t.Fatalf("open fake kingbase db failed: %v", err)
	}
	defer sqlDB.Close()

	query := buildKingbaseDatabaseForeignKeysQuery()
	fakeKingbaseStateMu.Lock()
	fakeKingbaseState.queryErr = nil
	fakeKingbaseState.queryResults = map[string]fakeKingbaseQueryResult{
		query: {
			columns: []string{
				"table_schema",
				"table_name",
				"constraint_name",
				"column_name",
				"foreign_table_schema",
				"foreign_table_name",
				"foreign_column_name",
			},
			rows: [][]driver.Value{
				{"ldf_server", "orders", "fk_orders_customer", "customer_id", "crm", "customers", "id"},
			},
		},
	}
	fakeKingbaseState.lastQuery = ""
	fakeKingbaseState.queries = nil
	fakeKingbaseStateMu.Unlock()

	client := &KingbaseDB{conn: sqlDB}
	foreignKeysByTable, err := client.GetDatabaseForeignKeys("ldf_server_dbs_dev")
	if err != nil {
		t.Fatalf("GetDatabaseForeignKeys returned error: %v", err)
	}
	if len(foreignKeysByTable["ldf_server.orders"]) != 1 {
		t.Fatalf("unexpected foreign keys: %+v", foreignKeysByTable)
	}

	fakeKingbaseStateMu.Lock()
	queries := append([]string(nil), fakeKingbaseState.queries...)
	fakeKingbaseStateMu.Unlock()
	if len(queries) != 1 || queries[0] != query {
		t.Fatalf("expected one database-wide foreign-key query, got %v", queries)
	}
}

func TestKingbaseGetDatabasesFallsBackToCurrentDatabase(t *testing.T) {
	registerFakeKingbaseDriverOnce.Do(func() {
		sql.Register(fakeKingbaseDriverName, fakeKingbaseDriver{})
	})

	db, err := sql.Open(fakeKingbaseDriverName, "")
	if err != nil {
		t.Fatalf("open fake kingbase db failed: %v", err)
	}
	defer db.Close()

	const listSQL = "SELECT datname FROM pg_database WHERE datistemplate = false"
	const fallbackSQL = "SELECT current_database() AS datname"

	fakeKingbaseStateMu.Lock()
	fakeKingbaseState.queryErr = nil
	fakeKingbaseState.queryResults = map[string]fakeKingbaseQueryResult{
		listSQL: {
			err: errors.New("permission denied for relation pg_database"),
		},
		fallbackSQL: {
			columns: []string{"datname"},
			rows: [][]driver.Value{
				{"demo"},
			},
		},
	}
	fakeKingbaseState.lastQuery = ""
	fakeKingbaseState.queries = nil
	fakeKingbaseStateMu.Unlock()

	client := &KingbaseDB{conn: db}
	databases, err := client.GetDatabases()
	if err != nil {
		t.Fatalf("expected GetDatabases to fallback, got err=%v", err)
	}
	if len(databases) != 1 || databases[0] != "demo" {
		t.Fatalf("expected fallback database list, got %v", databases)
	}

	fakeKingbaseStateMu.Lock()
	queries := append([]string(nil), fakeKingbaseState.queries...)
	fakeKingbaseStateMu.Unlock()
	if len(queries) != 2 {
		t.Fatalf("expected two queries, got %v", queries)
	}
	if queries[0] != listSQL || queries[1] != fallbackSQL {
		t.Fatalf("unexpected query order: %v", queries)
	}
}

func TestKingbaseGetTablesDeduplicatesCatalogRowsByExactQualifiedName(t *testing.T) {
	registerFakeKingbaseDriverOnce.Do(func() {
		sql.Register(fakeKingbaseDriverName, fakeKingbaseDriver{})
	})

	db, err := sql.Open(fakeKingbaseDriverName, "")
	if err != nil {
		t.Fatalf("open fake kingbase db failed: %v", err)
	}
	defer db.Close()

	tablesQuery := `
		SELECT DISTINCT table_schema AS schemaname, table_name AS tablename
		FROM information_schema.tables
		WHERE table_type = 'BASE TABLE'
		  AND ` + kingbaseExcludedSystemSchemasPredicate("table_schema") + `
		ORDER BY table_schema, table_name`

	fakeKingbaseStateMu.Lock()
	fakeKingbaseState.queryErr = nil
	fakeKingbaseState.queryResults = map[string]fakeKingbaseQueryResult{
		tablesQuery: {
			columns: []string{"schemaname", "tablename"},
			rows: [][]driver.Value{
				{"ldf_server", "ldf_application_type"},
				{"ldf_server", "ldf_application_type"},
				{"LDF_SERVER", "LDF_APPLICATION_TYPE"},
				{"archive", "ldf_application_type"},
			},
		},
	}
	fakeKingbaseState.lastQuery = ""
	fakeKingbaseState.queries = nil
	fakeKingbaseStateMu.Unlock()

	tables, err := (&KingbaseDB{conn: db}).GetTables("ldf_server_dbs_dev")
	if err != nil {
		t.Fatalf("GetTables returned error: %v", err)
	}
	want := []string{
		"ldf_server.ldf_application_type",
		"LDF_SERVER.LDF_APPLICATION_TYPE",
		"archive.ldf_application_type",
	}
	if len(tables) != len(want) {
		t.Fatalf("GetTables returned %v, want %v", tables, want)
	}
	for index, table := range want {
		if tables[index] != table {
			t.Fatalf("GetTables returned %v, want %v", tables, want)
		}
	}

	fakeKingbaseStateMu.Lock()
	lastQuery := fakeKingbaseState.lastQuery
	fakeKingbaseStateMu.Unlock()
	if !strings.Contains(lastQuery, "SELECT DISTINCT table_schema") {
		t.Fatalf("expected GetTables catalog query to use DISTINCT, got %s", lastQuery)
	}
}

func TestKingbaseCatalogQueriesExcludeSysCatalog(t *testing.T) {
	registerFakeKingbaseDriverOnce.Do(func() {
		sql.Register(fakeKingbaseDriverName, fakeKingbaseDriver{})
	})

	db, err := sql.Open(fakeKingbaseDriverName, "")
	if err != nil {
		t.Fatalf("open fake kingbase db failed: %v", err)
	}
	defer db.Close()

	fakeKingbaseStateMu.Lock()
	fakeKingbaseState.queryErr = nil
	fakeKingbaseState.queryResults = map[string]fakeKingbaseQueryResult{}
	fakeKingbaseState.lastQuery = ""
	fakeKingbaseState.queries = nil
	fakeKingbaseStateMu.Unlock()

	client := &KingbaseDB{conn: db}
	if _, err := client.GetTables("ldf_server_dbs"); err != nil {
		t.Fatalf("GetTables failed: %v", err)
	}
	if _, err := client.GetAllColumns("ldf_server_dbs"); err != nil {
		t.Fatalf("GetAllColumns failed: %v", err)
	}
	fkQuery := buildKingbaseDatabaseForeignKeysQuery()

	fakeKingbaseStateMu.Lock()
	queries := append([]string(nil), fakeKingbaseState.queries...)
	fakeKingbaseStateMu.Unlock()

	if len(queries) < 2 {
		t.Fatalf("expected at least 2 catalog queries, got %d", len(queries))
	}
	for name, sqlText := range map[string]string{
		"GetTables":              queries[0],
		"GetAllColumns":          queries[1],
		"GetDatabaseForeignKeys": fkQuery,
	} {
		if !strings.Contains(sqlText, "'sys_catalog'") {
			t.Fatalf("%s query must exclude sys_catalog to prevent sys_catalog.sys_user pollution: %s", name, sqlText)
		}
	}
}

func TestKingbaseGetIndexesParsesStringUniqueAndVisibleRelation(t *testing.T) {
	registerFakeKingbaseDriverOnce.Do(func() {
		sql.Register(fakeKingbaseDriverName, fakeKingbaseDriver{})
	})

	db, err := sql.Open(fakeKingbaseDriverName, "")
	if err != nil {
		t.Fatalf("open fake kingbase db failed: %v", err)
	}
	defer db.Close()

	fakeKingbaseStateMu.Lock()
	fakeKingbaseState.queryErr = nil
	fakeKingbaseState.queryResults = map[string]fakeKingbaseQueryResult{}
	fakeKingbaseState.lastQuery = ""
	fakeKingbaseState.queries = nil
	fakeKingbaseStateMu.Unlock()

	client := &KingbaseDB{conn: db}
	indexes, err := client.GetIndexes("", "users")
	if err != nil {
		t.Fatalf("GetIndexes returned error: %v", err)
	}
	if len(indexes) != 2 {
		t.Fatalf("expected two index rows, got %+v", indexes)
	}
	if indexes[0].Name != "users_email_key" || indexes[0].ColumnName != "tenant_id" || indexes[0].NonUnique != 0 || indexes[0].SeqInIndex != 1 {
		t.Fatalf("unexpected first index row: %+v", indexes[0])
	}
	if indexes[1].Name != "users_email_key" || indexes[1].ColumnName != "email" || indexes[1].NonUnique != 0 || indexes[1].SeqInIndex != 2 {
		t.Fatalf("unexpected second index row: %+v", indexes[1])
	}

	fakeKingbaseStateMu.Lock()
	lastQuery := fakeKingbaseState.lastQuery
	fakeKingbaseStateMu.Unlock()
	if !strings.Contains(lastQuery, "pg_catalog.pg_table_is_visible(t.oid)") {
		t.Fatalf("expected search_path visible relation metadata query, got %s", lastQuery)
	}
	if strings.Contains(lastQuery, "current_schema()") || strings.Contains(lastQuery, "n.nspname = 'public'") {
		t.Fatalf("metadata query should not force current_schema/public, got %s", lastQuery)
	}
}

func TestKingbaseQueryAndColumnsUseVisibleRelationMetadata(t *testing.T) {
	registerFakeKingbaseDriverOnce.Do(func() { sql.Register(fakeKingbaseDriverName, fakeKingbaseDriver{}) })
	conn, err := sql.Open(fakeKingbaseDriverName, "")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetMaxOpenConns(1)
	client := &KingbaseDB{conn: conn}
	for _, schema := range []string{"", "archive"} {
		t.Run("schema="+schema, func(t *testing.T) {
			query := "SELECT name FROM customers LIMIT 101 OFFSET 0"
			// GetColumns 走 Kingbase 专用查询（identity_generation 不用 to_jsonb），
			// 与 PG 版不是同一条 SQL，stub 的 key 必须与实现一致。
			metadataQuery := buildKingbaseColumnsMetadataQuery(schema, "customers")
			fakeKingbaseStateMu.Lock()
			fakeKingbaseState.queryErr = nil
			fakeKingbaseState.queries = nil
			fakeKingbaseState.queryResults = map[string]fakeKingbaseQueryResult{
				query:         {columns: []string{"name"}, rows: [][]driver.Value{{"Alice"}}},
				metadataQuery: {columns: []string{"column_name", "data_type", "comment"}, rows: [][]driver.Value{{"name", "varchar", "customer name"}}},
			}
			fakeKingbaseStateMu.Unlock()
			for _, execute := range []func(string) ([]map[string]interface{}, []string, error){client.Query, func(sql string) ([]map[string]interface{}, []string, error) {
				return client.QueryContext(context.Background(), sql)
			}} {
				rows, fields, err := execute(query)
				if err != nil || len(rows) != 1 || len(fields) != 1 || fields[0] != "name" {
					t.Fatalf("query rows=%v fields=%v err=%v", rows, fields, err)
				}
				columns, err := client.GetColumns(schema, "customers")
				if err != nil || len(columns) != 1 || columns[0].Comment != "customer name" {
					t.Fatalf("columns=%v err=%v", columns, err)
				}
			}
			fakeKingbaseStateMu.Lock()
			queries := append([]string(nil), fakeKingbaseState.queries...)
			fakeKingbaseStateMu.Unlock()
			if len(queries) != 4 || queries[0] != query || queries[1] != metadataQuery || queries[2] != query || queries[3] != metadataQuery {
				t.Fatalf("unexpected query path: %v", queries)
			}
			if schema == "" && !strings.Contains(metadataQuery, "pg_catalog.pg_table_is_visible(c.oid)") {
				t.Fatal("unqualified metadata must use the connection search_path")
			}
		})
	}
}

func TestKingbaseGetIndexesFallsBackWhenIndnKeyattsUnavailable(t *testing.T) {
	registerFakeKingbaseDriverOnce.Do(func() { sql.Register(fakeKingbaseDriverName, fakeKingbaseDriver{}) })
	conn, err := sql.Open(fakeKingbaseDriverName, "")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetMaxOpenConns(1)

	client := &KingbaseDB{
		conn:               conn,
		metadataQueryState: &pgMetadataQueryState{},
	}
	modernQuery := buildPGLikeIndexesMetadataQuery("archive", "customers")
	legacyQuery := buildPGLikeIndexesMetadataLegacyQuery("archive", "customers")
	fakeKingbaseStateMu.Lock()
	fakeKingbaseState.queryErr = nil
	fakeKingbaseState.queries = nil
	fakeKingbaseState.queryResults = map[string]fakeKingbaseQueryResult{
		modernQuery: {err: errors.New(`column "indnkeyatts" does not exist`)},
		legacyQuery: {
			columns: []string{"index_name", "column_name", "is_unique", "seq_in_index", "index_type"},
			rows:    [][]driver.Value{{"idx_customers_name", "name", "f", "1", "btree"}},
		},
	}
	fakeKingbaseStateMu.Unlock()

	indexes, err := client.GetIndexes("archive", "customers")
	if err != nil || len(indexes) != 1 || indexes[0].Name != "idx_customers_name" {
		t.Fatalf("indexes=%+v err=%v", indexes, err)
	}
	if firstMode := client.metadataQueryState.indexesMode(); firstMode != pgMetadataQueryLegacy {
		t.Fatalf("index mode = %v, want legacy", firstMode)
	}
	if _, err := client.GetIndexes("archive", "customers"); err != nil {
		t.Fatalf("cached GetIndexes error: %v", err)
	}
}

type fakeKingbaseDriver struct{}

func (fakeKingbaseDriver) Open(name string) (driver.Conn, error) {
	return fakeKingbaseConn{}, nil
}

type fakeKingbaseConn struct{}

func (fakeKingbaseConn) Prepare(query string) (driver.Stmt, error) {
	return nil, errors.New("prepare not implemented")
}

func (fakeKingbaseConn) Close() error {
	return nil
}

func (fakeKingbaseConn) Begin() (driver.Tx, error) {
	return nil, errors.New("transactions not implemented")
}

func (fakeKingbaseConn) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	fakeKingbaseStateMu.Lock()
	defer fakeKingbaseStateMu.Unlock()
	fakeKingbaseState.lastQuery = query
	fakeKingbaseState.queries = append(fakeKingbaseState.queries, query)
	if result, ok := fakeKingbaseState.queryResults[query]; ok {
		if result.err != nil {
			return nil, result.err
		}
		return &fakeKingbaseRows{columns: result.columns, rows: result.rows}, nil
	}
	if strings.Contains(query, "JOIN pg_class t") && strings.Contains(query, "FROM pg_index ix") && strings.Contains(query, "t.relname = 'users'") {
		return &fakeKingbaseRows{
			columns: []string{"index_name", "column_name", "is_unique", "seq_in_index", "index_type"},
			rows: [][]driver.Value{
				{"users_email_key", "tenant_id", "t", "1", "btree"},
				{"users_email_key", "email", "t", "2", "btree"},
			},
		}, nil
	}
	if fakeKingbaseState.queryErr != nil {
		return nil, fakeKingbaseState.queryErr
	}
	return &fakeKingbaseRows{}, nil
}

type fakeKingbaseRows struct {
	columns []string
	rows    [][]driver.Value
	index   int
}

func (r *fakeKingbaseRows) Columns() []string {
	if len(r.columns) > 0 {
		return r.columns
	}
	return []string{"datname"}
}

func (r *fakeKingbaseRows) Close() error {
	return nil
}

func (r *fakeKingbaseRows) Next(dest []driver.Value) error {
	if r.index < len(r.rows) {
		row := r.rows[r.index]
		for idx := range dest {
			if idx < len(row) {
				dest[idx] = row[idx]
			}
		}
		r.index++
		return nil
	}
	if len(dest) > 0 {
		dest[0] = strings.TrimSpace("demo")
	}
	return io.EOF
}
