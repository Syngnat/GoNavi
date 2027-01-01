package synccdc

import (
	"context"
	"crypto/tls"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/proxy"
	"GoNavi-Wails/internal/ssh"
	"GoNavi-Wails/internal/tlsconfig"

	"github.com/go-mysql-org/go-mysql/mysql"
	"github.com/go-mysql-org/go-mysql/replication"
	mysqldrv "github.com/go-sql-driver/mysql"
)

const (
	mysqlDefaultPort           = 3306
	mysqlGoldenDBDefaultPort   = 1523
	mysqlDefaultConnectTimeout = 30 * time.Second
	mysqlBinlogHeartbeatPeriod = 15 * time.Second
	mysqlBinlogReadTimeout     = 45 * time.Second
)

type mysqlTableRef struct {
	Database string
	Table    string
}

type mysqlServerStatus struct {
	Version                 string
	Flavor                  string
	LogBin                  bool
	BinlogFormat            string
	BinlogRowImage          string
	BinlogRowValueOptions   string
	ServerID                uint32
	ServerUUID              string
	HasReplicationSlavePriv bool
	HasUnknownRoleGrants    bool
}

type mysqlMasterPosition struct {
	File            string
	Position        uint32
	ExecutedGTIDSet string
}

type mysqlBinlogSource interface {
	GetEvent(context.Context) (*replication.BinlogEvent, error)
	Close() error
}

type mysqlConnection interface {
	Inspect(context.Context) (mysqlServerStatus, error)
	MasterStatus(context.Context) (mysqlMasterPosition, error)
	LoadTableSchema(context.Context, string, string) (*mysqlTableSchema, error)
	OpenBinlog(context.Context, string, uint32, string, uint32) (mysqlBinlogSource, error)
	Close() error
}

type mysqlConnector interface {
	Connect(context.Context, connection.ConnectionConfig) (mysqlConnection, error)
}

type realMySQLConnector struct{}

type realMySQLConnection struct {
	config    connection.ConnectionConfig
	endpoint  mysqlResolvedEndpoint
	tlsConfig *tls.Config
	db        *sql.DB
}

type realMySQLBinlogSource struct {
	syncer   *replication.BinlogSyncer
	streamer *replication.BinlogStreamer
}

type mysqlResolvedEndpoint struct {
	Host     string
	Port     int
	User     string
	Password string
	Database string
}

func (s *realMySQLBinlogSource) GetEvent(ctx context.Context) (*replication.BinlogEvent, error) {
	if s == nil || s.streamer == nil {
		return nil, ErrMySQLStreamClosed
	}
	return s.streamer.GetEvent(ctx)
}

func (s *realMySQLBinlogSource) Close() error {
	if s == nil || s.syncer == nil {
		return nil
	}
	s.syncer.Close()
	return nil
}

