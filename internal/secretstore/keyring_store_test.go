package secretstore

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/99designs/keyring"
)

func TestStoreStatusValuesRemainStable(t *testing.T) {
	t.Parallel()

	if StatusAvailable != "available" {
		t.Fatalf("expected StatusAvailable to remain stable, got %q", StatusAvailable)
	}
	if StatusUnavailable != "unavailable" {
		t.Fatalf("expected StatusUnavailable to remain stable, got %q", StatusUnavailable)
	}
}

func TestBuildRefRejectsEmptyKind(t *testing.T) {
	t.Parallel()

	if _, err := BuildRef("", "secret-id"); err == nil {
		t.Fatal("BuildRef should reject an empty kind")
	}
}

func TestBuildRefRejectsEmptyID(t *testing.T) {
	t.Parallel()

	if _, err := BuildRef("database", ""); err == nil {
		t.Fatal("BuildRef should reject an empty id")
	}
}

func TestUnavailableStoreHealthCheckReturnsUnavailableError(t *testing.T) {
	t.Parallel()

	store := NewUnavailableStore("keyring backend disabled")

	err := store.HealthCheck()
	if err == nil {
		t.Fatal("HealthCheck should return an unavailable error")
	}

	if !IsUnavailable(err) {
		t.Fatalf("HealthCheck error should be detected by IsUnavailable, got %T", err)
	}
}

func TestKeyringStoreHealthCheckTreatsMissingProbeItemAsHealthy(t *testing.T) {
	t.Parallel()

	store := &keyringStore{ring: fakeKeyringClient{getErr: keyring.ErrKeyNotFound}}
	if err := store.HealthCheck(); err != nil {
		t.Fatalf("HealthCheck should accept ErrKeyNotFound, got %v", err)
	}
}

func TestKeyringStoreHealthCheckTreatsWinCredNotFoundMessageAsHealthy(t *testing.T) {
	t.Parallel()

	store := &keyringStore{ring: fakeKeyringClient{getErr: errors.New("The specified item could not be found in the keyring")}}
	if err := store.HealthCheck(); err != nil {
		t.Fatalf("HealthCheck should accept WinCred not-found errors, got %v", err)
	}
}

func TestKeyringStoreHealthCheckDoesNotTreatWrappedOsErrNotExistAsHealthy(t *testing.T) {
	t.Parallel()

	store := &keyringStore{ring: fakeKeyringClient{getErr: fmt.Errorf("backend unavailable: %w", os.ErrNotExist)}}
	if err := store.HealthCheck(); err == nil {
		t.Fatal("HealthCheck should not accept unrelated wrapped os.ErrNotExist errors as healthy")
	}
}

func TestKeyringStoreHealthCheckDoesNotTreatPlainOsErrNotExistAsHealthy(t *testing.T) {
	t.Parallel()

	store := &keyringStore{ring: fakeKeyringClient{getErr: os.ErrNotExist}}
	if err := store.HealthCheck(); err == nil {
		t.Fatal("HealthCheck should not accept plain os.ErrNotExist errors as healthy")
	}
}

func TestKeyringStoreHealthCheckReturnsUnavailableErrorOnBackendFailure(t *testing.T) {
	t.Parallel()

	store := &keyringStore{ring: fakeKeyringClient{getErr: errors.New("backend offline")}}
	if err := store.HealthCheck(); err == nil || !IsUnavailable(err) {
		t.Fatalf("HealthCheck should wrap backend failures as unavailable, got %v", err)
	}
}

func TestNewKeyringStoreReturnsUnavailableStoreWhenOpenFails(t *testing.T) {
	t.Parallel()

	store := newKeyringStoreWithOpener("windows", func(cfg keyring.Config) (keyring.Keyring, error) {
		if len(cfg.AllowedBackends) != 1 || cfg.AllowedBackends[0] != keyring.WinCredBackend {
			t.Fatalf("unexpected backend config: %#v", cfg.AllowedBackends)
		}
		return nil, errors.New("no backend")
	})

	if err := store.HealthCheck(); err == nil || !IsUnavailable(err) {
		t.Fatalf("expected unavailable store when open fails, got %v", err)
	}
}

