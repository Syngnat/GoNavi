package app

import (
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/logger"
)

type fakeStartupRetryDB struct {
	connect func(config connection.ConnectionConfig) error
	close   func() error
}

func (f *fakeStartupRetryDB) Connect(config connection.ConnectionConfig) error {
	if f.connect != nil {
		return f.connect(config)
	}
	return nil
}

func (f *fakeStartupRetryDB) Close() error {
	if f.close != nil {
		return f.close()
	}
	return nil
}
func (f *fakeStartupRetryDB) Ping() error { return nil }
func (f *fakeStartupRetryDB) Query(query string) ([]map[string]interface{}, []string, error) {
	return nil, nil, nil
}
func (f *fakeStartupRetryDB) Exec(query string) (int64, error)          { return 0, nil }
func (f *fakeStartupRetryDB) GetDatabases() ([]string, error)           { return nil, nil }
func (f *fakeStartupRetryDB) GetTables(dbName string) ([]string, error) { return nil, nil }
func (f *fakeStartupRetryDB) GetCreateStatement(dbName, tableName string) (string, error) {
	return "", nil
}
func (f *fakeStartupRetryDB) GetColumns(dbName, tableName string) ([]connection.ColumnDefinition, error) {
	return nil, nil
}
func (f *fakeStartupRetryDB) GetAllColumns(dbName string) ([]connection.ColumnDefinitionWithTable, error) {
	return nil, nil
}
func (f *fakeStartupRetryDB) GetIndexes(dbName, tableName string) ([]connection.IndexDefinition, error) {
	return nil, nil
}
func (f *fakeStartupRetryDB) GetForeignKeys(dbName, tableName string) ([]connection.ForeignKeyDefinition, error) {
	return nil, nil
}
func (f *fakeStartupRetryDB) GetTriggers(dbName, tableName string) ([]connection.TriggerDefinition, error) {
	return nil, nil
}

func TestConnectDatabaseWithStartupRetry_RetriesTransientFailureWithoutApplyingGlobalProxy(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	snapshot := currentGlobalProxyConfig()
	defer func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
		if _, err := setGlobalProxyConfig(snapshot.Enabled, snapshot.Proxy); err != nil {
			t.Fatalf("restore global proxy failed: %v", err)
		}
	}()

	if _, err := setGlobalProxyConfig(false, connection.ProxyConfig{}); err != nil {
		t.Fatalf("disable global proxy failed: %v", err)
	}

	seenConfigs := make([]connection.ConnectionConfig, 0, 2)
	connectCalls := 0
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(config connection.ConnectionConfig) error {
				connectCalls++
				seenConfigs = append(seenConfigs, config)
				if connectCalls == 1 {
					_, _ = setGlobalProxyConfig(true, connection.ProxyConfig{Type: "socks5", Host: "127.0.0.1", Port: 1080})
					return errors.New("dial tcp 10.1.131.86:5432: connect: no route to host")
				}
				return nil
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	a := &App{startedAt: time.Now()}
	rawConfig := connection.ConnectionConfig{Type: "postgres", Host: "10.1.131.86", Port: 5432, User: "postgres"}

	_, effectiveConfig, err := a.connectDatabaseWithStartupRetry(rawConfig)
	if err != nil {
		t.Fatalf("connectDatabaseWithStartupRetry returned error: %v", err)
	}
	if connectCalls != 2 {
		t.Fatalf("expected 2 connect attempts, got %d", connectCalls)
	}
	if len(seenConfigs) != 2 {
		t.Fatalf("expected 2 seen configs, got %d", len(seenConfigs))
	}
	if seenConfigs[0].UseProxy {
		t.Fatalf("expected first attempt without proxy, got %+v", seenConfigs[0])
	}
	if seenConfigs[1].UseProxy {
		t.Fatalf("expected global proxy change not to affect second database attempt, got %+v", seenConfigs[1])
	}
	if effectiveConfig.UseProxy {
		t.Fatalf("expected returned effective config to exclude global proxy, got %+v", effectiveConfig)
	}
}

