package db

import (
	"context"
	"errors"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestSessionCapabilityFor(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		config    connection.ConnectionConfig
		engine    string
		supported bool
		cancel    bool
		terminate bool
		reason    string
	}{
		{name: "mysql", config: connection.ConnectionConfig{Type: "mysql"}, engine: "mysql", supported: true, cancel: true, terminate: true},
		{name: "mariadb", config: connection.ConnectionConfig{Type: "mariadb"}, engine: "mariadb", supported: true, cancel: true, terminate: true},
		{name: "goldendb", config: connection.ConnectionConfig{Type: "goldendb"}, engine: "goldendb", supported: true, cancel: true, terminate: true},
		{name: "doris alias", config: connection.ConnectionConfig{Type: "doris"}, engine: "doris", supported: true, cancel: true, terminate: true},
		{name: "starrocks", config: connection.ConnectionConfig{Type: "starrocks"}, engine: "starrocks", supported: true, cancel: true, terminate: true},
		{name: "postgres alias", config: connection.ConnectionConfig{Type: "postgresql"}, engine: "postgres", supported: true, cancel: true, terminate: true},
		{name: "kingbase alias", config: connection.ConnectionConfig{Type: "kingbasees"}, engine: "kingbase", supported: true, cancel: true, terminate: true},
		{name: "highgo", config: connection.ConnectionConfig{Type: "highgo"}, engine: "highgo", supported: true, cancel: true, terminate: true},
		{name: "vastbase", config: connection.ConnectionConfig{Type: "vastbase"}, engine: "vastbase", supported: true, cancel: true, terminate: true},
		{name: "opengauss alias", config: connection.ConnectionConfig{Type: "open-gauss"}, engine: "opengauss", supported: true, cancel: true, terminate: true},
		{name: "gaussdb alias", config: connection.ConnectionConfig{Type: "gauss-db"}, engine: "gaussdb", supported: true, cancel: true, terminate: true},
		{name: "oracle", config: connection.ConnectionConfig{Type: "oracle"}, engine: "oracle", supported: true, terminate: true},
		{name: "sqlserver alias", config: connection.ConnectionConfig{Type: "sql-server"}, engine: "sqlserver", supported: true, terminate: true},
		{name: "dameng", config: connection.ConnectionConfig{Type: "dameng"}, engine: "dameng", supported: true, terminate: true},
		{name: "dameng alias", config: connection.ConnectionConfig{Type: "dm8"}, engine: "dameng", supported: true, terminate: true},
		{name: "clickhouse", config: connection.ConnectionConfig{Type: "clickhouse"}, engine: "clickhouse", supported: true, cancel: true},
		{name: "trino", config: connection.ConnectionConfig{Type: "trino"}, engine: "trino", supported: true, cancel: true},
		{name: "presto borrows trino", config: connection.ConnectionConfig{Type: "presto"}, engine: "presto", supported: true, cancel: true},
		{name: "tdengine probe pending", config: connection.ConnectionConfig{Type: "tdengine"}, engine: "tdengine", reason: sessionReasonUnsupported},
		{name: "iotdb probe pending", config: connection.ConnectionConfig{Type: "iotdb"}, engine: "iotdb", reason: sessionReasonUnsupported},
		{name: "iotdb alias probe pending", config: connection.ConnectionConfig{Type: "apache-iotdb"}, engine: "iotdb", reason: sessionReasonUnsupported},
		{name: "mongodb unsupported", config: connection.ConnectionConfig{Type: "mongodb"}, engine: "mongodb", reason: sessionReasonUnsupported},
		{name: "elasticsearch unsupported", config: connection.ConnectionConfig{Type: "elasticsearch"}, engine: "elasticsearch", reason: sessionReasonUnsupported},
		{name: "iris unsupported", config: connection.ConnectionConfig{Type: "iris"}, engine: "iris", reason: sessionReasonUnsupported},
		{name: "sphinx unsupported", config: connection.ConnectionConfig{Type: "sphinx"}, engine: "sphinx", reason: sessionReasonUnsupported},
		{name: "sqlite not applicable", config: connection.ConnectionConfig{Type: "sqlite"}, engine: "sqlite", reason: sessionReasonNotApplicable},
		{name: "redis not applicable", config: connection.ConnectionConfig{Type: "redis"}, engine: "redis", reason: sessionReasonNotApplicable},
		{name: "custom clickhouse", config: connection.ConnectionConfig{Type: "custom", Driver: "clickhouse"}, engine: "clickhouse", supported: true, cancel: true},
		{name: "custom oceanbase oracle", config: connection.ConnectionConfig{Type: "custom", Driver: "oceanbase", OceanBaseProtocol: "oracle"}, engine: "oceanbase-oracle", supported: true, cancel: true, terminate: true},
		{name: "custom oceanbase oracle from params", config: connection.ConnectionConfig{Type: "custom", Driver: "oceanbase", ConnectionParams: "protocol=oracle"}, engine: "oceanbase-oracle", supported: true, cancel: true, terminate: true},
	}

	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			engine, capability := SessionCapabilityFor(test.config)
			if engine != test.engine {
				t.Fatalf("engine = %q, want %q", engine, test.engine)
			}
			if capability.Supported != test.supported || capability.CanCancelQuery != test.cancel || capability.CanTerminateSession != test.terminate {
				t.Fatalf("capability = %+v", capability)
			}
			if capability.ReasonCode != test.reason {
				t.Fatalf("reason = %q, want %q", capability.ReasonCode, test.reason)
			}
		})
	}
}

