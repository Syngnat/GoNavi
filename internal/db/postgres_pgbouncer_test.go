package db

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"

	"GoNavi-Wails/internal/connection"

	"github.com/lib/pq"
)

type fakePgBouncerConfig struct {
	allowedDatabases        map[string]bool
	userSchemas             []string
	rejectStartupSearchPath bool
	rejectStartupReadOnly   bool
	rejectStartupParamName  string
	rejectAuth              bool
	rejectSetSearchPath     bool
	rejectSetReadOnly       bool
}

type fakePgBouncerServer struct {
	listener net.Listener
	cfg      fakePgBouncerConfig

	mu                  sync.Mutex
	attemptedDatabases  []string
	startupSearchPaths  []string
	setSearchPathStmts  []string
	setReadOnlyStmts    []string
	successfulConnCount int
}

func startFakePgBouncerServer(t *testing.T, cfg fakePgBouncerConfig) (*fakePgBouncerServer, string, int) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen fake pgbouncer: %v", err)
	}
	srv := &fakePgBouncerServer{
		listener: ln,
		cfg:      cfg,
	}
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			conn, acceptErr := ln.Accept()
			if acceptErr != nil {
				return
			}
			wg.Add(1)
			go func(c net.Conn) {
				defer wg.Done()
				defer c.Close()
				srv.handleConn(c)
			}(conn)
		}
	}()
	t.Cleanup(func() {
		_ = ln.Close()
		wg.Wait()
	})
	host, portStr, err := net.SplitHostPort(ln.Addr().String())
	if err != nil {
		t.Fatalf("split fake pgbouncer addr: %v", err)
	}
	port, err := strconv.Atoi(portStr)
	if err != nil {
		t.Fatalf("parse fake pgbouncer port: %v", err)
	}
	return srv, host, port
}

func (s *fakePgBouncerServer) handleConn(conn net.Conn) {
	reader := bufio.NewReader(conn)
	params, ok := readPGStartupParams(reader, conn)
	if !ok {
		return
	}

	dbName := params["database"]
	s.mu.Lock()
	s.attemptedDatabases = append(s.attemptedDatabases, dbName)
	if sp := params["search_path"]; sp != "" {
		s.startupSearchPaths = append(s.startupSearchPaths, sp)
	}
	s.mu.Unlock()

	if len(s.cfg.allowedDatabases) > 0 && !s.cfg.allowedDatabases[dbName] {
		_ = writePGErrorResponse(conn, "08P01", "no such database: "+dbName)
		return
	}
	if s.cfg.rejectStartupParamName != "" && params[s.cfg.rejectStartupParamName] != "" {
		_ = writePGErrorResponse(conn, "08P01", "unsupported startup parameter: "+s.cfg.rejectStartupParamName)
		return
	}
	if s.cfg.rejectStartupReadOnly && params["default_transaction_read_only"] != "" {
		_ = writePGErrorResponse(conn, "08P01", "unsupported startup parameter: default_transaction_read_only")
		return
	}
	if s.cfg.rejectStartupSearchPath && params["search_path"] != "" {
		_ = writePGErrorResponse(conn, "08P01", "unsupported startup parameter: search_path")
		return
	}
	if s.cfg.rejectAuth {
		_ = writePGErrorResponse(conn, "28P01", fmt.Sprintf(`password authentication failed for user "%s"`, params["user"]))
		return
	}

	s.mu.Lock()
	s.successfulConnCount++
	s.mu.Unlock()

	if err := writePGStartupReady(conn); err != nil {
		return
	}

	activeSearchPath := params["search_path"]
	if activeSearchPath == "" {
		activeSearchPath = `"$user", public`
	}

	for {
		msgType, err := reader.ReadByte()
		if err != nil {
			return
		}
		var length int32
		if err := binary.Read(reader, binary.BigEndian, &length); err != nil || length < 4 {
			return
		}
		payload := make([]byte, length-4)
		if _, err := io.ReadFull(reader, payload); err != nil {
			return
		}
		switch msgType {
		case 'X':
			return
		case 'Q':
			query := strings.TrimSpace(strings.TrimRight(string(payload), "\x00"))
			lower := strings.ToLower(query)
			switch {
			case query == "" || query == ";":
				_ = writePGEmptyQuery(conn)
			case strings.HasPrefix(lower, "set default_transaction_read_only"):
				if s.cfg.rejectSetReadOnly {
					_ = writePGErrorResponse(conn, "0A000", "SET default_transaction_read_only is not supported")
					_ = writePGReadyForQuery(conn)
					continue
				}
				s.mu.Lock()
				s.setReadOnlyStmts = append(s.setReadOnlyStmts, query)
				s.mu.Unlock()
				_ = writePGCommandComplete(conn, "SET")
				_ = writePGReadyForQuery(conn)
			case strings.HasPrefix(lower, "set search_path"):
				if s.cfg.rejectSetSearchPath {
					_ = writePGErrorResponse(conn, "0A000", "SET search_path is not supported")
					_ = writePGReadyForQuery(conn)
					continue
				}
				s.mu.Lock()
				s.setSearchPathStmts = append(s.setSearchPathStmts, query)
				s.mu.Unlock()
				if idx := strings.Index(lower, " to "); idx >= 0 {
					activeSearchPath = strings.TrimSpace(query[idx+4:])
				} else if idx := strings.Index(lower, "="); idx >= 0 {
					activeSearchPath = strings.TrimSpace(query[idx+1:])
				}
				_ = writePGCommandComplete(conn, "SET")
				_ = writePGReadyForQuery(conn)
			case strings.Contains(lower, "from pg_namespace"):
				rows := make([]string, 0, len(s.cfg.userSchemas))
				rows = append(rows, s.cfg.userSchemas...)
				_ = writePGSingleTextColumnRows(conn, "nspname", rows)
			case lower == "show search_path":
				_ = writePGSingleTextColumnRows(conn, "search_path", []string{activeSearchPath})
			default:
				_ = writePGEmptyQuery(conn)
			}
		default:
			return
		}
	}
}