func TestConnectDatabaseWithStartupRetry_DoesNotRetryOutsideStartupWindowForTransientError(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	defer func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	}()

	connectCalls := 0
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(config connection.ConnectionConfig) error {
				connectCalls++
				return errors.New("dial tcp 10.1.131.86:5432: connect: no route to host")
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	a := &App{startedAt: time.Now().Add(-startupConnectRetryWindow - time.Second)}
	rawConfig := connection.ConnectionConfig{Type: "postgres", Host: "10.1.131.86", Port: 5432, User: "postgres"}

	_, _, err := a.connectDatabaseWithStartupRetry(rawConfig)
	if err == nil {
		t.Fatal("expected error, got nil")
	}
	if connectCalls != 1 {
		t.Fatalf("expected 1 connect attempt outside startup window, got %d", connectCalls)
	}
}

func TestConnectDatabaseWithStartupRetry_DoesNotRetryOutsideStartupWindowForNonTransientError(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	defer func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	}()

	connectCalls := 0
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(config connection.ConnectionConfig) error {
				connectCalls++
				return errors.New("pq: password authentication failed")
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	a := &App{startedAt: time.Now().Add(-startupConnectRetryWindow - time.Second)}
	rawConfig := connection.ConnectionConfig{Type: "postgres", Host: "10.1.131.86", Port: 5432, User: "postgres"}

	_, _, err := a.connectDatabaseWithStartupRetry(rawConfig)
	if err == nil {
		t.Fatal("expected error, got nil")
	}
	if connectCalls != 1 {
		t.Fatalf("expected 1 connect attempt outside startup window for non-transient error, got %d", connectCalls)
	}
}

func TestConnectDatabaseWithStartupRetry_DoesNotLogRetryHintOutsideStartupWindow(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	defer func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	}()

	logPath := logger.Path()
	beforeSize := int64(0)
	if fi, err := os.Stat(logPath); err == nil {
		beforeSize = fi.Size()
	}

	connectCalls := 0
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(config connection.ConnectionConfig) error {
				connectCalls++
				if connectCalls == 1 {
					return errors.New("dial tcp 10.1.131.86:5432: connect: no route to host")
				}
				return nil
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	a := &App{startedAt: time.Now().Add(-startupConnectRetryWindow - time.Second)}
	rawConfig := connection.ConnectionConfig{Type: "postgres", Host: "10.1.131.86", Port: 5432, User: "postgres"}

	_, _, err := a.connectDatabaseWithStartupRetry(rawConfig)
	if err == nil {
		t.Fatal("expected error without retry, got nil")
	}
	if connectCalls != 1 {
		t.Fatalf("expected 1 connect attempt, got %d", connectCalls)
	}

	logContent, readErr := os.ReadFile(logPath)
	if readErr != nil {
		t.Fatalf("read log failed: %v", readErr)
	}
	if int64(len(logContent)) < beforeSize {
		t.Fatalf("expected log file to grow, before=%d after=%d", beforeSize, len(logContent))
	}
	appended := string(logContent[beforeSize:])
	if strings.Contains(appended, "检测到瞬时网络失败，准备重试连接") {
		t.Fatalf("expected no retry hint log outside startup window, got: %s", appended)
	}
}

func TestShouldRetryConnect_OutsideStartupWindowTransientFailureReturnsFalse(t *testing.T) {
	a := &App{startedAt: time.Now().Add(-startupConnectRetryWindow - time.Second)}
	if a.shouldRetryConnect(errors.New("dial tcp 10.1.131.86:5432: connect: no route to host"), 1) {
		t.Fatal("expected outside startup window transient failure to not retry")
	}
}

func TestConnectDatabaseWithStartupRetry_StartupWindowTransientFailureUsesFullRetryBudget(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	defer func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	}()

	connectCalls := 0
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(config connection.ConnectionConfig) error {
				connectCalls++
				return errors.New("dial tcp 10.1.131.86:5432: connect: no route to host")
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	a := &App{startedAt: time.Now()}
	rawConfig := connection.ConnectionConfig{Type: "postgres", Host: "10.1.131.86", Port: 5432, User: "postgres"}

	_, _, err := a.connectDatabaseWithStartupRetry(rawConfig)
	if err == nil {
		t.Fatal("expected error, got nil")
	}
	if connectCalls != startupConnectRetryAttempts {
		t.Fatalf("expected %d connect attempts in startup window, got %d", startupConnectRetryAttempts, connectCalls)
	}
}

