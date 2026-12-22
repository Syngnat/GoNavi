package synccdc

import (
	"context"
	"crypto/tls"
	"database/sql"
	"errors"
	"fmt"
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/proxy"
	"GoNavi-Wails/internal/ssh"
	"GoNavi-Wails/internal/tlsconfig"

	mssql "github.com/microsoft/go-mssqldb"
	"github.com/microsoft/go-mssqldb/msdsn"
)

const (
	sqlServerDefaultPort           = 1433
	sqlServerDefaultConnectTimeout = 30 * time.Second
)

var sqlServerCaptureInstancePattern = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,127}$`)

type sqlServerTableRef struct {
	Schema string
	Table  string
}

type sqlServerServerStatus struct {
	Database          string
	Version           string
	CDCEnabled        bool
	ChangeTableCount  int
	ChangeTableAccess bool
}

type sqlServerCaptureMeta struct {
	Schema          string
	Table           string
	CaptureInstance string
	MinLSN          []byte
	PrimaryKeys     []string
}

type sqlServerRawChangeRow struct {
	TableKey   string
	Object     ObjectRef
	StartLSN   []byte
	SeqVal     []byte
	Operation  int
	CommitTime time.Time
	Values     map[string]any
}

type sqlServerConnection interface {
	Inspect(context.Context) (sqlServerServerStatus, error)
	MaxLSN(context.Context) ([]byte, error)
	ResolveCaptureTable(context.Context, string, string) (*sqlServerCaptureMeta, error)
	MinLSN(context.Context, string) ([]byte, error)
	FetchChanges(context.Context, *sqlServerCaptureMeta, ObjectRef, []byte, []byte) ([]sqlServerRawChangeRow, error)
	Close() error
}

type sqlServerConnector interface {
	Connect(context.Context, connection.ConnectionConfig) (sqlServerConnection, error)
}

type realSQLServerConnector struct{}

type realSQLServerConnection struct {
	db *sql.DB
}

type sqlServerDialerFunc func(ctx context.Context, network, addr string) (net.Conn, error)

func (f sqlServerDialerFunc) DialContext(ctx context.Context, network, addr string) (net.Conn, error) {
	return f(ctx, network, addr)
}

type sqlServerResolvedEndpoint struct {
	Host     string
	Port     int
	User     string
	Password string
	Database string
}

func (realSQLServerConnector) Connect(ctx context.Context, config connection.ConnectionConfig) (sqlServerConnection, error) {
	if err := validateSQLServerNetworkRoute(config); err != nil {
		return nil, err
	}
	endpoint, err := resolveSQLServerEndpoint(config)
	if err != nil {
		return nil, err
	}
	timeout := sqlServerConnectTimeout(config)
	dsnCfg := msdsn.Config{
		Host:        endpoint.Host,
		Port:        uint64(endpoint.Port),
		User:        endpoint.User,
		Password:    endpoint.Password,
		Database:    endpoint.Database,
		DialTimeout: timeout,
		Encryption:  msdsn.EncryptionOff,
	}
	tlsCfg, encryption, err := sqlServerCDCClientTLSConfig(config, endpoint.Host)
	if err != nil {
		return nil, err
	}
	dsnCfg.Encryption = encryption
	dsnCfg.TLSConfig = tlsCfg

	connector := mssql.NewConnectorConfig(dsnCfg)
	connector.Dialer = buildSQLServerDialer(config, timeout)
	sqlDB := sql.OpenDB(connector)
	sqlDB.SetMaxOpenConns(2)
	sqlDB.SetMaxIdleConns(1)
	sqlDB.SetConnMaxLifetime(5 * time.Minute)
	if err := sqlDB.PingContext(ctx); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("ping SQL Server for CDC: %w", err)
	}
	return &realSQLServerConnection{db: sqlDB}, nil
}

func (c *realSQLServerConnection) Inspect(ctx context.Context) (sqlServerServerStatus, error) {
	if c == nil || c.db == nil {
		return sqlServerServerStatus{}, errors.New("SQL Server CDC connection is closed")
	}
	var (
		dbName     sql.NullString
		version    sql.NullString
		cdcEnabled sql.NullInt64
	)
	const query = `
