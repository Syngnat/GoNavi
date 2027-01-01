package synccdc

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"GoNavi-Wails/internal/connection"
)

const (
	mysqlSnapshotSemantics = "MySQL binary log coordinate barrier (file + position); starts streaming committed row changes after the captured binlog coordinate; disable initial snapshot unless a consistent snapshot reader is configured"
	mysqlDeliverySemantics = "ordered per MySQL binary log transaction (ROW format, FULL row image) with resumable at-least-once delivery; checkpoint advances only after transaction commit"
	mysqlAckSemantics      = "local delivered-position validation only; MySQL binlog replication relies on durable client checkpoints"
)

var mysqlRequiredSettings = []string{
	"MySQL 5.7+ / 8.0+ / 8.4+ / 9.x or MariaDB with binary logging enabled (log_bin = ON)",
	"binlog_format = ROW and binlog_row_image = FULL (avoid PARTIAL_JSON in binlog_row_value_options)",
	"non-zero server_id configured on the source server",
	"REPLICATION SLAVE and REPLICATION CLIENT (or BINLOG MONITOR) plus SELECT privileges on selected tables",
	"direct TCP, TLS, SSH tunnel, or proxy connectivity (HTTP tunnel is unsupported for binary log streaming)",
}

// MySQLAdapter implements Adapter for MySQL and MariaDB row-based binary logs.
type MySQLAdapter struct {
	connector mysqlConnector
}

type mysqlSnapshotToken struct {
	Version    int    `json:"version"`
	Strategy   string `json:"strategy"`
	ScopeHash  string `json:"scopeHash"`
	ServerUUID string `json:"serverUuid,omitempty"`
	Flavor     string `json:"flavor"`
	File       string `json:"file"`
	Position   uint32 `json:"position"`
	GTIDSet    string `json:"gtidSet,omitempty"`
	Semantics  string `json:"semantics"`
}

// NewMySQLAdapter creates the built-in MySQL/MariaDB binlog CDC adapter.
func NewMySQLAdapter() *MySQLAdapter {
	return &MySQLAdapter{connector: realMySQLConnector{}}
}

func newMySQLAdapterWithConnector(connector mysqlConnector) *MySQLAdapter {
	return &MySQLAdapter{connector: connector}
}

func (a *MySQLAdapter) Name() string {
	return mysqlAdapterName
}

func (a *MySQLAdapter) SourceTypes() []string {
	return []string{"mysql", "mariadb", "oceanbase", "goldendb"}
}

func (a *MySQLAdapter) Probe(ctx context.Context, config connection.ConnectionConfig) (Capability, error) {
	ctx = mysqlContext(ctx)
	capability := mysqlCapability(config.Type)
	if normalizeSourceType(config.Type) != "mysql" {
		capability.Supported = false
		capability.Reason = fmt.Sprintf("source type %q is not handled by the MySQL binlog CDC adapter", strings.TrimSpace(config.Type))
		return capability, nil
	}
	if err := validateMySQLNetworkRoute(config); err != nil {
		capability.Reason = err.Error()
		return capability, nil
	}
	if a == nil || a.connector == nil {
		return capability, errors.New("MySQL CDC connector is not configured")
	}
	conn, err := a.connector.Connect(ctx, config)
	if err != nil {
		if ctxErr := contextError(ctx, err); ctxErr != nil {
			return capability, ctxErr
		}
		capability.Reason = classifyMySQLProbeError(err)
		return capability, nil
	}
	defer func() { _ = conn.Close() }()

	status, err := conn.Inspect(ctx)
	if err != nil {
		if ctxErr := contextError(ctx, err); ctxErr != nil {
			return capability, ctxErr
		}
		capability.Reason = classifyMySQLProbeError(err)
		return capability, nil
	}
	if reason := validateMySQLServerStatus(status); reason != "" {
		capability.Reason = reason
		return capability, nil
	}
	if _, err := conn.MasterStatus(ctx); err != nil {
		if ctxErr := contextError(ctx, err); ctxErr != nil {
			return capability, ctxErr
		}
		capability.Reason = classifyMySQLProbeError(err)
		return capability, nil
	}
	if !status.HasReplicationSlavePriv && !status.HasUnknownRoleGrants {
		capability.Reason = "MySQL CDC user lacks the REPLICATION SLAVE privilege; grant REPLICATION SLAVE and REPLICATION CLIENT (or BINLOG MONITOR) on *.*"
		return capability, nil
	}
	capability.Ready = true
	capability.Reason = mysqlSnapshotSemantics
	return capability, nil
}

