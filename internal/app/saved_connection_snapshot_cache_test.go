package app

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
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

func TestSavedConnectionSnapshotCacheDeepClonesAllReferenceFields(t *testing.T) {
	configDir := t.TempDir()
	// Create dummy files so stat fingerprint succeeds.
	repo := newSavedConnectionRepository(configDir, nil)
	if err := os.WriteFile(repo.connectionsPath(), []byte(`{"connections":[]}`), 0o644); err != nil {
		t.Fatalf("write connections file: %v", err)
	}
	if err := os.WriteFile(repo.dailySecrets().Path(), []byte(`{}`), 0o600); err != nil {
		t.Fatalf("write daily secrets file: %v", err)
	}
	t.Cleanup(func() { invalidateSavedConnectionSnapshotCache(configDir) })

	connStat, secStat, ok := repo.captureSnapshotStatFingerprints()
	if !ok {
		t.Fatal("captureSnapshotStatFingerprints failed")
	}

	encodeBase64 := true
	jvmReadOnly := true
	profileEncodeBase64 := false
	profileJVMReadOnly := false

	sourceView := connection.SavedConnectionView{
		ID:   "conn-deep",
		Name: "Deep Clone Test",
		Config: connection.ConnectionConfig{
			ID:    "conn-deep",
			Type:  "mysql",
			Host:  "db.local",
			Port:  3306,
			Hosts: []string{"db1.local:3306", "db2.local:3306"},
			MetadataScope: &connection.MetadataDiscoveryScope{
				ForceRefresh: true,
				Schemas: &connection.MetadataSchemaScope{
					Mode:  "include",
					Names: []string{"app_schema"},
				},
			},
			SSH: connection.SSHConfig{Host: "bastion.local", Port: 22, User: "ops"}.
				WithManagedHostKeyTrustStore("/tmp/trust-a").
				WithHostKeyIdentity("orig-ssh.local", 2222),
			HTTPTunnel: connection.HTTPTunnelConfig{
				Host:         "tunnel.local",
				EncodeBase64: &encodeBase64,
			},
			JVM: connection.JVMConfig{
				ReadOnly:     &jvmReadOnly,
				AllowedModes: []string{"jmx", "agent"},
				JMX: connection.JVMJMXConfig{
					DomainAllowlist: []string{"java.lang"},
				},
			},
		},
		Profiles: []connection.ConnectionProfile{
			{
				ID:   "prof-1",
				Name: "RO Profile",
				Config: connection.ConnectionConfig{
					Hosts: []string{"ro.local:3306"},
					HTTPTunnel: connection.HTTPTunnelConfig{
						EncodeBase64: &profileEncodeBase64,
					},
					JVM: connection.JVMConfig{
						ReadOnly:     &profileJVMReadOnly,
						AllowedModes: []string{"endpoint"},
						JMX: connection.JVMJMXConfig{
							DomainAllowlist: []string{"com.example"},
						},
					},
				},
			},
		},
	}

	repo.storeSnapshotCacheWithStats("conn-deep", "", false, sourceView, connectionSecretBundle{Password: "pw"}, connStat, secStat)

	// Load using an uncleaned configDir variant to verify filepath.Clean key normalization.
	uncleanedRepo := newSavedConnectionRepository(configDir+string(filepath.Separator)+".", nil)
	first, _, hit := uncleanedRepo.loadCachedSnapshotIfUnchanged("conn-deep", "", false)
	if !hit {
		t.Fatal("expected cache hit with uncleaned configDir path")
	}

	// Mutate EVERY reference field on the returned clone.
	first.Config.Hosts[0] = "MUTATED"
	first.Config.MetadataScope.ForceRefresh = false
	first.Config.MetadataScope.Schemas.Names[0] = "MUTATED_SCHEMA"
	*first.Config.HTTPTunnel.EncodeBase64 = false
	*first.Config.JVM.ReadOnly = false
	first.Config.JVM.AllowedModes[0] = "MUTATED_MODE"
	first.Config.JVM.JMX.DomainAllowlist[0] = "MUTATED_DOMAIN"
	first.Config.SSH = first.Config.SSH.WithManagedHostKeyTrustStore("/tmp/MUTATED").WithHostKeyIdentity("mutated.local", 9999)
	first.Profiles[0].Config.Hosts[0] = "MUTATED_RO"
	*first.Profiles[0].Config.HTTPTunnel.EncodeBase64 = true
	*first.Profiles[0].Config.JVM.ReadOnly = true
	first.Profiles[0].Config.JVM.AllowedModes[0] = "MUTATED_PROF_MODE"
	first.Profiles[0].Config.JVM.JMX.DomainAllowlist[0] = "MUTATED_PROF_DOMAIN"

	second, _, hit := repo.loadCachedSnapshotIfUnchanged("conn-deep", "", false)
	if !hit {
		t.Fatal("expected second cache hit")
	}
	if second.Config.Hosts[0] != "db1.local:3306" {
		t.Fatalf("Config.Hosts aliased: got %q", second.Config.Hosts[0])
	}
	if second.Config.MetadataScope == nil || !second.Config.MetadataScope.ForceRefresh || second.Config.MetadataScope.Schemas.Names[0] != "app_schema" {
		t.Fatalf("Config.MetadataScope aliased: %#v", second.Config.MetadataScope)
	}
	if second.Config.HTTPTunnel.EncodeBase64 == nil || !*second.Config.HTTPTunnel.EncodeBase64 {
		t.Fatalf("Config.HTTPTunnel.EncodeBase64 aliased: %#v", second.Config.HTTPTunnel.EncodeBase64)
	}
	if second.Config.JVM.ReadOnly == nil || !*second.Config.JVM.ReadOnly {
		t.Fatalf("Config.JVM.ReadOnly aliased: %#v", second.Config.JVM.ReadOnly)
	}
	if second.Config.JVM.AllowedModes[0] != "jmx" || second.Config.JVM.JMX.DomainAllowlist[0] != "java.lang" {
		t.Fatalf("Config.JVM slices aliased: modes=%v allowlist=%v", second.Config.JVM.AllowedModes, second.Config.JVM.JMX.DomainAllowlist)
	}
	if second.Config.SSH.ManagedHostKeyTrustStorePath() != "/tmp/trust-a" {
		t.Fatalf("Config.SSH.runtime trust store aliased: got %q", second.Config.SSH.ManagedHostKeyTrustStorePath())
	}
	if h, p := second.Config.SSH.HostKeyIdentity(); h != "orig-ssh.local" || p != 2222 {
		t.Fatalf("Config.SSH.runtime identity aliased: got %s:%d", h, p)
	}
	if second.Profiles[0].Config.Hosts[0] != "ro.local:3306" ||
		*second.Profiles[0].Config.HTTPTunnel.EncodeBase64 != false ||
		*second.Profiles[0].Config.JVM.ReadOnly != false ||
		second.Profiles[0].Config.JVM.AllowedModes[0] != "endpoint" ||
		second.Profiles[0].Config.JVM.JMX.DomainAllowlist[0] != "com.example" {
		t.Fatalf("Profile Config fields aliased: %#v", second.Profiles[0].Config)
	}
}