func TestPrestoSessionSpecFiltersUnfinishedQueriesByState(t *testing.T) {
	t.Parallel()

	spec := sessionSpecFor(connection.ConnectionConfig{Type: "presto"})
	// PrestoDB 0.29x 把运行中查询的 end 记为 1970-01-01，必须按状态筛选。
	if spec.engine != "presto" || !strings.Contains(spec.listQuery, "state NOT IN ('FINISHED', 'FAILED')") || strings.Contains(spec.listQuery, `"end" IS NULL`) {
		t.Fatalf("presto session spec: %+v", spec)
	}
	statement, err := buildSessionActionStatement(spec, actionRequest(connection.SessionActionCancelQuery, "", "20261003_181746_00140_aqqm5"))
	if err != nil || !strings.Contains(statement.sql, "system.runtime.kill_query") {
		t.Fatalf("presto cancel action %q: %v", statement.sql, err)
	}
}

func TestTrinoSessionSpecUsesLiveQueryTableColumns(t *testing.T) {
	t.Parallel()

	query := strings.ToLower(trinoSessionSpec().listQuery)
	if strings.Contains(query, "catalog as database_or_tenant") {
		t.Fatal("Trino runtime.queries must not reference a nonexistent catalog column")
	}
	for _, fragment := range []string{
		"'' as database_or_tenant",
		"from system.runtime.queries",
		"where \"end\" is null",
	} {
		if !strings.Contains(query, fragment) {
			t.Fatalf("Trino session query missing %q: %s", fragment, query)
		}
	}
}