func (a *MySQLAdapter) BeginSnapshot(ctx context.Context, request Request) (Barrier, error) {
	ctx = mysqlContext(ctx)
	_, scopeHash, err := validateMySQLRequest(request)
	if err != nil {
		return Barrier{}, err
	}
	if a == nil || a.connector == nil {
		return Barrier{}, errors.New("MySQL CDC connector is not configured")
	}
	conn, err := a.connector.Connect(ctx, request.Config)
	if err != nil {
		return Barrier{}, err
	}
	defer func() { _ = conn.Close() }()

	status, err := conn.Inspect(ctx)
	if err != nil {
		return Barrier{}, err
	}
	if reason := validateMySQLServerStatus(status); reason != "" {
		return Barrier{}, errors.New(reason)
	}
	masterPos, err := conn.MasterStatus(ctx)
	if err != nil {
		return Barrier{}, fmt.Errorf("read MySQL binary log position: %w", err)
	}
	position, err := mysqlBinlogPosition(scopeHash, status.ServerUUID, status.Flavor, masterPos.File, masterPos.Position, masterPos.ExecutedGTIDSet)
	if err != nil {
		return Barrier{}, err
	}
	snapshotToken, err := json.Marshal(mysqlSnapshotToken{
		Version:    mysqlPositionVersion,
		Strategy:   "binlog_file_position",
		ScopeHash:  scopeHash,
		ServerUUID: status.ServerUUID,
		Flavor:     status.Flavor,
		File:       masterPos.File,
		Position:   masterPos.Position,
		GTIDSet:    masterPos.ExecutedGTIDSet,
		Semantics:  mysqlSnapshotSemantics,
	})
	if err != nil {
		return Barrier{}, fmt.Errorf("encode MySQL CDC snapshot token: %w", err)
	}
	return Barrier{Position: position, SnapshotToken: snapshotToken}, nil
}

func (a *MySQLAdapter) Open(ctx context.Context, request Request, position Position) (Stream, error) {
	ctx = mysqlContext(ctx)
	tables, scopeHash, err := validateMySQLRequest(request)
	if err != nil {
		return nil, err
	}
	payload, err := decodeMySQLPosition(position)
	if err != nil {
		return nil, err
	}
	if payload.ScopeHash != scopeHash {
		return nil, errors.New("MySQL CDC position belongs to a different source or table selection")
	}
	if a == nil || a.connector == nil {
		return nil, errors.New("MySQL CDC connector is not configured")
	}
	conn, err := a.connector.Connect(ctx, request.Config)
	if err != nil {
		return nil, err
	}
	status, err := conn.Inspect(ctx)
	if err != nil {
		_ = conn.Close()
		return nil, err
	}
	if reason := validateMySQLServerStatus(status); reason != "" {
		_ = conn.Close()
		return nil, errors.New(reason)
	}
	if payload.ServerUUID != "" && status.ServerUUID != "" && !strings.EqualFold(payload.ServerUUID, status.ServerUUID) {
		_ = conn.Close()
		return nil, fmt.Errorf("MySQL CDC source server_uuid changed (%s -> %s); reset the checkpoint before resuming", payload.ServerUUID, status.ServerUUID)
	}
	schemas := make(map[string]*mysqlTableSchema, len(tables))
	for _, ref := range tables {
		schema, schemaErr := conn.LoadTableSchema(ctx, ref.Database, ref.Table)
		if schemaErr != nil {
			_ = conn.Close()
			return nil, schemaErr
		}
		schemas[mysqlTableKey(ref.Database, ref.Table)] = schema
	}
	flavor := status.Flavor
	if flavor == "" {
		flavor = payload.Flavor
	}
	slaveServerID := allocateMySQLReplicaServerID(status.ServerID)
	source, err := conn.OpenBinlog(ctx, flavor, slaveServerID, payload.File, payload.Position)
	if err != nil {
		_ = conn.Close()
		return nil, err
	}
	return newMySQLBinlogStream(conn, source, tables, schemas, scopeHash, status.ServerUUID, flavor, payload.File), nil
}

func mysqlCapability(sourceType string) Capability {
	normalizedSource := normalizeSourceType(sourceType)
	if normalizedSource == "" {
		normalizedSource = "mysql"
	}
	return Capability{
		Adapter:                     mysqlAdapterName,
		SourceType:                  normalizedSource,
		Supported:                   true,
		Ready:                       false,
		RequiredSettings:            append([]string(nil), mysqlRequiredSettings...),
		SupportsInitialSnapshot:     false,
		SupportsSchemaEvents:        false,
		PreservesSourceTransactions: true,
		RequiresCausalSnapshotReads: false,
		SnapshotSemantics:           mysqlSnapshotSemantics,
		DeliverySemantics:           mysqlDeliverySemantics,
		AcknowledgementSemantics:    mysqlAckSemantics,
	}
}

