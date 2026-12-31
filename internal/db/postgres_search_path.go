package db

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/logger"

	"github.com/lib/pq"
)

const postgresSetReadOnlySessionSQL = "SET default_transaction_read_only = on"

type postgresSessionInitConnector struct {
	base       driver.Connector
	statements []string
}

var _ driver.Connector = (*postgresSessionInitConnector)(nil)

var openPostgresSessionInitDB = defaultOpenPostgresSessionInitDB

func defaultOpenPostgresSessionInitDB(baseDSN string, statements []string) (*sql.DB, error) {
	cleaned := make([]string, 0, len(statements))
	for _, stmt := range statements {
		if trimmed := strings.TrimSpace(stmt); trimmed != "" {
			cleaned = append(cleaned, trimmed)
		}
	}
	if len(cleaned) == 0 {
		return openPostgresDB("postgres", baseDSN)
	}
	baseConnector, err := pq.NewConnector(baseDSN)
	if err != nil {
		return nil, err
	}
	return sql.OpenDB(&postgresSessionInitConnector{
		base:       baseConnector,
		statements: cleaned,
	}), nil
}

// Connect establishes a raw PostgreSQL driver connection and executes every
// session initialization statement before returning the unwrapped driver.Conn
// so driver-specific hooks such as pq.SetNoticeHandler keep working.
func (c *postgresSessionInitConnector) Connect(ctx context.Context) (driver.Conn, error) {
	conn, err := c.base.Connect(ctx)
	if err != nil {
		return nil, err
	}
	for _, statement := range c.statements {
		if err := execDriverConnStatement(ctx, conn, statement); err != nil {
			_ = conn.Close()
			return nil, fmt.Errorf("执行会话初始化语句 %s 失败: %w", statement, err)
		}
	}
	return conn, nil
}

func (c *postgresSessionInitConnector) Driver() driver.Driver {
	return c.base.Driver()
}

func execDriverConnStatement(ctx context.Context, conn driver.Conn, statement string) error {
	if execerCtx, ok := conn.(driver.ExecerContext); ok {
		_, err := execerCtx.ExecContext(ctx, statement, nil)
		return err
	}
	if execer, ok := conn.(driver.Execer); ok { //nolint:staticcheck // fallback for legacy driver.Conn implementations
		_, err := execer.Exec(statement, nil)
		return err
	}
	stmt, err := conn.Prepare(statement)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	_, err = stmt.Exec(nil) //nolint:staticcheck // fallback when driver.Conn lacks ExecerContext
	return err
}

func postgresDSNSearchPath(dsn string) string {
	return postgresDSNParam(dsn, "search_path")
}

func postgresDSNParam(dsn string, key string) string {
	u, err := url.Parse(dsn)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(u.Query().Get(key))
}

func postgresDSNWithoutParams(baseDSN string, keys ...string) (string, error) {
	u, err := url.Parse(baseDSN)
	if err != nil {
		return "", fmt.Errorf("解析连接 DSN 失败: %w", err)
	}
	q := u.Query()
	for _, key := range keys {
		q.Del(key)
	}
	u.RawQuery = q.Encode()
	return u.String(), nil
}

// isPostgresUnsupportedStartupParamError reports whether err indicates that the
// server or connection pooler (such as PgBouncer) rejected a PostgreSQL v3
// startup parameter. When param is non-empty, errors naming a different startup
// parameter return false.
func isPostgresUnsupportedStartupParamError(err error, param string) bool {
	if err == nil {
		return false
	}
	target := strings.ToLower(strings.TrimSpace(param))

	var pqErr *pq.Error
	if errors.As(err, &pqErr) && pqErr != nil {
		if matchesUnsupportedStartupParamMessage(pqErr.Message, target) {
			return true
		}
	}
	return matchesUnsupportedStartupParamMessage(err.Error(), target)
}