func TestSessionCapabilityForOceanBaseProtocols(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		config    connection.ConnectionConfig
		engine    string
		cancel    bool
		terminate bool
	}{
		{name: "explicit mysql", config: connection.ConnectionConfig{Type: "oceanbase", OceanBaseProtocol: "mysql"}, engine: "oceanbase-mysql", cancel: true, terminate: true},
		{name: "explicit oracle", config: connection.ConnectionConfig{Type: "oceanbase", OceanBaseProtocol: "oracle"}, engine: "oceanbase-oracle", cancel: true, terminate: true},
		{name: "connection params", config: connection.ConnectionConfig{Type: "oceanbase", ConnectionParams: "protocol=oracle"}, engine: "oceanbase-oracle", cancel: true, terminate: true},
		{name: "uri", config: connection.ConnectionConfig{Type: "oceanbase", URI: "oceanbase://localhost/test?compatMode=oracle"}, engine: "oceanbase-oracle", cancel: true, terminate: true},
		{name: "default", config: connection.ConnectionConfig{Type: "oceanbase"}, engine: "oceanbase-mysql", cancel: true, terminate: true},
	}

	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			engine, capability := SessionCapabilityFor(test.config)
			if engine != test.engine {
				t.Fatalf("engine = %q, want %q", engine, test.engine)
			}
			if !capability.Supported || capability.CanCancelQuery != test.cancel || capability.CanTerminateSession != test.terminate {
				t.Fatalf("capability = %+v", capability)
			}
			// Both tenant modes kill by client session ID alone; OceanBase has
			// no RAC instance or serial# to pass along.
			if capability.TerminateRequiresInstanceAndSerial {
				t.Fatalf("OceanBase capability must not require instance and serial: %+v", capability)
			}
		})
	}
}

func TestSessionCapabilityActionTargetsMatchAdapterContract(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name            string
		config          connection.ConnectionConfig
		cancelTarget    connection.SessionActionTarget
		terminateTarget connection.SessionActionTarget
	}{
		{name: "mysql", config: connection.ConnectionConfig{Type: "mysql"}, cancelTarget: connection.SessionActionTargetSessionID, terminateTarget: connection.SessionActionTargetSessionID},
		{name: "doris", config: connection.ConnectionConfig{Type: "doris"}, cancelTarget: connection.SessionActionTargetQueryID, terminateTarget: connection.SessionActionTargetSessionID},
		{name: "starrocks", config: connection.ConnectionConfig{Type: "starrocks"}, cancelTarget: connection.SessionActionTargetQueryID, terminateTarget: connection.SessionActionTargetSessionID},
		{name: "postgres", config: connection.ConnectionConfig{Type: "postgres"}, cancelTarget: connection.SessionActionTargetSessionID, terminateTarget: connection.SessionActionTargetSessionID},
		{name: "oracle", config: connection.ConnectionConfig{Type: "oracle"}, terminateTarget: connection.SessionActionTargetSessionID},
		{name: "oceanbase mysql", config: connection.ConnectionConfig{Type: "oceanbase", OceanBaseProtocol: "mysql"}, cancelTarget: connection.SessionActionTargetSessionID, terminateTarget: connection.SessionActionTargetSessionID},
		{name: "oceanbase oracle", config: connection.ConnectionConfig{Type: "oceanbase", OceanBaseProtocol: "oracle"}, cancelTarget: connection.SessionActionTargetSessionID, terminateTarget: connection.SessionActionTargetSessionID},
		{name: "sqlserver", config: connection.ConnectionConfig{Type: "sqlserver"}, terminateTarget: connection.SessionActionTargetSessionID},
		{name: "dameng", config: connection.ConnectionConfig{Type: "dameng"}, terminateTarget: connection.SessionActionTargetSessionID},
		{name: "clickhouse", config: connection.ConnectionConfig{Type: "clickhouse"}, cancelTarget: connection.SessionActionTargetQueryID},
		{name: "trino", config: connection.ConnectionConfig{Type: "trino"}, cancelTarget: connection.SessionActionTargetQueryID},
		{name: "tdengine probe pending", config: connection.ConnectionConfig{Type: "tdengine"}},
		{name: "iotdb probe pending", config: connection.ConnectionConfig{Type: "iotdb"}},
		{name: "sqlite not applicable", config: connection.ConnectionConfig{Type: "sqlite"}},
		{name: "mongodb unsupported", config: connection.ConnectionConfig{Type: "mongodb"}},
	}

	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			_, capability := SessionCapabilityFor(test.config)
			if capability.CancelTarget != test.cancelTarget {
				t.Fatalf("cancel target = %q, want %q", capability.CancelTarget, test.cancelTarget)
			}
			if capability.TerminateTarget != test.terminateTarget {
				t.Fatalf("terminate target = %q, want %q", capability.TerminateTarget, test.terminateTarget)
			}
		})
	}
}