func (realMySQLConnector) Connect(ctx context.Context, config connection.ConnectionConfig) (mysqlConnection, error) {
	if err := validateMySQLNetworkRoute(config); err != nil {
		return nil, err
	}
	endpoint, err := resolveMySQLEndpoint(config)
	if err != nil {
		return nil, err
	}
	tlsCfg, allowPlaintextFallback, err := mysqlCDCClientTLSConfig(config, endpoint.Host)
	if err != nil {
		return nil, err
	}
	timeout := mysqlConnectTimeout(config)
	driverCfg := mysqldrv.NewConfig()
	driverCfg.User = endpoint.User
	driverCfg.Passwd = endpoint.Password
	driverCfg.Net = "tcp"
	driverCfg.Addr = net.JoinHostPort(endpoint.Host, strconv.Itoa(endpoint.Port))
	driverCfg.DBName = endpoint.Database
	driverCfg.Timeout = timeout
	driverCfg.ReadTimeout = timeout
	driverCfg.WriteTimeout = timeout
	driverCfg.AllowNativePasswords = true
	driverCfg.ParseTime = false
	driverCfg.DialFunc = buildMySQLDialFunc(config, timeout)
	if tlsCfg != nil {
		driverCfg.TLS = tlsCfg
		driverCfg.AllowFallbackToPlaintext = allowPlaintextFallback
	} else {
		driverCfg.TLSConfig = "false"
	}

	connector, err := mysqldrv.NewConnector(driverCfg)
	if err != nil {
		return nil, fmt.Errorf("prepare MySQL CDC connector: %w", err)
	}
	sqlDB := sql.OpenDB(connector)
	sqlDB.SetMaxOpenConns(2)
	sqlDB.SetMaxIdleConns(1)
	sqlDB.SetConnMaxLifetime(5 * time.Minute)
	if err := sqlDB.PingContext(ctx); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("ping MySQL for CDC: %w", err)
	}
	// If SSLMode was preferred and the server did not negotiate TLS, avoid
	// forcing TLS on the subsequent binary log replication connection.
	effectiveTLS := tlsCfg
	if tlsCfg != nil && allowPlaintextFallback && !isMySQLSessionEncrypted(ctx, sqlDB) {
		effectiveTLS = nil
	}
	return &realMySQLConnection{
		config:    config,
		endpoint:  endpoint,
		tlsConfig: effectiveTLS,
		db:        sqlDB,
	}, nil
}

func isMySQLSessionEncrypted(ctx context.Context, db *sql.DB) bool {
	var name, cipher sql.NullString
	if err := db.QueryRowContext(ctx, "SHOW SESSION STATUS LIKE 'Ssl_cipher'").Scan(&name, &cipher); err != nil {
		return true
	}
	return strings.TrimSpace(cipher.String) != ""
}

func (c *realMySQLConnection) Inspect(ctx context.Context) (mysqlServerStatus, error) {
	if c == nil || c.db == nil {
		return mysqlServerStatus{}, errors.New("MySQL CDC connection is closed")
	}
	var version sql.NullString
	if err := c.db.QueryRowContext(ctx, "SELECT VERSION()").Scan(&version); err != nil {
		return mysqlServerStatus{}, fmt.Errorf("inspect MySQL server version: %w", err)
	}
	status := mysqlServerStatus{
		Version: strings.TrimSpace(version.String),
		Flavor:  detectMySQLFlavor(version.String),
	}

	const varsQuery = `SHOW GLOBAL VARIABLES WHERE Variable_name IN (
		'log_bin',
		'binlog_format',
		'binlog_row_image',
		'binlog_row_value_options',
		'server_id',
		'server_uuid'
	)`
	rows, err := c.db.QueryContext(ctx, varsQuery)
	if err != nil {
		return mysqlServerStatus{}, fmt.Errorf("inspect MySQL binlog variables: %w", err)
	}
	defer func() { _ = rows.Close() }()

	for rows.Next() {
		var name, value sql.NullString
		if scanErr := rows.Scan(&name, &value); scanErr != nil {
			return mysqlServerStatus{}, fmt.Errorf("scan MySQL binlog variable: %w", scanErr)
		}
		val := strings.TrimSpace(value.String)
		switch strings.ToLower(strings.TrimSpace(name.String)) {
		case "log_bin":
			status.LogBin = parseMySQLBoolFlag(val)
		case "binlog_format":
			status.BinlogFormat = strings.ToUpper(val)
		case "binlog_row_image":
			status.BinlogRowImage = strings.ToUpper(val)
		case "binlog_row_value_options":
			status.BinlogRowValueOptions = strings.ToUpper(val)
		case "server_id":
			if parsed, parseErr := strconv.ParseUint(val, 10, 32); parseErr == nil {
				status.ServerID = uint32(parsed)
			}
		case "server_uuid":
			status.ServerUUID = val
		}
	}
	if err := rows.Err(); err != nil {
		return mysqlServerStatus{}, fmt.Errorf("read MySQL binlog variables: %w", err)
	}

	hasSlavePriv, hasUnknownRoles := inspectMySQLReplicationGrants(ctx, c.db)
	status.HasReplicationSlavePriv = hasSlavePriv
	status.HasUnknownRoleGrants = hasUnknownRoles
	return status, nil
}

