package synccdc

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/proxy"
	"GoNavi-Wails/internal/ssh"
	"GoNavi-Wails/internal/tlsconfig"

	"github.com/jackc/pglogrepl"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgproto3"
)

const (
	postgresDefaultPort           = 5432
	postgresKingbaseDefaultPort   = 54321
	postgresHighGoDefaultPort     = 5866
	postgresDefaultConnectTimeout = 30 * time.Second
	postgresOutputPlugin          = "pgoutput"
)

type postgresTableRef struct {
	Schema string
	Table  string
}

type postgresServerStatus struct {
	VersionNum          int
	WALLevel            string
	MaxReplicationSlots int
	MaxWALSenders       int
	HasReplicationPriv  bool
	CurrentDatabase     string
}

type postgresSlotState struct {
	Exists            bool
	Active            bool
	Plugin            string
	Database          string
	ConfirmedFlushLSN pglogrepl.LSN
	RestartLSN        pglogrepl.LSN
}

type postgresAdminConn interface {
	Inspect(context.Context) (postgresServerStatus, error)
	VerifyTablesExist(context.Context, []postgresTableRef) error
	EnsurePublication(context.Context, string, bool, []postgresTableRef) error
	InspectSlot(context.Context, string) (postgresSlotState, error)
	DropSlotIfExists(context.Context, string) error
	DropPublicationIfExists(context.Context, string) error
	Close(context.Context) error
}

type postgresReplConn interface {
	IdentifySystem(context.Context) (pglogrepl.IdentifySystemResult, error)
	CreateSlot(context.Context, string) (pglogrepl.CreateReplicationSlotResult, error)
	StartReplication(context.Context, string, pglogrepl.LSN, string) error
	ReceiveMessage(context.Context) (pgproto3.BackendMessage, error)
	SendStandbyStatusUpdate(context.Context, pglogrepl.StandbyStatusUpdate) error
	Close(context.Context) error
}

type postgresConnector interface {
	ConnectAdmin(context.Context, connection.ConnectionConfig) (postgresAdminConn, error)
	ConnectReplication(context.Context, connection.ConnectionConfig) (postgresReplConn, error)
}

type realPostgresConnector struct{}

type realPostgresAdminConn struct {
	conn *pgconn.PgConn
}

type realPostgresReplConn struct {
	conn *pgconn.PgConn
}

type postgresResolvedEndpoint struct {
	Host     string
	Port     int
	User     string
	Password string
	Database string
}

func (realPostgresConnector) ConnectAdmin(ctx context.Context, config connection.ConnectionConfig) (postgresAdminConn, error) {
	conn, err := dialPostgresPgConn(ctx, config, false)
	if err != nil {
		return nil, err
	}
	return &realPostgresAdminConn{conn: conn}, nil
}

func (realPostgresConnector) ConnectReplication(ctx context.Context, config connection.ConnectionConfig) (postgresReplConn, error) {
	conn, err := dialPostgresPgConn(ctx, config, true)
	if err != nil {
		return nil, err
	}
	return &realPostgresReplConn{conn: conn}, nil
}

func dialPostgresPgConn(ctx context.Context, config connection.ConnectionConfig, replicationMode bool) (*pgconn.PgConn, error) {
	if err := validatePostgresNetworkRoute(config); err != nil {
		return nil, err
	}
	endpoint, err := resolvePostgresEndpoint(config)
	if err != nil {
		return nil, err
	}
	timeout := postgresConnectTimeout(config)
	tlsCfg, err := postgresCDCClientTLSConfig(config, endpoint.Host)
	if err != nil {
		return nil, err
	}
	pgCfg, err := pgconn.ParseConfig("")
	if err != nil {
		return nil, fmt.Errorf("init PostgreSQL CDC config: %w", err)
	}
	pgCfg.Host = endpoint.Host
	pgCfg.Port = uint16(endpoint.Port)
	pgCfg.User = endpoint.User
	pgCfg.Password = endpoint.Password
	pgCfg.Database = endpoint.Database
	pgCfg.ConnectTimeout = timeout
	pgCfg.TLSConfig = tlsCfg
	pgCfg.DialFunc = buildPostgresDialFunc(config, timeout)
	if pgCfg.RuntimeParams == nil {
		pgCfg.RuntimeParams = map[string]string{}
	}
	pgCfg.RuntimeParams["application_name"] = "gonavi_cdc"
	if replicationMode {
		pgCfg.RuntimeParams["replication"] = "database"
	}
	conn, err := pgconn.ConnectConfig(ctx, pgCfg)
	if err != nil {
		return nil, fmt.Errorf("connect PostgreSQL for CDC: %w", err)
	}
	return conn, nil
}

