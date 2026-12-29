package app

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/redis"
)

type blockingDialRedisClient struct {
	capturingRedisClient
	onConnect   func(connection.ConnectionConfig) error
	pingErr     error
	selectCalls atomic.Int32
	currentDB   int
	setAddErr   error
}

func (c *blockingDialRedisClient) Connect(cfg connection.ConnectionConfig) error {
	c.connectConfig = cfg
	c.currentDB = cfg.RedisDB
	if c.onConnect != nil {
		return c.onConnect(cfg)
	}
	return nil
}

func (c *blockingDialRedisClient) Ping() error {
	return c.pingErr
}

func (c *blockingDialRedisClient) SelectDB(index int) error {
	c.selectCalls.Add(1)
	c.currentDB = index
	return nil
}

func (c *blockingDialRedisClient) GetCurrentDB() int {
	return c.currentDB
}

func (c *blockingDialRedisClient) SetAdd(key string, members ...string) error {
	if c.setAddErr != nil {
		return c.setAddErr
	}
	return nil
}

func TestGetRedisClientDoesNotBlockOtherHostsWhileSlowHostDials(t *testing.T) {
	origFactory := newRedisClientFunc
	origProxy := resolveDialConfigWithProxyFunc
	t.Cleanup(func() {
		newRedisClientFunc = origFactory
		resolveDialConfigWithProxyFunc = origProxy
		CloseAllRedisClients()
	})
	CloseAllRedisClients()

	slowDialStarted := make(chan struct{})
	releaseSlowDial := make(chan struct{})
	var fastDone atomic.Bool

	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}
	newRedisClientFunc = func() redis.RedisClient {
		return &blockingDialRedisClient{
			onConnect: func(cfg connection.ConnectionConfig) error {
				if cfg.Host == "slow.redis.local" {
					close(slowDialStarted)
					<-releaseSlowDial
				}
				return nil
			},
		}
	}

	app := &App{configDir: t.TempDir()}
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, _ = app.getRedisClient(connection.ConnectionConfig{Type: "redis", Host: "slow.redis.local", Port: 6379})
	}()

	<-slowDialStarted

	fastFinished := make(chan error, 1)
	go func() {
		_, err := app.getRedisClient(connection.ConnectionConfig{Type: "redis", Host: "fast.redis.local", Port: 6379})
		fastDone.Store(true)
		fastFinished <- err
	}()

	select {
	case err := <-fastFinished:
		if err != nil {
			t.Fatalf("fast Redis host failed while slow host was dialing: %v", err)
		}
	case <-time.After(1 * time.Second):
		close(releaseSlowDial)
		wg.Wait()
		t.Fatal("global redisCacheMu remained blocked during slow Redis Connect")
	}

	close(releaseSlowDial)
	wg.Wait()
}

func TestRedisSelectDBSkipsDuplicateSelectAndCollectionErrorsEvictUnhealthyClient(t *testing.T) {
	origFactory := newRedisClientFunc
	origProxy := resolveDialConfigWithProxyFunc
	t.Cleanup(func() {
		newRedisClientFunc = origFactory
		resolveDialConfigWithProxyFunc = origProxy
		CloseAllRedisClients()
	})
	CloseAllRedisClients()

	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	first := &blockingDialRedisClient{}
	second := &blockingDialRedisClient{}
	var dials atomic.Int32
	newRedisClientFunc = func() redis.RedisClient {
		if dials.Add(1) == 1 {
			return first
		}
		return second
	}

	app := &App{configDir: t.TempDir()}
	cfg := connection.ConnectionConfig{Type: "redis", Host: "select.redis.local", Port: 6379}

	res := app.RedisSelectDB(cfg, 3)
	if !res.Success {
		t.Fatalf("RedisSelectDB failed: %s", res.Message)
	}
	if first.selectCalls.Load() != 0 {
		t.Fatalf("RedisSelectDB must not call SelectDB when cached handle is already on dbIndex, got %d calls", first.selectCalls.Load())
	}

	// Unhealthy transport failure on a collection mutation must evict the broken cached client.
	first.setAddErr = errors.New("EOF")
	first.pingErr = errors.New("connection reset by peer")
	cfgDB3 := cfg
	cfgDB3.RedisDB = 3
	if setRes := app.RedisSetAdd(cfgDB3, "tags", []string{"a"}); setRes.Success {
		t.Fatal("expected RedisSetAdd to fail on EOF")
	}

	nextClient, err := app.getRedisClient(cfgDB3)
	if err != nil {
		t.Fatalf("getRedisClient after eviction failed: %v", err)
	}
	if nextClient != second {
		t.Fatal("expected unhealthy Redis client to be evicted after collection mutation error")
	}
}

func TestWithRedisReadRetrySkipsTimeoutAndNonCachedEvictionReturnsFalse(t *testing.T) {
	origFactory := newRedisClientFunc
	origProxy := resolveDialConfigWithProxyFunc
	t.Cleanup(func() {
		newRedisClientFunc = origFactory
		resolveDialConfigWithProxyFunc = origProxy
		CloseAllRedisClients()
	})
	CloseAllRedisClients()

	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}

	// Non-cached client eviction must return false so metadataSession handles never double-dial.
	nonCached := &blockingDialRedisClient{pingErr: errors.New("broken pipe")}
	if evicted := evictRedisClientIfUnhealthy(nonCached); evicted {
		t.Fatal("evictRedisClientIfUnhealthy must return false when client is not in redisCache")
	}

	// Timeout error in withRedisReadRetry must NOT trigger eviction or a second large read.
	var dials atomic.Int32
	var opCalls atomic.Int32
	client := &blockingDialRedisClient{pingErr: errors.New("timeout")}
	newRedisClientFunc = func() redis.RedisClient {
		dials.Add(1)
		return client
	}

	app := &App{configDir: t.TempDir()}
	cfg := connection.ConnectionConfig{Type: "redis", Host: "timeout.redis.local", Port: 6379}
	_, err := withRedisReadRetry(app, cfg, func(redis.RedisClient) (string, error) {
		opCalls.Add(1)
		return "", context.DeadlineExceeded
	})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected context.DeadlineExceeded, got %v", err)
	}
	if opCalls.Load() != 1 || dials.Load() != 1 {
		t.Fatalf("expected timeout error not to retry/redial, opCalls=%d dials=%d", opCalls.Load(), dials.Load())
	}

	// CloseAllRedisClients must safely handle short cache keys (< 12 chars) without panicking.
	redisCacheMu.Lock()
	redisCache["short"] = &blockingDialRedisClient{}
	redisCacheMu.Unlock()
	CloseAllRedisClients()
}