func (c *realMySQLConnection) MasterStatus(ctx context.Context) (mysqlMasterPosition, error) {
	if c == nil || c.db == nil {
		return mysqlMasterPosition{}, errors.New("MySQL CDC connection is closed")
	}
	// MySQL 8.4+ removed SHOW MASTER STATUS in favor of SHOW BINARY LOG STATUS.
	pos, err := queryMySQLMasterStatus(ctx, c.db, "SHOW BINARY LOG STATUS")
	if err == nil {
		return pos, nil
	}
	if isMySQLAccessDenied(err) {
		return mysqlMasterPosition{}, err
	}
	fallbackPos, fallbackErr := queryMySQLMasterStatus(ctx, c.db, "SHOW MASTER STATUS")
	if fallbackErr == nil {
		return fallbackPos, nil
	}
	if isMySQLAccessDenied(fallbackErr) {
		return mysqlMasterPosition{}, fallbackErr
	}
	return mysqlMasterPosition{}, fallbackErr
}

func (c *realMySQLConnection) LoadTableSchema(ctx context.Context, database, table string) (*mysqlTableSchema, error) {
	if c == nil || c.db == nil {
		return nil, errors.New("MySQL CDC connection is closed")
	}
	const colQuery = `
SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, COLUMN_KEY, COALESCE(CHARACTER_SET_NAME, ''), ORDINAL_POSITION
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
ORDER BY ORDINAL_POSITION ASC`
	rows, err := c.db.QueryContext(ctx, colQuery, database, table)
	if err != nil {
		return nil, fmt.Errorf("query MySQL table schema %s.%s: %w", database, table, err)
	}
	defer func() { _ = rows.Close() }()

	columns := make([]mysqlColumnMeta, 0, 16)
	for rows.Next() {
		var (
			name, dataType, colType, colKey, charSet string
			ordinal                                  int
		)
		if scanErr := rows.Scan(&name, &dataType, &colType, &colKey, &charSet, &ordinal); scanErr != nil {
			return nil, fmt.Errorf("scan MySQL column metadata for %s.%s: %w", database, table, scanErr)
		}
		columns = append(columns, buildMySQLColumnMeta(name, dataType, colType, colKey, charSet, ordinal))
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read MySQL table schema %s.%s: %w", database, table, err)
	}
	if len(columns) == 0 {
		return nil, fmt.Errorf("MySQL table %s.%s does not exist or has no accessible columns", database, table)
	}

	primaryKeys, err := loadMySQLPrimaryKeyOrder(ctx, c.db, database, table)
	if err != nil {
		primaryKeys = nil
	}
	if len(primaryKeys) == 0 {
		for _, col := range columns {
			if col.IsPrimaryKey {
				primaryKeys = append(primaryKeys, col.Name)
			}
		}
	}
	return &mysqlTableSchema{
		Database:    database,
		Table:       table,
		Columns:     columns,
		PrimaryKeys: primaryKeys,
	}, nil
}