func TestPostgresSessionDurationAnchorsIdleRowsAtStateChange(t *testing.T) {
	t.Parallel()

	for _, engine := range []string{"postgres", "kingbase", "vastbase", "opengauss", "gaussdb", "highgo"} {
		engine := engine
		t.Run(engine, func(t *testing.T) {
			t.Parallel()
			query := strings.ToLower(sessionSpecFor(connection.ConnectionConfig{Type: engine}).listQuery)
			// An idle session must not keep reporting how long ago its last
			// statement started, which is what turned idle rows into "36 d".
			if !strings.Contains(query, "when coalesce(state, '') = 'idle' then coalesce(state_change") {
				t.Fatalf("idle rows must count from state_change:\n%s", query)
			}
			if !strings.Contains(query, "when coalesce(state, '') in ('active'") {
				t.Fatalf("running rows must keep counting from query_start:\n%s", query)
			}
			if !strings.Contains(query, "order by state_change") {
				t.Fatalf("longest-running rows must sort first:\n%s", query)
			}
		})
	}
}

func TestOracleSessionListUsesSchemaAsDatabase(t *testing.T) {
	t.Parallel()

	query := strings.ToLower(oracleSessionSpec().listQuery)
	if !strings.Contains(query, "s.username as database_or_tenant") {
		t.Fatalf("Oracle session database must match the schema picker:\n%s", query)
	}
	if strings.Contains(query, "service_name as database_or_tenant") {
		t.Fatalf("Oracle service name must not be exposed as the session database:\n%s", query)
	}
}

func TestPostgresSessionListHidesServerProcessesOnlyForPostgresLineage(t *testing.T) {
	t.Parallel()

	tests := []struct {
		engine     string
		wantFilter bool
	}{
		{engine: "postgres", wantFilter: true},
		{engine: "kingbase", wantFilter: true},
		{engine: "highgo", wantFilter: true},
		// openGauss-derived engines keep the unfiltered query.
		{engine: "opengauss", wantFilter: false},
		{engine: "gaussdb", wantFilter: false},
		{engine: "vastbase", wantFilter: false},
	}
	for _, test := range tests {
		test := test
		t.Run(test.engine, func(t *testing.T) {
			t.Parallel()
			spec := sessionSpecFor(connection.ConnectionConfig{Type: test.engine})
			if got := strings.Contains(spec.listQuery, "client_port IS NOT NULL"); got != test.wantFilter {
				t.Fatalf("client filter present = %v, want %v\n%s", got, test.wantFilter, spec.listQuery)
			}
			if !strings.Contains(spec.listQuery, "pid <> pg_backend_pid()") {
				t.Fatalf("query must still exclude its own backend:\n%s", spec.listQuery)
			}
		})
	}
}

func TestSessionSpecsPreserveExecutionContextForYashanDBAndSQLServer(t *testing.T) {
	t.Parallel()

	yashanQuery := strings.ToLower(yashanDBSessionSpec().listQuery)
	if !strings.Contains(yashanQuery, "s.sql_id as query_id") {
		t.Fatalf("YashanDB session query must project SQL_ID as query_id fallback:\n%s", yashanQuery)
	}

	sqlServerQuery := strings.ToLower(sqlServerSessionSpec().listQuery)
	if !strings.Contains(sqlServerQuery, "coalesce(nullif(ltrim(rtrim(t.text)), ''), r.command, '') as statement") {
		t.Fatalf("SQL Server session query must fall back to r.command for active requests without sql_text:\n%s", sqlServerQuery)
	}
	if strings.Contains(sqlServerQuery, "query_id") {
		t.Fatalf("SQL Server session query must not pollute query_id column:\n%s", sqlServerQuery)
	}
}

