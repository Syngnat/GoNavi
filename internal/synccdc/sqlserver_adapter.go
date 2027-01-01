package synccdc

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"

	"GoNavi-Wails/internal/connection"
)

const (
	sqlServerSnapshotSemantics = "SQL Server native Change Data Capture LSN barrier (sys.fn_cdc_get_max_lsn); streams committed changes captured by SQL Server Agent CDC jobs after the barrier LSN"
	sqlServerDeliverySemantics = "ordered per SQL Server transaction (__$start_lsn) using cdc.fn_cdc_get_all_changes with resumable at-least-once delivery"
	sqlServerAckSemantics      = "local delivered-LSN checkpoint validation; SQL Server manages retention via its sp_cdc_cleanup_change_table job"
)

var sqlServerRequiredSettings = []string{
	"SQL Server Standard/Enterprise/Developer with database-level CDC enabled (EXEC sys.sp_cdc_enable_db)",
	"SQL Server Agent running so CDC capture jobs populate cdc.*_CT tables",
	"table-level CDC enabled for each selected table (EXEC sys.sp_cdc_enable_table)",
	"SELECT/EXECUTE permissions on the cdc schema and selected capture instances",
	"direct TCP, TLS, SSH tunnel, or proxy connectivity",
}

// SQLServerAdapter implements Adapter for SQL Server native Change Data Capture.
type SQLServerAdapter struct {
	connector sqlServerConnector
}

type sqlServerSnapshotToken struct {
	Version   int    `json:"version"`
	Strategy  string `json:"strategy"`
	ScopeHash string `json:"scopeHash"`
	Database  string `json:"database"`
	StartLSN  string `json:"startLsn"`
	Semantics string `json:"semantics"`
}

// NewSQLServerAdapter creates the built-in SQL Server native CDC adapter.
func NewSQLServerAdapter() *SQLServerAdapter {
	return &SQLServerAdapter{connector: realSQLServerConnector{}}
}

func newSQLServerAdapterWithConnector(connector sqlServerConnector) *SQLServerAdapter {
	return &SQLServerAdapter{connector: connector}
}

func (a *SQLServerAdapter) Name() string {
	return sqlServerAdapterName
}

func (a *SQLServerAdapter) SourceTypes() []string {
	return []string{"sqlserver", "mssql"}
}

func (a *SQLServerAdapter) Probe(ctx context.Context, config connection.ConnectionConfig) (Capability, error) {
	ctx = sqlServerContext(ctx)
	capability := sqlServerCapability(config.Type)
	if normalizeSourceType(config.Type) != "sqlserver" {
		capability.Supported = false
		capability.Reason = fmt.Sprintf("source type %q is not handled by the SQL Server CDC adapter", strings.TrimSpace(config.Type))
		return capability, nil
	}
	if err := validateSQLServerNetworkRoute(config); err != nil {
		capability.Reason = err.Error()
		return capability, nil
	}
	if strings.TrimSpace(config.Database) == "" {
		capability.Reason = "SQL Server CDC requires a source database selected for its is_cdc_enabled and capture-table probe"
		return capability, nil
	}
	if a == nil || a.connector == nil {
		return capability, errors.New("SQL Server CDC connector is not configured")
	}
	conn, err := a.connector.Connect(ctx, config)
	if err != nil {
		if ctxErr := contextError(ctx, err); ctxErr != nil {
			return capability, ctxErr
		}
		capability.Reason = classifySQLServerProbeError(err)
		return capability, nil
	}
	defer func() { _ = conn.Close() }()

	status, err := conn.Inspect(ctx)
	if err != nil {
		if ctxErr := contextError(ctx, err); ctxErr != nil {
			return capability, ctxErr
		}
		capability.Reason = classifySQLServerProbeError(err)
		return capability, nil
	}
	if reason := validateSQLServerStatus(status); reason != "" {
		capability.Reason = reason
		return capability, nil
	}
	if _, err := conn.MaxLSN(ctx); err != nil {
		if ctxErr := contextError(ctx, err); ctxErr != nil {
			return capability, ctxErr
		}
		capability.Reason = classifySQLServerProbeError(err)
		return capability, nil
	}
	capability.Ready = true
	capability.Reason = sqlServerSnapshotSemantics
	return capability, nil
}

