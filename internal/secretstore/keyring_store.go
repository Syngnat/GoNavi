package secretstore

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/99designs/keyring"
	"golang.org/x/sync/singleflight"
)

type keyringClient interface {
	Get(key string) (keyring.Item, error)
	Set(item keyring.Item) error
	Remove(key string) error
}

type cachedKeyringEntry struct {
	data      []byte
	notFound  bool
	expiresAt time.Time
	lastUsed  time.Time
}

type keyringStore struct {
	ring            keyringClient
	nowFunc         func() time.Time
	cacheTTL        time.Duration
	negativeTTL     time.Duration
	cacheMu         sync.RWMutex
	cache           map[string]cachedKeyringEntry
	generation      map[string]uint64
	clearGeneration uint64
	getGroup        singleflight.Group
}

type keyringOpener func(cfg keyring.Config) (keyring.Keyring, error)

const (
	keyringItemLabel               = "GoNavi"
	defaultKeyringCacheTTL         = 3 * time.Minute
	defaultKeyringNegativeCacheTTL = 1 * time.Minute
	maxKeyringCacheEntries         = 256
)

var _ CacheClearer = (*keyringStore)(nil)

func NewKeyringStore() SecretStore {
	return newKeyringStoreWithOpener(runtime.GOOS, keyring.Open)
}

func newKeyringStoreWithOpener(goos string, open keyringOpener) SecretStore {
	cfg, err := keyringConfigFor(goos)
	if err != nil {
		return NewUnavailableStore(err.Error())
	}

	ring, err := open(cfg)
	if err != nil {
		return NewUnavailableStore(err.Error())
	}

	return &keyringStore{ring: ring}
}

func (s *keyringStore) now() time.Time {
	if s != nil && s.nowFunc != nil {
		return s.nowFunc()
	}
	return time.Now()
}

func (s *keyringStore) positiveCacheTTL() time.Duration {
	if s != nil && s.cacheTTL > 0 {
		return s.cacheTTL
	}
	return defaultKeyringCacheTTL
}

func (s *keyringStore) negativeCacheTTL() time.Duration {
	if s != nil && s.negativeTTL > 0 {
		return s.negativeTTL
	}
	return defaultKeyringNegativeCacheTTL
}

func (s *keyringStore) Put(ref string, payload []byte) error {
	// Label and Description surface in macOS Keychain ACL prompts; without a
	// label the prompt names the item as "" and users cannot tell which app
	// or secret is asking for permission.
	if err := wrapKeyringError(s.ring.Set(keyringItem(ref, payload))); err != nil {
		return err
	}
	now := s.now()
	s.commitMutation(ref, cachedKeyringEntry{
		data:      append([]byte(nil), payload...),
		expiresAt: now.Add(s.positiveCacheTTL()),
		lastUsed:  now,
	}, now)
	s.getGroup.Forget(ref)
	return nil
}

func keyringItem(ref string, payload []byte) keyring.Item {
	return keyring.Item{
		Key:         ref,
		Data:        payload,
		Label:       keyringItemLabel,
		Description: ref,
	}
}

func (s *keyringStore) Get(ref string) ([]byte, error) {
	if data, notFound, ok := s.getCached(ref); ok {
		if notFound {
			return nil, os.ErrNotExist
		}
		return data, nil
	}

	type getResult struct {
		data []byte
	}
	value, err, _ := s.getGroup.Do(ref, func() (any, error) {
		if data, notFound, ok := s.getCached(ref); ok {
			if notFound {
				return nil, os.ErrNotExist
			}
			return getResult{data: data}, nil
		}
		startClearGen, startRefGen := s.snapshotGeneration(ref)

		item, ringErr := s.ring.Get(ref)
		if ringErr != nil {
			wrapped := wrapKeyringError(ringErr)
			if os.IsNotExist(wrapped) {
				now := s.now()
				s.setCachedIfGeneration(ref, startClearGen, startRefGen, cachedKeyringEntry{
					notFound:  true,
					expiresAt: now.Add(s.negativeCacheTTL()),
					lastUsed:  now,
				}, now)
			}
			return nil, wrapped
		}
		if runtime.GOOS == "darwin" && strings.TrimSpace(item.Label) == "" && s.generationMatches(ref, startClearGen, startRefGen) {
			// Existing versions stored items without a Keychain label. Only migrate
			// after the original payload has been read successfully and no newer
			// Put/Delete raced in, so a denied ACL prompt or stale read can never
			// overwrite an encryption key.
			_ = s.ring.Set(keyringItem(ref, item.Data))
		}
		now := s.now()
		s.setCachedIfGeneration(ref, startClearGen, startRefGen, cachedKeyringEntry{
			data:      append([]byte(nil), item.Data...),
			expiresAt: now.Add(s.positiveCacheTTL()),
			lastUsed:  now,
		}, now)
		return getResult{data: append([]byte(nil), item.Data...)}, nil
	})
	if err != nil {
		return nil, err
	}
	res := value.(getResult)
	return append([]byte(nil), res.data...), nil
}

func (s *keyringStore) Delete(ref string) error {
	err := wrapKeyringError(s.ring.Remove(ref))
	if err == nil || os.IsNotExist(err) {
		now := s.now()
		s.commitMutation(ref, cachedKeyringEntry{
			notFound:  true,
			expiresAt: now.Add(s.negativeCacheTTL()),
			lastUsed:  now,
		}, now)
		s.getGroup.Forget(ref)
	}
	return err
}