func validateMySQLServerStatus(status mysqlServerStatus) string {
	if !status.LogBin {
		return "MySQL binary logging is disabled (log_bin = OFF); enable log_bin = ON in server configuration"
	}
	if !strings.EqualFold(status.BinlogFormat, "ROW") {
		return fmt.Sprintf("MySQL CDC requires binlog_format = ROW, server reported %q", status.BinlogFormat)
	}
	if status.BinlogRowImage != "" && !strings.EqualFold(status.BinlogRowImage, "FULL") {
		return fmt.Sprintf("MySQL CDC requires binlog_row_image = FULL so full rows are captured, server reported %q", status.BinlogRowImage)
	}
	if strings.Contains(strings.ToUpper(status.BinlogRowValueOptions), "PARTIAL_JSON") {
		return "MySQL CDC requires full JSON images; remove PARTIAL_JSON from binlog_row_value_options"
	}
	if status.ServerID == 0 {
		return "MySQL CDC requires a non-zero server_id on the source server"
	}
	return ""
}

func validateMySQLRequest(request Request) ([]mysqlTableRef, string, error) {
	if normalizeSourceType(request.Config.Type) != "mysql" {
		return nil, "", fmt.Errorf("MySQL CDC source type must be mysql-compatible, got %q", strings.TrimSpace(request.Config.Type))
	}
	if err := validateMySQLNetworkRoute(request.Config); err != nil {
		return nil, "", err
	}
	if len(request.Objects) == 0 {
		return nil, "", errors.New("MySQL CDC requires at least one selected table")
	}
	fallbackDatabase := firstNonEmpty(request.Database, request.Schema, request.Config.Database)
	seen := make(map[string]struct{}, len(request.Objects))
	tables := make([]mysqlTableRef, 0, len(request.Objects))
	for _, object := range request.Objects {
		database := firstNonEmpty(object.Database, object.Schema, fallbackDatabase)
		table := strings.TrimSpace(object.Name)
		if database == "" {
			return nil, "", fmt.Errorf("MySQL CDC table %q has no database selected", table)
		}
		if table == "" {
			return nil, "", errors.New("MySQL CDC table name is required")
		}
		if strings.ContainsRune(database, '\x00') || strings.ContainsRune(table, '\x00') {
			return nil, "", errors.New("MySQL CDC table identifiers must not contain NUL characters")
		}
		key := mysqlTableKey(database, table)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		tables = append(tables, mysqlTableRef{Database: database, Table: table})
	}
	sort.Slice(tables, func(i, j int) bool {
		return mysqlTableKey(tables[i].Database, tables[i].Table) < mysqlTableKey(tables[j].Database, tables[j].Table)
	})
	return tables, mysqlScopeHash(request.Config, tables), nil
}

func mysqlScopeHash(config connection.ConnectionConfig, tables []mysqlTableRef) string {
	endpoint, err := resolveMySQLEndpoint(config)
	safeAddr := ""
	if err == nil {
		safeAddr = strings.ToLower(fmt.Sprintf("%s:%d", endpoint.Host, endpoint.Port))
	}
	parts := []string{
		"v1",
		normalizeSourceType(config.Type),
		strings.TrimSpace(config.ID),
		safeAddr,
	}
	for _, table := range tables {
		parts = append(parts, mysqlTableKey(table.Database, table.Table))
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	return hex.EncodeToString(sum[:])
}

func classifyMySQLProbeError(err error) string {
	if err == nil {
		return ""
	}
	if isMySQLAccessDenied(err) {
		return "MySQL CDC probe was not authorized; grant REPLICATION SLAVE and REPLICATION CLIENT (or BINLOG MONITOR) privileges to the source user"
	}
	lower := strings.ToLower(err.Error())
	switch {
	case strings.Contains(lower, "log_bin"):
		return "MySQL binary logging is unavailable; enable log_bin = ON and binlog_format = ROW"
	case strings.Contains(lower, "unknown system variable"):
		return "MySQL server does not expose standard binary log replication variables required by mysql-binlog CDC"
	case strings.Contains(lower, "connection refused"), strings.Contains(lower, "no such host"), strings.Contains(lower, "i/o timeout"):
		return "MySQL CDC probe could not reach the source server; verify host, port, network route, and firewall settings"
	default:
		return "MySQL CDC probe failed; verify endpoint, TLS, credentials, binary log settings, and replication privileges"
	}
}

func allocateMySQLReplicaServerID(masterServerID uint32) uint32 {
	const (
		minID = uint32(100000)
		span  = uint32(2000000000)
	)
	var buf [4]byte
	for attempt := 0; attempt < 8; attempt++ {
		if _, err := rand.Read(buf[:]); err == nil {
			candidate := minID + (binary.BigEndian.Uint32(buf[:]) % span)
			if candidate != masterServerID {
				return candidate
			}
		}
	}
	fallback := minID + uint32(strconv.IntSize)
	if fallback == masterServerID {
		fallback++
	}
	return fallback
}

func mysqlTableKey(database, table string) string {
	return strings.ToLower(strings.TrimSpace(database)) + "\x00" + strings.ToLower(strings.TrimSpace(table))
}

func mysqlContext(ctx context.Context) context.Context {
	if ctx == nil {
		return context.Background()
	}
	return ctx
}

var _ Adapter = (*MySQLAdapter)(nil)