func TestKeyringStorePutWritesIdentifyingMetadata(t *testing.T) {
	ref := "oskeyring://gonavi/agent-ledger/test"
	payload := []byte("secret")
	var stored keyring.Item
	store := &keyringStore{ring: fakeKeyringClient{set: func(item keyring.Item) error {
		stored = item
		return nil
	}}}

	if err := store.Put(ref, payload); err != nil {
		t.Fatalf("Put: %v", err)
	}
	if stored.Key != ref || string(stored.Data) != string(payload) {
		t.Fatalf("stored keyring item = %+v, want original key and payload", stored)
	}
	if stored.Label == "" || stored.Description == "" {
		t.Fatalf("stored keyring item metadata is blank: %+v", stored)
	}
}

func TestKeyringStoreGetMigratesBlankMacOSMetadataAfterSuccessfulRead(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("Keychain label migration is only used on macOS")
	}
	ref := "oskeyring://gonavi/agent-ledger/test"
	payload := []byte("existing-secret")
	var migrations []keyring.Item
	store := &keyringStore{
		ring: fakeKeyringClient{
			item: keyring.Item{Key: ref, Data: payload},
			set: func(item keyring.Item) error {
				migrations = append(migrations, item)
				return nil
			},
		},
	}

	got, err := store.Get(ref)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if string(got) != string(payload) {
		t.Fatalf("Get payload = %q, want %q", got, payload)
	}
	if len(migrations) != 1 {
		t.Fatalf("metadata migrations = %d, want 1", len(migrations))
	}
	if migrations[0].Key != ref || string(migrations[0].Data) != string(payload) || migrations[0].Label == "" || migrations[0].Description == "" {
		t.Fatalf("metadata migration item = %+v, want populated metadata and original payload", migrations[0])
	}
}

func TestWrapKeyringErrorNormalizesWinCredNotFoundMessage(t *testing.T) {
	t.Parallel()

	err := wrapKeyringError(errors.New("The specified item could not be found in the keyring"))
	if err == nil {
		t.Fatal("wrapKeyringError should preserve missing-secret semantics")
	}
	if !os.IsNotExist(err) {
		t.Fatalf("wrapKeyringError should map WinCred not-found errors to os.ErrNotExist, got %v", err)
	}
	if IsUnavailable(err) {
		t.Fatalf("wrapKeyringError should not treat WinCred not-found errors as unavailable, got %v", err)
	}
}

func TestWrapKeyringErrorNormalizesWrappedKeyringErrKeyNotFound(t *testing.T) {
	t.Parallel()

	err := wrapKeyringError(fmt.Errorf("wrapped: %w", keyring.ErrKeyNotFound))
	if err == nil {
		t.Fatal("wrapKeyringError should preserve wrapped missing-secret semantics")
	}
	if !os.IsNotExist(err) {
		t.Fatalf("wrapKeyringError should map wrapped ErrKeyNotFound to os.ErrNotExist, got %v", err)
	}
	if IsUnavailable(err) {
		t.Fatalf("wrapKeyringError should not treat wrapped ErrKeyNotFound as unavailable, got %v", err)
	}
}

func TestWrapKeyringErrorNormalizesWinCredErrno1168(t *testing.T) {
	t.Parallel()

	err := wrapKeyringError(syscall.Errno(1168))
	if err == nil {
		t.Fatal("wrapKeyringError should preserve WinCred errno missing-secret semantics")
	}
	if !os.IsNotExist(err) {
		t.Fatalf("wrapKeyringError should map WinCred errno to os.ErrNotExist, got %v", err)
	}
	if IsUnavailable(err) {
		t.Fatalf("wrapKeyringError should not treat WinCred errno as unavailable, got %v", err)
	}
}

func TestWrapKeyringErrorDoesNotSwallowUnrelatedElementNotFoundMessages(t *testing.T) {
	t.Parallel()

	backendErr := errors.New("database element not found while enumerating providers")
	err := wrapKeyringError(backendErr)
	if err == nil {
		t.Fatal("wrapKeyringError should preserve backend failures")
	}
	if os.IsNotExist(err) {
		t.Fatalf("wrapKeyringError should not map unrelated element-not-found errors to os.ErrNotExist, got %v", err)
	}
	if !IsUnavailable(err) {
		t.Fatalf("wrapKeyringError should keep unrelated backend failures unavailable, got %v", err)
	}
}

type fakeKeyringClient struct {
	getErr    error
	item      keyring.Item
	removeErr error
	set       func(keyring.Item) error
}

func (f fakeKeyringClient) Get(string) (keyring.Item, error) {
	if f.getErr != nil {
		return keyring.Item{}, f.getErr
	}
	return f.item, nil
}

func (f fakeKeyringClient) Set(item keyring.Item) error {
	if f.set != nil {
		return f.set(item)
	}
	return nil
}