func (c *realPostgresAdminConn) Inspect(ctx context.Context) (postgresServerStatus, error) {
	if c == nil || c.conn == nil {
		return postgresServerStatus{}, errors.New("PostgreSQL CDC admin connection is closed")
	}
	const query = `
SELECT
	current_setting('server_version_num')::int,
	current_setting('wal_level'),
	current_setting('max_replication_slots')::int,
	current_setting('max_wal_senders')::int,
	COALESCE((SELECT rolsuper OR rolreplication FROM pg_roles WHERE rolname = current_user), false),
	current_database()`
	rows, err := execPGSimpleQuery(ctx, c.conn, query)
	if err != nil {
		return postgresServerStatus{}, fmt.Errorf("inspect PostgreSQL logical replication settings: %w", err)
	}
	if len(rows) == 0 || len(rows[0]) < 6 {
		return postgresServerStatus{}, errors.New("PostgreSQL logical replication inspection returned no rows")
	}
	row := rows[0]
	versionNum, _ := strconv.Atoi(strings.TrimSpace(row[0]))
	maxSlots, _ := strconv.Atoi(strings.TrimSpace(row[2]))
	maxSenders, _ := strconv.Atoi(strings.TrimSpace(row[3]))
	return postgresServerStatus{
		VersionNum:          versionNum,
		WALLevel:            strings.ToLower(strings.TrimSpace(row[1])),
		MaxReplicationSlots: maxSlots,
		MaxWALSenders:       maxSenders,
		HasReplicationPriv:  strings.EqualFold(strings.TrimSpace(row[4]), "t") || strings.EqualFold(strings.TrimSpace(row[4]), "true"),
		CurrentDatabase:     strings.TrimSpace(row[5]),
	}, nil
}

func (c *realPostgresAdminConn) VerifyTablesExist(ctx context.Context, tables []postgresTableRef) error {
	if c == nil || c.conn == nil {
		return errors.New("PostgreSQL CDC admin connection is closed")
	}
	for _, ref := range tables {
		query := fmt.Sprintf(
			"SELECT 1 FROM pg_class cl JOIN pg_namespace ns ON ns.oid = cl.relnamespace WHERE cl.relkind IN ('r','p') AND ns.nspname = %s AND cl.relname = %s",
			quotePGLiteral(ref.Schema),
			quotePGLiteral(ref.Table),
		)
		rows, err := execPGSimpleQuery(ctx, c.conn, query)
		if err != nil {
			return fmt.Errorf("verify PostgreSQL table %s.%s: %w", ref.Schema, ref.Table, err)
		}
		if len(rows) == 0 {
			return fmt.Errorf("PostgreSQL table %s.%s does not exist", ref.Schema, ref.Table)
		}
	}
	return nil
}