func (a *SQLServerAdapter) BeginSnapshot(ctx context.Context, request Request) (Barrier, error) {
	ctx = sqlServerContext(ctx)
	tables, database, scopeHash, err := validateSQLServerRequest(request)
	if err != nil {
		return Barrier{}, err
	}
	if a == nil || a.connector == nil {
		return Barrier{}, errors.New("SQL Server CDC connector is not configured")
	}
	cfg := request.Config
	cfg.Database = database
	conn, err := a.connector.Connect(ctx, cfg)
	if err != nil {
		return Barrier{}, err
	}
	defer func() { _ = conn.Close() }()

	status, err := conn.Inspect(ctx)
	if err != nil {
		return Barrier{}, err
	}
	if reason := validateSQLServerStatus(status); reason != "" {
		return Barrier{}, errors.New(reason)
	}
	for _, ref := range tables {
		if _, resolveErr := conn.ResolveCaptureTable(ctx, ref.Schema, ref.Table); resolveErr != nil {
			return Barrier{}, resolveErr
		}
	}
	maxLSN, err := conn.MaxLSN(ctx)
	if err != nil {
		return Barrier{}, err
	}
	position, err := sqlServerCDCPosition(scopeHash, database, maxLSN)
	if err != nil {
		return Barrier{}, err
	}
	lsnHex, _ := encodeSQLServerLSN(maxLSN)
	snapshotToken, err := json.Marshal(sqlServerSnapshotToken{
		Version:   sqlServerPositionVersion,
		Strategy:  "sqlserver_cdc_max_lsn",
		ScopeHash: scopeHash,
		Database:  database,
		StartLSN:  lsnHex,
		Semantics: sqlServerSnapshotSemantics,
	})
	if err != nil {
		return Barrier{}, fmt.Errorf("encode SQL Server CDC snapshot token: %w", err)
	}
	return Barrier{Position: position, SnapshotToken: snapshotToken}, nil
}

func (a *SQLServerAdapter) Open(ctx context.Context, request Request, position Position) (Stream, error) {
	ctx = sqlServerContext(ctx)
	tables, database, scopeHash, err := validateSQLServerRequest(request)
	if err != nil {
		return nil, err
	}
	payload, startLSN, err := decodeSQLServerPosition(position)
	if err != nil {
		return nil, err
	}
	if payload.ScopeHash != scopeHash {
		return nil, errors.New("SQL Server CDC position belongs to a different source or table selection")
	}
	if a == nil || a.connector == nil {
		return nil, errors.New("SQL Server CDC connector is not configured")
	}
	cfg := request.Config
	cfg.Database = database
	conn, err := a.connector.Connect(ctx, cfg)
	if err != nil {
		return nil, err
	}
	status, err := conn.Inspect(ctx)
	if err != nil {
		_ = conn.Close()
		return nil, err
	}
	if reason := validateSQLServerStatus(status); reason != "" {
		_ = conn.Close()
		return nil, errors.New(reason)
	}
	captures := make([]*sqlServerCaptureMeta, 0, len(tables))
	for _, ref := range tables {
		meta, resolveErr := conn.ResolveCaptureTable(ctx, ref.Schema, ref.Table)
		if resolveErr != nil {
			_ = conn.Close()
			return nil, resolveErr
		}
		if !isZeroSQLServerLSN(startLSN) && !isZeroSQLServerLSN(meta.MinLSN) && bytes.Compare(incrementSQLServerLSN(startLSN), meta.MinLSN) < 0 {
			_ = conn.Close()
			return nil, fmt.Errorf("%w: checkpoint LSN %s predates min_lsn for %s.%s", ErrSQLServerResnapshotRequired, payload.StartLSN, ref.Schema, ref.Table)
		}
		captures = append(captures, meta)
	}
	return newSQLServerCDCStream(conn, database, scopeHash, captures, startLSN, sqlServerDefaultPollInterval), nil
}

func sqlServerCapability(sourceType string) Capability {
	normalizedSource := normalizeSourceType(sourceType)
	if normalizedSource == "" {
		normalizedSource = "sqlserver"
	}
	return Capability{
		Adapter:                     sqlServerAdapterName,
		SourceType:                  normalizedSource,
		Supported:                   true,
		Ready:                       false,
		RequiredSettings:            append([]string(nil), sqlServerRequiredSettings...),
		SupportsInitialSnapshot:     false,
		SupportsSchemaEvents:        false,
		PreservesSourceTransactions: true,
		RequiresCausalSnapshotReads: false,
		SnapshotSemantics:           sqlServerSnapshotSemantics,
		DeliverySemantics:           sqlServerDeliverySemantics,
		AcknowledgementSemantics:    sqlServerAckSemantics,
	}
}

func validateSQLServerStatus(status sqlServerServerStatus) string {
	if !status.CDCEnabled {
		return "SQL Server database does not have Change Data Capture enabled; run EXEC sys.sp_cdc_enable_db on the source database"
	}
	if !status.ChangeTableAccess {
		return "SQL Server CDC user lacks access to cdc.change_tables; grant db_owner or CDC gating role permissions"
	}
	if status.ChangeTableCount == 0 {
		return "SQL Server database has CDC enabled but no tables have capture instances; run EXEC sys.sp_cdc_enable_table on target tables"
	}
	return ""
}

