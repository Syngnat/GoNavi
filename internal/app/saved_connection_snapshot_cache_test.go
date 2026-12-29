package app

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/redis"
)

func TestSavedConnectionSnapshotCacheHitsAndInvalidates(t *testing.T) {
	configDir := t.TempDir()
	repo := newSavedConnectionRepository(configDir, nil)

	created, err := repo.Save(connection.SavedConnectionInput{
		Name: "Redis-Local",
		Config: connection.ConnectionConfig{
			Type:         "redis",
			Host:         "127.0.0.1",
			Port:         6379,
			Password:     "initial-secret-password",
			SavePassword: true,
		},
	})
	if err != nil {
		t.Fatalf("save connection: %v", err)
	}

	hitsBefore := savedConnectionSnapshotCacheHits.Load()

	view1, bundle1, err := repo.loadConnectionSnapshotContext(context.Background(), created.ID)
	if err != nil {
		t.Fatalf("first loadConnectionSnapshotContext: %v", err)
	}
	if view1.ID != created.ID || bundle1.Password != "initial-secret-password" {
		t.Fatalf("unexpected first snapshot: id=%s password=%q", view1.ID, bundle1.Password)
	}

	// Second read with unchanged files must hit the stat-validated snapshot cache exactly once.
	view2, bundle2, err := repo.loadConnectionSnapshotContext(context.Background(), created.ID)
	if err != nil {
		t.Fatalf("second loadConnectionSnapshotContext: %v", err)
	}
	if view2.ID != created.ID || bundle2.Password != "initial-secret-password" {
		t.Fatalf("unexpected cached snapshot: id=%s password=%q", view2.ID, bundle2.Password)
	}
	if got := savedConnectionSnapshotCacheHits.Load(); got != hitsBefore+1 {
		t.Fatalf("expected snapshot cache hit count %d, got %d", hitsBefore+1, got)
	}

	// Mutating immediately (no sleep, same filesystem mtime tick) must explicitly invalidate cache.
	_, err = repo.Save(connection.SavedConnectionInput{
		ID:       created.ID,
		Revision: view1.Revision,
		Name:     "Redis-Local-Updated",
		Config: connection.ConnectionConfig{
			Type:         "redis",
			Host:         "127.0.0.1",
			Port:         6380,
			Password:     "rotated-secret-password",
			SavePassword: true,
		},
	})
	if err != nil {
		t.Fatalf("update saved connection: %v", err)
	}

	view3, bundle3, err := repo.loadConnectionSnapshotContext(context.Background(), created.ID)
	if err != nil {
		t.Fatalf("third loadConnectionSnapshotContext: %v", err)
	}
	if view3.Config.Port != 6380 || bundle3.Password != "rotated-secret-password" {
		t.Fatalf("expected updated snapshot after mutation, got port=%d password=%q", view3.Config.Port, bundle3.Password)
	}

	// Deleting must invalidate the cache so deleted connections are not served stale.
	if err := repo.Delete(created.ID); err != nil {
		t.Fatalf("delete saved connection: %v", err)
	}
	if _, _, err := repo.loadConnectionSnapshotContext(context.Background(), created.ID); err == nil {
		t.Fatalf("expected error loading deleted saved connection")
	}
}

type stubRedisPingClient struct {
	capturingRedisClient
	pingCalls  atomic.Int32
	closeCalls atomic.Int32
	pingErr    error
	infoErr    error
	infoData   map[string]string
}

func (c *stubRedisPingClient) Ping() error {
	c.pingCalls.Add(1)
	return c.pingErr
}

func (c *stubRedisPingClient) Close() error {
	c.closeCalls.Add(1)
	return nil
}

func (c *stubRedisPingClient) GetServerInfo() (map[string]string, error) {
	if c.infoErr != nil {
		return nil, c.infoErr
	}
	return c.infoData, nil
}

func TestRedisClientPingTTLAndSelectiveEviction(t *testing.T) {
	app := &App{configDir: t.TempDir()}
	cfg := connection.ConnectionConfig{
		Type:    "redis",
		Host:    "127.0.0.1",
		Port:    16379,
		RedisDB: 0,
	}

	origFactory := newRedisClientFunc
	t.Cleanup(func() {
		newRedisClientFunc = origFactory
		CloseAllRedisClients()
	})
	CloseAllRedisClients()

	first := &stubRedisPingClient{infoData: map[string]string{"redis_version": "7.2.0"}}
	second := &stubRedisPingClient{infoData: map[string]string{"redis_version": "7.2.1"}}
	dialCount := 0
	newRedisClientFunc = func() redis.RedisClient {
		dialCount++
		if dialCount == 1 {
			return first
		}
		return second
	}

	// Initial dial populates cache; immediate follow-up hits skip Ping within redisCachePingTTL.
	c1, err := app.getRedisClient(cfg)
	if err != nil || c1 != first {
		t.Fatalf("first getRedisClient failed: client=%v err=%v", c1, err)
	}
	c2, err := app.getRedisClient(cfg)
	if err != nil || c2 != first {
		t.Fatalf("second getRedisClient failed: client=%v err=%v", c2, err)
	}
	if first.pingCalls.Load() != 0 {
		t.Fatalf("expected 0 Ping calls within redisCachePingTTL, got %d", first.pingCalls.Load())
	}

	// Backdate redisCacheLastPinged past TTL while keeping redisCacheLastUsed fresh:
	// Ping must still execute (non-sliding health check).
	key := getRedisClientCacheKey(cfg)
	redisCacheMu.Lock()
	redisCacheLastPinged[key] = time.Now().Add(-(redisCachePingTTL + time.Second))
	redisCacheLastUsed[key] = time.Now()
	redisCacheMu.Unlock()

	if _, err := app.getRedisClient(cfg); err != nil {
		t.Fatalf("post-TTL getRedisClient failed: %v", err)
	}
	if first.pingCalls.Load() != 1 {
		t.Fatalf("expected Ping to run once after redisCachePingTTL elapsed, got %d", first.pingCalls.Load())
	}

	// ACL / command error on a healthy connection must NOT evict or retry.
	first.infoErr = errors.New("NOPERM user has no permissions to run info")
	res := app.RedisGetServerInfo(cfg)
	if res.Success {
		t.Fatalf("expected ACL error to fail")
	}
	if dialCount != 1 {
		t.Fatalf("expected healthy client not to be evicted/redialed on ACL error, dialCount=%d", dialCount)
	}

	// Transport failure (Ping also fails) MUST evict unhealthy client and retry once on a fresh handle.
	first.pingErr = errors.New("connection reset by peer")
	first.infoErr = errors.New("EOF")
	res = app.RedisGetServerInfo(cfg)
	if !res.Success {
		t.Fatalf("expected retry on unhealthy handle to succeed, got %q", res.Message)
	}
	if dialCount != 2 {
		t.Fatalf("expected exactly 1 reconnect dial, got %d", dialCount)
	}
}