func (f fakeKeyringClient) Remove(string) error {
	return f.removeErr
}

func (f fakeKeyringClient) GetMetadata(string) (keyring.Metadata, error) {
	return keyring.Metadata{}, nil
}

func (f fakeKeyringClient) Keys() ([]string, error) {
	return nil, nil
}

type countingKeyringClient struct {
	gets  int
	items map[string]keyring.Item
}

func (c *countingKeyringClient) Get(key string) (keyring.Item, error) {
	c.gets++
	item, ok := c.items[key]
	if !ok {
		return keyring.Item{}, keyring.ErrKeyNotFound
	}
	return item, nil
}

func (c *countingKeyringClient) Set(item keyring.Item) error {
	if c.items == nil {
		c.items = make(map[string]keyring.Item)
	}
	c.items[item.Key] = item
	return nil
}

func (c *countingKeyringClient) Remove(key string) error {
	delete(c.items, key)
	return nil
}

func TestKeyringStoreCachesReadsAndUpdatesOnPutDelete(t *testing.T) {
	client := &countingKeyringClient{
		items: map[string]keyring.Item{
			"oskeyring://gonavi/cloud-backup/webdav": {
				Key:   "oskeyring://gonavi/cloud-backup/webdav",
				Data:  []byte(`{"username":"alice","password":"p1"}`),
				Label: keyringItemLabel,
			},
		},
	}
	store := &keyringStore{ring: client}

	ref := "oskeyring://gonavi/cloud-backup/webdav"
	first, err := store.Get(ref)
	if err != nil {
		t.Fatalf("first Get failed: %v", err)
	}
	second, err := store.Get(ref)
	if err != nil {
		t.Fatalf("second Get failed: %v", err)
	}
	if string(first) != string(second) {
		t.Fatalf("cached Get mismatch: %q vs %q", first, second)
	}
	if client.gets != 1 {
		t.Fatalf("expected 1 underlying keyring Get (cached on second), got %d", client.gets)
	}

	if err := store.Put(ref, []byte(`{"username":"alice","password":"p2"}`)); err != nil {
		t.Fatalf("Put failed: %v", err)
	}
	updated, err := store.Get(ref)
	if err != nil || !containsBytes(updated, "p2") {
		t.Fatalf("expected updated cached value, got %q err=%v", updated, err)
	}
	if client.gets != 1 {
		t.Fatalf("Put should refresh cache without extra Get, got %d gets", client.gets)
	}

	if err := store.Delete(ref); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	if _, err := store.Get(ref); !os.IsNotExist(err) {
		t.Fatalf("expected os.ErrNotExist after Delete, got %v", err)
	}
}

func containsBytes(data []byte, substr string) bool {
	return len(data) >= len(substr) && string(data) != "" && (func() bool {
		for i := 0; i+len(substr) <= len(data); i++ {
			if string(data[i:i+len(substr)]) == substr {
				return true
			}
		}
		return false
	})()
}

type blockingKeyringClient struct {
	mu          sync.Mutex
	items       map[string]keyring.Item
	getCalls    atomic.Int32
	onGetBefore func(key string)
}

func (b *blockingKeyringClient) Get(key string) (keyring.Item, error) {
	b.getCalls.Add(1)
	b.mu.Lock()
	item, ok := b.items[key]
	hook := b.onGetBefore
	b.mu.Unlock()
	if hook != nil {
		hook(key)
	}
	if !ok {
		return keyring.Item{}, keyring.ErrKeyNotFound
	}
	item.Data = append([]byte(nil), item.Data...)
	return item, nil
}

func (b *blockingKeyringClient) Set(item keyring.Item) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.items == nil {
		b.items = make(map[string]keyring.Item)
	}
	item.Data = append([]byte(nil), item.Data...)
	b.items[item.Key] = item
	return nil
}

func (b *blockingKeyringClient) Remove(key string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.items, key)
	return nil
}

