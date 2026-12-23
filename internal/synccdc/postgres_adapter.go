package synccdc

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"
	"github.com/jackc/pglogrepl"
)

const (
	postgresSnapshotSemantics = "PostgreSQL logical replication slot LSN barrier (pgoutput); streams committed WAL changes after slot creation/confirmation; disable initial snapshot unless a consistent snapshot reader is configured"
	postgresDeliverySemantics = "ordered per PostgreSQL transaction (pgoutput) with resumable at-least-once delivery; checkpoint advances only after transaction commit"
	postgresAckSemantics      = "server-side logical replication slot feedback via StandbyStatusUpdate after durable client checkpoint commit"
)

var postgresRequiredSettings = []string{
	"PostgreSQL 10+ (or compatible PG-family engine) with wal_level = logical",
	"max_replication_slots >= 1 and max_wal_senders >= 1",
	"REPLICATION role privilege (or superuser) plus CREATE/SELECT privileges for publication management",
	"tables with primary key or REPLICA IDENTITY FULL for update/delete capture",
	"direct TCP, TLS, SSH tunnel, or proxy connectivity (HTTP tunnel is unsupported for logical replication)",
}

// PostgresAdapter implements Adapter for PostgreSQL logical replication (pgoutput).
type PostgresAdapter struct {
	connector postgresConnector
}

type postgresSnapshotToken struct {
	Version         int    `json:"version"`
	Strategy        string `json:"strategy"`
	ScopeHash       string `json:"scopeHash"`
	SystemID        string `json:"systemId,omitempty"`
	SlotName        string `json:"slotName"`
	PublicationName string `json:"publicationName"`
	LSN             string `json:"lsn"`
	Semantics       string `json:"semantics"`
}

// NewPostgresAdapter creates the built-in PostgreSQL logical replication CDC adapter.
func NewPostgresAdapter() *PostgresAdapter {
	return &PostgresAdapter{connector: realPostgresConnector{}}
}

func newPostgresAdapterWithConnector(connector postgresConnector) *PostgresAdapter {
	return &PostgresAdapter{connector: connector}
}

func (a *PostgresAdapter) Name() string {
	return postgresAdapterName
}

func (a *PostgresAdapter) SourceTypes() []string {
	return []string{"postgres", "postgresql", "timescaledb", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "gbase8c"}
}

func (a *PostgresAdapter) Probe(ctx context.Context, config connection.ConnectionConfig) (Capability, error) {
	ctx = postgresContext(ctx)
	capability := postgresCapability(config.Type)
	if normalizeSourceType(config.Type) != "postgres" {
		capability.Supported = false
		capability.Reason = fmt.Sprintf("source type %q is not handled by the PostgreSQL logical CDC adapter", strings.TrimSpace(config.Type))
		return capability, nil
	}
	if err := validatePostgresNetworkRoute(config); err != nil {
		capability.Reason = err.Error()
		return capability, nil
	}
	if a == nil || a.connector == nil {
		return capability, errors.New("PostgreSQL CDC connector is not configured")
	}
	admin, err := a.connector.ConnectAdmin(ctx, config)
	if err != nil {
		if ctxErr := contextError(ctx, err); ctxErr != nil {
			return capability, ctxErr
		}
		capability.Reason = classifyPostgresProbeError(err)
		return capability, nil
	}
	defer closePGAdmin(admin)

	status, err := admin.Inspect(ctx)
	if err != nil {
		if ctxErr := contextError(ctx, err); ctxErr != nil {
			return capability, ctxErr
		}
		capability.Reason = classifyPostgresProbeError(err)
		return capability, nil
	}
	if reason := validatePostgresServerStatus(status); reason != "" {
		capability.Reason = reason
		return capability, nil
	}
	// Verify replication connection handshake works (confirms pg_hba.conf allows replication).
	repl, err := a.connector.ConnectReplication(ctx, config)
	if err != nil {
		if ctxErr := contextError(ctx, err); ctxErr != nil {
			return capability, ctxErr
		}
		capability.Reason = classifyPostgresProbeError(err)
		return capability, nil
	}
	defer closePGRepl(repl)
	if _, err := repl.IdentifySystem(ctx); err != nil {
		if ctxErr := contextError(ctx, err); ctxErr != nil {
			return capability, ctxErr
		}
		capability.Reason = classifyPostgresProbeError(err)
		return capability, nil
	}
	capability.Ready = true
	capability.Reason = postgresSnapshotSemantics
	return capability, nil
}

