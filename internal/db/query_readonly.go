package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// ReadOnlyQueryContexter executes a query within a database-enforced read-only
// transaction. Implementations must fail closed when that boundary is unavailable.
type ReadOnlyQueryContexter interface {
	QueryReadOnlyContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error)
}

// ReadOnlyQueryArgsContexter executes a parameterized query within a
// database-enforced read-only transaction.
type ReadOnlyQueryArgsContexter interface {
	QueryReadOnlyContextWithArgs(ctx context.Context, query string, args []any) ([]map[string]interface{}, []string, error)
}

const sqliteReadOnlyCleanupTimeout = 5 * time.Second

var (
	_ ReadOnlyQueryContexter     = (*PostgresDB)(nil)
	_ ReadOnlyQueryArgsContexter = (*PostgresDB)(nil)
)

// QueryReadOnlyContext keeps both execution and scanning in a read-only transaction.
func (p *PostgresDB) QueryReadOnlyContext(ctx context.Context, query string) ([]map[string]interface{}, []string, error) {
	return querySQLReadOnlyContext(ctx, p.conn, query)
}

// QueryReadOnlyContextWithArgs executes a parameterized query inside a read-only transaction.
func (p *PostgresDB) QueryReadOnlyContextWithArgs(ctx context.Context, query string, args []any) ([]map[string]interface{}, []string, error) {
	return querySQLReadOnlyContextWithArgs(ctx, p.conn, "", query, args)
}

func querySQLReadOnlyContext(ctx context.Context, conn *sql.DB, query string) ([]map[string]interface{}, []string, error) {
	return querySQLReadOnlyContextWithArgs(ctx, conn, "", query, nil)
}

func querySQLReadOnlyContextWithArgs(ctx context.Context, conn *sql.DB, dialect string, query string, args []any) (data []map[string]interface{}, fields []string, err error) {
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	if conn == nil {
		return nil, nil, errors.New("connection not open")
	}
	tx, err := conn.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, nil, fmt.Errorf("begin read-only transaction: %w", err)
	}
	// Always roll back, including after successful reads and budget truncation.
	// database/sql may already have rolled back a canceled transaction.
	defer func() {
		if contextErr := ctx.Err(); contextErr != nil {
			err = errors.Join(err, contextErr)
		}
		if rollbackErr := tx.Rollback(); rollbackErr != nil && !(errors.Is(rollbackErr, sql.ErrTxDone) && ctx.Err() != nil) {
			err = errors.Join(err, fmt.Errorf("rollback read-only transaction: %w", rollbackErr))
		}
		if err != nil {
			data, fields = nil, nil
		}
	}()
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, nil, fmt.Errorf("query read-only transaction: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil {
			err = errors.Join(err, fmt.Errorf("close read-only rows: %w", closeErr))
		}
	}()
	if dialect == "" {
		data, fields, err = scanRowsContext(ctx, rows)
	} else {
		data, fields, err = scanRowsForDialectContext(ctx, rows, dialect)
	}
	if err != nil {
		err = fmt.Errorf("scan read-only rows: %w", err)
	}
	return data, fields, err
}

