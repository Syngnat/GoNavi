package cloudbackup

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"strings"
	"sync"
	"testing"
)

func TestEncryptDecryptRoundTrip(t *testing.T) {
	plain := []byte(`{"schemaVersion":1,"connections":[{"name":"prod"}]}`)
	ciphertext, err := Encrypt(plain, "correct horse battery staple")
	if err != nil {
		t.Fatalf("Encrypt returned error: %v", err)
	}
	if bytes.Contains(ciphertext, plain) {
		t.Fatal("encrypted envelope contains plaintext payload")
	}
	decoded, err := Decrypt(ciphertext, "correct horse battery staple")
	if err != nil {
		t.Fatalf("Decrypt returned error: %v", err)
	}
	if !bytes.Equal(decoded, plain) {
		t.Fatalf("round trip mismatch: got %q want %q", decoded, plain)
	}
}

func TestEncryptCompressesLargeJSONAndCachesDerivedKeyOnRepeatedDecrypt(t *testing.T) {
	plain := []byte(`{"schemaVersion":1,"sql":"` + strings.Repeat("SELECT id, name, email FROM users WHERE status = 1; ", 400) + `"}`)
	ciphertext, err := Encrypt(plain, "fast-decrypt-pass")
	if err != nil {
		t.Fatalf("Encrypt returned error: %v", err)
	}
	if len(ciphertext) >= len(plain)/2 {
		t.Fatalf("expected gzip-compressed envelope to be <50%% of plaintext, got envelope=%d plain=%d", len(ciphertext), len(plain))
	}
	for attempt := 0; attempt < 2; attempt++ {
		decoded, err := Decrypt(ciphertext, "fast-decrypt-pass")
		if err != nil {
			t.Fatalf("Decrypt attempt %d returned error: %v", attempt+1, err)
		}
		if !bytes.Equal(decoded, plain) {
			t.Fatalf("Decrypt attempt %d mismatch", attempt+1)
		}
	}
	if _, err := Decrypt(ciphertext, "wrong-password"); err == nil {
		t.Fatal("wrong password should still fail after key cache warm-up")
	}
}

func TestDecryptSupportsLegacyUncompressedV1Envelope(t *testing.T) {
	plain := []byte(`{"schemaVersion":1,"legacy":true}`)
	salt := []byte("0123456789abcdef")
	nonce := []byte("abcdef123456")
	key := deriveKey("legacy-pass", salt, defaultMemoryKiB, defaultTimeCost, defaultParallelism)
	block, err := aes.NewCipher(key)
	if err != nil {
		t.Fatalf("aes.NewCipher: %v", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatalf("cipher.NewGCM: %v", err)
	}
	meta := envelope{
		V: envelopeVersion, Kind: envelopeKind, Cipher: envelopeCipher, KDF: envelopeKDF,
		Memory: defaultMemoryKiB, Time: defaultTimeCost, Threads: defaultParallelism,
		Salt: base64.StdEncoding.EncodeToString(salt), Nonce: base64.StdEncoding.EncodeToString(nonce),
	}
	aad, err := json.Marshal(meta)
	if err != nil {
		t.Fatalf("marshal legacy aad: %v", err)
	}
	meta.Payload = base64.StdEncoding.EncodeToString(aead.Seal(nil, nonce, plain, aad))
	raw, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		t.Fatalf("marshal legacy envelope: %v", err)
	}
	decoded, err := Decrypt(raw, "legacy-pass")
	if err != nil {
		t.Fatalf("Decrypt legacy uncompressed envelope failed: %v", err)
	}
	if !bytes.Equal(decoded, plain) {
		t.Fatalf("legacy decrypt mismatch: got %q want %q", decoded, plain)
	}
}

func TestDecryptRejectsWrongPasswordAndTampering(t *testing.T) {
	ciphertext, err := Encrypt([]byte("secret"), "password")
	if err != nil {
		t.Fatalf("Encrypt returned error: %v", err)
	}
	if _, err := Decrypt(ciphertext, "wrong"); err == nil {
		t.Fatal("wrong password should fail")
	}
	ciphertext[len(ciphertext)-2] ^= 1
	if _, err := Decrypt(ciphertext, "password"); err == nil {
		t.Fatal("tampered envelope should fail")
	}
}

