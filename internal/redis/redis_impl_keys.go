package redis

import (
	"context"
	"fmt"
	"time"
)

// GetKeyType returns the type of a key
func (r *RedisClientImpl) GetKeyType(key string) (string, error) {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(metadataContextFor(r), 5*time.Second)
	defer cancel()
	return snap.client.Type(ctx, snap.toPhysicalKey(key)).Result()
}

// GetTTL returns the TTL of a key in seconds
func (r *RedisClientImpl) GetTTL(key string) (int64, error) {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return 0, err
	}
	return snap.readKeyTTL(metadataContextFor(r), snap.toPhysicalKey(key))
}

func (s redisClientSnapshot) readKeyTTL(parent context.Context, physicalKey string) (int64, error) {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()

	ttl, err := s.client.TTL(ctx, physicalKey).Result()
	if err != nil {
		return 0, err
	}
	return toRedisTTLSeconds(ttl), nil
}

// SetTTL sets the TTL of a key
func (r *RedisClientImpl) SetTTL(key string, ttl int64) error {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if ttl < 0 {
		// Remove expiry
		return snap.client.Persist(ctx, snap.toPhysicalKey(key)).Err()
	}
	return snap.client.Expire(ctx, snap.toPhysicalKey(key), time.Duration(ttl)*time.Second).Err()
}

// DeleteKeys deletes one or more keys
func (r *RedisClientImpl) DeleteKeys(keys []string) (int64, error) {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return 0, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	physicalKeys := snap.toPhysicalKeys(keys)
	if len(physicalKeys) == 0 {
		return 0, nil
	}
	return snap.client.Del(ctx, physicalKeys...).Result()
}

// RenameKey renames a key
func (r *RedisClientImpl) RenameKey(oldKey, newKey string) error {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return snap.client.Rename(ctx, snap.toPhysicalKey(oldKey), snap.toPhysicalKey(newKey)).Err()
}

// KeyExists checks if a key exists
func (r *RedisClientImpl) KeyExists(key string) (bool, error) {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return false, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	n, err := snap.client.Exists(ctx, snap.toPhysicalKey(key)).Result()
	return n > 0, err
}

func (s redisClientSnapshot) readKeyHeader(parent context.Context, physicalKey string) (string, int64, error) {
	typeCtx, typeCancel := context.WithTimeout(parent, 5*time.Second)
	keyType, err := s.client.Type(typeCtx, physicalKey).Result()
	typeCancel()
	if err != nil {
		return "", 0, err
	}
	ttl, _ := s.readKeyTTL(parent, physicalKey)
	if err := normalizeRedisGetValueError(keyType, ttl); err != nil {
		return "", 0, err
	}
	return keyType, ttl, nil
}

// GetValue gets the value of a key with automatic type detection
func (r *RedisClientImpl) GetValue(key string) (*RedisValue, error) {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return nil, err
	}
	parentCtx := metadataContextFor(r)
	physicalKey := snap.toPhysicalKey(key)
	keyType, ttl, err := snap.readKeyHeader(parentCtx, physicalKey)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(parentCtx, 30*time.Second)
	defer cancel()

	value, length, err := snap.readValueByType(ctx, keyType, physicalKey)
	if err != nil {
		return nil, err
	}
	return &RedisValue{
		Type:   keyType,
		TTL:    ttl,
		Value:  value,
		Length: length,
	}, nil
}

func (s redisClientSnapshot) readValueByType(ctx context.Context, keyType, physicalKey string) (any, int64, error) {
	switch keyType {
	case "string":
		val, err := s.client.Get(ctx, physicalKey).Result()
		if err != nil {
			return nil, 0, err
		}
		return val, int64(len(val)), nil
	case "hash":
		return s.readHashEntries(ctx, physicalKey)
	case "list":
		return s.readListValuePreview(ctx, physicalKey)
	case "set":
		return s.readSetValuePreview(ctx, physicalKey)
	case "zset":
		return s.readZSetValuePreview(ctx, physicalKey)
	case "stream":
		return s.readStreamValuePreview(ctx, physicalKey)
	default:
		return nil, 0, fmt.Errorf("不支持的 Redis 数据类型: %s", keyType)
	}
}

