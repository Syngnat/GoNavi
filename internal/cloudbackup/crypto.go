package cloudbackup

import (
	"bytes"
	"compress/gzip"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/argon2"
	"golang.org/x/sync/singleflight"
)

const (
	envelopeVersion             = 1
	envelopeKind                = "gonavi_cloud_backup"
	envelopeCipher              = "AES-256-GCM"
	envelopeKDF                 = "Argon2id"
	envelopeGzip                = "gzip"
	keyBytes                    = 32
	saltBytes                   = 16
	nonceBytes                  = 12
	gcmTagBytes                 = 16
	defaultMemoryKiB            = 65536
	defaultTimeCost             = 3
	defaultParallelism          = 4
	maxMemoryKiB                = 262144
	maxTimeCost                 = 10
	maxParallelism              = 16
	maxCiphertextBytes          = 64 * 1024 * 1024
	maxEncryptedCiphertextBytes = maxCiphertextBytes + gcmTagBytes
	maxEnvelopeBytes            = 96 * 1024 * 1024
	maxDerivedKeyCache          = 16
	maxConcurrentKeyDerivations = 2
	defaultDerivedKeyCacheTTL   = 10 * time.Minute
)

var (
	errPasswordRequired = errors.New("cloud backup encryption password cannot be empty")
	errInvalidEnvelope  = errors.New("invalid cloud backup envelope")
	errDecryptFailed    = errors.New("cloud backup password is incorrect or the payload is corrupted")
)

type derivedKeyCacheEntry struct {
	cacheKey  [32]byte
	key       [keyBytes]byte
	expiresAt time.Time
}

var (
	derivedKeyCacheMu     sync.Mutex
	derivedKeyCache       []derivedKeyCacheEntry
	derivedKeyFlightGroup singleflight.Group
	// Capacity 2 bounds simultaneous Argon2id memory allocations (up to 256 MiB each)
	// while still allowing two distinct envelopes to make progress without serializing all work.
	derivedKeySemaphore = make(chan struct{}, maxConcurrentKeyDerivations)
	derivedKeyCacheNow  = time.Now
	derivedKeyCacheTTL  = defaultDerivedKeyCacheTTL
)

type envelope struct {
	V           int    `json:"v"`
	Kind        string `json:"kind"`
	Cipher      string `json:"cipher"`
	KDF         string `json:"kdf"`
	Compression string `json:"compression,omitempty"`
	Memory      uint32 `json:"memoryKiB"`
	Time        uint32 `json:"timeCost"`
	Threads     uint8  `json:"parallelism"`
	Salt        string `json:"salt"`
	Nonce       string `json:"nonce"`
	Payload     string `json:"payload"`
}

// ClearDerivedKeyCache erases and removes all cached Argon2id-derived AES keys from memory.
func ClearDerivedKeyCache() {
	derivedKeyCacheMu.Lock()
	for i := range derivedKeyCache {
		clear(derivedKeyCache[i].key[:])
		clear(derivedKeyCache[i].cacheKey[:])
	}
	derivedKeyCache = nil
	derivedKeyCacheMu.Unlock()
}

func Encrypt(payload []byte, password string) ([]byte, error) {
	if strings.TrimSpace(password) == "" {
		return nil, errPasswordRequired
	}
	if len(payload) > maxCiphertextBytes {
		return nil, fmt.Errorf("cloud backup payload exceeds %d bytes", maxCiphertextBytes)
	}

	plaintext := payload
	compression := ""
	if compressed, ok := compressEnvelopePayload(payload); ok {
		plaintext = compressed
		compression = envelopeGzip
	}

	salt := make([]byte, saltBytes)
	if _, err := rand.Read(salt); err != nil {
		return nil, err
	}
	nonce := make([]byte, nonceBytes)
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	// Encrypt always uses a fresh random salt; never pollute the decrypt key cache with one-time keys.
	key := deriveKeyUncached(password, salt, defaultMemoryKiB, defaultTimeCost, defaultParallelism)
	defer clear(key[:])

	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	metadata := envelope{
		V: envelopeVersion, Kind: envelopeKind, Cipher: envelopeCipher, KDF: envelopeKDF,
		Compression: compression,
		Memory:      defaultMemoryKiB, Time: defaultTimeCost, Threads: defaultParallelism,
		Salt: base64.StdEncoding.EncodeToString(salt), Nonce: base64.StdEncoding.EncodeToString(nonce),
	}
	aad, err := json.Marshal(metadata)
	if err != nil {
		return nil, err
	}
	metadata.Payload = base64.StdEncoding.EncodeToString(aead.Seal(nil, nonce, plaintext, aad))
	encoded, err := json.Marshal(metadata)
	if err != nil {
		return nil, err
	}
	if len(encoded) > maxEnvelopeBytes {
		return nil, fmt.Errorf("cloud backup envelope exceeds %d bytes", maxEnvelopeBytes)
	}
	return encoded, nil
}

