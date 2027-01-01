package synccdc

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"github.com/jackc/pglogrepl"
	"github.com/jackc/pgx/v5/pgproto3"
)

type fakePostgresConnector struct {
	admin       *fakePostgresAdminConn
	repl        *fakePostgresReplConn
	adminEr     error
	replErr     error
	lastAdminDB string
	lastReplDB  string
}

func (f *fakePostgresConnector) ConnectAdmin(ctx context.Context, cfg connection.ConnectionConfig) (postgresAdminConn, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	f.lastAdminDB = cfg.Database
	if f.adminEr != nil {
		return nil, f.adminEr
	}
	return f.admin, nil
}

func (f *fakePostgresConnector) ConnectReplication(ctx context.Context, cfg connection.ConnectionConfig) (postgresReplConn, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	f.lastReplDB = cfg.Database
	if f.replErr != nil {
		return nil, f.replErr
	}
	return f.repl, nil
}

type fakePostgresAdminConn struct {
	status          postgresServerStatus
	inspectErr      error
	verifyTablesErr error
	ensurePubErr    error
	slotState       postgresSlotState
	inspectSlotErr  error
	ensuredPubName  string
	userManagedPub  bool
	droppedSlots    []string
	droppedPubs     []string
	closed          bool
}

func (c *fakePostgresAdminConn) Inspect(context.Context) (postgresServerStatus, error) {
	if c.inspectErr != nil {
		return postgresServerStatus{}, c.inspectErr
	}
	return c.status, nil
}

func (c *fakePostgresAdminConn) VerifyTablesExist(context.Context, []postgresTableRef) error {
	return c.verifyTablesErr
}

func (c *fakePostgresAdminConn) EnsurePublication(_ context.Context, pubName string, userManaged bool, _ []postgresTableRef) error {
	c.ensuredPubName = pubName
	c.userManagedPub = userManaged
	return c.ensurePubErr
}

func (c *fakePostgresAdminConn) InspectSlot(context.Context, string) (postgresSlotState, error) {
	if c.inspectSlotErr != nil {
		return postgresSlotState{}, c.inspectSlotErr
	}
	return c.slotState, nil
}

func (c *fakePostgresAdminConn) DropSlotIfExists(_ context.Context, slotName string) error {
	c.droppedSlots = append(c.droppedSlots, slotName)
	return nil
}

func (c *fakePostgresAdminConn) DropPublicationIfExists(_ context.Context, pubName string) error {
	c.droppedPubs = append(c.droppedPubs, pubName)
	return nil
}

func (c *fakePostgresAdminConn) Close(context.Context) error {
	c.closed = true
	return nil
}

type fakePostgresReplConn struct {
	sysInfo          pglogrepl.IdentifySystemResult
	identifyErr      error
	createSlotResult pglogrepl.CreateReplicationSlotResult
	createSlotErr    error
	startErr         error
	messages         []pgproto3.BackendMessage
	msgIndex         int
	recvErr          error
	standbyErr       error
	standbyUpdates   []pglogrepl.StandbyStatusUpdate
	startedSlot      string
	startedLSN       pglogrepl.LSN
	startedPub       string
	closed           bool
}

func (c *fakePostgresReplConn) IdentifySystem(context.Context) (pglogrepl.IdentifySystemResult, error) {
	if c.identifyErr != nil {
		return pglogrepl.IdentifySystemResult{}, c.identifyErr
	}
	return c.sysInfo, nil
}

func (c *fakePostgresReplConn) CreateSlot(_ context.Context, _ string) (pglogrepl.CreateReplicationSlotResult, error) {
	if c.createSlotErr != nil {
		return pglogrepl.CreateReplicationSlotResult{}, c.createSlotErr
	}
	return c.createSlotResult, nil
}

func (c *fakePostgresReplConn) StartReplication(_ context.Context, slotName string, startLSN pglogrepl.LSN, pubName string) error {
	c.startedSlot = slotName
	c.startedLSN = startLSN
	c.startedPub = pubName
	return c.startErr
}

