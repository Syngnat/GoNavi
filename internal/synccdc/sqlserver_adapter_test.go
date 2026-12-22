package synccdc

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
)

type fakeSQLServerConnector struct {
	conn *fakeSQLServerConnection
	err  error
}

func (f *fakeSQLServerConnector) Connect(ctx context.Context, _ connection.ConnectionConfig) (sqlServerConnection, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if f.err != nil {
		return nil, f.err
	}
	return f.conn, nil
}

type fakeSQLServerConnection struct {
	status       sqlServerServerStatus
	inspectErr   error
	maxLSNs      [][]byte
	maxLSNIdx    int
	maxLSNErr    error
	captures     map[string]*sqlServerCaptureMeta
	minLSNs      map[string][]byte
	fetchBatches map[string][]sqlServerRawChangeRow
	fetchErr     error
	closed       bool
}

func (c *fakeSQLServerConnection) Inspect(context.Context) (sqlServerServerStatus, error) {
	if c.inspectErr != nil {
		return sqlServerServerStatus{}, c.inspectErr
	}
	return c.status, nil
}

func (c *fakeSQLServerConnection) MaxLSN(context.Context) ([]byte, error) {
	if c.maxLSNErr != nil {
		return nil, c.maxLSNErr
	}
	if len(c.maxLSNs) == 0 {
		return make([]byte, sqlServerLSNByteLen), nil
	}
	idx := c.maxLSNIdx
	if idx >= len(c.maxLSNs) {
		idx = len(c.maxLSNs) - 1
	} else {
		c.maxLSNIdx++
	}
	return append([]byte(nil), c.maxLSNs[idx]...), nil
}

func (c *fakeSQLServerConnection) ResolveCaptureTable(_ context.Context, schema, table string) (*sqlServerCaptureMeta, error) {
	if meta, ok := c.captures[sqlServerTableKey(schema, table)]; ok {
		return meta, nil
	}
	return nil, errors.New("capture table not enabled")
}

func (c *fakeSQLServerConnection) MinLSN(_ context.Context, captureInstance string) ([]byte, error) {
	if lsn, ok := c.minLSNs[captureInstance]; ok {
		return append([]byte(nil), lsn...), nil
	}
	return make([]byte, sqlServerLSNByteLen), nil
}

func (c *fakeSQLServerConnection) FetchChanges(_ context.Context, capture *sqlServerCaptureMeta, _ ObjectRef, _, _ []byte) ([]sqlServerRawChangeRow, error) {
	if c.fetchErr != nil {
		return nil, c.fetchErr
	}
	rows := c.fetchBatches[capture.CaptureInstance]
	delete(c.fetchBatches, capture.CaptureInstance)
	return rows, nil
}

func (c *fakeSQLServerConnection) Close() error {
	c.closed = true
	return nil
}

func mustHexLSN(t *testing.T, raw string) []byte {
	t.Helper()
	b, err := hex.DecodeString(raw)
	if err != nil || len(b) != sqlServerLSNByteLen {
		t.Fatalf("bad test LSN %q: %v", raw, err)
	}
	return b
}