func Decrypt(raw []byte, password string) ([]byte, error) {
	if strings.TrimSpace(password) == "" {
		return nil, errPasswordRequired
	}
	if len(raw) > maxEnvelopeBytes {
		return nil, fmt.Errorf("cloud backup envelope exceeds %d bytes", maxEnvelopeBytes)
	}
	var value envelope
	if err := json.Unmarshal(raw, &value); err != nil {
		return nil, errInvalidEnvelope
	}
	if value.V != envelopeVersion || value.Kind != envelopeKind || value.Cipher != envelopeCipher || value.KDF != envelopeKDF {
		return nil, errInvalidEnvelope
	}
	if value.Compression != "" && value.Compression != envelopeGzip {
		return nil, errInvalidEnvelope
	}
	if value.Memory == 0 || value.Memory > maxMemoryKiB || value.Time == 0 || value.Time > maxTimeCost || value.Threads == 0 || value.Threads > maxParallelism {
		return nil, errInvalidEnvelope
	}
	salt, err := base64.StdEncoding.DecodeString(value.Salt)
	if err != nil || len(salt) != saltBytes {
		return nil, errInvalidEnvelope
	}
	nonce, err := base64.StdEncoding.DecodeString(value.Nonce)
	if err != nil || len(nonce) != nonceBytes {
		return nil, errInvalidEnvelope
	}
	ciphertext, err := base64.StdEncoding.DecodeString(value.Payload)
	if err != nil || len(ciphertext) > maxEncryptedCiphertextBytes {
		return nil, errInvalidEnvelope
	}
	metadata := value
	metadata.Payload = ""
	aad, err := json.Marshal(metadata)
	if err != nil {
		return nil, errInvalidEnvelope
	}

	cacheKey := derivedKeyCacheKey(password, salt, value.Memory, value.Time, value.Threads)
	key, fromCache := deriveKeyCacheLookup(cacheKey)
	if !fromCache {
		key = deriveKeyCoalesced(cacheKey, password, salt, value.Memory, value.Time, value.Threads)
	}
	defer clear(key[:])

	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, errInvalidEnvelope
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, errInvalidEnvelope
	}
	plain, err := aead.Open(nil, nonce, ciphertext, aad)
	if err != nil {
		return nil, errDecryptFailed
	}
	// Cache the derived key only after AEAD authentication succeeds, preventing
	// wrong-password attempts from poisoning or evicting valid cached keys.
	if !fromCache {
		deriveKeyCacheStore(cacheKey, key)
	}
	if value.Compression == envelopeGzip {
		return decompressEnvelopePayload(plain)
	}
	if len(plain) > maxCiphertextBytes {
		return nil, fmt.Errorf("cloud backup payload exceeds %d bytes", maxCiphertextBytes)
	}
	return plain, nil
}

func compressEnvelopePayload(payload []byte) ([]byte, bool) {
	if len(payload) < 128 {
		return nil, false
	}
	var buf bytes.Buffer
	writer, err := gzip.NewWriterLevel(&buf, gzip.BestSpeed)
	if err != nil {
		return nil, false
	}
	if _, err := writer.Write(payload); err != nil {
		_ = writer.Close()
		return nil, false
	}
	if err := writer.Close(); err != nil {
		return nil, false
	}
	compressed := buf.Bytes()
	if len(compressed) >= len(payload) {
		return nil, false
	}
	return compressed, true
}

func decompressEnvelopePayload(compressed []byte) ([]byte, error) {
	reader, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		return nil, errDecryptFailed
	}
	defer reader.Close()
	plain, err := io.ReadAll(io.LimitReader(reader, maxCiphertextBytes+1))
	if err != nil {
		return nil, errDecryptFailed
	}
	if len(plain) > maxCiphertextBytes {
		return nil, fmt.Errorf("cloud backup payload exceeds %d bytes", maxCiphertextBytes)
	}
	return plain, nil
}