SELECT
	DB_NAME(),
	CAST(@@VERSION AS NVARCHAR(400)),
	COALESCE((SELECT CAST(is_cdc_enabled AS INT) FROM sys.databases WHERE name = DB_NAME()), 0)`
	if err := c.db.QueryRowContext(ctx, query).Scan(&dbName, &version, &cdcEnabled); err != nil {
		return sqlServerServerStatus{}, fmt.Errorf("inspect SQL Server CDC status: %w", err)
	}
	status := sqlServerServerStatus{
		Database:   strings.TrimSpace(dbName.String),
		Version:    strings.TrimSpace(version.String),
		CDCEnabled: cdcEnabled.Valid && cdcEnabled.Int64 != 0,
	}
	if status.CDCEnabled {
		var count int
		if err := c.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM cdc.change_tables").Scan(&count); err == nil {
			status.ChangeTableAccess = true
			status.ChangeTableCount = count
		}
	}
	return status, nil
}

func (c *realSQLServerConnection) MaxLSN(ctx context.Context) ([]byte, error) {
	if c == nil || c.db == nil {
		return nil, errors.New("SQL Server CDC connection is closed")
	}
	var raw []byte
	if err := c.db.QueryRowContext(ctx, "SELECT sys.fn_cdc_get_max_lsn()").Scan(&raw); err != nil {
		return nil, fmt.Errorf("read SQL Server CDC max LSN: %w", err)
	}
	if len(raw) == 0 {
		return make([]byte, sqlServerLSNByteLen), nil
	}
	if len(raw) != sqlServerLSNByteLen {
		return nil, fmt.Errorf("unexpected SQL Server max LSN length %d", len(raw))
	}
	return append([]byte(nil), raw...), nil
}

func (c *realSQLServerConnection) MinLSN(ctx context.Context, captureInstance string) ([]byte, error) {
	if c == nil || c.db == nil {
		return nil, errors.New("SQL Server CDC connection is closed")
	}
	var raw []byte
	if err := c.db.QueryRowContext(ctx, "SELECT sys.fn_cdc_get_min_lsn(@p1)", captureInstance).Scan(&raw); err != nil {
		return nil, fmt.Errorf("read SQL Server CDC min LSN for %s: %w", captureInstance, err)
	}
	if len(raw) == 0 {
		return make([]byte, sqlServerLSNByteLen), nil
	}
	if len(raw) != sqlServerLSNByteLen {
		return nil, fmt.Errorf("unexpected SQL Server min LSN length %d for %s", len(raw), captureInstance)
	}
	return append([]byte(nil), raw...), nil
}

func (c *realSQLServerConnection) ResolveCaptureTable(ctx context.Context, schema, table string) (*sqlServerCaptureMeta, error) {
	if c == nil || c.db == nil {
		return nil, errors.New("SQL Server CDC connection is closed")
	}
	const query = `
SELECT TOP 1
	ct.capture_instance,
	sys.fn_cdc_get_min_lsn(ct.capture_instance)