func (c *realMySQLConnection) OpenBinlog(ctx context.Context, flavor string, serverID uint32, file string, pos uint32) (mysqlBinlogSource, error) {
	if c == nil {
		return nil, errors.New("MySQL CDC connection is closed")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	normalizedFlavor, err := normalizeMySQLFlavor(flavor)
	if err != nil {
		return nil, err
	}
	timeout := mysqlConnectTimeout(c.config)
	syncerCfg := replication.BinlogSyncerConfig{
		ServerID:                serverID,
		Flavor:                  normalizedFlavor,
		Host:                    c.endpoint.Host,
		Port:                    uint16(c.endpoint.Port),
		User:                    c.endpoint.User,
		Password:                c.endpoint.Password,
		Charset:                 "utf8mb4",
		TLSConfig:               c.tlsConfig,
		ParseTime:               false,
		TimestampStringLocation: time.Local,
		UseDecimal:              true,
		RenderJSONAsMySQLText:   true,
		HeartbeatPeriod:         mysqlBinlogHeartbeatPeriod,
		ReadTimeout:             mysqlBinlogReadTimeout,
		DisableRetrySync:        true,
		Logger:                  slog.New(slog.NewTextHandler(io.Discard, nil)),
		Dialer:                  buildMySQLDialFunc(c.config, timeout),
	}
	syncer := replication.NewBinlogSyncer(syncerCfg)
	streamer, err := syncer.StartSync(mysql.Position{Name: file, Pos: pos})
	if err != nil {
		syncer.Close()
		return nil, fmt.Errorf("start MySQL binlog sync at %s:%d: %w", file, pos, err)
	}
	return &realMySQLBinlogSource{syncer: syncer, streamer: streamer}, nil
}

func (c *realMySQLConnection) Close() error {
	if c == nil || c.db == nil {
		return nil
	}
	db := c.db
	c.db = nil
	return db.Close()
}

func queryMySQLMasterStatus(ctx context.Context, db *sql.DB, statement string) (mysqlMasterPosition, error) {
	rows, err := db.QueryContext(ctx, statement)
	if err != nil {
		return mysqlMasterPosition{}, err
	}
	defer func() { _ = rows.Close() }()

	cols, err := rows.Columns()
	if err != nil {
		return mysqlMasterPosition{}, err
	}
	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return mysqlMasterPosition{}, err
		}
		return mysqlMasterPosition{}, errors.New("MySQL binary log status returned no active log file")
	}

	rawVals := make([]sql.NullString, len(cols))
	dest := make([]any, len(cols))
	for i := range rawVals {
		dest[i] = &rawVals[i]
	}
	if err := rows.Scan(dest...); err != nil {
		return mysqlMasterPosition{}, err
	}

	var result mysqlMasterPosition
	for i, col := range cols {
		val := strings.TrimSpace(rawVals[i].String)
		switch strings.ToLower(strings.TrimSpace(col)) {
		case "file":
			result.File = val
		case "position":
			if val != "" {
				parsed, parseErr := strconv.ParseUint(val, 10, 32)
				if parseErr != nil {
					return mysqlMasterPosition{}, fmt.Errorf("parse MySQL binlog position %q: %w", val, parseErr)
				}
				result.Position = uint32(parsed)
			}
		case "executed_gtid_set":
			result.ExecutedGTIDSet = val
		}
	}
	if result.File == "" || result.Position < mysqlMinBinlogPos {
		return mysqlMasterPosition{}, errors.New("MySQL binary log status returned empty file or position")
	}
	return result, nil
}

func loadMySQLPrimaryKeyOrder(ctx context.Context, db *sql.DB, database, table string) ([]string, error) {
	const query = `
SELECT COLUMN_NAME
FROM INFORMATION_SCHEMA.STATISTICS
WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = 'PRIMARY'
ORDER BY SEQ_IN_INDEX ASC`
	rows, err := db.QueryContext(ctx, query, database, table)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	keys := make([]string, 0, 2)
	for rows.Next() {
		var name string
		if scanErr := rows.Scan(&name); scanErr != nil {
			return nil, scanErr
		}
		if trimmed := strings.TrimSpace(name); trimmed != "" {
			keys = append(keys, trimmed)
		}
	}
	return keys, rows.Err()
}

func inspectMySQLReplicationGrants(ctx context.Context, db *sql.DB) (hasSlavePriv bool, hasUnknownRoles bool) {
	rows, err := db.QueryContext(ctx, "SHOW GRANTS FOR CURRENT_USER()")
	if err != nil {
		// Unable to inspect grants directly; defer verification to replication open.
		return false, true
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var grant string
		if scanErr := rows.Scan(&grant); scanErr != nil {
			continue
		}
		upper := strings.ToUpper(grant)
		if !strings.Contains(upper, " ON ") {
			// MySQL 8.0 role assignment (e.g. GRANT `role`@`%` TO `user`@`%`).
			hasUnknownRoles = true
			continue
		}
		if strings.Contains(upper, " ON *.* ") || strings.Contains(upper, " ON *.*") {
			if strings.Contains(upper, "ALL PRIVILEGES") || strings.Contains(upper, "REPLICATION SLAVE") {
				return true, false
			}
		}
	}
	return false, hasUnknownRoles
}