func readPGStartupParams(reader *bufio.Reader, conn net.Conn) (map[string]string, bool) {
	for {
		var length int32
		if err := binary.Read(reader, binary.BigEndian, &length); err != nil || length < 8 {
			return nil, false
		}
		var code int32
		if err := binary.Read(reader, binary.BigEndian, &code); err != nil {
			return nil, false
		}
		if code == 80877103 {
			// SSLRequest: decline TLS so lib/pq proceeds in plaintext when sslmode allows it.
			if _, err := conn.Write([]byte{'N'}); err != nil {
				return nil, false
			}
			continue
		}
		if code != 196608 {
			return nil, false
		}
		rest := make([]byte, length-8)
		if _, err := io.ReadFull(reader, rest); err != nil {
			return nil, false
		}
		parts := strings.Split(string(rest), "\x00")
		params := make(map[string]string)
		for i := 0; i+1 < len(parts); i += 2 {
			if parts[i] == "" {
				break
			}
			params[parts[i]] = parts[i+1]
		}
		return params, true
	}
}

func writePGMessage(w io.Writer, msgType byte, body []byte) error {
	header := make([]byte, 5)
	header[0] = msgType
	binary.BigEndian.PutUint32(header[1:], uint32(4+len(body)))
	if _, err := w.Write(header); err != nil {
		return err
	}
	if len(body) > 0 {
		_, err := w.Write(body)
		return err
	}
	return nil
}

func writePGErrorResponse(w io.Writer, code string, message string) error {
	var body []byte
	body = append(body, 'S')
	body = append(body, "ERROR\x00"...)
	body = append(body, 'V')
	body = append(body, "ERROR\x00"...)
	body = append(body, 'C')
	body = append(body, code+"\x00"...)
	body = append(body, 'M')
	body = append(body, message+"\x00"...)
	body = append(body, 0)
	return writePGMessage(w, 'E', body)
}

func writePGStartupReady(w io.Writer) error {
	var authOK [4]byte
	if err := writePGMessage(w, 'R', authOK[:]); err != nil {
		return err
	}
	if err := writePGMessage(w, 'S', []byte("server_version\x0016.2\x00")); err != nil {
		return err
	}
	if err := writePGMessage(w, 'S', []byte("standard_conforming_strings\x00on\x00")); err != nil {
		return err
	}
	return writePGReadyForQuery(w)
}

func writePGReadyForQuery(w io.Writer) error {
	return writePGMessage(w, 'Z', []byte{'I'})
}

func writePGEmptyQuery(w io.Writer) error {
	if err := writePGMessage(w, 'I', nil); err != nil {
		return err
	}
	return writePGReadyForQuery(w)
}

func writePGCommandComplete(w io.Writer, tag string) error {
	return writePGMessage(w, 'C', append([]byte(tag), 0))
}