func TestSQLServerAdapterProbeScenarios(t *testing.T) {
	baseCfg := connection.ConnectionConfig{ID: "ms-1", Type: "sqlserver", Host: "127.0.0.1", Port: 1433, User: "sa", Database: "sales"}
	tests := []struct {
		name           string
		config         connection.ConnectionConfig
		conn           *fakeSQLServerConnection
		wantSupported  bool
		wantReady      bool
		wantReasonPart string
	}{
		{
			name:           "rejects non-sqlserver source",
			config:         connection.ConnectionConfig{Type: "oracle", Host: "127.0.0.1", Database: "ORCL"},
			wantSupported:  false,
			wantReady:      false,
			wantReasonPart: "not handled by the SQL Server CDC adapter",
		},
		{
			name:           "requires selected database",
			config:         connection.ConnectionConfig{Type: "sqlserver", Host: "127.0.0.1"},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "requires a source database",
		},
		{
			name:           "rejects http tunnel",
			config:         connection.ConnectionConfig{Type: "sqlserver", Host: "127.0.0.1", Database: "sales", UseHTTPTunnel: true},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "HTTP tunnelling is unsupported",
		},
		{
			name:   "database cdc disabled",
			config: baseCfg,
			conn: &fakeSQLServerConnection{
				status: sqlServerServerStatus{Database: "sales", CDCEnabled: false},
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "sp_cdc_enable_db",
		},
		{
			name:   "no change tables enabled",
			config: baseCfg,
			conn: &fakeSQLServerConnection{
				status: sqlServerServerStatus{Database: "sales", CDCEnabled: true, ChangeTableAccess: true, ChangeTableCount: 0},
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "sp_cdc_enable_table",
		},
		{
			name:   "healthy sqlserver ready",
			config: baseCfg,
			conn: &fakeSQLServerConnection{
				status:  sqlServerServerStatus{Database: "sales", CDCEnabled: true, ChangeTableAccess: true, ChangeTableCount: 2},
				maxLSNs: [][]byte{mustHexLSN(t, "00000027000001E80003")},
			},
			wantSupported: true,
			wantReady:     true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			adapter := newSQLServerAdapterWithConnector(&fakeSQLServerConnector{conn: tc.conn})
			cap, err := adapter.Probe(context.Background(), tc.config)
			if err != nil {
				t.Fatalf("Probe unexpected error: %v", err)
			}
			if cap.Supported != tc.wantSupported || cap.Ready != tc.wantReady {
				t.Fatalf("Probe = %+v, want supported=%v ready=%v", cap, tc.wantSupported, tc.wantReady)
			}
			if tc.wantReasonPart != "" && !strings.Contains(cap.Reason, tc.wantReasonPart) {
				t.Fatalf("Probe reason = %q, want substring %q", cap.Reason, tc.wantReasonPart)
			}
		})
	}
}

func TestSQLServerCDCStreamTransactionsPKChangePurgedLSNAndAck(t *testing.T) {
	lsn0 := mustHexLSN(t, "00000027000001000001")
	lsn1 := mustHexLSN(t, "00000027000002000001")
	lsn2 := mustHexLSN(t, "00000027000003000001")
	seq1 := mustHexLSN(t, "00000027000002000002")
	seq2 := mustHexLSN(t, "00000027000002000003")

	capture := &sqlServerCaptureMeta{
		Schema:          "dbo",
		Table:           "orders",
		CaptureInstance: "dbo_orders",
		MinLSN:          lsn0,
		PrimaryKeys:     []string{"id"},
	}
	obj := ObjectRef{Database: "sales", Schema: "dbo", Name: "orders"}
	key := sqlServerTableKey("dbo", "orders")
	conn := &fakeSQLServerConnection{
		status:   sqlServerServerStatus{Database: "sales", CDCEnabled: true, ChangeTableAccess: true, ChangeTableCount: 1},
		captures: map[string]*sqlServerCaptureMeta{key: capture},
		minLSNs:  map[string][]byte{"dbo_orders": lsn0},
		maxLSNs:  [][]byte{lsn0, lsn2},
		fetchBatches: map[string][]sqlServerRawChangeRow{
			"dbo_orders": {
				{TableKey: key, Object: obj, StartLSN: lsn1, SeqVal: seq1, Operation: sqlServerOpInsert, CommitTime: time.Unix(1700000000, 0).UTC(), Values: map[string]any{"id": int64(1), "total": "10.00"}},
				{TableKey: key, Object: obj, StartLSN: lsn1, SeqVal: seq2, Operation: sqlServerOpUpdateBefore, CommitTime: time.Unix(1700000000, 0).UTC(), Values: map[string]any{"id": int64(1), "total": "10.00"}},
				{TableKey: key, Object: obj, StartLSN: lsn1, SeqVal: seq2, Operation: sqlServerOpUpdateAfter, CommitTime: time.Unix(1700000000, 0).UTC(), Values: map[string]any{"id": int64(2), "total": "25.00"}},
				{TableKey: key, Object: obj, StartLSN: lsn2, SeqVal: seq1, Operation: sqlServerOpDelete, CommitTime: time.Unix(1700000010, 0).UTC(), Values: map[string]any{"id": int64(2), "total": "25.00"}},
			},
		},
	}

	req := Request{
		Config:   connection.ConnectionConfig{ID: "ms-1", Type: "sqlserver", Host: "127.0.0.1", Port: 1433, Database: "sales"},
		Database: "sales",
		Schema:   "dbo",
		Objects:  []ObjectRef{{Schema: "dbo", Name: "orders"}},
	}
	adapter := newSQLServerAdapterWithConnector(&fakeSQLServerConnector{conn: conn})

	barrier, err := adapter.BeginSnapshot(context.Background(), req)
	if err != nil {
		t.Fatalf("BeginSnapshot: %v", err)
	}
	stream, err := adapter.Open(context.Background(), req, barrier.Position)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() { _ = stream.Close() }()

	// Tx1 (lsn1): insert(1) + delete(1) + insert(2) [PK change] = 3 events.
	tx1, err := stream.Next(context.Background())
	if err != nil {
		t.Fatalf("Next tx1: %v", err)
	}
	if len(tx1.Events) != 3 || tx1.Events[0].Operation != "insert" || tx1.Events[1].Operation != "delete" || tx1.Events[2].Operation != "insert" {
		t.Fatalf("tx1 events = %+v", tx1.Events)
	}
	if err := stream.Acknowledge(context.Background(), tx1.Position); err != nil {
		t.Fatalf("Acknowledge tx1: %v", err)
	}

	// Tx2 (lsn2): delete(2).
	tx2, err := stream.Next(context.Background())
	if err != nil {
		t.Fatalf("Next tx2: %v", err)
	}
	if len(tx2.Events) != 1 || tx2.Events[0].Operation != "delete" || tx2.Events[0].Key["id"] != int64(2) {
		t.Fatalf("tx2 events = %+v", tx2.Events)
	}
	if err := stream.Acknowledge(context.Background(), tx2.Position); err != nil {
		t.Fatalf("Acknowledge tx2: %v", err)
	}
	if err := stream.Acknowledge(context.Background(), tx1.Position); err == nil {
		t.Fatal("Acknowledge must reject stale LSN")
	}

	// Purged LSN on Open returns ErrSQLServerResnapshotRequired.
	capture.MinLSN = lsn2
	if _, err := adapter.Open(context.Background(), req, barrier.Position); !errors.Is(err, ErrSQLServerResnapshotRequired) {
		t.Fatalf("Open with purged LSN error = %v, want ErrSQLServerResnapshotRequired", err)
	}

	// Invalid hex LSN rejected by codec.
	badPos := Position{Adapter: sqlServerAdapterName, Opaque: json.RawMessage(`{"version":1,"scopeHash":"s","database":"sales","startLsn":"ZZZZ"}`)}
	if _, _, err := decodeSQLServerPosition(badPos); err == nil {
		t.Fatal("decodeSQLServerPosition must reject invalid LSN")
	}
}

func TestSplitSQLServerQualifiedObject(t *testing.T) {
	cases := []struct {
		name       string
		schema     string
		table      string
		fallback   string
		wantSchema string
		wantTable  string
	}{
		{name: "explicit schema preserved", schema: "app", table: "a.b", fallback: "dbo", wantSchema: "app", wantTable: "a.b"},
		{name: "unquoted schema.table", schema: "", table: "sales.orders", fallback: "dbo", wantSchema: "sales", wantTable: "orders"},
		{name: "bracketed schema and table with dots", schema: "", table: "[my.schema].[my.table]", fallback: "dbo", wantSchema: "my.schema", wantTable: "my.table"},
		{name: "escaped closing bracket", schema: "", table: "[s]]1].[t]]2]", fallback: "dbo", wantSchema: "s]1", wantTable: "t]2"},
		{name: "bare table uses fallback", schema: "", table: "orders", fallback: "dbo", wantSchema: "dbo", wantTable: "orders"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gotSchema, gotTable := splitSQLServerQualifiedObject(tc.schema, tc.table, tc.fallback)
			if gotSchema != tc.wantSchema || gotTable != tc.wantTable {
				t.Fatalf("splitSQLServerQualifiedObject(%q, %q, %q) = (%q, %q), want (%q, %q)", tc.schema, tc.table, tc.fallback, gotSchema, gotTable, tc.wantSchema, tc.wantTable)
			}
		})
	}
}