func (a *PostgresAdapter) BeginSnapshot(ctx context.Context, request Request) (Barrier, error) {
	ctx = postgresContext(ctx)
	effectiveConfig, tables, scopeHash, slotName, pubName, userManagedPub, err := validatePostgresRequest(request)
	if err != nil {
		return Barrier{}, err
	}
	if a == nil || a.connector == nil {
		return Barrier{}, errors.New("PostgreSQL CDC connector is not configured")
	}
	admin, err := a.connector.ConnectAdmin(ctx, effectiveConfig)
	if err != nil {
		return Barrier{}, err
	}
	defer closePGAdmin(admin)

	status, err := admin.Inspect(ctx)
	if err != nil {
		return Barrier{}, err
	}
	if reason := validatePostgresServerStatus(status); reason != "" {
		return Barrier{}, errors.New(reason)
	}
	if err := admin.VerifyTablesExist(ctx, tables); err != nil {
		return Barrier{}, err
	}
	if err := admin.EnsurePublication(ctx, pubName, userManagedPub, tables); err != nil {
		return Barrier{}, err
	}
	slotState, err := admin.InspectSlot(ctx, slotName)
	if err != nil {
		return Barrier{}, err
	}

	repl, err := a.connector.ConnectReplication(ctx, effectiveConfig)
	if err != nil {
		return Barrier{}, err
	}
	defer closePGRepl(repl)

	sysInfo, err := repl.IdentifySystem(ctx)
	if err != nil {
		return Barrier{}, fmt.Errorf("identify PostgreSQL replication system: %w", err)
	}
	var startLSN pglogrepl.LSN
	if !slotState.Exists {
		created, createErr := repl.CreateSlot(ctx, slotName)
		if createErr != nil {
			return Barrier{}, fmt.Errorf("create PostgreSQL logical replication slot %q: %w", slotName, createErr)
		}
		parsed, parseErr := pglogrepl.ParseLSN(strings.TrimSpace(created.ConsistentPoint))
		if parseErr != nil || parsed == 0 {
			startLSN = sysInfo.XLogPos
		} else {
			startLSN = parsed
		}
	} else {
		if err := validateExistingPGSlot(slotName, slotState, status.CurrentDatabase); err != nil {
			return Barrier{}, err
		}
		startLSN = sysInfo.XLogPos
		if slotState.ConfirmedFlushLSN > startLSN {
			startLSN = slotState.ConfirmedFlushLSN
		}
	}
	if startLSN == 0 {
		return Barrier{}, errors.New("PostgreSQL did not return a valid replication LSN")
	}
	position, err := postgresLogicalPosition(scopeHash, sysInfo.SystemID, slotName, pubName, startLSN)
	if err != nil {
		return Barrier{}, err
	}
	snapshotToken, err := json.Marshal(postgresSnapshotToken{
		Version:         postgresPositionVersion,
		Strategy:        "pgoutput_logical_slot",
		ScopeHash:       scopeHash,
		SystemID:        sysInfo.SystemID,
		SlotName:        slotName,
		PublicationName: pubName,
		LSN:             startLSN.String(),
		Semantics:       postgresSnapshotSemantics,
	})
	if err != nil {
		return Barrier{}, fmt.Errorf("encode PostgreSQL CDC snapshot token: %w", err)
	}
	return Barrier{Position: position, SnapshotToken: snapshotToken}, nil
}

