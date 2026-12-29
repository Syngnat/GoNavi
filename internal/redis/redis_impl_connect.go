package redis

import (
	"context"
	"crypto/tls"
	"net"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/logger"
	"GoNavi-Wails/internal/ssh"

	"github.com/redis/go-redis/v9"
)

type redisDialOutcome struct {
	client        redis.UniversalClient
	singleClient  *redis.Client
	clusterClient *redis.ClusterClient
	config        connection.ConnectionConfig
	currentDB     int
	isCluster     bool
	seedAddrs     []string
	forwarder     *ssh.LocalForwarder
}

// Connect establishes a connection to Redis
func (r *RedisClientImpl) Connect(config connection.ConnectionConfig) error {
	_ = r.Close()

	config.Password = sanitizeRedisPassword(config.Password)
	config.RedisSentinelPassword = sanitizeRedisPassword(config.RedisSentinelPassword)
	if config.RedisDB < 0 {
		config.RedisDB = 0
	}
	seedAddrs, err := buildRedisSeedAddrs(config)
	if err != nil {
		return err
	}

	topology := strings.ToLower(strings.TrimSpace(config.Topology))
	isSentinel := topology == "sentinel"
	isCluster := !isSentinel && (topology == "cluster" || len(seedAddrs) > 1)
	if isCluster && config.RedisDB >= redisClusterLogicalDBCount {
		config.RedisDB = 0
	}
	currentDB := config.RedisDB

	if (isCluster || isSentinel) && config.UseSSH {
		return localizedRedisBackendError("redis.backend.error.topology_ssh_tunnel_unsupported", map[string]any{
			"topology": redisTopologyDisplayName(topology),
		})
	}

	timeout := normalizeRedisTimeout(config.Timeout)
	var outcome redisDialOutcome
	switch {
	case isSentinel:
		outcome, err = dialRedisSentinel(config, seedAddrs, currentDB, timeout)
	case isCluster:
		outcome, err = dialRedisCluster(config, seedAddrs, currentDB, timeout)
	default:
		outcome, err = dialRedisStandalone(config, seedAddrs, currentDB, timeout)
	}
	if err != nil {
		return err
	}

	r.installDialOutcome(outcome)
	return nil
}

func (r *RedisClientImpl) installDialOutcome(outcome redisDialOutcome) {
	r.mu.Lock()
	oldClient := r.client
	oldForwarder := r.forwarder
	r.client = outcome.client
	r.singleClient = outcome.singleClient
	r.clusterClient = outcome.clusterClient
	r.config = outcome.config
	r.currentDB = outcome.currentDB
	r.isCluster = outcome.isCluster
	r.seedAddrs = append([]string(nil), outcome.seedAddrs...)
	r.forwarder = outcome.forwarder
	r.mu.Unlock()

	if oldClient != nil {
		_ = oldClient.Close()
	}
	if oldForwarder != nil {
		_ = oldForwarder.Release()
	}
}

func dialRedisSentinel(config connection.ConnectionConfig, seedAddrs []string, currentDB int, timeout time.Duration) (redisDialOutcome, error) {
	masterName := strings.TrimSpace(config.RedisSentinelMaster)
	if masterName == "" {
		return redisDialOutcome{}, localizedRedisBackendError("redis.backend.error.sentinel_master_required", nil)
	}
	attempts := []connection.ConnectionConfig{config}
	if shouldTryRedisSSLPreferredFallback(config) {
		attempts = append(attempts, withRedisSSLDisabled(config))
	}

	var failures []string
	for idx, attempt := range attempts {
		tlsConfig, tlsErr := resolveRedisDialTLSConfig(attempt, seedAddrs[0])
		if tlsErr != nil {
			failures = append(failures, redisConnectAttemptFailureMessage("redis.backend.error.connect_tls_setup_failed", idx+1, tlsErr))
			continue
		}
		opts := &redis.FailoverOptions{
			MaxRetries:            -1,
			ContextTimeoutEnabled: true,
			MasterName:            masterName,
			SentinelAddrs:         seedAddrs,
			Username:              strings.TrimSpace(attempt.User),
			Password:              attempt.Password,
			SentinelUsername:      strings.TrimSpace(attempt.RedisSentinelUser),
			SentinelPassword:      attempt.RedisSentinelPassword,
			DB:                    currentDB,
			DialTimeout:           timeout,
			ReadTimeout:           timeout,
			WriteTimeout:          timeout,
			TLSConfig:             tlsConfig,
		}
		sentinelClient := redis.NewFailoverClient(opts)
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		pingErr := sentinelClient.Ping(ctx).Err()
		cancel()
		if pingErr != nil {
			_ = sentinelClient.Close()
			failures = append(failures, redisConnectAttemptFailureMessage("redis.backend.error.connect_attempt_failed", idx+1, pingErr))
			continue
		}
		if idx > 0 {
			logger.Warnf("Redis Sentinel SSL 优先连接失败，已回退至明文连接")
		}
		logger.Infof("Redis Sentinel 连接成功: sentinels=%s master=%s DB=%d", strings.Join(seedAddrs, ","), masterName, currentDB)
		return redisDialOutcome{
			client:       sentinelClient,
			singleClient: sentinelClient,
			config:       attempt,
			currentDB:    currentDB,
			seedAddrs:    seedAddrs,
		}, nil
	}
	return redisDialOutcome{}, localizedRedisBackendError("redis.backend.error.sentinel_connect_failed", map[string]any{
		"detail": joinRedisFailures(failures),
	})
}