func (c *fakePostgresReplConn) ReceiveMessage(ctx context.Context) (pgproto3.BackendMessage, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if c.msgIndex >= len(c.messages) {
		if c.recvErr != nil {
			return nil, c.recvErr
		}
		<-ctx.Done()
		return nil, ctx.Err()
	}
	msg := c.messages[c.msgIndex]
	c.msgIndex++
	return msg, nil
}

func (c *fakePostgresReplConn) SendStandbyStatusUpdate(_ context.Context, ssu pglogrepl.StandbyStatusUpdate) error {
	if c.standbyErr != nil {
		return c.standbyErr
	}
	c.standbyUpdates = append(c.standbyUpdates, ssu)
	return nil
}

func (c *fakePostgresReplConn) Close(context.Context) error {
	c.closed = true
	return nil
}

func healthyPGStatus() postgresServerStatus {
	return postgresServerStatus{
		VersionNum:          180001,
		WALLevel:            "logical",
		MaxReplicationSlots: 10,
		MaxWALSenders:       10,
		HasReplicationPriv:  true,
		CurrentDatabase:     "appdb",
	}
}

func testPGConfig() connection.ConnectionConfig {
	return connection.ConnectionConfig{
		ID:       "pg-src",
		Type:     "postgres",
		Host:     "127.0.0.1",
		Port:     5432,
		User:     "repl",
		Database: "appdb",
	}
}