func (a *PostgresAdapter) Open(ctx context.Context, request Request, position Position) (Stream, error) {
	ctx = postgresContext(ctx)
	effectiveConfig, tables, scopeHash, _, _, userManagedPub, err := validatePostgresRequest(request)
	if err != nil {
		return nil, err
	}
	payload, startLSN, err := decodePostgresPosition(position)
	if err != nil {
		return nil, err
	}
	if payload.ScopeHash != scopeHash {
		return nil, errors.New("PostgreSQL CDC position belongs to a different source or table selection")
	}
	if a == nil || a.connector == nil {
		return nil, errors.New("PostgreSQL CDC connector is not configured")
	}
	admin, err := a.connector.ConnectAdmin(ctx, effectiveConfig)
	if err != nil {
		return nil, err
	}
	status, err := admin.Inspect(ctx)
	if err != nil {
		closePGAdmin(admin)
		return nil, err
	}
	if reason := validatePostgresServerStatus(status); reason != "" {
		closePGAdmin(admin)
		return nil, errors.New(reason)
	}
	if err := admin.VerifyTablesExist(ctx, tables); err != nil {
		closePGAdmin(admin)
		return nil, err
	}
	if err := admin.EnsurePublication(ctx, payload.PublicationName, userManagedPub, tables); err != nil {
		closePGAdmin(admin)
		return nil, err
	}
	slotState, err := admin.InspectSlot(ctx, payload.SlotName)
	closePGAdmin(admin)
	if err != nil {
		return nil, err
	}
	if !slotState.Exists {
		return nil, fmt.Errorf("%w: replication slot %q no longer exists", ErrPostgresResnapshotRequired, payload.SlotName)
	}
	if err := validateExistingPGSlot(payload.SlotName, slotState, status.CurrentDatabase); err != nil {
		return nil, err
	}

	repl, err := a.connector.ConnectReplication(ctx, effectiveConfig)
	if err != nil {
		return nil, err
	}
	sysInfo, err := repl.IdentifySystem(ctx)
	if err != nil {
		closePGRepl(repl)
		return nil, fmt.Errorf("identify PostgreSQL replication system: %w", err)
	}
	if payload.SystemID != "" && sysInfo.SystemID != "" && payload.SystemID != sysInfo.SystemID {
		closePGRepl(repl)
		return nil, fmt.Errorf("PostgreSQL CDC cluster system_id changed (%s -> %s); reset the checkpoint before resuming", payload.SystemID, sysInfo.SystemID)
	}
	if err := repl.StartReplication(ctx, payload.SlotName, startLSN, payload.PublicationName); err != nil {
		closePGRepl(repl)
		return nil, fmt.Errorf("start PostgreSQL logical replication on slot %q: %w", payload.SlotName, err)
	}
	return newPostgresLogicalStream(repl, tables, scopeHash, sysInfo.SystemID, payload.SlotName, payload.PublicationName, startLSN), nil
}

func postgresCapability(sourceType string) Capability {
	normalizedSource := normalizeSourceType(sourceType)
	if normalizedSource == "" {
		normalizedSource = "postgres"
	}
	return Capability{
		Adapter:                     postgresAdapterName,
		SourceType:                  normalizedSource,
		Supported:                   true,
		Ready:                       false,
		RequiredSettings:            append([]string(nil), postgresRequiredSettings...),
		SupportsInitialSnapshot:     false,
		SupportsSchemaEvents:        false,
		PreservesSourceTransactions: true,
		RequiresCausalSnapshotReads: false,
		SnapshotSemantics:           postgresSnapshotSemantics,
		DeliverySemantics:           postgresDeliverySemantics,
		AcknowledgementSemantics:    postgresAckSemantics,
	}
}

func validatePostgresServerStatus(status postgresServerStatus) string {
	if status.VersionNum > 0 && status.VersionNum < 100000 {
		return fmt.Sprintf("PostgreSQL logical CDC (pgoutput) requires PostgreSQL 10+, server reported version %d", status.VersionNum)
	}
	if !strings.EqualFold(status.WALLevel, "logical") {
		return fmt.Sprintf("PostgreSQL CDC requires wal_level = logical, server reported %q", status.WALLevel)
	}
	if status.MaxReplicationSlots < 1 {
		return "PostgreSQL CDC requires max_replication_slots >= 1"
	}
	if status.MaxWALSenders < 1 {
		return "PostgreSQL CDC requires max_wal_senders >= 1"
	}
	if !status.HasReplicationPriv {
		return "PostgreSQL CDC user lacks the REPLICATION privilege; alter the role with REPLICATION or use a superuser"
	}
	return ""
}

func validateExistingPGSlot(slotName string, state postgresSlotState, currentDB string) error {
	if !strings.EqualFold(state.Plugin, postgresOutputPlugin) {
		return fmt.Errorf("PostgreSQL replication slot %q uses plugin %q, want %q", slotName, state.Plugin, postgresOutputPlugin)
	}
	if state.Database != "" && currentDB != "" && !strings.EqualFold(state.Database, currentDB) {
		return fmt.Errorf("PostgreSQL replication slot %q belongs to database %q, not %q", slotName, state.Database, currentDB)
	}
	return nil
}