func (c *realPostgresAdminConn) EnsurePublication(ctx context.Context, pubName string, userManaged bool, tables []postgresTableRef) error {
	if c == nil || c.conn == nil {
		return errors.New("PostgreSQL CDC admin connection is closed")
	}
	rows, err := execPGSimpleQuery(ctx, c.conn, fmt.Sprintf(
		"SELECT puballtables FROM pg_publication WHERE pubname = %s",
		quotePGLiteral(pubName),
	))
	if err != nil {
		return fmt.Errorf("inspect PostgreSQL publication %q: %w", pubName, err)
	}
	tableList := formatPGPublicationTableList(tables)
	if len(rows) == 0 {
		if userManaged {
			return fmt.Errorf("PostgreSQL publication %q does not exist; create it first or leave publicationName empty to auto-manage", pubName)
		}
		stmt := fmt.Sprintf("CREATE PUBLICATION %s FOR TABLE %s", quotePGIdent(pubName), tableList)
		if _, err := execPGSimpleQuery(ctx, c.conn, stmt); err != nil {
			return fmt.Errorf("create PostgreSQL publication %q: %w", pubName, err)
		}
		return nil
	}
	pubAllTables := len(rows[0]) > 0 && (strings.EqualFold(rows[0][0], "t") || strings.EqualFold(rows[0][0], "true"))
	if pubAllTables {
		return nil
	}
	if !userManaged {
		stmt := fmt.Sprintf("ALTER PUBLICATION %s SET TABLE %s", quotePGIdent(pubName), tableList)
		if _, err := execPGSimpleQuery(ctx, c.conn, stmt); err != nil {
			return fmt.Errorf("update PostgreSQL publication %q: %w", pubName, err)
		}
		return nil
	}
	pubTableRows, err := execPGSimpleQuery(ctx, c.conn, fmt.Sprintf(
		"SELECT schemaname, tablename FROM pg_publication_tables WHERE pubname = %s",
		quotePGLiteral(pubName),
	))
	if err != nil {
		return fmt.Errorf("inspect tables in PostgreSQL publication %q: %w", pubName, err)
	}
	included := make(map[string]struct{}, len(pubTableRows))
	for _, r := range pubTableRows {
		if len(r) >= 2 {
			included[postgresTableKey(r[0], r[1])] = struct{}{}
		}
	}
	for _, ref := range tables {
		if _, ok := included[postgresTableKey(ref.Schema, ref.Table)]; !ok {
			return fmt.Errorf("PostgreSQL publication %q does not include table %s.%s", pubName, ref.Schema, ref.Table)
		}
	}
	return nil
}

func (c *realPostgresAdminConn) InspectSlot(ctx context.Context, slotName string) (postgresSlotState, error) {
	if c == nil || c.conn == nil {
		return postgresSlotState{}, errors.New("PostgreSQL CDC admin connection is closed")
	}
	query := fmt.Sprintf(
		"SELECT COALESCE(plugin, ''), COALESCE(database, ''), COALESCE(confirmed_flush_lsn::text, ''), COALESCE(restart_lsn::text, ''), COALESCE(active, false) FROM pg_replication_slots WHERE slot_name = %s",
		quotePGLiteral(slotName),
	)
	rows, err := execPGSimpleQuery(ctx, c.conn, query)
	if err != nil {
		return postgresSlotState{}, fmt.Errorf("inspect PostgreSQL replication slot %q: %w", slotName, err)
	}
	if len(rows) == 0 || len(rows[0]) < 4 {
		return postgresSlotState{Exists: false}, nil
	}
	state := postgresSlotState{
		Exists:   true,
		Plugin:   strings.TrimSpace(rows[0][0]),
		Database: strings.TrimSpace(rows[0][1]),
	}
	if len(rows[0]) >= 5 {
		state.Active = strings.EqualFold(strings.TrimSpace(rows[0][4]), "t") || strings.EqualFold(strings.TrimSpace(rows[0][4]), "true")
	}
	if raw := strings.TrimSpace(rows[0][2]); raw != "" {
		if parsed, parseErr := pglogrepl.ParseLSN(raw); parseErr == nil {
			state.ConfirmedFlushLSN = parsed
		}
	}
	if raw := strings.TrimSpace(rows[0][3]); raw != "" {
		if parsed, parseErr := pglogrepl.ParseLSN(raw); parseErr == nil {
			state.RestartLSN = parsed
		}
	}
	return state, nil
}

func (c *realPostgresAdminConn) DropSlotIfExists(ctx context.Context, slotName string) error {
	if c == nil || c.conn == nil {
		return errors.New("PostgreSQL CDC admin connection is closed")
	}
	state, err := c.InspectSlot(ctx, slotName)
	if err != nil {
		return err
	}
	if !state.Exists || state.Active {
		return nil
	}
	query := fmt.Sprintf("SELECT pg_drop_replication_slot(%s)", quotePGLiteral(slotName))
	if _, err := execPGSimpleQuery(ctx, c.conn, query); err != nil {
		return fmt.Errorf("drop PostgreSQL replication slot %q: %w", slotName, err)
	}
	return nil
}

func (c *realPostgresAdminConn) DropPublicationIfExists(ctx context.Context, pubName string) error {
	if c == nil || c.conn == nil {
		return errors.New("PostgreSQL CDC admin connection is closed")
	}
	stmt := fmt.Sprintf("DROP PUBLICATION IF EXISTS %s", quotePGIdent(pubName))
	if _, err := execPGSimpleQuery(ctx, c.conn, stmt); err != nil {
		return fmt.Errorf("drop PostgreSQL publication %q: %w", pubName, err)
	}
	return nil
}