func (s redisClientSnapshot) readListValuePreview(ctx context.Context, physicalKey string) ([]string, int64, error) {
	length, err := s.client.LLen(ctx, physicalKey).Result()
	if err != nil {
		return nil, 0, err
	}
	limit := min(length, int64(1000))
	if limit <= 0 {
		return []string{}, 0, nil
	}
	val, err := s.client.LRange(ctx, physicalKey, 0, limit-1).Result()
	if err != nil {
		return nil, 0, err
	}
	return val, length, nil
}

func (s redisClientSnapshot) readSetValuePreview(ctx context.Context, physicalKey string) ([]string, int64, error) {
	length, err := s.client.SCard(ctx, physicalKey).Result()
	if err != nil {
		return nil, 0, err
	}
	members, err := s.client.SMembers(ctx, physicalKey).Result()
	if err != nil {
		return nil, 0, err
	}
	return members, length, nil
}

func (s redisClientSnapshot) readZSetValuePreview(ctx context.Context, physicalKey string) ([]ZSetMember, int64, error) {
	length, err := s.client.ZCard(ctx, physicalKey).Result()
	if err != nil {
		return nil, 0, err
	}
	limit := min(length, int64(1000))
	if limit <= 0 {
		return []ZSetMember{}, 0, nil
	}
	val, err := s.client.ZRangeWithScores(ctx, physicalKey, 0, limit-1).Result()
	if err != nil {
		return nil, 0, err
	}
	members := make([]ZSetMember, len(val))
	for i, z := range val {
		members[i] = ZSetMember{
			Member: z.Member.(string),
			Score:  z.Score,
		}
	}
	return members, length, nil
}

func (s redisClientSnapshot) readStreamValuePreview(ctx context.Context, physicalKey string) ([]StreamEntry, int64, error) {
	length, err := s.client.XLen(ctx, physicalKey).Result()
	if err != nil {
		return nil, 0, err
	}
	if length <= 0 {
		return []StreamEntry{}, length, nil
	}
	limit := min(length, int64(1000))
	val, err := s.client.XRangeN(ctx, physicalKey, "-", "+", limit).Result()
	if err != nil {
		return nil, 0, err
	}
	return toStreamEntries(val), length, nil
}

// GetListValueDescending reads a list's tail window directly via LLEN+LRANGE
// and returns it reversed in descending order, avoiding a redundant head fetch.
func (r *RedisClientImpl) GetListValueDescending(key string, limit int64) (*RedisValue, error) {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 1000
	}
	parentCtx := metadataContextFor(r)
	physicalKey := snap.toPhysicalKey(key)
	keyType, ttl, err := snap.readKeyHeader(parentCtx, physicalKey)
	if err != nil {
		return nil, err
	}
	if keyType != "list" {
		return &RedisValue{Type: keyType, TTL: ttl}, nil
	}

	ctx, cancel := context.WithTimeout(parentCtx, 30*time.Second)
	defer cancel()

	length, err := snap.client.LLen(ctx, physicalKey).Result()
	if err != nil {
		return nil, err
	}
	if length <= 0 {
		return &RedisValue{Type: "list", TTL: ttl, Value: []string{}, Length: 0}, nil
	}
	start := length - limit
	if start < 0 {
		start = 0
	}
	values, err := snap.client.LRange(ctx, physicalKey, start, -1).Result()
	if err != nil {
		return nil, err
	}
	for left, right := 0, len(values)-1; left < right; left, right = left+1, right-1 {
		values[left], values[right] = values[right], values[left]
	}
	return &RedisValue{
		Type:   "list",
		TTL:    ttl,
		Value:  values,
		Length: length,
	}, nil
}

// GetString gets a string value
func (r *RedisClientImpl) GetString(key string) (string, error) {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return snap.client.Get(ctx, snap.toPhysicalKey(key)).Result()
}

// SetString sets a string value with optional TTL
func (r *RedisClientImpl) SetString(key, value string, ttl int64) error {
	snap, err := r.connectedSnapshot()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	var expiration time.Duration
	if ttl > 0 {
		expiration = time.Duration(ttl) * time.Second
	}
	return snap.client.Set(ctx, snap.toPhysicalKey(key), value, expiration).Err()
}