func TestEncryptRequiresPassword(t *testing.T) {
	if _, err := Encrypt([]byte("payload"), " "); err == nil {
		t.Fatal("empty password should fail")
	}
}

func TestDerivedKeyCacheIsPostAuthOnlyAndClearZeroesEntries(t *testing.T) {
	ClearDerivedKeyCache()
	t.Cleanup(ClearDerivedKeyCache)

	raw, err := Encrypt([]byte(`{"schemaVersion":1,"ok":true}`), "valid-pass")
	if err != nil {
		t.Fatalf("Encrypt failed: %v", err)
	}

	// Encrypt must not pollute the decrypt derived key cache.
	derivedKeyCacheMu.Lock()
	afterEncryptCount := len(derivedKeyCache)
	derivedKeyCacheMu.Unlock()
	if afterEncryptCount != 0 {
		t.Fatalf("Encrypt must not insert into derivedKeyCache, got %d entries", afterEncryptCount)
	}

	// Wrong-password Decrypt attempts must NOT insert into derivedKeyCache.
	if _, err := Decrypt(raw, "wrong-pass"); err == nil {
		t.Fatal("expected wrong password to fail")
	}
	derivedKeyCacheMu.Lock()
	afterWrongCount := len(derivedKeyCache)
	derivedKeyCacheMu.Unlock()
	if afterWrongCount != 0 {
		t.Fatalf("failed Decrypt must not insert into derivedKeyCache, got %d entries", afterWrongCount)
	}

	// Successful Decrypt caches the authenticated key.
	if _, err := Decrypt(raw, "valid-pass"); err != nil {
		t.Fatalf("Decrypt with valid password failed: %v", err)
	}
	derivedKeyCacheMu.Lock()
	afterValidCount := len(derivedKeyCache)
	var savedEntryKey [keyBytes]byte
	if afterValidCount > 0 {
		savedEntryKey = derivedKeyCache[0].key
	}
	derivedKeyCacheMu.Unlock()
	if afterValidCount != 1 {
		t.Fatalf("expected 1 cached derived key after authenticated Decrypt, got %d", afterValidCount)
	}

	// Repeated wrong-password attempts (even > maxDerivedKeyCache) must NOT evict the valid cached key.
	// Use a fast-KDF valid envelope so testing maxDerivedKeyCache+2 wrong passwords stays quick under -race.
	fastSalt := []byte("fast-salt-012345")
	fastNonce := []byte("fast-nonce12")
	fastKey := deriveKey("fast-valid-pass", fastSalt, 64, 1, 1)
	fastBlock, err := aes.NewCipher(fastKey)
	if err != nil {
		t.Fatalf("aes.NewCipher: %v", err)
	}
	fastAEAD, err := cipher.NewGCM(fastBlock)
	if err != nil {
		t.Fatalf("cipher.NewGCM: %v", err)
	}
	fastMeta := envelope{
		V: envelopeVersion, Kind: envelopeKind, Cipher: envelopeCipher, KDF: envelopeKDF,
		Memory: 64, Time: 1, Threads: 1,
		Salt: base64.StdEncoding.EncodeToString(fastSalt), Nonce: base64.StdEncoding.EncodeToString(fastNonce),
	}
	fastAAD, _ := json.Marshal(fastMeta)
	fastMeta.Payload = base64.StdEncoding.EncodeToString(fastAEAD.Seal(nil, fastNonce, []byte(`{"ok":true}`), fastAAD))
	fastRaw, _ := json.Marshal(fastMeta)
	for i := 0; i < maxDerivedKeyCache+2; i++ {
		if _, err := Decrypt(fastRaw, "bad-"+string(rune('a'+i))); err == nil {
			t.Fatal("expected wrong password to fail")
		}
	}
	derivedKeyCacheMu.Lock()
	stillValid := len(derivedKeyCache) == 1 && derivedKeyCache[0].key == savedEntryKey
	derivedKeyCacheMu.Unlock()
	if !stillValid {
		t.Fatal("wrong-password attempts must not poison or evict valid cached derived keys")
	}

	// ClearDerivedKeyCache erases and empties the cache.
	ClearDerivedKeyCache()
	derivedKeyCacheMu.Lock()
	afterClearCount := len(derivedKeyCache)
	derivedKeyCacheMu.Unlock()
	if afterClearCount != 0 {
		t.Fatalf("expected 0 cached keys after ClearDerivedKeyCache, got %d", afterClearCount)
	}
}

