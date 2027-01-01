package app

import (
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
)

type idleEvictMockDB struct {
	closed atomic.Int32
}

func (m *idleEvictMockDB) Connect(connection.ConnectionConfig) error { return nil }
func (m *idleEvictMockDB) Close() error {
	m.closed.Add(1)
	return nil
}
func (m *idleEvictMockDB) Ping() error { return nil }
func (m *idleEvictMockDB) Query(string) ([]map[string]interface{}, []string, error) {
	return nil, nil, nil
}
func (m *idleEvictMockDB) Exec(string) (int64, error)         { return 0, nil }
func (m *idleEvictMockDB) GetDatabases() ([]string, error)    { return nil, nil }
func (m *idleEvictMockDB) GetTables(string) ([]string, error) { return nil, nil }
func (m *idleEvictMockDB) GetCreateStatement(string, string) (string, error) {
	return "", nil
}
func (m *idleEvictMockDB) GetColumns(string, string) ([]connection.ColumnDefinition, error) {
	return nil, nil
}
func (m *idleEvictMockDB) GetAllColumns(string) ([]connection.ColumnDefinitionWithTable, error) {
	return nil, nil
}
func (m *idleEvictMockDB) GetIndexes(string, string) ([]connection.IndexDefinition, error) {
	return nil, nil
}
func (m *idleEvictMockDB) GetForeignKeys(string, string) ([]connection.ForeignKeyDefinition, error) {
	return nil, nil
}
func (m *idleEvictMockDB) GetTriggers(string, string) ([]connection.TriggerDefinition, error) {
	return nil, nil
}

func TestEvictIdleCachedDatabasesRespectsLanesKeepAliveFileDBAndActiveWork(t *testing.T) {
	now := time.Now()
	metaIdle := &idleEvictMockDB{}
	metaFresh := &idleEvictMockDB{}
	queryIdle := &idleEvictMockDB{}
	queryKeepAlive := &idleEvictMockDB{}
	sqliteIdle := &idleEvictMockDB{}

	application := &App{
		dbCache: map[string]cachedDatabase{
			"mysql:meta" + metadataLaneCacheKeySuffix: {
				inst:       metaIdle,
				lastUsedAt: now.Add(-(metadataLaneIdleEvictTTL + time.Minute)),
				config:     connection.ConnectionConfig{Type: "mysql"},
			},
			"mysql:meta-fresh" + metadataLaneCacheKeySuffix: {
				inst:       metaFresh,
				lastUsedAt: now.Add(-time.Minute),
				config:     connection.ConnectionConfig{Type: "mysql"},
			},
			"mysql:query": {
				inst:       queryIdle,
				lastUsedAt: now.Add(-(queryLaneIdleEvictTTL + time.Minute)),
				config:     connection.ConnectionConfig{Type: "mysql"},
			},
			"mysql:keepalive": {
				inst:             queryKeepAlive,
				lastUsedAt:       now.Add(-time.Hour),
				keepAliveEnabled: true,
				config:           connection.ConnectionConfig{Type: "mysql"},
			},
			"sqlite:mem": {
				inst:       sqliteIdle,
				lastUsedAt: now.Add(-time.Hour),
				config:     connection.ConnectionConfig{Type: "sqlite"},
			},
		},
		connectFailures: map[string]cachedConnectFailure{
			"expired": {
				occurredAt: now.Add(-(dbConnectFailureCooldown + time.Minute)),
				err:        errors.New("timeout"),
			},
			"fresh": {
				occurredAt: now.Add(-time.Second),
				err:        errors.New("refused"),
			},
		},
		runningQueries: map[string]queryContext{
			"q1": {},
		},
	}

	// Active query blocks DB eviction, though expired failures are still swept.
	if evicted := application.evictIdleCachedDatabases(now); evicted != 0 {
		t.Fatalf("evicted %d during active query, want 0", evicted)
	}
	if _, ok := application.connectFailures["expired"]; ok {
		t.Fatal("expected expired connect failure to be swept")
	}
	if _, ok := application.connectFailures["fresh"]; !ok {
		t.Fatal("expected fresh connect failure to remain")
	}

	// Open SQL transaction also blocks DB eviction.
	delete(application.runningQueries, "q1")
	application.sqlTransactions = map[string]*managedSQLTransaction{
		"tx-1": {id: "tx-1", finished: false},
	}
	if evicted := application.evictIdleCachedDatabases(now); evicted != 0 {
		t.Fatalf("evicted %d during active SQL transaction, want 0", evicted)
	}

	// Once idle, only stale non-keepalive non-file connections are closed.
	application.sqlTransactions["tx-1"].finished = true
	if evicted := application.evictIdleCachedDatabases(now); evicted != 2 {
		t.Fatalf("evicted = %d, want 2", evicted)
	}
	if metaIdle.closed.Load() != 1 || queryIdle.closed.Load() != 1 {
		t.Fatalf("expected stale metadata and query pools to close, got meta=%d query=%d", metaIdle.closed.Load(), queryIdle.closed.Load())
	}
	if metaFresh.closed.Load() != 0 || queryKeepAlive.closed.Load() != 0 || sqliteIdle.closed.Load() != 0 {
		t.Fatalf("unexpectedly closed protected connections")
	}
}