func TestIsTransientStartupConnectError(t *testing.T) {
	if !isTransientStartupConnectError(errors.New("dial tcp 10.1.131.86:5432: connect: no route to host")) {
		t.Fatal("expected no route to host to be treated as transient startup connect error")
	}
	if isTransientStartupConnectError(errors.New("pq: password authentication failed")) {
		t.Fatal("expected authentication failure to not be treated as transient startup connect error")
	}
}

func TestGetDatabaseWithPing_CoolsDownRepeatedFailures(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	defer func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	}()

	connectCalls := 0
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(config connection.ConnectionConfig) error {
				connectCalls++
				return errors.New("dial tcp 10.1.131.86:5432: connect: connection refused")
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	a := &App{
		startedAt:       time.Now().Add(-startupConnectRetryWindow - time.Second),
		dbCache:         make(map[string]cachedDatabase),
		connectFailures: make(map[string]cachedConnectFailure),
		runningQueries:  make(map[string]queryContext),
	}
	config := connection.ConnectionConfig{Type: "postgres", Host: "10.1.131.86", Port: 5432, User: "postgres"}

	_, firstErr := a.getDatabaseWithPing(config, false)
	if firstErr == nil {
		t.Fatal("expected first connection attempt to fail")
	}
	if connectCalls != 1 {
		t.Fatalf("expected first request to use 1 connect attempt outside startup window, got %d", connectCalls)
	}

	_, secondErr := a.getDatabaseWithPing(config, false)
	if secondErr == nil {
		t.Fatal("expected second connection attempt to fail during cooldown")
	}
	if connectCalls != 1 {
		t.Fatalf("expected repeated request during cooldown to avoid reconnecting, got %d connect attempts", connectCalls)
	}
}

func TestGetDatabaseWithPing_DoesNotCoolDownDuringStartupWindow(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	defer func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	}()

	connectCalls := 0
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(config connection.ConnectionConfig) error {
				connectCalls++
				return errors.New("dial tcp 10.1.131.86:5432: connect: connection refused")
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	a := &App{
		startedAt:       time.Now(),
		dbCache:         make(map[string]cachedDatabase),
		connectFailures: make(map[string]cachedConnectFailure),
		runningQueries:  make(map[string]queryContext),
	}
	config := connection.ConnectionConfig{Type: "postgres", Host: "10.1.131.86", Port: 5432, User: "postgres"}

	_, firstErr := a.getDatabaseWithPing(config, false)
	if firstErr == nil {
		t.Fatal("expected first connection attempt to fail")
	}
	if len(a.connectFailures) != 0 {
		t.Fatalf("startup-window failures must not record connect cooldown, got %#v", a.connectFailures)
	}

	_, secondErr := a.getDatabaseWithPing(config, false)
	if secondErr == nil {
		t.Fatal("expected second connection attempt to fail with the real error")
	}
	if strings.Contains(secondErr.Error(), "cooldown") || strings.Contains(secondErr.Error(), "冷却") {
		t.Fatalf("startup-window retry must not return cooldown, got %q", secondErr.Error())
	}
	if connectCalls != startupConnectRetryAttempts*2 {
		t.Fatalf("expected startup-window retry to reconnect, got %d connect attempts", connectCalls)
	}
}