func TestDecryptAcceptsMaxCiphertextBytesPlusGCMTagBoundary(t *testing.T) {
	ClearDerivedKeyCache()
	t.Cleanup(ClearDerivedKeyCache)

	// Use fast valid Argon2id params so the 64 MiB incompressible boundary test runs quickly.
	plain := make([]byte, maxCiphertextBytes)
	if _, err := rand.Read(plain); err != nil {
		t.Fatalf("rand.Read: %v", err)
	}
	salt := []byte("0123456789abcdef")
	nonce := []byte("abcdef123456")
	const testMem, testTime, testThreads = uint32(64), uint32(1), uint8(1)
	key := deriveKey("boundary-pass", salt, testMem, testTime, testThreads)
	block, err := aes.NewCipher(key)
	if err != nil {
		t.Fatalf("aes.NewCipher: %v", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatalf("cipher.NewGCM: %v", err)
	}
	meta := envelope{
		V: envelopeVersion, Kind: envelopeKind, Cipher: envelopeCipher, KDF: envelopeKDF,
		Memory: testMem, Time: testTime, Threads: testThreads,
		Salt: base64.StdEncoding.EncodeToString(salt), Nonce: base64.StdEncoding.EncodeToString(nonce),
	}
	aad, err := json.Marshal(meta)
	if err != nil {
		t.Fatalf("marshal aad: %v", err)
	}
	sealed := aead.Seal(nil, nonce, plain, aad)
	if len(sealed) != maxCiphertextBytes+gcmTagBytes {
		t.Fatalf("sealed length = %d, want %d", len(sealed), maxCiphertextBytes+gcmTagBytes)
	}
	meta.Payload = base64.StdEncoding.EncodeToString(sealed)
	raw, err := json.Marshal(meta)
	if err != nil {
		t.Fatalf("marshal envelope: %v", err)
	}

	decoded, err := Decrypt(raw, "boundary-pass")
	if err != nil {
		t.Fatalf("Decrypt failed on exact 64 MiB + 16-byte GCM tag payload: %v", err)
	}
	if !bytes.Equal(decoded, plain) {
		t.Fatal("64 MiB boundary round-trip payload mismatch")
	}

	// One byte beyond maxCiphertextBytes+gcmTagBytes must be rejected before KDF.
	oversized := make([]byte, maxCiphertextBytes+gcmTagBytes+1)
	meta.Payload = base64.StdEncoding.EncodeToString(oversized)
	rawOversized, err := json.Marshal(meta)
	if err != nil {
		t.Fatalf("marshal oversized envelope: %v", err)
	}
	if _, err := Decrypt(rawOversized, "boundary-pass"); err == nil {
		t.Fatal("expected oversized ciphertext beyond 64 MiB + 16-byte tag to be rejected")
	}
}

func TestDecryptConcurrentColdCallsCoalesceSafely(t *testing.T) {
	ClearDerivedKeyCache()
	t.Cleanup(ClearDerivedKeyCache)

	plain := []byte(`{"schemaVersion":1,"concurrent":true}`)
	raw, err := Encrypt(plain, "concurrent-pass")
	if err != nil {
		t.Fatalf("Encrypt failed: %v", err)
	}

	const workers = 6
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			got, decErr := Decrypt(raw, "concurrent-pass")
			if decErr != nil {
				t.Errorf("worker %d Decrypt failed: %v", idx, decErr)
				return
			}
			if !bytes.Equal(got, plain) {
				t.Errorf("worker %d Decrypt mismatch", idx)
			}
		}(i)
	}
	wg.Wait()
}