func TestPostgresAdapterProbeScenarios(t *testing.T) {
	tests := []struct {
		name           string
		config         connection.ConnectionConfig
		admin          *fakePostgresAdminConn
		repl           *fakePostgresReplConn
		replErr        error
		wantSupported  bool
		wantReady      bool
		wantReasonPart string
	}{
		{
			name:           "rejects non-postgres source",
			config:         connection.ConnectionConfig{Type: "oracle", Host: "127.0.0.1"},
			wantSupported:  false,
			wantReady:      false,
			wantReasonPart: "not handled by the PostgreSQL logical CDC adapter",
		},
		{
			name:           "rejects http tunnel",
			config:         connection.ConnectionConfig{Type: "postgres", Host: "127.0.0.1", UseHTTPTunnel: true},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "HTTP tunnelling cannot carry a logical replication stream",
		},
		{
			name:   "wal_level replica rejected",
			config: testPGConfig(),
			admin: &fakePostgresAdminConn{
				status: func() postgresServerStatus { s := healthyPGStatus(); s.WALLevel = "replica"; return s }(),
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "wal_level = logical",
		},
		{
			name:   "zero replication slots rejected",
			config: testPGConfig(),
			admin: &fakePostgresAdminConn{
				status: func() postgresServerStatus { s := healthyPGStatus(); s.MaxReplicationSlots = 0; return s }(),
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "max_replication_slots >= 1",
		},
		{
			name:   "missing replication role rejected",
			config: testPGConfig(),
			admin: &fakePostgresAdminConn{
				status: func() postgresServerStatus { s := healthyPGStatus(); s.HasReplicationPriv = false; return s }(),
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "lacks the REPLICATION privilege",
		},
		{
			name:           "pg_hba replication rejection classified",
			config:         testPGConfig(),
			admin:          &fakePostgresAdminConn{status: healthyPGStatus()},
			replErr:        errors.New(`FATAL: no pg_hba.conf entry for replication connection from host "127.0.0.1"`),
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "pg_hba.conf",
		},
		{
			name:          "healthy postgres ready",
			config:        testPGConfig(),
			admin:         &fakePostgresAdminConn{status: healthyPGStatus()},
			repl:          &fakePostgresReplConn{sysInfo: pglogrepl.IdentifySystemResult{SystemID: "sys-1", XLogPos: 0x16B3748}},
			wantSupported: true,
			wantReady:     true,
		},
		{
			name:          "healthy kingbase pg-family ready",
			config:        connection.ConnectionConfig{ID: "kb-1", Type: "kingbase", Host: "127.0.0.1", Port: 54321, User: "system", Database: "test"},
			admin:         &fakePostgresAdminConn{status: healthyPGStatus()},
			repl:          &fakePostgresReplConn{sysInfo: pglogrepl.IdentifySystemResult{SystemID: "sys-kb", XLogPos: 0x100}},
			wantSupported: true,
			wantReady:     true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			adapter := newPostgresAdapterWithConnector(&fakePostgresConnector{
				admin:   tc.admin,
				repl:    tc.repl,
				replErr: tc.replErr,
			})
			cap, err := adapter.Probe(context.Background(), tc.config)
			if err != nil {
				t.Fatalf("Probe unexpected error: %v", err)
			}
			if cap.Supported != tc.wantSupported || cap.Ready != tc.wantReady {
				t.Fatalf("Probe capability = %+v, want supported=%v ready=%v", cap, tc.wantSupported, tc.wantReady)
			}
			if tc.wantReasonPart != "" && !strings.Contains(cap.Reason, tc.wantReasonPart) {
				t.Fatalf("Probe reason = %q, want substring %q", cap.Reason, tc.wantReasonPart)
			}
		})
	}
}

func TestPostgresPositionCodecAndBeginSnapshotOpenValidation(t *testing.T) {
	req := Request{
		Config:          testPGConfig(),
		Database:        "appdb",
		Schema:          "public",
		SlotName:        "my_cdc_slot",
		PublicationName: "my_pub",
		Objects:         []ObjectRef{{Schema: "public", Name: "orders"}},
	}
	admin := &fakePostgresAdminConn{
		status:    healthyPGStatus(),
		slotState: postgresSlotState{Exists: false},
	}
	repl := &fakePostgresReplConn{
		sysInfo:          pglogrepl.IdentifySystemResult{SystemID: "cluster-1", XLogPos: 0x2000},
		createSlotResult: pglogrepl.CreateReplicationSlotResult{ConsistentPoint: "0/2000"},
	}
	adapter := newPostgresAdapterWithConnector(&fakePostgresConnector{admin: admin, repl: repl})

	barrier, err := adapter.BeginSnapshot(context.Background(), req)
	if err != nil {
		t.Fatalf("BeginSnapshot error: %v", err)
	}
	if !admin.userManagedPub || admin.ensuredPubName != "my_pub" {
		t.Fatalf("EnsurePublication got pub=%q userManaged=%v", admin.ensuredPubName, admin.userManagedPub)
	}
	payload, lsn, err := decodePostgresPosition(barrier.Position)
	if err != nil {
		t.Fatalf("decodePostgresPosition: %v", err)
	}
	if payload.SlotName != "my_cdc_slot" || payload.PublicationName != "my_pub" || lsn != 0x2000 {
		t.Fatalf("unexpected barrier payload: %+v lsn=%s", payload, lsn)
	}

	// Missing slot on Open returns ErrPostgresResnapshotRequired.
	if _, err := adapter.Open(context.Background(), req, barrier.Position); !errors.Is(err, ErrPostgresResnapshotRequired) {
		t.Fatalf("Open with missing slot error = %v, want ErrPostgresResnapshotRequired", err)
	}

	// Existing slot opens replication stream cleanly.
	admin.slotState = postgresSlotState{Exists: true, Plugin: "pgoutput", Database: "appdb", ConfirmedFlushLSN: 0x2000}
	stream, err := adapter.Open(context.Background(), req, barrier.Position)
	if err != nil {
		t.Fatalf("Open error: %v", err)
	}
	defer func() { _ = stream.Close() }()
	if repl.startedSlot != "my_cdc_slot" || repl.startedPub != "my_pub" || repl.startedLSN != 0x2000 {
		t.Fatalf("StartReplication args = slot=%q pub=%q lsn=%s", repl.startedSlot, repl.startedPub, repl.startedLSN)
	}

	// SystemID mismatch rejects resume.
	repl.sysInfo.SystemID = "other-cluster"
	if _, err := adapter.Open(context.Background(), req, barrier.Position); err == nil || !strings.Contains(err.Error(), "system_id changed") {
		t.Fatalf("Open with different system_id error = %v", err)
	}

	// Bad LSN rejected by codec.
	badPos := Position{Adapter: postgresAdapterName, Opaque: json.RawMessage(`{"version":1,"scopeHash":"s","slotName":"slot_1","publicationName":"pub_1","lsn":"not-an-lsn"}`)}
	if _, _, err := decodePostgresPosition(badPos); err == nil {
		t.Fatal("decodePostgresPosition must reject invalid LSN")
	}
}

func TestPostgresLogicalStreamDecodesEventsSendsStandbyAckAndRejectsToast(t *testing.T) {
	rel := &pglogrepl.RelationMessage{
		RelationID:   10,
		Namespace:    "public",
		RelationName: "orders",
		Columns: []*pglogrepl.RelationMessageColumn{
			{Flags: 1, Name: "id", DataType: pgOIDInt8},
			{Flags: 0, Name: "paid", DataType: pgOIDBool},
			{Flags: 0, Name: "raw", DataType: pgOIDBytea},
			{Flags: 0, Name: "amount", DataType: 1700}, // numeric
		},
	}
	repl := &fakePostgresReplConn{}
	stream := newPostgresLogicalStream(
		repl,
		[]postgresTableRef{{Schema: "public", Table: "orders"}},
		"scope-pg",
		"sys-1",
		"gonavi_slot",
		"gonavi_pub",
		0x100,
	)
	defer func() { _ = stream.Close() }()

	// Simulate Relation + Begin + Insert + PK-changing Update + Delete + Commit.
	if _, ready, err := stream.handleLogicalMessage(rel, 0x110); err != nil || ready {
		t.Fatalf("Relation: ready=%v err=%v", ready, err)
	}
	if _, ready, err := stream.handleLogicalMessage(&pglogrepl.BeginMessage{Xid: 77, CommitTime: time.Unix(1700000000, 0).UTC()}, 0x120); err != nil || ready {
		t.Fatalf("Begin: ready=%v err=%v", ready, err)
	}
	_, _, err := stream.handleLogicalMessage(&pglogrepl.InsertMessage{
		RelationID: 10,
		Tuple: &pglogrepl.TupleData{Columns: []*pglogrepl.TupleDataColumn{
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte("1")},
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte("t")},
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte(`\xdeadbeef`)},
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte("42.50")},
		}},
	}, 0x130)
	if err != nil {
		t.Fatalf("Insert: %v", err)
	}
	_, _, err = stream.handleLogicalMessage(&pglogrepl.UpdateMessage{
		RelationID: 10,
		OldTuple: &pglogrepl.TupleData{Columns: []*pglogrepl.TupleDataColumn{
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte("1")},
			{DataType: pglogrepl.TupleDataTypeNull},
			{DataType: pglogrepl.TupleDataTypeNull},
			{DataType: pglogrepl.TupleDataTypeNull},
		}},
		NewTuple: &pglogrepl.TupleData{Columns: []*pglogrepl.TupleDataColumn{
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte("2")},
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte("f")},
			{DataType: pglogrepl.TupleDataTypeNull},
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte("99.95")},
		}},
	}, 0x140)
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	tx, ready, err := stream.handleLogicalMessage(&pglogrepl.CommitMessage{TransactionEndLSN: 0x200}, 0x200)
	if err != nil || !ready {
		t.Fatalf("Commit: ready=%v err=%v", ready, err)
	}
	// insert(1) + delete(1) + insert(2) [PK change] = 3 events
	if len(tx.Events) != 3 {
		t.Fatalf("tx events = %d, want 3", len(tx.Events))
	}
	if tx.Events[0].After["id"] != int64(1) || tx.Events[0].After["paid"] != true || tx.Events[0].After["amount"] != "42.50" {
		t.Fatalf("decoded insert row = %#v", tx.Events[0].After)
	}
	if rawBytes, ok := tx.Events[0].After["raw"].([]byte); !ok || len(rawBytes) != 4 || rawBytes[0] != 0xde {
		t.Fatalf("decoded bytea = %#v", tx.Events[0].After["raw"])
	}
	if tx.Events[1].Operation != "delete" || tx.Events[1].Key["id"] != int64(1) || tx.Events[2].Operation != "insert" || tx.Events[2].Key["id"] != int64(2) {
		t.Fatalf("PK update split = %+v", tx.Events[1:])
	}

	// Acknowledge must send server-side StandbyStatusUpdate at commit end LSN.
	if err := stream.Acknowledge(context.Background(), tx.Position); err != nil {
		t.Fatalf("Acknowledge: %v", err)
	}
	if len(repl.standbyUpdates) != 1 || repl.standbyUpdates[0].WALFlushPosition != 0x200 {
		t.Fatalf("standbyUpdates = %+v, want WALFlushPosition=0x200", repl.standbyUpdates)
	}

	// Unchanged TOAST column must fail safely with REPLICA IDENTITY FULL guidance.
	_, _, toastErr := stream.handleLogicalMessage(&pglogrepl.UpdateMessage{
		RelationID: 10,
		NewTuple: &pglogrepl.TupleData{Columns: []*pglogrepl.TupleDataColumn{
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte("2")},
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte("t")},
			{DataType: pglogrepl.TupleDataTypeToast},
			{DataType: pglogrepl.TupleDataTypeText, Data: []byte("99.95")},
		}},
	}, 0x210)
	if toastErr == nil || !strings.Contains(toastErr.Error(), "REPLICA IDENTITY FULL") {
		t.Fatalf("TOAST error = %v, want REPLICA IDENTITY FULL guidance", toastErr)
	}
}