func writePGSingleTextColumnRows(w io.Writer, colName string, values []string) error {
	var desc []byte
	desc = binary.BigEndian.AppendUint16(desc, 1)
	desc = append(desc, colName...)
	desc = append(desc, 0)
	desc = binary.BigEndian.AppendUint32(desc, 0)  // table OID
	desc = binary.BigEndian.AppendUint16(desc, 0)  // column attr
	desc = binary.BigEndian.AppendUint32(desc, 25) // text OID
	desc = binary.BigEndian.AppendUint16(desc, 0xffff)
	desc = binary.BigEndian.AppendUint32(desc, 0xffffffff)
	desc = binary.BigEndian.AppendUint16(desc, 0) // text format
	if err := writePGMessage(w, 'T', desc); err != nil {
		return err
	}
	for _, value := range values {
		var row []byte
		row = binary.BigEndian.AppendUint16(row, 1)
		row = binary.BigEndian.AppendUint32(row, uint32(len(value)))
		row = append(row, value...)
		if err := writePGMessage(w, 'D', row); err != nil {
			return err
		}
	}
	if err := writePGCommandComplete(w, fmt.Sprintf("SELECT %d", len(values))); err != nil {
		return err
	}
	return writePGReadyForQuery(w)
}

func (s *fakePgBouncerServer) snapshot() (attemptedDBs []string, startupPaths []string, setStmts []string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.attemptedDatabases...),
		append([]string(nil), s.startupSearchPaths...),
		append([]string(nil), s.setSearchPathStmts...)
}