func matchesUnsupportedStartupParamMessage(message string, targetParam string) bool {
	lower := strings.ToLower(strings.TrimSpace(message))
	const marker = "unsupported startup parameter"
	idx := strings.Index(lower, marker)
	if idx < 0 {
		return false
	}
	if targetParam == "" {
		return true
	}
	tail := strings.TrimSpace(lower[idx+len(marker):])
	if !strings.HasPrefix(tail, ":") {
		return true
	}
	named := strings.TrimSpace(strings.TrimPrefix(tail, ":"))
	// Trim trailing SQLSTATE annotations such as "(08P01)" or extra punctuation.
	if sep := strings.IndexAny(named, " \t\r\n(;,"); sep >= 0 {
		named = named[:sep]
	}
	named = strings.Trim(named, `"'`)
	return named == targetParam
}

type sqlStateCoder interface {
	SQLState() string
}

func extractPostgresSQLStateAndMessage(err error) (string, string, bool) {
	var pqErr *pq.Error
	if errors.As(err, &pqErr) && pqErr != nil {
		return string(pqErr.Code), pqErr.Message, true
	}
	var coded sqlStateCoder
	if errors.As(err, &coded) && coded != nil {
		if state := strings.TrimSpace(coded.SQLState()); state != "" {
			return state, err.Error(), true
		}
	}
	return "", err.Error(), false
}

// shouldTryNextPostgresDatabase reports whether a connection attempt error on a
// fallback candidate database (postgres / template1) indicates that the target
// database itself is unavailable and trying the next candidate makes sense.
// Auth failures, SSL rejections, network errors, and unsupported startup
// parameters return false so unrelated "no such database: template1" errors do
// not bury the root cause.
func shouldTryNextPostgresDatabase(err error) bool {
	if err == nil {
		return false
	}
	code, message, hasCode := extractPostgresSQLStateAndMessage(err)
	if hasCode {
		switch code {
		case "3D000", "55000", "42501":
			return true
		case "28000":
			return isPostgresDatabaseScopedHBAError(message)
		case "08P01":
			return isPostgresMissingDatabaseMessage(message)
		default:
			return false
		}
	}
	return isPostgresMissingDatabaseMessage(message)
}

func isPostgresDatabaseScopedHBAError(message string) bool {
	lower := strings.ToLower(strings.TrimSpace(message))
	if !strings.Contains(lower, "no pg_hba.conf entry") || !strings.Contains(lower, "database") {
		return false
	}
	// SSL mode rejections (e.g. hostnossl vs SSL on) apply to every candidate DB;
	// stop probing template1/<user> so SSL-preferred can fall back to plaintext immediately.
	if strings.Contains(lower, "ssl on") || strings.Contains(lower, "ssl off") || strings.Contains(lower, "no encryption") {
		return false
	}
	return true
}

func isPostgresMissingDatabaseMessage(message string) bool {
	lower := strings.ToLower(strings.TrimSpace(message))
	if lower == "" {
		return false
	}
	if strings.Contains(lower, "no such database") {
		return true
	}
	if strings.Contains(lower, "database") && strings.Contains(lower, "does not exist") {
		return true
	}
	if strings.Contains(lower, "permission denied for database") {
		return true
	}
	if strings.Contains(lower, "is not currently accepting connections") {
		return true
	}
	return isPostgresDatabaseScopedHBAError(lower)
}

// foldASCIIIdentifierLower mirrors PostgreSQL downcase_identifier: only ASCII
// A-Z bytes are folded to lowercase, leaving non-ASCII characters intact.
func foldASCIIIdentifierLower(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch >= 'A' && ch <= 'Z' {
			ch += 'a' - 'A'
		}
		b.WriteByte(ch)
	}
	return b.String()
}

// formatPostgresSetSearchPathSQL converts a PostgreSQL search_path list into a
// safe single-statement `SET search_path TO ...` command with every schema name
// quoted as a PostgreSQL identifier so arbitrary user input cannot inject SQL.
func formatPostgresSetSearchPathSQL(rawSearchPath string) (string, error) {
	trimmed := strings.TrimSpace(rawSearchPath)
	if trimmed == "" {
		return "", nil
	}
	if strings.ContainsRune(trimmed, '\x00') {
		return "", fmt.Errorf("无效的 search_path：包含空字符")
	}

	entries, err := parsePostgresSearchPathEntries(trimmed)
	if err != nil {
		return "", err
	}
	if len(entries) == 0 {
		return "", fmt.Errorf("无效的 search_path：未解析到有效 schema 名称")
	}

	quoted := make([]string, 0, len(entries))
	for _, entry := range entries {
		escaped := strings.ReplaceAll(entry, `"`, `""`)
		quoted = append(quoted, `"`+escaped+`"`)
	}
	return "SET search_path TO " + strings.Join(quoted, ", "), nil
}