func validatePostgresRequest(request Request) (connection.ConnectionConfig, []postgresTableRef, string, string, string, bool, error) {
	if normalizeSourceType(request.Config.Type) != "postgres" {
		return connection.ConnectionConfig{}, nil, "", "", "", false, fmt.Errorf("PostgreSQL CDC source type must be postgres-compatible, got %q", strings.TrimSpace(request.Config.Type))
	}
	if err := validatePostgresNetworkRoute(request.Config); err != nil {
		return connection.ConnectionConfig{}, nil, "", "", "", false, err
	}
	if len(request.Objects) == 0 {
		return connection.ConnectionConfig{}, nil, "", "", "", false, errors.New("PostgreSQL CDC requires at least one selected table")
	}
	effectiveConfig := request.Config
	if selectedDB := strings.TrimSpace(request.Database); selectedDB != "" {
		effectiveConfig.Database = selectedDB
	}
	fallbackSchema := firstNonEmpty(request.Schema, "public")
	seen := make(map[string]struct{}, len(request.Objects))
	tables := make([]postgresTableRef, 0, len(request.Objects))
	for _, object := range request.Objects {
		schema, table := splitPostgresQualifiedObject(object.Schema, object.Name, fallbackSchema)
		if table == "" {
			return connection.ConnectionConfig{}, nil, "", "", "", false, errors.New("PostgreSQL CDC table name is required")
		}
		if strings.ContainsRune(schema, '\x00') || strings.ContainsRune(table, '\x00') {
			return connection.ConnectionConfig{}, nil, "", "", "", false, errors.New("PostgreSQL CDC table identifiers must not contain NUL characters")
		}
		key := postgresTableKey(schema, table)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		tables = append(tables, postgresTableRef{Schema: schema, Table: table})
	}
	sort.Slice(tables, func(i, j int) bool {
		return postgresTableKey(tables[i].Schema, tables[i].Table) < postgresTableKey(tables[j].Schema, tables[j].Table)
	})
	scopeHash := postgresScopeHash(effectiveConfig, tables)
	slotName := strings.ToLower(strings.TrimSpace(request.SlotName))
	if slotName == "" {
		slotName = "gonavi_cdc_" + scopeHash[:16]
	} else if err := validatePGSlotIdentifier("slot", slotName); err != nil {
		return connection.ConnectionConfig{}, nil, "", "", "", false, err
	}
	pubName := strings.TrimSpace(request.PublicationName)
	userManagedPub := pubName != ""
	if pubName == "" {
		pubName = "gonavi_pub_" + scopeHash[:16]
	} else if strings.ContainsRune(pubName, '\x00') {
		return connection.ConnectionConfig{}, nil, "", "", "", false, errors.New("PostgreSQL CDC publication name must not contain NUL characters")
	}
	return effectiveConfig, tables, scopeHash, slotName, pubName, userManagedPub, nil
}