func (c *realPostgresAdminConn) Close(ctx context.Context) error {
	if c == nil || c.conn == nil {
		return nil
	}
	conn := c.conn
	c.conn = nil
	return conn.Close(ctx)
}

func (c *realPostgresReplConn) IdentifySystem(ctx context.Context) (pglogrepl.IdentifySystemResult, error) {
	if c == nil || c.conn == nil {
		return pglogrepl.IdentifySystemResult{}, errors.New("PostgreSQL CDC replication connection is closed")
	}
	return pglogrepl.IdentifySystem(ctx, c.conn)
}

func (c *realPostgresReplConn) CreateSlot(ctx context.Context, slotName string) (pglogrepl.CreateReplicationSlotResult, error) {
	if c == nil || c.conn == nil {
		return pglogrepl.CreateReplicationSlotResult{}, errors.New("PostgreSQL CDC replication connection is closed")
	}
	return pglogrepl.CreateReplicationSlot(ctx, c.conn, slotName, postgresOutputPlugin, pglogrepl.CreateReplicationSlotOptions{
		Temporary: false,
	})
}

func (c *realPostgresReplConn) StartReplication(ctx context.Context, slotName string, startLSN pglogrepl.LSN, pubName string) error {
	if c == nil || c.conn == nil {
		return errors.New("PostgreSQL CDC replication connection is closed")
	}
	// Quote the publication identifier inside the pgoutput option string so
	// mixed-case or special-character publication names are preserved verbatim.
	quotedPub := strings.ReplaceAll(quotePGIdent(pubName), "'", "''")
	pluginArgs := []string{
		"proto_version '1'",
		fmt.Sprintf("publication_names '%s'", quotedPub),
	}
	return pglogrepl.StartReplication(ctx, c.conn, slotName, startLSN, pglogrepl.StartReplicationOptions{
		PluginArgs: pluginArgs,
	})
}

func (c *realPostgresReplConn) ReceiveMessage(ctx context.Context) (pgproto3.BackendMessage, error) {
	if c == nil || c.conn == nil {
		return nil, ErrPostgresStreamClosed
	}
	return c.conn.ReceiveMessage(ctx)
}

func (c *realPostgresReplConn) SendStandbyStatusUpdate(ctx context.Context, status pglogrepl.StandbyStatusUpdate) error {
	if c == nil || c.conn == nil {
		return ErrPostgresStreamClosed
	}
	return pglogrepl.SendStandbyStatusUpdate(ctx, c.conn, status)
}

func (c *realPostgresReplConn) Close(ctx context.Context) error {
	if c == nil || c.conn == nil {
		return nil
	}
	conn := c.conn
	c.conn = nil
	return conn.Close(ctx)
}

func execPGSimpleQuery(ctx context.Context, conn *pgconn.PgConn, sqlText string) ([][]string, error) {
	results, err := conn.Exec(ctx, sqlText).ReadAll()
	if err != nil {
		return nil, err
	}
	if len(results) == 0 {
		return nil, nil
	}
	res := results[len(results)-1]
	out := make([][]string, 0, len(res.Rows))
	for _, row := range res.Rows {
		cols := make([]string, len(row))
		for i, cell := range row {
			cols[i] = string(cell)
		}
		out = append(out, cols)
	}
	return out, nil
}

func validatePostgresNetworkRoute(config connection.ConnectionConfig) error {
	if config.UseHTTPTunnel {
		return errors.New("PostgreSQL CDC requires a TCP/TLS/SSH/proxy connection; HTTP tunnelling cannot carry a logical replication stream")
	}
	return nil
}