// querySQLiteReadOnlyContextWithArgs enforces engine-level read-only execution
// on SQLite using PRAGMA query_only = ON on a pinned connection and an
// unconditionally rolled-back transaction (modernc.org/sqlite ignores
// sql.TxOptions.ReadOnly).
func querySQLiteReadOnlyContextWithArgs(ctx context.Context, pool *sql.DB, query string, args []any) (data []map[string]interface{}, fields []string, err error) {
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	if err := ensureSingleSQLiteReadOnlyStatement(query); err != nil {
		return nil, nil, err
	}
	if pool == nil {
		return nil, nil, errors.New("connection not open")
	}
	conn, err := pool.Conn(ctx)
	if err != nil {
		return nil, nil, fmt.Errorf("acquire sqlite read-only connection: %w", err)
	}
	queryOnlyEnabled := false
	defer func() {
		if queryOnlyEnabled {
			cleanupCtx, cancel := context.WithTimeout(context.Background(), sqliteReadOnlyCleanupTimeout)
			defer cancel()
			if _, resetErr := conn.ExecContext(cleanupCtx, "PRAGMA query_only = OFF"); resetErr != nil {
				err = errors.Join(err, fmt.Errorf("reset sqlite query_only: %w", resetErr))
			}
		}
		if closeErr := conn.Close(); closeErr != nil {
			err = errors.Join(err, fmt.Errorf("close sqlite read-only connection: %w", closeErr))
		}
		if err != nil {
			data, fields = nil, nil
		}
	}()

	if _, err := conn.ExecContext(ctx, "PRAGMA query_only = ON"); err != nil {
		return nil, nil, fmt.Errorf("enable sqlite query_only: %w", err)
	}
	queryOnlyEnabled = true

	tx, err := conn.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, nil, fmt.Errorf("begin sqlite read-only transaction: %w", err)
	}
	defer func() {
		if contextErr := ctx.Err(); contextErr != nil {
			err = errors.Join(err, contextErr)
		}
		if rollbackErr := tx.Rollback(); rollbackErr != nil && !(errors.Is(rollbackErr, sql.ErrTxDone) && ctx.Err() != nil) {
			err = errors.Join(err, fmt.Errorf("rollback sqlite read-only transaction: %w", rollbackErr))
		}
		if err != nil {
			data, fields = nil, nil
		}
	}()

	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, nil, fmt.Errorf("query sqlite read-only transaction: %w", err)
	}
	data, fields, scanErr := scanRowsContext(ctx, rows)
	closeErr := rows.Close()
	if scanErr != nil {
		return nil, nil, errors.Join(fmt.Errorf("scan sqlite read-only rows: %w", scanErr), closeErr)
	}
	if closeErr != nil {
		return nil, nil, fmt.Errorf("close sqlite read-only rows: %w", closeErr)
	}
	// Verify PRAGMA query_only was not disabled by the executed query (e.g. a
	// direct caller passing `PRAGMA query_only = OFF`).
	var queryOnlyState int
	if checkErr := tx.QueryRowContext(ctx, "PRAGMA query_only").Scan(&queryOnlyState); checkErr != nil {
		return nil, nil, fmt.Errorf("verify sqlite query_only: %w", checkErr)
	}
	if queryOnlyState != 1 {
		return nil, nil, errors.New("sqlite read-only mode was disabled during query")
	}
	return data, fields, nil
}

// ensureSingleSQLiteReadOnlyStatement blocks multi-statement scripts and
// transaction/PRAGMA control escapes before modernc.org/sqlite can execute a
// semicolon-chained sequence such as `COMMIT; PRAGMA query_only = OFF; DELETE ...`.
func ensureSingleSQLiteReadOnlyStatement(query string) error {
	pos := skipSQLiteTrivia(query, 0)
	if pos >= len(query) {
		return errors.New("sqlite read-only query is empty")
	}
	firstKeyword, _ := nextSQLiteWord(query, pos)
	switch firstKeyword {
	case "begin", "commit", "end", "rollback", "savepoint", "release", "attach", "detach":
		return fmt.Errorf("sqlite read-only query does not allow %s", firstKeyword)
	}
	for pos < len(query) {
		if next, ok := skipSQLiteTokenOrTrivia(query, pos); ok {
			pos = next
			continue
		}
		if query[pos] == ';' {
			if rest := skipSQLiteTrivia(query, pos+1); rest < len(query) {
				return errors.New("sqlite read-only query accepts a single statement")
			}
			return nil
		}
		pos++
	}
	return nil
}

func skipSQLiteTrivia(text string, start int) int {
	pos := start
	for pos < len(text) {
		switch {
		case text[pos] == ' ' || text[pos] == '\t' || text[pos] == '\r' || text[pos] == '\n' || text[pos] == '\f':
			pos++
		case strings.HasPrefix(text[pos:], "--"):
			nl := strings.IndexByte(text[pos:], '\n')
			if nl < 0 {
				return len(text)
			}
			pos += nl + 1
		case strings.HasPrefix(text[pos:], "/*"):
			end := strings.Index(text[pos+2:], "*/")
			if end < 0 {
				return len(text)
			}
			pos += end + 4
		default:
			return pos
		}
	}
	return pos
}

func skipSQLiteTokenOrTrivia(text string, start int) (int, bool) {
	if next := skipSQLiteTrivia(text, start); next != start {
		return next, true
	}
	if start >= len(text) {
		return start, false
	}
	switch text[start] {
	case '\'', '"', '`':
		delim := text[start]
		pos := start + 1
		for pos < len(text) {
			if text[pos] == delim {
				if pos+1 < len(text) && text[pos+1] == delim {
					pos += 2
					continue
				}
				return pos + 1, true
			}
			pos++
		}
		return len(text), true
	case '[':
		end := strings.IndexByte(text[start+1:], ']')
		if end < 0 {
			return len(text), true
		}
		return start + 1 + end + 1, true
	default:
		return start, false
	}
}

func nextSQLiteWord(text string, start int) (string, int) {
	pos := skipSQLiteTrivia(text, start)
	end := pos
	for end < len(text) {
		ch := text[end]
		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '_' {
			end++
			continue
		}
		break
	}
	return strings.ToLower(text[pos:end]), end
}