func TestSplitPostgresQualifiedObject(t *testing.T) {
	cases := []struct {
		name       string
		schema     string
		table      string
		fallback   string
		wantSchema string
		wantTable  string
	}{
		{name: "explicit schema preserved", schema: "custom", table: "a.b", fallback: "public", wantSchema: "custom", wantTable: "a.b"},
		{name: "unquoted schema.table", schema: "", table: "sales.orders", fallback: "public", wantSchema: "sales", wantTable: "orders"},
		{name: "quoted schema and table with dots", schema: "", table: `"my.schema"."my.table"`, fallback: "public", wantSchema: "my.schema", wantTable: "my.table"},
		{name: "escaped quote inside identifier", schema: "", table: `"s""1"."t""2"`, fallback: "public", wantSchema: `s"1`, wantTable: `t"2`},
		{name: "bare table uses fallback", schema: "", table: "orders", fallback: "public", wantSchema: "public", wantTable: "orders"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gotSchema, gotTable := splitPostgresQualifiedObject(tc.schema, tc.table, tc.fallback)
			if gotSchema != tc.wantSchema || gotTable != tc.wantTable {
				t.Fatalf("splitPostgresQualifiedObject(%q, %q, %q) = (%q, %q), want (%q, %q)", tc.schema, tc.table, tc.fallback, gotSchema, gotTable, tc.wantSchema, tc.wantTable)
			}
		})
	}
}