func TestMySQLSessionSpecUsesShowFullProcesslistWithInformationSchemaFallback(t *testing.T) {
	t.Parallel()

	for _, engine := range []string{"mysql", "mariadb", "goldendb"} {
		engine := engine
		t.Run(engine, func(t *testing.T) {
			t.Parallel()
			spec := sessionSpecFor(connection.ConnectionConfig{Type: engine})
			if spec.listQuery != "SHOW FULL PROCESSLIST" {
				t.Fatalf("%s listQuery = %q, want SHOW FULL PROCESSLIST", engine, spec.listQuery)
			}
			if len(spec.fallbackListQueries) == 0 || !strings.Contains(spec.fallbackListQueries[0], "INFORMATION_SCHEMA.PROCESSLIST") {
				t.Fatalf("%s fallbackListQueries = %q, want INFORMATION_SCHEMA.PROCESSLIST fallback", engine, spec.fallbackListQueries)
			}
			if spec.durationUnit != sessionDurationSeconds {
				t.Fatalf("%s durationUnit = %d, want seconds (%d)", engine, spec.durationUnit, sessionDurationSeconds)
			}
		})
	}

	var executed []string
	database := &sessionActionTestDatabase{
		query: func(_ context.Context, query string) ([]map[string]interface{}, []string, error) {
			executed = append(executed, query)
			return []map[string]interface{}{
				{"Id": 10, "User": "root", "db": nil, "Command": "Query", "Time": 0, "State": "executing", "Info": "SHOW   FULL\nPROCESSLIST;"},
				{"Id": 11, "User": "app", "db": nil, "Command": "Query", "Time": 2, "State": "Sending data", "Info": "SELECT * FROM orders"},
				{"Id": 12, "User": "bi", "db": "analytics", "Command": "Query", "Time": 15, "Time_ms": "15250.5", "State": "Sending data", "Info": "SELECT COUNT(*) FROM events"},
				{"Id": 13, "User": "root", "db": "shop", "Command": "Sleep", "Time": 5, "State": "", "Info": nil},
			}, nil, nil
		},
	}

	payload, err := NewSessionOperator(database, connection.ConnectionConfig{Type: "mysql", Database: "shop"}).ListSessions(context.Background())
	if err != nil {
		t.Fatalf("ListSessions: %v", err)
	}
	if len(executed) != 1 || executed[0] != "SHOW FULL PROCESSLIST" {
		t.Fatalf("executed queries = %q, want [SHOW FULL PROCESSLIST]", executed)
	}
	if len(payload.Sessions) != 3 {
		t.Fatalf("sessions count = %d, want 3 (excluding self SHOW FULL PROCESSLIST): %+v", len(payload.Sessions), payload.Sessions)
	}
	if payload.Sessions[0].SessionID != "12" || payload.Sessions[0].DurationMs != 15250 {
		t.Fatalf("first session = %+v, want id=12 durationMs=15250", payload.Sessions[0])
	}
	if payload.Sessions[1].SessionID != "13" || payload.Sessions[1].DurationMs != 5000 {
		t.Fatalf("second session = %+v, want id=13 durationMs=5000", payload.Sessions[1])
	}
	if payload.Sessions[2].SessionID != "11" || payload.Sessions[2].DatabaseOrTenant != "" || payload.Sessions[2].DurationMs != 2000 {
		t.Fatalf("third session = %+v, want id=11 empty db durationMs=2000", payload.Sessions[2])
	}
}