// Clear zeros and drops all in-memory cached secret payloads and invalidates
// any in-flight reads so they cannot repopulate stale plaintext after Clear.
func (s *keyringStore) Clear() {
	if s == nil {
		return
	}
	s.cacheMu.Lock()
	s.clearGeneration++
	for ref, entry := range s.cache {
		clear(entry.data)
		delete(s.cache, ref)
	}
	clear(s.generation)
	s.cacheMu.Unlock()
}

func (s *keyringStore) snapshotGeneration(ref string) (uint64, uint64) {
	s.cacheMu.RLock()
	defer s.cacheMu.RUnlock()
	return s.clearGeneration, s.generation[ref]
}

func (s *keyringStore) generationMatches(ref string, clearGen, refGen uint64) bool {
	s.cacheMu.RLock()
	defer s.cacheMu.RUnlock()
	return s.clearGeneration == clearGen && s.generation[ref] == refGen
}

func (s *keyringStore) getCached(ref string) ([]byte, bool, bool) {
	now := s.now()
	s.cacheMu.RLock()
	if s.cache == nil {
		s.cacheMu.RUnlock()
		return nil, false, false
	}
	entry, ok := s.cache[ref]
	if !ok {
		s.cacheMu.RUnlock()
		return nil, false, false
	}
	if !entry.expiresAt.IsZero() && now.After(entry.expiresAt) {
		s.cacheMu.RUnlock()
		s.evictExpiredEntry(ref, now)
		return nil, false, false
	}
	if entry.notFound {
		s.cacheMu.RUnlock()
		return nil, true, true
	}
	cloned := append([]byte(nil), entry.data...)
	s.cacheMu.RUnlock()
	return cloned, false, true
}

func (s *keyringStore) evictExpiredEntry(ref string, now time.Time) {
	s.cacheMu.Lock()
	if entry, ok := s.cache[ref]; ok && !entry.expiresAt.IsZero() && now.After(entry.expiresAt) {
		clear(entry.data)
		delete(s.cache, ref)
	}
	s.cacheMu.Unlock()
}

func (s *keyringStore) commitMutation(ref string, entry cachedKeyringEntry, now time.Time) {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	if s.generation == nil {
		s.generation = make(map[string]uint64)
	}
	s.generation[ref]++
	if len(s.generation) > maxKeyringCacheEntries*4 {
		s.clearGeneration++
		clear(s.generation)
	}
	s.setCachedLocked(ref, entry, now)
}

func (s *keyringStore) setCachedIfGeneration(ref string, expectedClearGen, expectedRefGen uint64, entry cachedKeyringEntry, now time.Time) {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	if s.clearGeneration != expectedClearGen || s.generation[ref] != expectedRefGen {
		clear(entry.data)
		return
	}
	s.setCachedLocked(ref, entry, now)
}

func (s *keyringStore) setCachedLocked(ref string, entry cachedKeyringEntry, now time.Time) {
	if s.cache == nil {
		s.cache = make(map[string]cachedKeyringEntry)
	}
	if prev, exists := s.cache[ref]; exists {
		clear(prev.data)
	} else if len(s.cache) >= maxKeyringCacheEntries {
		s.pruneCacheLocked(now)
	}
	s.cache[ref] = entry
}

func (s *keyringStore) pruneCacheLocked(now time.Time) {
	for k, e := range s.cache {
		if !e.expiresAt.IsZero() && now.After(e.expiresAt) {
			clear(e.data)
			delete(s.cache, k)
		}
	}
	if len(s.cache) < maxKeyringCacheEntries {
		return
	}
	var oldestKey string
	var oldestTime time.Time
	first := true
	for k, e := range s.cache {
		if first || e.lastUsed.Before(oldestTime) {
			oldestKey = k
			oldestTime = e.lastUsed
			first = false
		}
	}
	if !first {
		clear(s.cache[oldestKey].data)
		delete(s.cache, oldestKey)
	}
}

func (s *keyringStore) HealthCheck() error {
	_, err := s.ring.Get(healthCheckRef)
	if err == nil || isKeyringSecretNotFound(err) {
		return nil
	}
	return wrapKeyringError(err)
}

func wrapKeyringError(err error) error {
	if err == nil || IsUnavailable(err) {
		return err
	}
	if isKeyringSecretNotFound(err) {
		return os.ErrNotExist
	}
	return &UnavailableError{Reason: err.Error()}
}

func isKeyringSecretNotFound(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, keyring.ErrKeyNotFound) || errors.Is(err, syscall.Errno(1168)) {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(err.Error()), keyring.ErrKeyNotFound.Error())
}

func keyringConfigFor(goos string) (keyring.Config, error) {
	backends := allowedBackendsFor(goos)
	if len(backends) == 0 {
		return keyring.Config{}, fmt.Errorf("unsupported keyring platform: %s", goos)
	}

	return keyring.Config{
		ServiceName:                    serviceName,
		AllowedBackends:                backends,
		KeychainTrustApplication:       true,
		KeychainAccessibleWhenUnlocked: true,
		LibSecretCollectionName:        "default",
		KeyCtlScope:                    "user",
		WinCredPrefix:                  serviceName,
	}, nil
}

func allowedBackendsFor(goos string) []keyring.BackendType {
	switch goos {
	case "windows":
		return []keyring.BackendType{keyring.WinCredBackend}
	case "darwin":
		return []keyring.BackendType{keyring.KeychainBackend}
	case "linux":
		return []keyring.BackendType{
			keyring.SecretServiceBackend,
			keyring.KWalletBackend,
			keyring.KeyCtlBackend,
		}
	default:
		return nil
	}
}