func derivedKeyCacheKey(password string, salt []byte, memory, timeCost uint32, parallelism uint8) [32]byte {
	passwordHash := sha256.Sum256([]byte(strings.TrimSpace(password)))
	var metaBuf [9]byte
	binary.BigEndian.PutUint32(metaBuf[0:4], memory)
	binary.BigEndian.PutUint32(metaBuf[4:8], timeCost)
	metaBuf[8] = parallelism

	h := sha256.New()
	_, _ = h.Write(passwordHash[:])
	_, _ = h.Write(salt)
	_, _ = h.Write(metaBuf[:])
	var cacheKey [32]byte
	h.Sum(cacheKey[:0])
	return cacheKey
}

func deriveKeyCacheLookup(cacheKey [32]byte) ([keyBytes]byte, bool) {
	now := derivedKeyCacheNow()
	derivedKeyCacheMu.Lock()
	defer derivedKeyCacheMu.Unlock()

	pruneExpiredDerivedKeysLocked(now)
	for i := len(derivedKeyCache) - 1; i >= 0; i-- {
		if derivedKeyCache[i].cacheKey == cacheKey {
			return derivedKeyCache[i].key, true
		}
	}
	return [keyBytes]byte{}, false
}

func deriveKeyCacheStore(cacheKey [32]byte, key [keyBytes]byte) {
	now := derivedKeyCacheNow()
	ttl := derivedKeyCacheTTL
	if ttl <= 0 {
		ttl = defaultDerivedKeyCacheTTL
	}
	entry := derivedKeyCacheEntry{
		cacheKey:  cacheKey,
		key:       key,
		expiresAt: now.Add(ttl),
	}

	derivedKeyCacheMu.Lock()
	defer derivedKeyCacheMu.Unlock()
	pruneExpiredDerivedKeysLocked(now)
	for i := range derivedKeyCache {
		if derivedKeyCache[i].cacheKey == cacheKey {
			clear(derivedKeyCache[i].key[:])
			derivedKeyCache[i] = entry
			return
		}
	}
	if len(derivedKeyCache) >= maxDerivedKeyCache {
		clear(derivedKeyCache[0].key[:])
		clear(derivedKeyCache[0].cacheKey[:])
		copy(derivedKeyCache, derivedKeyCache[1:])
		derivedKeyCache[len(derivedKeyCache)-1] = entry
		return
	}
	derivedKeyCache = append(derivedKeyCache, entry)
}

func pruneExpiredDerivedKeysLocked(now time.Time) {
	if len(derivedKeyCache) == 0 {
		return
	}
	keep := derivedKeyCache[:0]
	for i := range derivedKeyCache {
		if !derivedKeyCache[i].expiresAt.IsZero() && now.After(derivedKeyCache[i].expiresAt) {
			clear(derivedKeyCache[i].key[:])
			clear(derivedKeyCache[i].cacheKey[:])
			continue
		}
		keep = append(keep, derivedKeyCache[i])
	}
	for i := len(keep); i < len(derivedKeyCache); i++ {
		clear(derivedKeyCache[i].key[:])
		clear(derivedKeyCache[i].cacheKey[:])
	}
	derivedKeyCache = keep
}

func deriveKeyCoalesced(cacheKey [32]byte, password string, salt []byte, memory, timeCost uint32, parallelism uint8) [keyBytes]byte {
	value, _, _ := derivedKeyFlightGroup.Do(string(cacheKey[:]), func() (any, error) {
		if cached, ok := deriveKeyCacheLookup(cacheKey); ok {
			return cached, nil
		}
		return deriveKeyUncached(password, salt, memory, timeCost, parallelism), nil
	})
	return value.([keyBytes]byte)
}

func deriveKeyUncached(password string, salt []byte, memory, timeCost uint32, parallelism uint8) [keyBytes]byte {
	passwordHash := sha256.Sum256([]byte(strings.TrimSpace(password)))
	derivedKeySemaphore <- struct{}{}
	raw := argon2.IDKey(passwordHash[:], salt, timeCost, memory, parallelism, keyBytes)
	<-derivedKeySemaphore

	var out [keyBytes]byte
	copy(out[:], raw)
	clear(raw)
	clear(passwordHash[:])
	return out
}

func deriveKey(password string, salt []byte, memory, timeCost uint32, parallelism uint8) []byte {
	key := deriveKeyUncached(password, salt, memory, timeCost, parallelism)
	out := make([]byte, keyBytes)
	copy(out, key[:])
	clear(key[:])
	return out
}