func resolvePostgresEndpoint(config connection.ConnectionConfig) (postgresResolvedEndpoint, error) {
	endpoint := postgresResolvedEndpoint{
		Host:     strings.TrimSpace(config.Host),
		Port:     config.Port,
		User:     strings.TrimSpace(config.User),
		Password: config.Password,
		Database: strings.TrimSpace(config.Database),
	}
	if rawURI := strings.TrimSpace(config.URI); rawURI != "" {
		if parsed, err := url.Parse(rawURI); err == nil && parsed.Host != "" {
			if h := strings.TrimSpace(parsed.Hostname()); h != "" && endpoint.Host == "" {
				endpoint.Host = h
			}
			if p := strings.TrimSpace(parsed.Port()); p != "" && endpoint.Port <= 0 {
				if parsedPort, convErr := strconv.Atoi(p); convErr == nil {
					endpoint.Port = parsedPort
				}
			}
			if parsed.User != nil {
				if endpoint.User == "" {
					endpoint.User = parsed.User.Username()
				}
				if endpoint.Password == "" {
					if pass, ok := parsed.User.Password(); ok {
						endpoint.Password = pass
					}
				}
			}
			if endpoint.Database == "" {
				endpoint.Database = strings.Trim(strings.TrimSpace(parsed.Path), "/")
			}
		}
	}
	if endpoint.Host == "" {
		return postgresResolvedEndpoint{}, errors.New("PostgreSQL CDC host is required")
	}
	if endpoint.Port <= 0 {
		switch strings.ToLower(strings.TrimSpace(config.Type)) {
		case "kingbase":
			endpoint.Port = postgresKingbaseDefaultPort
		case "highgo":
			endpoint.Port = postgresHighGoDefaultPort
		default:
			endpoint.Port = postgresDefaultPort
		}
	}
	if endpoint.Port > 65535 {
		return postgresResolvedEndpoint{}, fmt.Errorf("PostgreSQL CDC port %d is out of range", endpoint.Port)
	}
	if endpoint.Database == "" {
		endpoint.Database = "postgres"
	}
	return endpoint, nil
}

func buildPostgresDialFunc(config connection.ConnectionConfig, timeout time.Duration) pgconn.DialFunc {
	if config.UseSSH {
		sshCfg := config.SSH
		return func(ctx context.Context, network, addr string) (net.Conn, error) {
			return ssh.DialContextThroughSSH(ctx, sshCfg, network, addr)
		}
	}
	if config.UseProxy {
		proxyCfg := config.Proxy
		return func(ctx context.Context, network, addr string) (net.Conn, error) {
			return proxy.DialContext(ctx, proxyCfg, network, addr)
		}
	}
	dialer := &net.Dialer{Timeout: timeout, KeepAlive: 30 * time.Second}
	return dialer.DialContext
}

func postgresCDCClientTLSConfig(config connection.ConnectionConfig, host string) (*tls.Config, error) {
	if !config.UseSSL {
		return nil, nil
	}
	mode := strings.ToLower(strings.TrimSpace(config.SSLMode))
	if mode == "disable" || mode == "disabled" || mode == "off" || mode == "false" || mode == "none" {
		return nil, nil
	}
	insecure := mode == "" || mode == "require" || mode == "preferred" || mode == "prefer" || mode == "skip-verify" || mode == "skipverify" || mode == "insecure"
	tlsCfg, err := tlsconfig.BuildClientConfig(tlsconfig.ClientConfigOptions{
		Enabled:            true,
		InsecureSkipVerify: insecure,
		CAPath:             config.SSLCAPath,
		CertPath:           config.SSLCertPath,
		KeyPath:            config.SSLKeyPath,
	})
	if err != nil {
		return nil, fmt.Errorf("configure PostgreSQL CDC TLS: %w", err)
	}
	if tlsCfg != nil {
		if serverName := strings.TrimSpace(config.TLSServerName); serverName != "" {
			tlsCfg.ServerName = serverName
		} else if !tlsCfg.InsecureSkipVerify && strings.TrimSpace(host) != "" {
			tlsCfg.ServerName = strings.TrimSpace(host)
		}
	}
	return tlsCfg, nil
}

func postgresConnectTimeout(config connection.ConnectionConfig) time.Duration {
	if config.Timeout > 0 {
		return time.Duration(config.Timeout) * time.Second
	}
	return postgresDefaultConnectTimeout
}

func quotePGIdent(ident string) string {
	return `"` + strings.ReplaceAll(ident, `"`, `""`) + `"`
}

func quotePGLiteral(val string) string {
	return "'" + strings.ReplaceAll(val, "'", "''") + "'"
}

func formatPGPublicationTableList(tables []postgresTableRef) string {
	parts := make([]string, 0, len(tables))
	for _, ref := range tables {
		parts = append(parts, quotePGIdent(ref.Schema)+"."+quotePGIdent(ref.Table))
	}
	return strings.Join(parts, ", ")
}