func TestSavedConnectionSnapshotCacheEvictsLRUWitoutFullCliffAndClearsOnIdle(t *testing.T) {
	configDir := t.TempDir()
	repo := newSavedConnectionRepository(configDir, nil)
	if err := os.WriteFile(repo.connectionsPath(), []byte(`{"connections":[]}`), 0o644); err != nil {
		t.Fatalf("write connections file: %v", err)
	}
	if err := os.WriteFile(repo.dailySecrets().Path(), []byte(`{}`), 0o600); err != nil {
		t.Fatalf("write daily secrets file: %v", err)
	}
	origNow := savedConnectionSnapshotCacheNow
	t.Cleanup(func() {
		savedConnectionSnapshotCacheNow = origNow
		invalidateSavedConnectionSnapshotCache(configDir)
	})

	connStat, secStat, ok := repo.captureSnapshotStatFingerprints()
	if !ok {
		t.Fatal("captureSnapshotStatFingerprints failed")
	}

	baseTime := time.Now()
	savedConnectionSnapshotCacheMu.Lock()
	clear(savedConnectionSnapshotCache)
	savedConnectionSnapshotCacheMu.Unlock()

	for i := 0; i < maxSavedConnectionSnapshotCacheEntries+5; i++ {
		ts := baseTime.Add(time.Duration(i) * time.Millisecond)
		savedConnectionSnapshotCacheNow = func() time.Time { return ts }
		id := fmt.Sprintf("conn-%03d", i)
		repo.storeSnapshotCacheWithStats(id, "", false, connection.SavedConnectionView{ID: id}, connectionSecretBundle{Password: "pw"}, connStat, secStat)
	}

	savedConnectionSnapshotCacheMu.RLock()
	count := len(savedConnectionSnapshotCache)
	savedConnectionSnapshotCacheMu.RUnlock()
	if count != maxSavedConnectionSnapshotCacheEntries {
		t.Fatalf("expected LRU eviction to preserve %d entries without full clear cliff, got %d", maxSavedConnectionSnapshotCacheEntries, count)
	}

	// Idle memory trim must clear cached plaintext snapshots for the App's configDir.
	app := &App{configDir: configDir}
	app.reclaimIdleRuntimeCaches(time.Now())
	if _, _, hit := repo.loadCachedSnapshotIfUnchanged(fmt.Sprintf("conn-%03d", maxSavedConnectionSnapshotCacheEntries+4), "", false); hit {
		t.Fatal("expected reclaimIdleRuntimeCaches to clear saved connection snapshot cache")
	}
}
