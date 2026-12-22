package synccdc

import (
	"context"
	"errors"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
	"github.com/go-mysql-org/go-mysql/replication"
)

type fakeMySQLConnector struct {
	conn *fakeMySQLConnection
	err  error
}

func (f *fakeMySQLConnector) Connect(ctx context.Context, _ connection.ConnectionConfig) (mysqlConnection, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if f.err != nil {
		return nil, f.err
	}
	return f.conn, nil
}

type fakeMySQLConnection struct {
	status         mysqlServerStatus
	inspectErr     error
	masterPos      mysqlMasterPosition
	masterErr      error
	schemas        map[string]*mysqlTableSchema
	loadSchemaHook func(database, table string) (*mysqlTableSchema, error)
	source         mysqlBinlogSource
	openErr        error
	openedFlavor   string
	openedServerID uint32
	openedFile     string
	openedPos      uint32
	closed         bool
}

func (c *fakeMySQLConnection) Inspect(context.Context) (mysqlServerStatus, error) {
	if c.inspectErr != nil {
		return mysqlServerStatus{}, c.inspectErr
	}
	return c.status, nil
}

func (c *fakeMySQLConnection) MasterStatus(context.Context) (mysqlMasterPosition, error) {
	if c.masterErr != nil {
		return mysqlMasterPosition{}, c.masterErr
	}
	return c.masterPos, nil
}

func (c *fakeMySQLConnection) LoadTableSchema(_ context.Context, database, table string) (*mysqlTableSchema, error) {
	if c.loadSchemaHook != nil {
		return c.loadSchemaHook(database, table)
	}
	if schema, ok := c.schemas[mysqlTableKey(database, table)]; ok {
		return schema, nil
	}
	return nil, errors.New("table not found")
}

func (c *fakeMySQLConnection) OpenBinlog(_ context.Context, flavor string, serverID uint32, file string, pos uint32) (mysqlBinlogSource, error) {
	c.openedFlavor = flavor
	c.openedServerID = serverID
	c.openedFile = file
	c.openedPos = pos
	if c.openErr != nil {
		return nil, c.openErr
	}
	return c.source, nil
}

func (c *fakeMySQLConnection) Close() error {
	c.closed = true
	return nil
}

type fakeMySQLBinlogSource struct {
	events []*replication.BinlogEvent
	index  int
	err    error
	closed bool
}

func (s *fakeMySQLBinlogSource) GetEvent(ctx context.Context) (*replication.BinlogEvent, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if s.index >= len(s.events) {
		if s.err != nil {
			return nil, s.err
		}
		<-ctx.Done()
		return nil, ctx.Err()
	}
	ev := s.events[s.index]
	s.index++
	return ev, nil
}

func (s *fakeMySQLBinlogSource) Close() error {
	s.closed = true
	return nil
}

func healthyMySQLStatus() mysqlServerStatus {
	return mysqlServerStatus{
		Version:                 "8.4.3",
		Flavor:                  mysqlFlavorMySQL,
		LogBin:                  true,
		BinlogFormat:            "ROW",
		BinlogRowImage:          "FULL",
		ServerID:                1,
		ServerUUID:              "11111111-2222-3333-4444-555555555555",
		HasReplicationSlavePriv: true,
	}
}

func testMySQLConfig() connection.ConnectionConfig {
	return connection.ConnectionConfig{
		ID:       "mysql-src",
		Type:     "mysql",
		Host:     "127.0.0.1",
		Port:     3306,
		User:     "repl",
		Database: "shop",
	}
}

func TestRegistryIncludesBuiltInMySQLBinlogAdapter(t *testing.T) {
	registry := NewRegistry()
	for _, sourceType := range []string{"mysql", "mariadb", "oceanbase", "goldendb"} {
		adapter, err := registry.ResolveSource(sourceType)
		if err != nil {
			t.Fatalf("resolve %s: %v", sourceType, err)
		}
		if adapter.Name() != mysqlAdapterName {
			t.Fatalf("resolve %s = %q, want %q", sourceType, adapter.Name(), mysqlAdapterName)
		}
	}
	supported := registry.SupportedSources()
	if len(supported) < 2 {
		t.Fatalf("SupportedSources() = %v, want mongodb and mysql", supported)
	}
}