func parsePostgresSearchPathEntries(raw string) ([]string, error) {
	var entries []string
	var token strings.Builder
	inQuote := false
	wasQuoted := false

	flush := func() error {
		part := token.String()
		token.Reset()
		if wasQuoted {
			if part == "" {
				return fmt.Errorf("无效的 search_path：包含空的双引号 schema 名称")
			}
			entries = append(entries, part)
			wasQuoted = false
			return nil
		}
		trimmed := strings.TrimSpace(part)
		if trimmed == "" {
			return fmt.Errorf("无效的 search_path：包含空的 schema 名称")
		}
		entries = append(entries, foldASCIIIdentifierLower(trimmed))
		return nil
	}

	for i := 0; i < len(raw); i++ {
		ch := raw[i]
		if inQuote {
			if ch == '"' {
				if i+1 < len(raw) && raw[i+1] == '"' {
					token.WriteByte('"')
					i++
					continue
				}
				inQuote = false
				continue
			}
			token.WriteByte(ch)
			continue
		}

		switch ch {
		case '"':
			if strings.TrimSpace(token.String()) != "" || wasQuoted {
				return nil, fmt.Errorf("无效的 search_path：引号位置非法")
			}
			token.Reset()
			inQuote = true
			wasQuoted = true
		case ',':
			if err := flush(); err != nil {
				return nil, err
			}
		default:
			if wasQuoted {
				if ch != ' ' && ch != '\t' && ch != '\r' && ch != '\n' {
					return nil, fmt.Errorf("无效的 search_path：引号后存在非法字符")
				}
				continue
			}
			token.WriteByte(ch)
		}
	}

	if inQuote {
		return nil, fmt.Errorf("无效的 search_path：存在未闭合的双引号")
	}
	if err := flush(); err != nil {
		return nil, err
	}
	return entries, nil
}

func (p *PostgresDB) openAndVerifyDatabase(attemptConfig connection.ConnectionConfig, dsn string) (string, bool, error) {
	p.readOnlySessionFallback = false
	dbConn, err := openPostgresDB("postgres", dsn)
	if err != nil {
		return "打开连接失败", false, err
	}
	configureSQLConnectionPool(dbConn, "postgres", attemptConfig)
	p.conn = dbConn

	explicitSearchPathHandled, err := p.verifyDatabaseConnection(attemptConfig, dsn)
	if err != nil {
		return "验证失败", false, err
	}
	return "", explicitSearchPathHandled, nil
}

func (p *PostgresDB) verifyDatabaseConnection(attemptConfig connection.ConnectionConfig, dsn string) (bool, error) {
	pingErr := p.Ping()
	if pingErr == nil {
		return false, nil
	}
	if p.conn != nil {
		_ = p.conn.Close()
		p.conn = nil
	}

	currentDSN := dsn
	stripReadOnly := false
	explicitSearchPath := ""
	handledSearchPath := false

	// PgBouncer rejects one unsupported startup parameter per handshake; allow
	// up to two fallback passes so a read-only connection with explicit
	// search_path can degrade both default_transaction_read_only and search_path.
	for attempt := 0; attempt < 2; attempt++ {
		if attemptConfig.ReadOnly && !stripReadOnly &&
			postgresDSNParam(currentDSN, "default_transaction_read_only") != "" &&
			isPostgresUnsupportedStartupParamError(pingErr, "default_transaction_read_only") {
			stripReadOnly = true
			logger.Warnf("PostgreSQL 服务端不支持启动参数 default_transaction_read_only，自动降级为会话级只读设置（数据库=%s）：%v", attemptConfig.Database, pingErr)
		} else if !handledSearchPath &&
			postgresDSNHasExplicitSearchPath(currentDSN) &&
			isPostgresUnsupportedStartupParamError(pingErr, "search_path") {
			explicitSearchPath = postgresDSNSearchPath(currentDSN)
			handledSearchPath = true
			logger.Warnf("PostgreSQL 服务端不支持启动参数 search_path，自动降级为会话级 SET search_path（数据库=%s）：%v", attemptConfig.Database, pingErr)
		} else {
			return false, pingErr
		}

		nextDSN, stmts, err := buildPostgresSessionFallbackPlan(currentDSN, stripReadOnly, explicitSearchPath)
		if err != nil {
			return false, fmt.Errorf("构造降级会话初始化连接失败: %w", err)
		}
		currentDSN = nextDSN
		pingErr = p.openAndPingSessionInitDB(attemptConfig, currentDSN, stmts)
		if pingErr == nil {
			p.readOnlySessionFallback = stripReadOnly
			if handledSearchPath {
				logger.Infof("PostgreSQL 已降级通过会话级 SET search_path 配置显式 search_path：%s", explicitSearchPath)
			}
			return handledSearchPath, nil
		}
	}
	return false, pingErr
}