func TestWindowsWebViewJobPollBackoff(t *testing.T) {
	if got := nextWindowsWebViewJobPollInterval(0, 0); got != windowsWebViewJobFastPollInterval {
		t.Fatalf("startup interval = %s, want %s", got, windowsWebViewJobFastPollInterval)
	}
	if got := nextWindowsWebViewJobPollInterval(1, 2); got != windowsWebViewJobFastPollInterval {
		t.Fatalf("early assigned interval = %s, want %s", got, windowsWebViewJobFastPollInterval)
	}
	if got := nextWindowsWebViewJobPollInterval(1, 3); got != windowsWebViewJobMediumPollInterval {
		t.Fatalf("medium stable interval = %s, want %s", got, windowsWebViewJobMediumPollInterval)
	}
	if got := nextWindowsWebViewJobPollInterval(1, 6); got != windowsWebViewJobIdlePollInterval {
		t.Fatalf("steady idle interval = %s, want %s", got, windowsWebViewJobIdlePollInterval)
	}
}

func TestUnfocusedOvernightMemoryTrimAndMetadataPrune(t *testing.T) {
	now := time.Now()
	store := newMetadataCacheStore()
	store.entries["expired"] = metadataCacheEntry{
		value:     []string{"t1"},
		fetchedAt: now.Add(-(metadataCacheTTL + time.Minute)),
		bytes:     64,
	}
	store.entries["fresh"] = metadataCacheEntry{
		value:     []string{"t2"},
		fetchedAt: now.Add(-time.Second),
		bytes:     64,
	}
	store.totalBytes = 128

	application := &App{metadataCache: store}
	t.Cleanup(application.StopIdleMemoryTrim)
	application.SetWindowFocusedForMemoryTrim(false)
	application.idleMemoryTrim.unfocusedAt.Store(now.Add(-(idleUnfocusedTrimDelay / 2)).UnixNano())
	if application.shouldTrimIdleMemory(now) {
		t.Fatal("recently unfocused window must not trim before delay")
	}

	application.idleMemoryTrim.unfocusedAt.Store(now.Add(-(idleUnfocusedTrimDelay + time.Minute)).UnixNano())
	if !application.shouldTrimIdleMemory(now) {
		t.Fatal("long-unfocused idle window should trigger overnight trim")
	}

	// Working in a detached focused window must block unfocused idle trim.
	prevFocusedCheck := isAnyDesktopWindowFocusedFn
	isAnyDesktopWindowFocusedFn = func() bool { return true }
	if application.shouldTrimIdleMemory(now) {
		isAnyDesktopWindowFocusedFn = prevFocusedCheck
		t.Fatal("focused detached window must block unfocused idle trim")
	}
	isAnyDesktopWindowFocusedFn = prevFocusedCheck

	// Active import tasks or driver downloads must also block idle trim.
	application.importTasks = map[string]importTaskRegistration{"imp-1": {}}
	if application.shouldTrimIdleMemory(now) {
		t.Fatal("active import task must block idle trim")
	}
	delete(application.importTasks, "imp-1")

	application.driverDownloadActiveTaskIDByType = map[string]string{"mysql": "dl-1"}
	if application.shouldTrimIdleMemory(now) {
		t.Fatal("active driver download must block idle trim")
	}
	delete(application.driverDownloadActiveTaskIDByType, "mysql")

	application.reclaimIdleRuntimeCaches(now)
	if _, exists := store.entries["expired"]; exists {
		t.Fatal("expired metadata cache entry should be pruned on idle reclaim")
	}
	if _, exists := store.entries["fresh"]; !exists {
		t.Fatal("fresh metadata cache entry should remain")
	}

	application.SetWindowFocusedForMemoryTrim(true)
	if application.shouldTrimIdleMemory(now) {
		t.Fatal("focused visible window must not trigger idle trim")
	}
}

func TestWindowRestoreAndFocusResetWebViewMemoryTarget(t *testing.T) {
	previous := setWebViewMemoryTargetLowFn
	t.Cleanup(func() { setWebViewMemoryTargetLowFn = previous })

	var observed []bool
	setWebViewMemoryTargetLowFn = func(low bool) {
		observed = append(observed, low)
	}

	application := &App{}
	t.Cleanup(application.StopIdleMemoryTrim)
	application.SetWindowHiddenForMemoryTrim(false)
	application.SetWindowFocusedForMemoryTrim(true)

	if len(observed) != 2 || observed[0] != false || observed[1] != false {
		t.Fatalf("observed WebView memory target calls = %v, want [false false]", observed)
	}
}

func TestStopIdleMemoryTrimExitsLoopCleanly(t *testing.T) {
	application := &App{}
	application.SetWindowHiddenForMemoryTrim(true)
	application.StopIdleMemoryTrim()
	// Calling StopIdleMemoryTrim multiple times must be idempotent.
	application.StopIdleMemoryTrim()
}