func validateMySQLNetworkRoute(config connection.ConnectionConfig) error {
	if config.UseHTTPTunnel {
		return errors.New("MySQL CDC requires a TCP/SSH/proxy connection; HTTP tunnelling cannot carry a MySQL binary log stream")
	}
	return nil
}

func resolveMySQLEndpoint(config connection.ConnectionConfig) (mysqlResolvedEndpoint, error) {
	endpoint := mysqlResolvedEndpoint{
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
		return mysqlResolvedEndpoint{}, errors.New("MySQL CDC host is required")
	}
	if endpoint.Port <= 0 {
		if strings.EqualFold(strings.TrimSpace(config.Type), "goldendb") {
			endpoint.Port = mysqlGoldenDBDefaultPort
		} else {
			endpoint.Port = mysqlDefaultPort
		}
	}
	if endpoint.Port > 65535 {
		return mysqlResolvedEndpoint{}, fmt.Errorf("MySQL CDC port %d is out of range", endpoint.Port)
	}
	return endpoint, nil
}

func buildMySQLDialFunc(config connection.ConnectionConfig, timeout time.Duration) func(context.Context, string, string) (net.Conn, error) {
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

func mysqlCDCClientTLSConfig(config connection.ConnectionConfig, host string) (*tls.Config, bool, error) {
	if !config.UseSSL {
		return nil, false, nil
	}
	mode := strings.ToLower(strings.TrimSpace(config.SSLMode))
	if mode == "disable" || mode == "disabled" || mode == "off" || mode == "false" || mode == "none" {
		return nil, false, nil
	}
	preferred := mode == "" || mode == "preferred" || mode == "prefer"
	insecure := preferred || mode == "skip-verify" || mode == "skipverify" || mode == "insecure"
	tlsCfg, err := tlsconfig.BuildClientConfig(tlsconfig.ClientConfigOptions{
		Enabled:            true,
		InsecureSkipVerify: insecure,
		CAPath:             config.SSLCAPath,
		CertPath:           config.SSLCertPath,
		KeyPath:            config.SSLKeyPath,
	})
	if err != nil {
		return nil, false, fmt.Errorf("configure MySQL CDC TLS: %w", err)
	}
	if tlsCfg != nil {
		if serverName := strings.TrimSpace(config.TLSServerName); serverName != "" {
			tlsCfg.ServerName = serverName
		} else if !tlsCfg.InsecureSkipVerify && strings.TrimSpace(host) != "" {
			tlsCfg.ServerName = strings.TrimSpace(host)
		}
	}
	return tlsCfg, preferred, nil
}

func mysqlConnectTimeout(config connection.ConnectionConfig) time.Duration {
	if config.Timeout > 0 {
		return time.Duration(config.Timeout) * time.Second
	}
	return mysqlDefaultConnectTimeout
}

func detectMySQLFlavor(version string) string {
	if strings.Contains(strings.ToLower(version), "mariadb") {
		return mysqlFlavorMariaDB
	}
	return mysqlFlavorMySQL
}

func parseMySQLBoolFlag(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "1", "on", "true", "yes":
		return true
	default:
		return false
	}
}

func isMySQLAccessDenied(err error) bool {
	if err == nil {
		return false
	}
	var mysqlErr *mysqldrv.MySQLError
	if errors.As(err, &mysqlErr) {
		switch mysqlErr.Number {
		case 1044, 1045, 1142, 1227:
			return true
		}
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "access denied") || strings.Contains(lower, "privilege")
}