func TestMySQLSessionListFallsBackToInformationSchemaWhenShowProcesslistFails(t *testing.T) {
	t.Parallel()

	var executed []string
	database := &sessionActionTestDatabase{
		query: func(_ context.Context, query string) ([]map[string]interface{}, []string, error) {
			executed = append(executed, query)
			if query == "SHOW FULL PROCESSLIST" {
				return nil, nil, errors.New("command denied")
			}
			return []map[string]interface{}{{
				"session_id":         21,
				"database_or_tenant": "orders",
				"user_name":          "app",
				"state":              "Query",
				"duration_ms":        int64(4000),
				"statement":          "SELECT 1",
			}}, nil, nil
		},
	}

	payload, err := NewSessionOperator(database, connection.ConnectionConfig{Type: "mysql"}).ListSessions(context.Background())
	if err != nil {
		t.Fatalf("ListSessions fallback: %v", err)
	}
	if len(executed) != 2 || executed[0] != "SHOW FULL PROCESSLIST" || !strings.Contains(executed[1], "INFORMATION_SCHEMA.PROCESSLIST") {
		t.Fatalf("executed queries = %q", executed)
	}
	if len(payload.Sessions) != 1 || payload.Sessions[0].SessionID != "21" || payload.Sessions[0].DurationMs != 4000 {
		t.Fatalf("fallback sessions = %+v", payload.Sessions)
	}
}

func TestMySQLSessionListExcludesAllFannedOutSelfProcesslistRows(t *testing.T) {
	t.Parallel()

	// PolarDB / PolarProxy broadcasts SHOW FULL PROCESSLIST to RW + RO nodes
	// under the same proxy connection Id, so our own isolated listing session
	// appears once per cluster node (including occasional Sleep shadows).
	database := &sessionActionTestDatabase{
		query: func(_ context.Context, _ string) ([]map[string]interface{}, []string, error) {
			return []map[string]interface{}{
				{"Id": 1150752796, "User": "admin", "db": nil, "Command": "Query", "Time": 0, "State": "executing", "Info": "SHOW FULL PROCESSLIST"},
				{"Id": 1150752796, "User": "admin", "db": nil, "Command": "Query", "Time": 0, "State": "init", "Info": "SHOW FULL PROCESSLIST"},
				{"Id": 1150752796, "User": "admin", "db": nil, "Command": "Query", "Time": 1, "State": "executing", "Info": "SHOW FULL PROCESSLIST"},
				{"Id": 1150752796, "User": "admin", "db": nil, "Command": "Sleep", "Time": 0, "State": "", "Info": nil},
				// Another user/connection running SHOW FULL PROCESSLIST must stay visible.
				{"Id": 999999, "User": "dba", "db": nil, "Command": "Query", "Time": 3, "State": "executing", "Info": "SHOW FULL PROCESSLIST"},
				// Regular cluster sessions (including multi-node Sleep rows with the same Id).
				{"Id": 613798199, "User": "app", "db": "shop", "Command": "Query", "Time": 2, "State": "updating", "Info": "UPDATE store_equipment_info SET version = '1'"},
				{"Id": 613786648, "User": "app", "db": "shop", "Command": "Sleep", "Time": 15, "State": "", "Info": nil},
				{"Id": 613786648, "User": "app", "db": "shop", "Command": "Sleep", "Time": 12, "State": "", "Info": nil},
			}, nil, nil
		},
	}

	payload, err := NewSessionOperator(database, connection.ConnectionConfig{Type: "mysql"}).ListSessions(context.Background())
	if err != nil {
		t.Fatalf("ListSessions: %v", err)
	}
	if len(payload.Sessions) != 4 {
		t.Fatalf("sessions count = %d, want 4 (all self 1150752796 rows excluded): %+v", len(payload.Sessions), payload.Sessions)
	}
	seenKeys := make(map[string]struct{}, len(payload.Sessions))
	hasOtherProcesslist := false
	for _, s := range payload.Sessions {
		if s.SessionID == "1150752796" {
			t.Fatalf("self fanned-out session 1150752796 leaked into result: %+v", s)
		}
		if s.SessionID == "999999" {
			hasOtherProcesslist = true
		}
		if _, dup := seenKeys[s.Key]; dup {
			t.Fatalf("duplicate session key %q in payload: %+v", s.Key, payload.Sessions)
		}
		seenKeys[s.Key] = struct{}{}
	}
	if !hasOtherProcesslist {
		t.Fatalf("unrelated SHOW FULL PROCESSLIST session 999999 was wrongly dropped: %+v", payload.Sessions)
	}
}