func TestStartupWindowSkipsConnectFailureCooldownForAllDatabaseTypes(t *testing.T) {
	dialErr := errors.New("dial tcp 10.1.131.86:3306: connect: connection refused")
	for _, dbType := range []string{"mysql", "postgres", "sqlserver", "kingbase", "iotdb", "tdengine", "clickhouse", "oracle"} {
		t.Run(dbType, func(t *testing.T) {
			config := connection.ConnectionConfig{Type: dbType, Host: "10.1.131.86", Port: 3306, User: "root"}
			key := getCacheKey(config)
			a := &App{
				startedAt:       time.Now(),
				dbCache:         make(map[string]cachedDatabase),
				connectFailures: make(map[string]cachedConnectFailure),
				runningQueries:  make(map[string]queryContext),
			}
			flight, err := a.beginDatabaseConnectFlight(key, config)
			if err != nil {
				t.Fatalf("begin flight: %v", err)
			}
			defer a.finishDatabaseConnectFlight(flight)

			if recordErr := a.recordConnectFailureForFlight(flight, key, dialErr); recordErr != nil {
				t.Fatalf("recordConnectFailureForFlight: %v", recordErr)
			}
			if len(a.connectFailures) != 0 {
				t.Fatalf("startup-window must not record cooldown for %s, got %#v", dbType, a.connectFailures)
			}

			a.connectFailures[key] = cachedConnectFailure{occurredAt: time.Now(), err: dialErr}
			if cooldownErr := a.cachedConnectFailureError(config, key, "db.backend.message.connect_failure_cooldown"); cooldownErr != nil {
				t.Fatalf("startup-window must ignore cached cooldown for %s, got %v", dbType, cooldownErr)
			}
		})
	}
}

func TestGetDatabaseWithPing_AllowsRetryAfterFailureCooldown(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	defer func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	}()

	connectCalls := 0
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(config connection.ConnectionConfig) error {
				connectCalls++
				if connectCalls == 1 {
					return errors.New("dial tcp 10.1.131.86:5432: connect: connection refused")
				}
				return nil
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	a := &App{
		startedAt:       time.Now().Add(-startupConnectRetryWindow - time.Second),
		dbCache:         make(map[string]cachedDatabase),
		connectFailures: make(map[string]cachedConnectFailure),
		runningQueries:  make(map[string]queryContext),
	}
	config := connection.ConnectionConfig{Type: "postgres", Host: "10.1.131.86", Port: 5432, User: "postgres"}

	_, firstErr := a.getDatabaseWithPing(config, false)
	if firstErr == nil {
		t.Fatal("expected first connection attempt to fail")
	}
	if connectCalls != 1 {
		t.Fatalf("expected first request to use 1 connect attempt outside startup window, got %d", connectCalls)
	}

	key := getCacheKey(config)
	a.mu.Lock()
	a.connectFailures[key] = cachedConnectFailure{
		occurredAt: time.Now().Add(-dbConnectFailureCooldown - time.Second),
		err:        errors.New("dial tcp 10.1.131.86:5432: connect: connection refused"),
	}
	a.mu.Unlock()

	inst, secondErr := a.getDatabaseWithPing(config, false)
	if secondErr != nil {
		t.Fatalf("expected retry after cooldown to be allowed, got error: %v", secondErr)
	}
	if inst == nil {
		t.Fatal("expected database instance after cooldown retry")
	}
	if connectCalls != 2 {
		t.Fatalf("expected reconnect after cooldown expiration, got %d connect attempts", connectCalls)
	}
}

func TestDBReleaseConnectionClearsFailedConnectCooldown(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	t.Cleanup(func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	})

	connectCalls := 0
	newDatabaseFunc = func(string) (db.Database, error) {
		return &fakeStartupRetryDB{connect: func(connection.ConnectionConfig) error {
			connectCalls++
			if connectCalls == 1 {
				return errors.New("dial tcp 10.1.131.86:5432: connect: connection refused")
			}
			return nil
		}}, nil
	}
	resolveDialConfigWithProxyFunc = func(config connection.ConnectionConfig) (connection.ConnectionConfig, error) { return config, nil }

	application := &App{
		startedAt:       time.Now().Add(-startupConnectRetryWindow - time.Second),
		dbCache:         make(map[string]cachedDatabase),
		connectFailures: make(map[string]cachedConnectFailure),
		runningQueries:  make(map[string]queryContext),
	}
	config := connection.ConnectionConfig{Type: "postgres", Host: "10.1.131.86", Port: 5432, User: "postgres"}
	if result := application.DBConnect(config); result.Success {
		t.Fatal("initial DBConnect should fail")
	}
	if result := application.DBGetDatabases(config); result.Success {
		t.Fatal("DBGetDatabases should report the cached failed connection")
	}
	if connectCalls != 1 {
		t.Fatalf("cooldown should avoid duplicate Connect before explicit retry, calls=%d", connectCalls)
	}

	if result := application.DBReleaseConnection(config); !result.Success {
		t.Fatalf("DBReleaseConnection: %s", result.Message)
	}
	if result := application.DBGetDatabases(config); !result.Success {
		t.Fatalf("DBGetDatabases after explicit release/retry: %s", result.Message)
	}
	if connectCalls != 2 {
		t.Fatalf("explicit retry should start one fresh connection attempt, calls=%d", connectCalls)
	}
}