func TestNormalizeSQLServerCDCValueTypesAndZeroMinLSNSkip(t *testing.T) {
	if got := normalizeSQLServerCDCValue([]byte("123.45"), "DECIMAL"); got != "123.45" {
		t.Fatalf("DECIMAL normalized = %#v, want string 123.45", got)
	}
	if got := normalizeSQLServerCDCValue([]byte("99.90"), "MONEY"); got != "99.90" {
		t.Fatalf("MONEY normalized = %#v, want string 99.90", got)
	}
	rawBin := []byte{0xde, 0xad}
	gotBin, ok := normalizeSQLServerCDCValue(rawBin, "VARBINARY").([]byte)
	if !ok || len(gotBin) != 2 || gotBin[0] != 0xde {
		t.Fatalf("VARBINARY normalized = %#v", gotBin)
	}
	rawBin[0] = 0x00
	if gotBin[0] != 0xde {
		t.Fatal("VARBINARY normalization must copy slice")
	}
	guidBytes := []byte{0x33, 0x22, 0x11, 0x00, 0x55, 0x44, 0x77, 0x66, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff}
	gotGUID, ok := normalizeSQLServerCDCValue(guidBytes, "UNIQUEIDENTIFIER").(string)
	if !ok || !strings.EqualFold(gotGUID, "00112233-4455-6677-8899-AABBCCDDEEFF") {
		t.Fatalf("UNIQUEIDENTIFIER normalized = %#v", gotGUID)
	}
	dt := time.Date(2026, 12, 23, 0, 0, 0, 0, time.UTC)
	if got := normalizeSQLServerCDCValue(dt, "DATE"); got != "2026-12-23" {
		t.Fatalf("DATE normalized = %#v, want 2026-12-23", got)
	}

	// pollBatch must skip a capture table whose min_lsn is still all-zero even when lastLSN is non-zero.
	lsn1 := []byte{0, 0, 0, 0, 0, 0, 0, 0, 0, 1}
	lsn2 := []byte{0, 0, 0, 0, 0, 0, 0, 0, 0, 2}
	zeroLSN := make([]byte, sqlServerLSNByteLen)
	capture := &sqlServerCaptureMeta{
		Schema:          "dbo",
		Table:           "empty_yet",
		CaptureInstance: "dbo_empty_yet",
		MinLSN:          zeroLSN,
		PrimaryKeys:     []string{"id"},
	}
	fakeConn := &fakeSQLServerConnection{
		maxLSNs:  [][]byte{lsn2},
		captures: map[string]*sqlServerCaptureMeta{sqlServerTableKey("dbo", "empty_yet"): capture},
		minLSNs:  map[string][]byte{"dbo_empty_yet": zeroLSN},
		fetchErr: errors.New("FetchChanges must not be called when min_lsn is zero"),
	}
	stream := newSQLServerCDCStream(fakeConn, "sales", "scope-1", []*sqlServerCaptureMeta{capture}, lsn1, 5*time.Millisecond)
	defer func() { _ = stream.Close() }()
	loaded, err := stream.pollBatch(context.Background())
	if err != nil {
		t.Fatalf("pollBatch with zero min_lsn returned error: %v", err)
	}
	if loaded {
		t.Fatal("pollBatch with zero min_lsn should not load any transactions")
	}
}