func TestPostgresConnectPgBouncerDegradesAutoSearchPathToSetStatement(t *testing.T) {
	srv, host, port := startFakePgBouncerServer(t, fakePgBouncerConfig{
		allowedDatabases:        map[string]bool{"postgres": true},
		userSchemas:             []string{"Tenant.Schema", "analytics"},
		rejectStartupSearchPath: true,
	})

	client := &PostgresDB{}
	err := client.Connect(connection.ConnectionConfig{
		Type:     "postgres",
		Host:     host,
		Port:     port,
		User:     "bi_user",
		Password: "secret",
		Database: "",
		SSLMode:  "disable",
	})
	if err != nil {
		t.Fatalf("Connect behind PgBouncer should degrade search_path and succeed, got: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	// Acquire two concurrent physical connections to ensure every pooled connection runs SET search_path.
	first, err := client.conn.Conn(context.Background())
	if err != nil {
		t.Fatalf("acquire first physical conn: %v", err)
	}
	t.Cleanup(func() { _ = first.Close() })
	second, err := client.conn.Conn(context.Background())
	if err != nil {
		t.Fatalf("acquire second physical conn: %v", err)
	}
	t.Cleanup(func() { _ = second.Close() })

	const wantSearchPath = `"Tenant.Schema", "analytics", "public"`

	var gotFirst, gotSecond string
	if err := first.QueryRowContext(context.Background(), "SHOW search_path").Scan(&gotFirst); err != nil {
		t.Fatalf("SHOW search_path on first conn: %v", err)
	}
	if err := second.QueryRowContext(context.Background(), "SHOW search_path").Scan(&gotSecond); err != nil {
		t.Fatalf("SHOW search_path on second conn: %v", err)
	}
	if gotFirst != wantSearchPath || gotSecond != wantSearchPath {
		t.Fatalf("SHOW search_path mismatch: first=%q second=%q want=%q", gotFirst, gotSecond, wantSearchPath)
	}

	attemptedDBs, _, setStmts := srv.snapshot()
	for _, dbName := range attemptedDBs {
		if dbName == "template1" || dbName == "bi_user" {
			t.Fatalf("should not probe fallback database %q when postgres is available; attempted=%v", dbName, attemptedDBs)
		}
	}
	if len(setStmts) < 2 {
		t.Fatalf("expected SET search_path on at least 2 physical connections, got %v", setStmts)
	}
}

func TestPostgresConnectPgBouncerDegradesExplicitSearchPathToSetStatement(t *testing.T) {
	srv, host, port := startFakePgBouncerServer(t, fakePgBouncerConfig{
		allowedDatabases:        map[string]bool{"postgres": true},
		userSchemas:             []string{"public", "sales"},
		rejectStartupSearchPath: true,
	})

	client := &PostgresDB{}
	err := client.Connect(connection.ConnectionConfig{
		Type:             "postgres",
		Host:             host,
		Port:             port,
		User:             "bi_user",
		Password:         "secret",
		Database:         "postgres",
		SSLMode:          "disable",
		ConnectionParams: `search_path="sales","public"`,
	})
	if err != nil {
		t.Fatalf("Connect with explicit search_path behind PgBouncer should succeed, got: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	var got string
	if err := client.conn.QueryRowContext(context.Background(), "SHOW search_path").Scan(&got); err != nil {
		t.Fatalf("SHOW search_path: %v", err)
	}
	const want = `"sales", "public"`
	if got != want {
		t.Fatalf("explicit search_path = %q, want %q", got, want)
	}
	_, _, setStmts := srv.snapshot()
	if len(setStmts) == 0 {
		t.Fatal("expected SET search_path statement for explicit search_path fallback")
	}
}

func TestPostgresConnectBlankDatabaseDoesNotPolluteNonDatabaseErrorsWithTemplateFallback(t *testing.T) {
	tests := []struct {
		name           string
		cfg            fakePgBouncerConfig
		connParams     string
		wantErrContain string
	}{
		{
			name: "authentication failure stops before template1",
			cfg: fakePgBouncerConfig{
				allowedDatabases: map[string]bool{"postgres": true},
				rejectAuth:       true,
			},
			wantErrContain: "password authentication failed",
		},
		{
			name: "unsupported non-search_path startup parameter stops before template1",
			cfg: fakePgBouncerConfig{
				allowedDatabases:       map[string]bool{"postgres": true},
				rejectStartupParamName: "options",
			},
			connParams:     "options=-c%20statement_timeout%3D5000",
			wantErrContain: "unsupported startup parameter: options",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv, host, port := startFakePgBouncerServer(t, tt.cfg)
			client := &PostgresDB{}
			err := client.Connect(connection.ConnectionConfig{
				Type:             "postgres",
				Host:             host,
				Port:             port,
				User:             "bi_user",
				Password:         "wrong",
				Database:         "",
				SSLMode:          "disable",
				ConnectionParams: tt.connParams,
			})
			if err == nil {
				t.Fatal("expected Connect error, got nil")
			}
			if !strings.Contains(err.Error(), tt.wantErrContain) {
				t.Fatalf("error = %q, want substring %q", err.Error(), tt.wantErrContain)
			}
			if strings.Contains(err.Error(), "no such database: template1") || strings.Contains(err.Error(), "no such database: bi_user") {
				t.Fatalf("non-database error must not be polluted by template1/user fallback: %q", err.Error())
			}
			attemptedDBs, _, _ := srv.snapshot()
			if len(attemptedDBs) != 1 || attemptedDBs[0] != "postgres" {
				t.Fatalf("attempted databases = %v, want only [postgres]", attemptedDBs)
			}
		})
	}
}

func TestPostgresConnectBlankDatabaseFallsBackWhenPrimaryDatabaseMissing(t *testing.T) {
	srv, host, port := startFakePgBouncerServer(t, fakePgBouncerConfig{
		allowedDatabases:        map[string]bool{"bi_user": true},
		userSchemas:             []string{"public"},
		rejectStartupSearchPath: true,
	})

	client := &PostgresDB{}
	err := client.Connect(connection.ConnectionConfig{
		Type:     "postgres",
		Host:     host,
		Port:     port,
		User:     "bi_user",
		Password: "secret",
		Database: "",
		SSLMode:  "disable",
	})
	if err != nil {
		t.Fatalf("expected fallback to user database bi_user to succeed, got: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	attemptedDBs, _, _ := srv.snapshot()
	if len(attemptedDBs) < 3 || attemptedDBs[0] != "postgres" || attemptedDBs[1] != "template1" || attemptedDBs[2] != "bi_user" {
		t.Fatalf("attempted databases = %v, want prefix [postgres template1 bi_user]", attemptedDBs)
	}
}

func TestPostgresConnectPgBouncerAutoSearchPathKeepsDefaultWhenSetAlsoUnsupported(t *testing.T) {
	_, host, port := startFakePgBouncerServer(t, fakePgBouncerConfig{
		allowedDatabases:        map[string]bool{"postgres": true},
		userSchemas:             []string{"analytics"},
		rejectStartupSearchPath: true,
		rejectSetSearchPath:     true,
	})

	client := &PostgresDB{}
	err := client.Connect(connection.ConnectionConfig{
		Type:     "postgres",
		Host:     host,
		Port:     port,
		User:     "bi_user",
		Password: "secret",
		Database: "postgres",
		SSLMode:  "disable",
	})
	if err != nil {
		t.Fatalf("auto search_path should keep server default when both startup param and SET are rejected, got: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })
}

func TestPostgresConnectPgBouncerExplicitSearchPathFailsClosedWhenSetAlsoUnsupported(t *testing.T) {
	_, host, port := startFakePgBouncerServer(t, fakePgBouncerConfig{
		allowedDatabases:        map[string]bool{"postgres": true},
		userSchemas:             []string{"sales"},
		rejectStartupSearchPath: true,
		rejectSetSearchPath:     true,
	})

	client := &PostgresDB{}
	err := client.Connect(connection.ConnectionConfig{
		Type:             "postgres",
		Host:             host,
		Port:             port,
		User:             "bi_user",
		Password:         "secret",
		Database:         "postgres",
		SSLMode:          "disable",
		ConnectionParams: `search_path="sales","public"`,
	})
	if err == nil {
		t.Fatal("explicit search_path must fail closed when both startup param and SET are rejected")
	}
	if !strings.Contains(err.Error(), "SET search_path") {
		t.Fatalf("expected fallback SET search_path error, got: %v", err)
	}
	if errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("unexpected timeout error: %v", err)
	}
}

func TestFormatPostgresSetSearchPathSQL(t *testing.T) {
	tests := []struct {
		name    string
		raw     string
		want    string
		wantErr bool
	}{
		{
			name: "empty returns empty",
			raw:  "   ",
			want: "",
		},
		{
			name: "unquoted schemas fold to lowercase and quote safely",
			raw:  "Sales, public",
			want: `SET search_path TO "sales", "public"`,
		},
		{
			name: "quoted mixed case and dotted schema preserved",
			raw:  `"Tenant.Schema", "My""Schema", public`,
			want: `SET search_path TO "Tenant.Schema", "My""Schema", "public"`,
		},
		{
			name: "dollar user placeholder preserved",
			raw:  `"$user", public`,
			want: `SET search_path TO "$user", "public"`,
		},
		{
			name: "non-ASCII uppercase preserved per PostgreSQL ASCII folding rules",
			raw:  "Schema_Ä, public",
			want: `SET search_path TO "schema_Ä", "public"`,
		},
		{
			name: "semicolon payload stays inside quoted identifier without SQL injection",
			raw:  `public; DROP TABLE users;--`,
			want: `SET search_path TO "public; drop table users;--"`,
		},
		{
			name:    "bare comma rejected",
			raw:     ",",
			wantErr: true,
		},
		{
			name:    "empty comma segment rejected",
			raw:     "sales, , public",
			wantErr: true,
		},
		{
			name:    "unterminated double quote rejected",
			raw:     `"sales, public`,
			wantErr: true,
		},
		{
			name:    "nul byte rejected",
			raw:     "public\x00evil",
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := formatPostgresSetSearchPathSQL(tt.raw)
			if tt.wantErr {
				if err == nil {
					t.Fatalf("formatPostgresSetSearchPathSQL(%q) succeeded with %q, want error", tt.raw, got)
				}
				return
			}
			if err != nil {
				t.Fatalf("formatPostgresSetSearchPathSQL(%q) unexpected error: %v", tt.raw, err)
			}
			if got != tt.want {
				t.Fatalf("formatPostgresSetSearchPathSQL(%q) = %q, want %q", tt.raw, got, tt.want)
			}
		})
	}
}

func TestIsPostgresUnsupportedStartupParamError(t *testing.T) {
	tests := []struct {
		name  string
		err   error
		param string
		want  bool
	}{
		{
			name:  "pgbouncer search_path error string",
			err:   errors.New("pq: unsupported startup parameter: search_path (08P01)"),
			param: "search_path",
			want:  true,
		},
		{
			name:  "other startup parameter does not match search_path",
			err:   errors.New("pq: unsupported startup parameter: options (08P01)"),
			param: "search_path",
			want:  false,
		},
		{
			name:  "generic error does not match",
			err:   errors.New("DSN search_path 初始化失败"),
			param: "search_path",
			want:  false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := isPostgresUnsupportedStartupParamError(tt.err, tt.param); got != tt.want {
				t.Fatalf("isPostgresUnsupportedStartupParamError(%v, %q) = %v, want %v", tt.err, tt.param, got, tt.want)
			}
		})
	}
}

type fakeSQLStateErr struct {
	state string
	msg   string
}

func (e fakeSQLStateErr) Error() string    { return e.msg }
func (e fakeSQLStateErr) SQLState() string { return e.state }

func TestShouldTryNextPostgresDatabase(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want bool
	}{
		{
			name: "pq 3D000 missing database",
			err:  &pq.Error{Code: "3D000", Message: `database "postgres" does not exist`},
			want: true,
		},
		{
			name: "pq 28000 database-scoped pg_hba rejection",
			err:  &pq.Error{Code: "28000", Message: `no pg_hba.conf entry for host "10.0.0.1", user "bi_user", database "postgres"`},
			want: true,
		},
		{
			name: "pq 28000 SSL mode pg_hba rejection does not probe template1",
			err:  &pq.Error{Code: "28000", Message: `no pg_hba.conf entry for host "10.0.0.1", user "bi_user", database "postgres", SSL on`},
			want: false,
		},
		{
			name: "pq 28000 ident auth failure does not probe template1",
			err:  &pq.Error{Code: "28000", Message: `Ident authentication failed for user "bi_user"`},
			want: false,
		},
		{
			name: "pq 08P01 unsupported startup parameter does not probe template1",
			err:  &pq.Error{Code: "08P01", Message: "unsupported startup parameter: search_path"},
			want: false,
		},
		{
			name: "gaussdb-like SQLState 3D000 localized message triggers fallback",
			err:  fakeSQLStateErr{state: "3D000", msg: "数据库 postgres 不存在"},
			want: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := shouldTryNextPostgresDatabase(tt.err); got != tt.want {
				t.Fatalf("shouldTryNextPostgresDatabase(%v) = %v, want %v", tt.err, got, tt.want)
			}
		})
	}
}

func TestPostgresConnectPgBouncerReadOnlyDegradesBothReadOnlyAndSearchPath(t *testing.T) {
	srv, host, port := startFakePgBouncerServer(t, fakePgBouncerConfig{
		allowedDatabases:        map[string]bool{"postgres": true},
		userSchemas:             []string{"analytics"},
		rejectStartupReadOnly:   true,
		rejectStartupSearchPath: true,
	})

	client := &PostgresDB{}
	err := client.Connect(connection.ConnectionConfig{
		Type:     "postgres",
		Host:     host,
		Port:     port,
		User:     "bi_user",
		Password: "secret",
		Database: "postgres",
		SSLMode:  "disable",
		ReadOnly: true,
	})
	if err != nil {
		t.Fatalf("read-only Connect behind PgBouncer should degrade both startup params and succeed, got: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	var gotPath string
	if err := client.conn.QueryRowContext(context.Background(), "SHOW search_path").Scan(&gotPath); err != nil {
		t.Fatalf("SHOW search_path: %v", err)
	}
	if gotPath != `"analytics", "public"` {
		t.Fatalf("SHOW search_path = %q, want %q", gotPath, `"analytics", "public"`)
	}

	srv.mu.Lock()
	readOnlyCount := len(srv.setReadOnlyStmts)
	searchPathCount := len(srv.setSearchPathStmts)
	srv.mu.Unlock()
	if readOnlyCount == 0 || searchPathCount == 0 {
		t.Fatalf("expected both SET default_transaction_read_only and SET search_path, got readOnly=%d searchPath=%d", readOnlyCount, searchPathCount)
	}
}

func TestPostgresConnectPgBouncerReadOnlyExplicitSearchPathFailsClosedWhenSetReadOnlyRejected(t *testing.T) {
	_, host, port := startFakePgBouncerServer(t, fakePgBouncerConfig{
		allowedDatabases:        map[string]bool{"postgres": true},
		rejectStartupReadOnly:   true,
		rejectStartupSearchPath: true,
		rejectSetReadOnly:       true,
	})

	client := &PostgresDB{}
	err := client.Connect(connection.ConnectionConfig{
		Type:             "postgres",
		Host:             host,
		Port:             port,
		User:             "bi_user",
		Password:         "secret",
		Database:         "postgres",
		SSLMode:          "disable",
		ReadOnly:         true,
		ConnectionParams: `search_path="sales","public"`,
	})
	if err == nil {
		t.Fatal("read-only Connect must fail closed when SET default_transaction_read_only = on is rejected")
	}
	if !strings.Contains(err.Error(), "SET default_transaction_read_only = on") {
		t.Fatalf("expected fail-closed read-only session error, got: %v", err)
	}
}