func TestKeyringStoreGetPutDeleteRacePreventsStaleCacheInversion(t *testing.T) {
	ref := "oskeyring://gonavi/test/race-secret"
	enteredGet := make(chan struct{})
	releaseGet := make(chan struct{})
	var hooked atomic.Bool

	client := &blockingKeyringClient{
		items: map[string]keyring.Item{
			ref: {Key: ref, Data: []byte("v1"), Label: keyringItemLabel},
		},
		onGetBefore: func(string) {
			if hooked.CompareAndSwap(false, true) {
				close(enteredGet)
				<-releaseGet
			}
		},
	}
	store := &keyringStore{ring: client}

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, _ = store.Get(ref)
	}()

	<-enteredGet
	if err := store.Put(ref, []byte("v2")); err != nil {
		t.Fatalf("Put(v2) failed: %v", err)
	}
	close(releaseGet)
	wg.Wait()

	got, err := store.Get(ref)
	if err != nil {
		t.Fatalf("Get after Put race failed: %v", err)
	}
	if string(got) != "v2" {
		t.Fatalf("stale cache inversion occurred: got %q, want %q", got, "v2")
	}

	// Verify Delete racing with an in-flight Get also prevents stale resurrection.
	enteredDeleteGet := make(chan struct{})
	releaseDeleteGet := make(chan struct{})
	store.Clear()
	hooked.Store(false)
	client.mu.Lock()
	client.onGetBefore = func(string) {
		if hooked.CompareAndSwap(false, true) {
			close(enteredDeleteGet)
			<-releaseDeleteGet
		}
	}
	client.mu.Unlock()

	wg.Add(1)
	go func() {
		defer wg.Done()
		_, _ = store.Get(ref)
	}()

	<-enteredDeleteGet
	if err := store.Delete(ref); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	close(releaseDeleteGet)
	wg.Wait()

	if _, err := store.Get(ref); !os.IsNotExist(err) {
		t.Fatalf("expected os.ErrNotExist after Delete race, got %v", err)
	}
}

func TestKeyringStoreClearZeroesCacheAndExpiresByTTL(t *testing.T) {
	now := time.Now()
	client := &blockingKeyringClient{
		items: map[string]keyring.Item{
			"oskeyring://gonavi/test/k1": {Key: "oskeyring://gonavi/test/k1", Data: []byte("secret-value"), Label: keyringItemLabel},
		},
	}
	store := &keyringStore{
		ring:     client,
		nowFunc:  func() time.Time { return now },
		cacheTTL: 2 * time.Minute,
	}

	got, err := store.Get("oskeyring://gonavi/test/k1")
	if err != nil || string(got) != "secret-value" {
		t.Fatalf("initial Get failed: got=%q err=%v", got, err)
	}
	store.cacheMu.RLock()
	cachedBuf := store.cache["oskeyring://gonavi/test/k1"].data
	store.cacheMu.RUnlock()

	ClearCache(store)
	for i, b := range cachedBuf {
		if b != 0 {
			t.Fatalf("cached secret byte %d was not zeroed on Clear(): %v", i, cachedBuf)
		}
	}
	store.cacheMu.RLock()
	cacheLen := len(store.cache)
	store.cacheMu.RUnlock()
	if cacheLen != 0 {
		t.Fatalf("expected empty cache after Clear(), got %d", cacheLen)
	}

	// Re-populate and advance clock beyond TTL: next Get must re-read from underlying ring.
	if _, err := store.Get("oskeyring://gonavi/test/k1"); err != nil {
		t.Fatalf("second Get failed: %v", err)
	}
	beforeExpireGets := client.getCalls.Load()
	now = now.Add(3 * time.Minute)
	if _, err := store.Get("oskeyring://gonavi/test/k1"); err != nil {
		t.Fatalf("post-TTL Get failed: %v", err)
	}
	if client.getCalls.Load() != beforeExpireGets+1 {
		t.Fatalf("expected TTL expiry to trigger underlying ring Get, got %d vs %d", client.getCalls.Load(), beforeExpireGets+1)
	}
}

func TestKeyringStoreConcurrentColdGetsCoalesceAndRemainRaceFree(t *testing.T) {
	ref := "oskeyring://gonavi/test/concurrent-cold"
	client := &blockingKeyringClient{
		items: map[string]keyring.Item{
			ref: {Key: ref, Data: []byte("shared-secret"), Label: keyringItemLabel},
		},
		onGetBefore: func(string) {
			time.Sleep(15 * time.Millisecond)
		},
	}
	store := &keyringStore{ring: client}

	const workers = 16
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			val, err := store.Get(ref)
			if err != nil {
				t.Errorf("worker %d Get failed: %v", idx, err)
				return
			}
			if string(val) != "shared-secret" {
				t.Errorf("worker %d got %q, want shared-secret", idx, val)
			}
			// Mutating caller slice must never affect cached bytes.
			val[0] = 'X'
		}(i)
	}
	wg.Wait()

	if gets := client.getCalls.Load(); gets != 1 {
		t.Fatalf("expected singleflight to coalesce concurrent cold Gets into 1 ring call, got %d", gets)
	}
}