func TestPostgresAdapterOverridesRequestDatabaseAndAckRollbackOnError(t *testing.T) {
	baseCfg := testPGConfig()
	baseCfg.Database = "default_db"
	req := Request{
		Config:   baseCfg,
		Database: "selected_db",
		Schema:   "public",
		Objects:  []ObjectRef{{Name: "public.orders"}},
	}
	status := healthyPGStatus()
	status.CurrentDatabase = "selected_db"
	admin := &fakePostgresAdminConn{
		status:    status,
		slotState: postgresSlotState{Exists: false},
	}
	repl := &fakePostgresReplConn{
		sysInfo:          pglogrepl.IdentifySystemResult{SystemID: "cluster-db", XLogPos: 0x3000},
		createSlotResult: pglogrepl.CreateReplicationSlotResult{ConsistentPoint: "0/3000"},
	}
	connector := &fakePostgresConnector{admin: admin, repl: repl}
	adapter := newPostgresAdapterWithConnector(connector)

	barrier, err := adapter.BeginSnapshot(context.Background(), req)
	if err != nil {
		t.Fatalf("BeginSnapshot: %v", err)
	}
	if connector.lastAdminDB != "selected_db" || connector.lastReplDB != "selected_db" {
		t.Fatalf("connected DBs = admin:%q repl:%q, want selected_db", connector.lastAdminDB, connector.lastReplDB)
	}

	admin.slotState = postgresSlotState{Exists: true, Plugin: "pgoutput", Database: "selected_db", ConfirmedFlushLSN: 0x3000}
	stream, err := adapter.Open(context.Background(), req, barrier.Position)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() { _ = stream.Close() }()
	pgStream := stream.(*postgresLogicalStream)

	rel := &pglogrepl.RelationMessage{
		RelationID:   20,
		Namespace:    "public",
		RelationName: "orders",
		Columns:      []*pglogrepl.RelationMessageColumn{{Flags: 1, Name: "id", DataType: pgOIDInt8}},
	}
	_, _, _ = pgStream.handleLogicalMessage(rel, 0x3010)
	_, _, _ = pgStream.handleLogicalMessage(&pglogrepl.BeginMessage{Xid: 88, CommitTime: time.Now().UTC()}, 0x3020)
	_, _, _ = pgStream.handleLogicalMessage(&pglogrepl.InsertMessage{
		RelationID: 20,
		Tuple:      &pglogrepl.TupleData{Columns: []*pglogrepl.TupleDataColumn{{DataType: pglogrepl.TupleDataTypeText, Data: []byte("7")}}},
	}, 0x3030)
	tx, ready, err := pgStream.handleLogicalMessage(&pglogrepl.CommitMessage{TransactionEndLSN: 0x3040}, 0x3040)
	if err != nil || !ready {
		t.Fatalf("Commit: ready=%v err=%v", ready, err)
	}

	// Failed SendStandbyStatusUpdate must NOT advance local ack state.
	repl.standbyErr = errors.New("temporary write error")
	if err := stream.Acknowledge(context.Background(), tx.Position); err == nil {
		t.Fatal("Acknowledge must return SendStandbyStatusUpdate error")
	}
	if pgStream.lastAcknowledgedLSN != 0x3000 || pgStream.lastAcknowledgedIdentity != "" {
		t.Fatalf("ack state mutated on failed standby update: lsn=%s id=%q", pgStream.lastAcknowledgedLSN, pgStream.lastAcknowledgedIdentity)
	}

	// Retrying Acknowledge after transient error recovers and sends standby status.
	repl.standbyErr = nil
	if err := stream.Acknowledge(context.Background(), tx.Position); err != nil {
		t.Fatalf("retry Acknowledge: %v", err)
	}
	if len(repl.standbyUpdates) != 1 || repl.standbyUpdates[0].WALFlushPosition != 0x3040 {
		t.Fatalf("standbyUpdates = %+v, want WALFlushPosition=0x3040", repl.standbyUpdates)
	}
}