func dialRedisCluster(config connection.ConnectionConfig, seedAddrs []string, currentDB int, timeout time.Duration) (redisDialOutcome, error) {
	attempts := []connection.ConnectionConfig{config}
	if shouldTryRedisSSLPreferredFallback(config) {
		attempts = append(attempts, withRedisSSLDisabled(config))
	}

	var failures []string
	for idx, attempt := range attempts {
		tlsConfig, tlsErr := resolveRedisDialTLSConfig(attempt, seedAddrs[0])
		if tlsErr != nil {
			failures = append(failures, redisConnectAttemptFailureMessage("redis.backend.error.connect_tls_setup_failed", idx+1, tlsErr))
			continue
		}
		opts := &redis.ClusterOptions{
			MaxRetries:            -1,
			Addrs:                 seedAddrs,
			Username:              strings.TrimSpace(attempt.User),
			Password:              attempt.Password,
			DialTimeout:           timeout,
			ReadTimeout:           timeout,
			WriteTimeout:          timeout,
			ContextTimeoutEnabled: true,
			TLSConfig:             tlsConfig,
		}
		clusterClient := redis.NewClusterClient(opts)
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		pingErr := clusterClient.Ping(ctx).Err()
		cancel()
		if pingErr != nil {
			_ = clusterClient.Close()
			failures = append(failures, redisConnectAttemptFailureMessage("redis.backend.error.connect_attempt_failed", idx+1, pingErr))
			continue
		}
		if idx > 0 {
			logger.Warnf("Redis 集群 SSL 优先连接失败，已回退至明文连接")
		}
		logger.Infof("Redis 集群连接成功: seeds=%s 逻辑库=db%d", strings.Join(seedAddrs, ","), currentDB)
		return redisDialOutcome{
			client:        clusterClient,
			clusterClient: clusterClient,
			config:        attempt,
			currentDB:     currentDB,
			isCluster:     true,
			seedAddrs:     seedAddrs,
		}, nil
	}
	return redisDialOutcome{}, localizedRedisBackendError("redis.backend.error.cluster_connect_failed", map[string]any{
		"detail": joinRedisFailures(failures),
	})
}

func dialRedisStandalone(config connection.ConnectionConfig, seedAddrs []string, currentDB int, timeout time.Duration) (redisDialOutcome, error) {
	addr := seedAddrs[0]
	var forwarder *ssh.LocalForwarder
	if config.UseSSH {
		var err error
		forwarder, err = ssh.AcquireLocalForwarder(config.SSH, config.Host, config.Port)
		if err != nil {
			return redisDialOutcome{}, localizedRedisBackendErrorWithCause("redis.backend.error.ssh_tunnel_create_failed", map[string]any{
				"detail": err.Error(),
			}, err)
		}
		addr = forwarder.LocalAddr
		logger.Infof("Redis 通过 SSH 隧道连接: %s -> %s:%d", addr, config.Host, config.Port)
	}

	attempts := []connection.ConnectionConfig{config}
	if shouldTryRedisSSLPreferredFallback(config) {
		attempts = append(attempts, withRedisSSLDisabled(config))
	}

	var failures []string
	for idx, attempt := range attempts {
		tlsConfig, tlsErr := resolveRedisDialTLSConfig(attempt, addr)
		if tlsErr != nil {
			failures = append(failures, redisConnectAttemptFailureMessage("redis.backend.error.connect_tls_setup_failed", idx+1, tlsErr))
			continue
		}

		opts := &redis.Options{
			// Raw commands can be non-idempotent; a lost reply must not replay them.
			MaxRetries:            -1,
			ContextTimeoutEnabled: true,
			Addr:                  addr,
			Username:              strings.TrimSpace(attempt.User),
			Password:              attempt.Password,
			DB:                    currentDB,
			DialTimeout:           timeout,
			ReadTimeout:           timeout,
			WriteTimeout:          timeout,
			TLSConfig:             tlsConfig,
		}

		singleClient := redis.NewClient(opts)
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		pingErr := singleClient.Ping(ctx).Err()
		cancel()
		if pingErr != nil {
			_ = singleClient.Close()
			failures = append(failures, redisConnectAttemptFailureMessage("redis.backend.error.connect_attempt_failed", idx+1, pingErr))
			continue
		}

		if idx > 0 {
			logger.Warnf("Redis SSL 优先连接失败，已回退至明文连接")
		}
		logger.Infof("Redis 连接成功: %s DB=%d", addr, currentDB)
		return redisDialOutcome{
			client:       singleClient,
			singleClient: singleClient,
			config:       attempt,
			currentDB:    currentDB,
			seedAddrs:    seedAddrs,
			forwarder:    forwarder,
		}, nil
	}

	if forwarder != nil {
		_ = forwarder.Release()
	}
	return redisDialOutcome{}, localizedRedisBackendError("redis.backend.error.connect_failed", map[string]any{
		"detail": joinRedisFailures(failures),
	})
}

func resolveRedisDialTLSConfig(attempt connection.ConnectionConfig, addr string) (*tls.Config, error) {
	cfg, err := resolveRedisTLSConfig(attempt)
	if err != nil || cfg == nil {
		return cfg, err
	}
	if host, _, err := net.SplitHostPort(addr); err == nil && host != "" {
		cfg.ServerName = host
	}
	return cfg, nil
}

// Close closes the Redis connection
func (r *RedisClientImpl) Close() error {
	r.mu.Lock()
	client := r.client
	forwarder := r.forwarder
	r.client = nil
	r.singleClient = nil
	r.clusterClient = nil
	r.isCluster = false
	r.seedAddrs = nil
	r.forwarder = nil
	r.mu.Unlock()

	var firstErr error
	if client != nil {
		firstErr = client.Close()
	}
	if forwarder != nil {
		if err := forwarder.Release(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

// Ping tests the connection
func (r *RedisClientImpl) Ping() error {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return snap.client.Ping(ctx).Err()
}