func validateSQLServerRequest(request Request) ([]sqlServerTableRef, string, string, error) {
	if normalizeSourceType(request.Config.Type) != "sqlserver" {
		return nil, "", "", fmt.Errorf("SQL Server CDC source type must be sqlserver, got %q", strings.TrimSpace(request.Config.Type))
	}
	if err := validateSQLServerNetworkRoute(request.Config); err != nil {
		return nil, "", "", err
	}
	database := firstNonEmpty(request.Database, request.Config.Database)
	if database == "" {
		return nil, "", "", errors.New("SQL Server CDC requires a selected source database")
	}
	if len(request.Objects) == 0 {
		return nil, "", "", errors.New("SQL Server CDC requires at least one selected table")
	}
	fallbackSchema := firstNonEmpty(request.Schema, "dbo")
	seen := make(map[string]struct{}, len(request.Objects))
	tables := make([]sqlServerTableRef, 0, len(request.Objects))
	for _, object := range request.Objects {
		schema, table := splitSQLServerQualifiedObject(object.Schema, object.Name, fallbackSchema)
		if table == "" {
			return nil, "", "", errors.New("SQL Server CDC table name is required")
		}
		if strings.ContainsRune(schema, '\x00') || strings.ContainsRune(table, '\x00') {
			return nil, "", "", errors.New("SQL Server CDC table identifiers must not contain NUL characters")
		}
		key := sqlServerTableKey(schema, table)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		tables = append(tables, sqlServerTableRef{Schema: schema, Table: table})
	}
	sort.Slice(tables, func(i, j int) bool {
		return sqlServerTableKey(tables[i].Schema, tables[i].Table) < sqlServerTableKey(tables[j].Schema, tables[j].Table)
	})
	return tables, database, sqlServerScopeHash(request.Config, database, tables), nil
}

func sqlServerScopeHash(config connection.ConnectionConfig, database string, tables []sqlServerTableRef) string {
	endpoint, err := resolveSQLServerEndpoint(config)
	safeAddr := ""
	if err == nil {
		safeAddr = strings.ToLower(fmt.Sprintf("%s:%d/%s", endpoint.Host, endpoint.Port, database))
	}
	parts := []string{
		"v1",
		normalizeSourceType(config.Type),
		strings.TrimSpace(config.ID),
		safeAddr,
	}
	for _, table := range tables {
		parts = append(parts, sqlServerTableKey(table.Schema, table.Table))
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	return hex.EncodeToString(sum[:])
}

func classifySQLServerProbeError(err error) string {
	if err == nil {
		return ""
	}
	lower := strings.ToLower(err.Error())
	switch {
	case strings.Contains(lower, "permission"), strings.Contains(lower, "denied"), strings.Contains(lower, "login failed"):
		return "SQL Server CDC probe was not authorized; verify credentials and grant CDC schema SELECT/EXECUTE privileges"
	case strings.Contains(lower, "connection refused"), strings.Contains(lower, "no such host"), strings.Contains(lower, "i/o timeout"):
		return "SQL Server CDC probe could not reach the source server; verify host, port, network route, and firewall settings"
	default:
		return "SQL Server CDC probe failed; verify endpoint, TLS, credentials, and database CDC configuration"
	}
}

func sqlServerTableKey(schema, table string) string {
	return strings.ToLower(strings.TrimSpace(schema)) + "\x00" + strings.ToLower(strings.TrimSpace(table))
}

func splitSQLServerQualifiedObject(objectSchema, objectName, fallbackSchema string) (string, string) {
	schema := strings.TrimSpace(objectSchema)
	name := strings.TrimSpace(objectName)
	if schema != "" || name == "" {
		return schema, name
	}
	parts, ok := splitDelimitedQualifiedParts(name, '[', ']')
	if ok && len(parts) == 2 && parts[0] != "" && parts[1] != "" {
		return parts[0], parts[1]
	}
	if ok && len(parts) == 1 && parts[0] != "" {
		return fallbackSchema, parts[0]
	}
	return fallbackSchema, name
}

func sqlServerContext(ctx context.Context) context.Context {
	if ctx == nil {
		return context.Background()
	}
	return ctx
}

func (a *SQLServerAdapter) ValidateObjects(ctx context.Context, request Request) error {
	ctx = sqlServerContext(ctx)
	tables, database, _, err := validateSQLServerRequest(request)
	if err != nil {
		return err
	}
	if a == nil || a.connector == nil {
		return errors.New("SQL Server CDC connector is not configured")
	}
	cfg := request.Config
	cfg.Database = database
	conn, err := a.connector.Connect(ctx, cfg)
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()
	for _, ref := range tables {
		if _, resolveErr := conn.ResolveCaptureTable(ctx, ref.Schema, ref.Table); resolveErr != nil {
			return resolveErr
		}
	}
	return nil
}

var (
	_ Adapter            = (*SQLServerAdapter)(nil)
	_ PreflightValidator = (*SQLServerAdapter)(nil)
)