FROM cdc.change_tables ct
JOIN sys.tables t ON t.object_id = ct.source_object_id
JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE LOWER(s.name) = LOWER(@p1) AND LOWER(t.name) = LOWER(@p2)
ORDER BY ct.create_date DESC`
	var (
		captureInstance string
		minLSN          []byte
	)
	err := c.db.QueryRowContext(ctx, query, schema, table).Scan(&captureInstance, &minLSN)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("SQL Server table %s.%s does not have CDC enabled; run EXEC sys.sp_cdc_enable_table @source_schema = N'%s', @source_name = N'%s', @role_name = NULL", schema, table, schema, table)
	}
	if err != nil {
		return nil, fmt.Errorf("resolve SQL Server CDC capture instance for %s.%s: %w", schema, table, err)
	}
	captureInstance = strings.TrimSpace(captureInstance)
	if !sqlServerCaptureInstancePattern.MatchString(captureInstance) {
		return nil, fmt.Errorf("SQL Server CDC capture instance %q has unsupported identifier characters", captureInstance)
	}
	primaryKeys, _ := loadSQLServerPrimaryKeys(ctx, c.db, schema, table)
	if len(minLSN) == 0 {
		minLSN = make([]byte, sqlServerLSNByteLen)
	}
	return &sqlServerCaptureMeta{
		Schema:          schema,
		Table:           table,
		CaptureInstance: captureInstance,
		MinLSN:          append([]byte(nil), minLSN...),
		PrimaryKeys:     primaryKeys,
	}, nil
}

func (c *realSQLServerConnection) FetchChanges(
	ctx context.Context,
	capture *sqlServerCaptureMeta,
	object ObjectRef,
	fromLSN []byte,
	toLSN []byte,
) ([]sqlServerRawChangeRow, error) {
	if c == nil || c.db == nil {
		return nil, errors.New("SQL Server CDC connection is closed")
	}
	if capture == nil || !sqlServerCaptureInstancePattern.MatchString(capture.CaptureInstance) {
		return nil, errors.New("invalid SQL Server CDC capture instance")
	}
	fnName := fmt.Sprintf("[cdc].[fn_cdc_get_all_changes_%s]", capture.CaptureInstance)
	query := fmt.Sprintf(
		"SELECT *, sys.fn_cdc_map_lsn_to_time(__$start_lsn) AS __gonavi_commit_time FROM %s(@p1, @p2, N'all update old') ORDER BY __$start_lsn ASC, __$seqval ASC, __$operation ASC",
		fnName,
	)
	rows, err := c.db.QueryContext(ctx, query, fromLSN, toLSN)
	if err != nil {
		return nil, fmt.Errorf("query SQL Server CDC changes for %s.%s: %w", capture.Schema, capture.Table, err)
	}
	defer func() { _ = rows.Close() }()

	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	colTypes, _ := rows.ColumnTypes()
	tableKey := sqlServerTableKey(capture.Schema, capture.Table)
	out := make([]sqlServerRawChangeRow, 0, 32)
	for rows.Next() {
		rawVals := make([]any, len(cols))
		dest := make([]any, len(cols))
		for i := range rawVals {
			dest[i] = &rawVals[i]
		}
		if scanErr := rows.Scan(dest...); scanErr != nil {
			return nil, fmt.Errorf("scan SQL Server CDC change row for %s.%s: %w", capture.Schema, capture.Table, scanErr)
		}
		change := sqlServerRawChangeRow{
			TableKey: tableKey,
			Object:   object,
			Values:   make(map[string]any, len(cols)),
		}
		for i, colName := range cols {
			val := rawVals[i]
			dbTypeName := ""
			if i < len(colTypes) && colTypes[i] != nil {
				dbTypeName = colTypes[i].DatabaseTypeName()
			}
			switch strings.ToLower(colName) {
			case "__$start_lsn":
				if b, ok := val.([]byte); ok {
					change.StartLSN = append([]byte(nil), b...)
				}
			case "__$seqval":
				if b, ok := val.([]byte); ok {
					change.SeqVal = append([]byte(nil), b...)
				}
			case "__$operation":
				change.Operation = toIntSQLServer(val)
			case "__$update_mask", "__$command_id":
				// Metadata columns not part of user table schema.
			case "__gonavi_commit_time":
				if t, ok := val.(time.Time); ok {
					change.CommitTime = t.UTC()
				}
			default:
				change.Values[colName] = normalizeSQLServerCDCValue(val, dbTypeName)
			}
		}
		out = append(out, change)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read SQL Server CDC changes for %s.%s: %w", capture.Schema, capture.Table, err)
	}
	return out, nil
}

func (c *realSQLServerConnection) Close() error {
	if c == nil || c.db == nil {
		return nil
	}
	db := c.db
	c.db = nil
	return db.Close()
}

func loadSQLServerPrimaryKeys(ctx context.Context, db *sql.DB, schema, table string) ([]string, error) {
	const query = `