func TestDBGetDatabasesForceRefreshClearsConnectFailureCooldownWithoutClosingHealthyCache(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	t.Cleanup(func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	})

	connectCalls := 0
	closeCalls := 0
	var lastConnectConfig connection.ConnectionConfig
	newDatabaseFunc = func(string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(cfg connection.ConnectionConfig) error {
				connectCalls++
				lastConnectConfig = cfg
				if connectCalls == 1 {
					return errors.New("dial tcp 10.1.131.86:3306: connect: connection refused")
				}
				return nil
			},
			close: func() error {
				closeCalls++
				return nil
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(config connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return config, nil
	}

	application := &App{
		startedAt:       time.Now().Add(-startupConnectRetryWindow - time.Second),
		dbCache:         make(map[string]cachedDatabase),
		connectFailures: make(map[string]cachedConnectFailure),
		runningQueries:  make(map[string]queryContext),
	}
	config := connection.ConnectionConfig{Type: "mysql", Host: "10.1.131.86", Port: 3306, User: "root", Database: "app"}
	otherHostConfig := connection.ConnectionConfig{Type: "mysql", Host: "10.1.131.87", Port: 3306, User: "root", Database: "other"}
	otherHostKey := getCacheKey(otherHostConfig)
	application.connectFailures[otherHostKey] = cachedConnectFailure{
		occurredAt:      time.Now(),
		err:             errors.New("dial tcp 10.1.131.87:3306: i/o timeout"),
		releaseMatchKey: getConnectionReleaseMatchKey(otherHostConfig),
	}
	sameHostMetadataConfig := config
	sameHostMetadataConfig.Database = "other_db"
	sameHostMetadataKey := getCacheKey(sameHostMetadataConfig) + metadataLaneCacheKeySuffix
	application.connectFailures[sameHostMetadataKey] = cachedConnectFailure{
		occurredAt:      time.Now(),
		err:             errors.New("dial tcp 10.1.131.86:3306: i/o timeout"),
		releaseMatchKey: getConnectionReleaseMatchKey(sameHostMetadataConfig),
	}

	if result := application.DBConnect(config); result.Success {
		t.Fatal("initial DBConnect should fail")
	}
	if result := application.DBGetDatabases(config); result.Success {
		t.Fatal("plain DBGetDatabases should still hit connect cooldown")
	}
	if connectCalls != 1 {
		t.Fatalf("plain DBGetDatabases must not bypass cooldown, calls=%d", connectCalls)
	}

	// Simulate sidebar Host refresh/reconnect while the host is in cooldown.
	refreshConfig := config
	refreshConfig.MetadataScope = &connection.MetadataDiscoveryScope{ForceRefresh: true}
	if result := application.DBGetDatabases(refreshConfig); !result.Success {
		t.Fatalf("DBGetDatabases with ForceRefresh should clear cooldown and connect, got: %s", result.Message)
	}
	if connectCalls != 2 {
		t.Fatalf("expected ForceRefresh to start one fresh connection attempt, calls=%d", connectCalls)
	}
	if lastConnectConfig.MetadataScope != nil {
		t.Fatal("MetadataScope must be stripped before driver Connect")
	}
	if _, exists := application.connectFailures[sameHostMetadataKey]; exists {
		t.Fatal("ForceRefresh should also clear same-host metadata-lane cooldown entries")
	}
	if _, exists := application.connectFailures[otherHostKey]; !exists {
		t.Fatal("ForceRefresh must not clear cooldown belonging to a different host")
	}

	// Refreshing again while healthy must reuse the cached connection instead of closing it.
	closeCallsBeforeHealthyRefresh := closeCalls
	if result := application.DBGetDatabases(refreshConfig); !result.Success {
		t.Fatalf("healthy ForceRefresh should succeed, got: %s", result.Message)
	}
	if connectCalls != 2 {
		t.Fatalf("healthy ForceRefresh should reuse cached connection, calls=%d", connectCalls)
	}
	if closeCalls != closeCallsBeforeHealthyRefresh {
		t.Fatalf("healthy ForceRefresh must not close cached connections, closed=%d", closeCalls-closeCallsBeforeHealthyRefresh)
	}
}

func TestDBGetTablesForceRefreshClearsConnectFailureCooldown(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	t.Cleanup(func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	})

	connectCalls := 0
	newDatabaseFunc = func(string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(connection.ConnectionConfig) error {
				connectCalls++
				if connectCalls == 1 {
					return errors.New("dial tcp 10.1.131.88:3306: i/o timeout")
				}
				return nil
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(config connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return config, nil
	}

	application := &App{
		startedAt:       time.Now().Add(-startupConnectRetryWindow - time.Second),
		dbCache:         make(map[string]cachedDatabase),
		connectFailures: make(map[string]cachedConnectFailure),
		runningQueries:  make(map[string]queryContext),
	}
	config := connection.ConnectionConfig{Type: "mysql", Host: "10.1.131.88", Port: 3306, User: "root"}

	if result := application.DBGetTables(config, "app"); result.Success {
		t.Fatal("initial DBGetTables should fail")
	}
	if result := application.DBGetTables(config, "app"); result.Success {
		t.Fatal("plain DBGetTables should hit metadata-lane connect cooldown")
	}
	if connectCalls != 1 {
		t.Fatalf("plain DBGetTables must respect cooldown, calls=%d", connectCalls)
	}

	refreshConfig := config
	refreshConfig.MetadataScope = &connection.MetadataDiscoveryScope{ForceRefresh: true}
	if result := application.DBGetTables(refreshConfig, "app"); !result.Success {
		t.Fatalf("DBGetTables with ForceRefresh should clear cooldown and succeed, got: %s", result.Message)
	}
	if connectCalls != 2 {
		t.Fatalf("expected ForceRefresh DBGetTables to trigger one fresh connect, calls=%d", connectCalls)
	}
}

func TestGetDatabaseWithPing_ClearsFailureCooldownAfterSuccess(t *testing.T) {
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	defer func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
	}()

	connectCalls := 0
	newDatabaseFunc = func(dbType string) (db.Database, error) {
		return &fakeStartupRetryDB{
			connect: func(config connection.ConnectionConfig) error {
				connectCalls++
				if connectCalls == 1 {
					return errors.New("dial tcp 10.1.131.86:5432: connect: connection refused")
				}
				return nil
			},
		}, nil
	}
	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	a := &App{
		startedAt:       time.Now().Add(-startupConnectRetryWindow - time.Second),
		dbCache:         make(map[string]cachedDatabase),
		connectFailures: make(map[string]cachedConnectFailure),
		runningQueries:  make(map[string]queryContext),
	}
	config := connection.ConnectionConfig{Type: "postgres", Host: "10.1.131.86", Port: 5432, User: "postgres"}

	_, firstErr := a.getDatabaseWithPing(config, false)
	if firstErr == nil {
		t.Fatal("expected first connection attempt to fail")
	}

	key := getCacheKey(config)
	a.mu.Lock()
	a.connectFailures[key] = cachedConnectFailure{
		occurredAt: time.Now().Add(-dbConnectFailureCooldown - time.Second),
		err:        errors.New("dial tcp 10.1.131.86:5432: connect: connection refused"),
	}
	a.mu.Unlock()

	_, secondErr := a.getDatabaseWithPing(config, false)
	if secondErr != nil {
		t.Fatalf("expected retry after cooldown to succeed, got error: %v", secondErr)
	}

	a.mu.RLock()
	_, exists := a.connectFailures[key]
	a.mu.RUnlock()
	if exists {
		t.Fatal("expected successful connection to clear cached failure cooldown")
	}
}