func buildPostgresSessionFallbackPlan(baseDSN string, enforceReadOnly bool, searchPath string) (string, []string, error) {
	var stripKeys []string
	var statements []string
	if enforceReadOnly {
		stripKeys = append(stripKeys, "default_transaction_read_only")
		statements = append(statements, postgresSetReadOnlySessionSQL)
	}
	if strings.TrimSpace(searchPath) != "" {
		stripKeys = append(stripKeys, "search_path")
		stmt, err := formatPostgresSetSearchPathSQL(searchPath)
		if err != nil {
			return "", nil, err
		}
		statements = append(statements, stmt)
	}
	cleanDSN, err := postgresDSNWithoutParams(baseDSN, stripKeys...)
	if err != nil {
		return "", nil, err
	}
	return cleanDSN, statements, nil
}

func (p *PostgresDB) openAndPingSessionInitDB(config connection.ConnectionConfig, cleanDSN string, statements []string) error {
	sessionDB, err := openPostgresSessionInitDB(cleanDSN, statements)
	if err != nil {
		return fmt.Errorf("降级打开会话级初始化连接失败: %w", err)
	}
	configureSQLConnectionPool(sessionDB, "postgres", config)
	applySQLSearchPathPoolLifetimeCap(sessionDB, config)
	p.conn = sessionDB
	if err := p.Ping(); err != nil {
		_ = sessionDB.Close()
		p.conn = nil
		return fmt.Errorf("验证降级会话级初始化连接失败: %w", err)
	}
	return nil
}

func (p *PostgresDB) degradeAutoSearchPathToSession(config connection.ConnectionConfig, baseDSN string, searchPathSQL string, startupErr error) error {
	oldConn := p.conn
	if startupErr != nil {
		logger.Warnf("PostgreSQL 服务端不支持启动参数 search_path，自动降级为会话级 SET search_path（数据库=%s）：%v", config.Database, startupErr)
	}

	cleanDSN, statements, err := buildPostgresSessionFallbackPlan(baseDSN, p.readOnlySessionFallback, searchPathSQL)
	if err != nil {
		logger.Warnf("PostgreSQL 会话级 SET search_path 初始化器创建失败，沿用服务端默认 search_path：%v", err)
		return nil
	}
	sessionDB, err := openPostgresSessionInitDB(cleanDSN, statements)
	if err != nil {
		logger.Warnf("PostgreSQL 会话级 SET search_path 初始化器创建失败，沿用服务端默认 search_path：%v", err)
		return nil
	}
	configureSQLConnectionPool(sessionDB, "postgres", config)
	applySQLSearchPathPoolLifetimeCap(sessionDB, config)
	p.conn = sessionDB
	if err := p.Ping(); err != nil {
		_ = sessionDB.Close()
		p.conn = oldConn
		logger.Warnf("PostgreSQL 降级执行会话级 SET search_path 失败，沿用服务端默认 search_path：%v", err)
		return nil
	}

	_ = oldConn.Close()
	logger.Infof("PostgreSQL 已降级通过会话级 SET search_path 配置 search_path：%s", searchPathSQL)
	return nil
}