SELECT c.name
FROM sys.indexes i
JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
JOIN sys.tables t ON t.object_id = i.object_id
JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE i.is_primary_key = 1 AND LOWER(s.name) = LOWER(@p1) AND LOWER(t.name) = LOWER(@p2)
ORDER BY ic.key_ordinal ASC`
	rows, err := db.QueryContext(ctx, query, schema, table)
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

func validateSQLServerNetworkRoute(config connection.ConnectionConfig) error {
	if config.UseHTTPTunnel {
		return errors.New("SQL Server CDC requires a TCP/TLS/SSH/proxy connection; HTTP tunnelling is unsupported")
	}
	return nil
}

func resolveSQLServerEndpoint(config connection.ConnectionConfig) (sqlServerResolvedEndpoint, error) {
	endpoint := sqlServerResolvedEndpoint{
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
				endpoint.Database = strings.TrimSpace(parsed.Query().Get("database"))
			}
		}
	}
	if endpoint.Host == "" {
		return sqlServerResolvedEndpoint{}, errors.New("SQL Server CDC host is required")
	}
	if endpoint.Port <= 0 {
		endpoint.Port = sqlServerDefaultPort
	}
	if endpoint.Port > 65535 {
		return sqlServerResolvedEndpoint{}, fmt.Errorf("SQL Server CDC port %d is out of range", endpoint.Port)
	}
	return endpoint, nil
}

func buildSQLServerDialer(config connection.ConnectionConfig, timeout time.Duration) mssql.Dialer {
	if config.UseSSH {
		sshCfg := config.SSH
		return sqlServerDialerFunc(func(ctx context.Context, network, addr string) (net.Conn, error) {
			return ssh.DialContextThroughSSH(ctx, sshCfg, network, addr)
		})
	}
	if config.UseProxy {
		proxyCfg := config.Proxy
		return sqlServerDialerFunc(func(ctx context.Context, network, addr string) (net.Conn, error) {
			return proxy.DialContext(ctx, proxyCfg, network, addr)
		})
	}
	dialer := &net.Dialer{Timeout: timeout, KeepAlive: 30 * time.Second}
	return sqlServerDialerFunc(dialer.DialContext)
}

func sqlServerCDCClientTLSConfig(config connection.ConnectionConfig, host string) (*tls.Config, msdsn.Encryption, error) {
	if !config.UseSSL {
		return nil, msdsn.EncryptionDisabled, nil
	}
	mode := strings.ToLower(strings.TrimSpace(config.SSLMode))
	if mode == "disable" || mode == "disabled" || mode == "off" || mode == "false" || mode == "none" {
		return nil, msdsn.EncryptionDisabled, nil
	}
	insecure := mode == "" || mode == "preferred" || mode == "prefer" || mode == "skip-verify" || mode == "skipverify" || mode == "insecure"
	tlsCfg, err := tlsconfig.BuildClientConfig(tlsconfig.ClientConfigOptions{
		Enabled:            true,
		InsecureSkipVerify: insecure,
		CAPath:             config.SSLCAPath,
		CertPath:           config.SSLCertPath,
		KeyPath:            config.SSLKeyPath,
	})
	if err != nil {
		return nil, msdsn.EncryptionDisabled, fmt.Errorf("configure SQL Server CDC TLS: %w", err)
	}
	if tlsCfg != nil {
		if serverName := strings.TrimSpace(config.TLSServerName); serverName != "" {
			tlsCfg.ServerName = serverName
		} else if !tlsCfg.InsecureSkipVerify && strings.TrimSpace(host) != "" {
			tlsCfg.ServerName = strings.TrimSpace(host)
		}
	}
	return tlsCfg, msdsn.EncryptionRequired, nil
}

func sqlServerConnectTimeout(config connection.ConnectionConfig) time.Duration {
	if config.Timeout > 0 {
		return time.Duration(config.Timeout) * time.Second
	}
	return sqlServerDefaultConnectTimeout
}

func normalizeSQLServerCDCValue(val any, dbTypeName string) any {
	upperType := strings.ToUpper(strings.TrimSpace(dbTypeName))
	switch typed := val.(type) {
	case nil:
		return nil
	case []byte:
		if upperType == "UNIQUEIDENTIFIER" {
			var guid mssql.UniqueIdentifier
			if err := guid.Scan(typed); err == nil {
				return guid.String()
			}
		}
		switch upperType {
		case "DECIMAL", "NUMERIC", "MONEY", "SMALLMONEY",
			"CHAR", "VARCHAR", "NCHAR", "NVARCHAR", "TEXT", "NTEXT", "XML":
			return string(typed)
		}
		copied := make([]byte, len(typed))
		copy(copied, typed)
		return copied
	case time.Time:
		if upperType == "DATE" {
			return typed.Format("2006-01-02")
		}
		if typed.Nanosecond() == 0 {
			return typed.Format("2006-01-02 15:04:05")
		}
		return typed.Format("2006-01-02 15:04:05.999999")
	default:
		return val
	}
}

func toIntSQLServer(val any) int {
	switch typed := val.(type) {
	case int:
		return typed
	case int32:
		return int(typed)
	case int64:
		return int(typed)
	case uint8:
		return int(typed)
	default:
		n, _ := strconv.Atoi(fmt.Sprint(val))
		return n
	}
}