func TestPostgresAdapterCleanupRespectsUserManagedResources(t *testing.T) {
	admin := &fakePostgresAdminConn{status: healthyPGStatus()}
	adapter := newPostgresAdapterWithConnector(&fakePostgresConnector{admin: admin})

	// Auto-managed slot & publication are both dropped on task delete.
	autoReq := Request{
		Config:   testPGConfig(),
		Database: "appdb",
		Schema:   "public",
		Objects:  []ObjectRef{{Schema: "public", Name: "orders"}},
	}
	if err := adapter.Cleanup(context.Background(), autoReq, true); err != nil {
		t.Fatalf("Cleanup(auto, dropPub=true): %v", err)
	}
	if len(admin.droppedSlots) != 1 || !strings.HasPrefix(admin.droppedSlots[0], "gonavi_cdc_") {
		t.Fatalf("droppedSlots = %v, want single gonavi_cdc_* slot", admin.droppedSlots)
	}
	if len(admin.droppedPubs) != 1 || !strings.HasPrefix(admin.droppedPubs[0], "gonavi_pub_") {
		t.Fatalf("droppedPubs = %v, want single gonavi_pub_* publication", admin.droppedPubs)
	}

	// User-supplied custom slot and publication are NEVER dropped.
	admin.droppedSlots = nil
	admin.droppedPubs = nil
	customReq := autoReq
	customReq.SlotName = "dba_slot"
	customReq.PublicationName = "dba_pub"
	if err := adapter.Cleanup(context.Background(), customReq, true); err != nil {
		t.Fatalf("Cleanup(custom): %v", err)
	}
	if len(admin.droppedSlots) != 0 || len(admin.droppedPubs) != 0 {
		t.Fatalf("custom resources must never be dropped: slots=%v pubs=%v", admin.droppedSlots, admin.droppedPubs)
	}
}