func postgresScopeHash(config connection.ConnectionConfig, tables []postgresTableRef) string {
	endpoint, err := resolvePostgresEndpoint(config)
	safeAddr := ""
	if err == nil {
		safeAddr = strings.ToLower(fmt.Sprintf("%s:%d/%s", endpoint.Host, endpoint.Port, endpoint.Database))
	}
	parts := []string{
		"v1",
		normalizeSourceType(config.Type),
		strings.TrimSpace(config.ID),
		safeAddr,
	}
	for _, table := range tables {
		parts = append(parts, postgresTableKey(table.Schema, table.Table))
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	return hex.EncodeToString(sum[:])
}

func classifyPostgresProbeError(err error) string {
	if err == nil {
		return ""
	}
	lower := strings.ToLower(err.Error())
	switch {
	case strings.Contains(lower, "pg_hba.conf"), strings.Contains(lower, "no pg_hba.conf entry for replication"):
		return "PostgreSQL replication connection was rejected by pg_hba.conf; allow replication connections for this user and host"
	case strings.Contains(lower, "must be superuser or replication role"), strings.Contains(lower, "permission denied"), strings.Contains(lower, "replication"):
		return "PostgreSQL CDC probe was not authorized; grant the REPLICATION role privilege and allow replication in pg_hba.conf"
	case strings.Contains(lower, "connection refused"), strings.Contains(lower, "no such host"), strings.Contains(lower, "i/o timeout"):
		return "PostgreSQL CDC probe could not reach the source server; verify host, port, network route, and firewall settings"
	default:
		return "PostgreSQL CDC probe failed; verify endpoint, TLS, credentials, wal_level = logical, and replication privileges"
	}
}

func postgresTableKey(schema, table string) string {
	return strings.ToLower(strings.TrimSpace(schema)) + "\x00" + strings.ToLower(strings.TrimSpace(table))
}

func splitPostgresQualifiedObject(objectSchema, objectName, fallbackSchema string) (string, string) {
	schema := strings.TrimSpace(objectSchema)
	name := strings.TrimSpace(objectName)
	if schema != "" || name == "" {
		return schema, name
	}
	parts, ok := splitDelimitedQualifiedParts(name, '"', '"')
	if ok && len(parts) == 2 && parts[0] != "" && parts[1] != "" {
		return parts[0], parts[1]
	}
	if ok && len(parts) == 1 && parts[0] != "" {
		return fallbackSchema, parts[0]
	}
	return fallbackSchema, name
}

// splitDelimitedQualifiedParts parses a dot-separated identifier where parts
// may be wrapped in open/close delimiters (e.g. "a.b"."c.d" or [a.b].[c.d])
// with doubled close delimiters representing a literal close character.
func splitDelimitedQualifiedParts(raw string, open, closeChar byte) ([]string, bool) {
	var parts []string
	rest := strings.TrimSpace(raw)
	if rest == "" {
		return nil, false
	}
	for rest != "" {
		if rest[0] == open {
			var b strings.Builder
			i := 1
			closed := false
			for i < len(rest) {
				if rest[i] == closeChar {
					if i+1 < len(rest) && rest[i+1] == closeChar {
						b.WriteByte(closeChar)
						i += 2
						continue
					}
					closed = true
					i++
					break
				}
				b.WriteByte(rest[i])
				i++
			}
			if !closed {
				return nil, false
			}
			parts = append(parts, b.String())
			rest = rest[i:]
		} else {
			dot := strings.IndexByte(rest, '.')
			if dot < 0 {
				parts = append(parts, strings.TrimSpace(rest))
				rest = ""
			} else {
				parts = append(parts, strings.TrimSpace(rest[:dot]))
				rest = rest[dot:]
			}
		}
		if rest == "" {
			break
		}
		if rest[0] != '.' {
			return nil, false
		}
		rest = rest[1:]
		if rest == "" {
			return nil, false
		}
	}
	return parts, len(parts) > 0
}

func postgresContext(ctx context.Context) context.Context {
	if ctx == nil {
		return context.Background()
	}
	return ctx
}

func closePGAdmin(conn postgresAdminConn) {
	if conn == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	_ = conn.Close(ctx)
	cancel()
}

func closePGRepl(conn postgresReplConn) {
	if conn == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	_ = conn.Close(ctx)
	cancel()
}

func (a *PostgresAdapter) ValidateObjects(ctx context.Context, request Request) error {
	ctx = postgresContext(ctx)
	effectiveConfig, tables, _, _, pubName, userManagedPub, err := validatePostgresRequest(request)
	if err != nil {
		return err
	}
	if a == nil || a.connector == nil {
		return errors.New("PostgreSQL CDC connector is not configured")
	}
	admin, err := a.connector.ConnectAdmin(ctx, effectiveConfig)
	if err != nil {
		return err
	}
	defer closePGAdmin(admin)
	if err := admin.VerifyTablesExist(ctx, tables); err != nil {
		return err
	}
	// Only validate user-managed publications during preflight; auto-managed
	// publications are created lazily when the replication stream initializes.
	if userManagedPub {
		if err := admin.EnsurePublication(ctx, pubName, true, tables); err != nil {
			return err
		}
	}
	return nil
}

// Cleanup drops GoNavi auto-managed replication slots (and optionally
// auto-managed publications) when a CDC task is deleted or its checkpoint is
// reset. User-supplied slotName and publicationName values are never dropped.
func (a *PostgresAdapter) Cleanup(ctx context.Context, request Request, dropPublication bool) error {
	ctx = postgresContext(ctx)
	effectiveConfig, _, _, slotName, pubName, userManagedPub, err := validatePostgresRequest(request)
	if err != nil {
		return err
	}
	userManagedSlot := strings.TrimSpace(request.SlotName) != ""
	shouldDropSlot := !userManagedSlot && strings.HasPrefix(slotName, "gonavi_cdc_")
	shouldDropPub := dropPublication && !userManagedPub && strings.HasPrefix(pubName, "gonavi_pub_")
	if !shouldDropSlot && !shouldDropPub {
		return nil
	}
	if a == nil || a.connector == nil {
		return errors.New("PostgreSQL CDC connector is not configured")
	}
	admin, err := a.connector.ConnectAdmin(ctx, effectiveConfig)
	if err != nil {
		return err
	}
	defer closePGAdmin(admin)
	var errs []error
	if shouldDropSlot {
		if dropErr := admin.DropSlotIfExists(ctx, slotName); dropErr != nil {
			errs = append(errs, dropErr)
		}
	}
	if shouldDropPub {
		if dropErr := admin.DropPublicationIfExists(ctx, pubName); dropErr != nil {
			errs = append(errs, dropErr)
		}
	}
	return errors.Join(errs...)
}

var (
	_ Adapter            = (*PostgresAdapter)(nil)
	_ PreflightValidator = (*PostgresAdapter)(nil)
	_ ResourceCleaner    = (*PostgresAdapter)(nil)
)