func TestMySQLAdapterProbeScenarios(t *testing.T) {
	tests := []struct {
		name           string
		config         connection.ConnectionConfig
		conn           *fakeMySQLConnection
		connectErr     error
		wantSupported  bool
		wantReady      bool
		wantReasonPart string
	}{
		{
			name:           "rejects non-mysql source",
			config:         connection.ConnectionConfig{Type: "postgres", Host: "127.0.0.1"},
			wantSupported:  false,
			wantReady:      false,
			wantReasonPart: "not handled by the MySQL binlog CDC adapter",
		},
		{
			name:           "rejects http tunnel",
			config:         connection.ConnectionConfig{Type: "mysql", Host: "127.0.0.1", UseHTTPTunnel: true},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "HTTP tunnelling cannot carry a MySQL binary log stream",
		},
		{
			name:   "log_bin disabled",
			config: testMySQLConfig(),
			conn: &fakeMySQLConnection{
				status: func() mysqlServerStatus {
					s := healthyMySQLStatus()
					s.LogBin = false
					return s
				}(),
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "log_bin = OFF",
		},
		{
			name:   "binlog_format statement rejected",
			config: testMySQLConfig(),
			conn: &fakeMySQLConnection{
				status: func() mysqlServerStatus {
					s := healthyMySQLStatus()
					s.BinlogFormat = "STATEMENT"
					return s
				}(),
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "binlog_format = ROW",
		},
		{
			name:   "binlog_row_image minimal rejected",
			config: testMySQLConfig(),
			conn: &fakeMySQLConnection{
				status: func() mysqlServerStatus {
					s := healthyMySQLStatus()
					s.BinlogRowImage = "MINIMAL"
					return s
				}(),
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "binlog_row_image = FULL",
		},
		{
			name:   "partial json rejected",
			config: testMySQLConfig(),
			conn: &fakeMySQLConnection{
				status: func() mysqlServerStatus {
					s := healthyMySQLStatus()
					s.BinlogRowValueOptions = "PARTIAL_JSON"
					return s
				}(),
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "PARTIAL_JSON",
		},
		{
			name:   "server_id zero rejected",
			config: testMySQLConfig(),
			conn: &fakeMySQLConnection{
				status: func() mysqlServerStatus {
					s := healthyMySQLStatus()
					s.ServerID = 0
					return s
				}(),
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "non-zero server_id",
		},
		{
			name:   "missing replication slave privilege",
			config: testMySQLConfig(),
			conn: &fakeMySQLConnection{
				status: func() mysqlServerStatus {
					s := healthyMySQLStatus()
					s.HasReplicationSlavePriv = false
					return s
				}(),
				masterPos: mysqlMasterPosition{File: "mysql-bin.000001", Position: 157},
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "REPLICATION SLAVE",
		},
		{
			name:   "master status access denied",
			config: testMySQLConfig(),
			conn: &fakeMySQLConnection{
				status:    healthyMySQLStatus(),
				masterErr: errors.New("Error 1227 (42000): Access denied; you need REPLICATION CLIENT privilege"),
			},
			wantSupported:  true,
			wantReady:      false,
			wantReasonPart: "REPLICATION SLAVE and REPLICATION CLIENT",
		},
		{
			name:   "role granted privileges pass probe",
			config: testMySQLConfig(),
			conn: &fakeMySQLConnection{
				status: func() mysqlServerStatus {
					s := healthyMySQLStatus()
					s.HasReplicationSlavePriv = false
					s.HasUnknownRoleGrants = true
					return s
				}(),
				masterPos: mysqlMasterPosition{File: "mysql-bin.000001", Position: 157},
			},
			wantSupported: true,
			wantReady:     true,
		},
		{
			name:   "healthy mysql ready",
			config: testMySQLConfig(),
			conn: &fakeMySQLConnection{
				status:    healthyMySQLStatus(),
				masterPos: mysqlMasterPosition{File: "mysql-bin.000002", Position: 4096},
			},
			wantSupported: true,
			wantReady:     true,
		},
		{
			name:   "healthy mariadb without server_uuid ready",
			config: connection.ConnectionConfig{ID: "maria-src", Type: "mariadb", Host: "127.0.0.1", Port: 3306, User: "repl"},
			conn: &fakeMySQLConnection{
				status: mysqlServerStatus{
					Version:                 "11.4.2-MariaDB",
					Flavor:                  mysqlFlavorMariaDB,
					LogBin:                  true,
					BinlogFormat:            "ROW",
					BinlogRowImage:          "FULL",
					ServerID:                7,
					HasReplicationSlavePriv: true,
				},
				masterPos: mysqlMasterPosition{File: "mariadb-bin.000001", Position: 320},
			},
			wantSupported: true,
			wantReady:     true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			adapter := newMySQLAdapterWithConnector(&fakeMySQLConnector{conn: tc.conn, err: tc.connectErr})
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
			if tc.conn != nil && !tc.conn.closed {
				t.Fatal("Probe did not close its connection")
			}
		})
	}
}

func TestMySQLAdapterBeginSnapshotAndOpenValidation(t *testing.T) {
	req := Request{
		Config:   testMySQLConfig(),
		Database: "shop",
		Objects:  []ObjectRef{{Database: "shop", Name: "orders"}},
	}
	conn := &fakeMySQLConnection{
		status:    healthyMySQLStatus(),
		masterPos: mysqlMasterPosition{File: "mysql-bin.000005", Position: 1024, ExecutedGTIDSet: "11111111-2222-3333-4444-555555555555:1-9"},
		schemas: map[string]*mysqlTableSchema{
			mysqlTableKey("shop", "orders"): {
				Database:    "shop",
				Table:       "orders",
				PrimaryKeys: []string{"id"},
				Columns:     []mysqlColumnMeta{buildMySQLColumnMeta("id", "bigint", "bigint unsigned", "PRI", "", 1)},
			},
		},
		source: &fakeMySQLBinlogSource{},
	}
	adapter := newMySQLAdapterWithConnector(&fakeMySQLConnector{conn: conn})

	barrier, err := adapter.BeginSnapshot(context.Background(), req)
	if err != nil {
		t.Fatalf("BeginSnapshot error: %v", err)
	}
	payload, err := decodeMySQLPosition(barrier.Position)
	if err != nil {
		t.Fatalf("decodeMySQLPosition: %v", err)
	}
	if payload.File != "mysql-bin.000005" || payload.Position != 1024 || payload.ServerUUID != healthyMySQLStatus().ServerUUID {
		t.Fatalf("unexpected barrier payload: %+v", payload)
	}

	// Open with matching position succeeds and picks non-colliding server ID.
	conn.closed = false
	stream, err := adapter.Open(context.Background(), req, barrier.Position)
	if err != nil {
		t.Fatalf("Open error: %v", err)
	}
	defer func() { _ = stream.Close() }()
	if conn.openedFile != "mysql-bin.000005" || conn.openedPos != 1024 {
		t.Fatalf("opened position = %s:%d", conn.openedFile, conn.openedPos)
	}
	if conn.openedServerID == 0 || conn.openedServerID == conn.status.ServerID {
		t.Fatalf("opened serverID = %d collides with master %d", conn.openedServerID, conn.status.ServerID)
	}

	// Changing table scope rejects old checkpoint position.
	otherReq := Request{
		Config:   testMySQLConfig(),
		Database: "shop",
		Objects:  []ObjectRef{{Database: "shop", Name: "customers"}},
	}
	if _, err := adapter.Open(context.Background(), otherReq, barrier.Position); err == nil {
		t.Fatal("Open must reject position with mismatched scopeHash")
	}

	// Server UUID change rejects old checkpoint position.
	conn.status.ServerUUID = "99999999-8888-7777-6666-555555555555"
	if _, err := adapter.Open(context.Background(), req, barrier.Position); err == nil || !strings.Contains(err.Error(), "server_uuid changed") {
		t.Fatalf("Open with changed server_uuid error = %v, want server_uuid changed", err)
	}
}
