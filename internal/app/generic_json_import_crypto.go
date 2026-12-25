package app

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/pbkdf2"
)

const (
	genericEncryptedJSONVersion          = 1
	genericEncryptedJSONPBKDF2Iterations = 100000
	genericEncryptedJSONKeyLength        = 32
	genericEncryptedJSONNonceLength      = 12
	genericEncryptedJSONMinSaltLength    = 8
	genericEncryptedJSONMinCipherLength  = 16
)

// genericEncryptedJSONEnvelope 描述通用的 PBKDF2-SHA256 + AES-256-GCM 加密 JSON 连接信封。
type genericEncryptedJSONEnvelope struct {
	Format  string `json:"format"`
	Version int    `json:"version"`
	Salt    string `json:"salt"`
	IV      string `json:"iv"`
	Data    string `json:"data"`
}

func isEncryptedGenericJSON(content string) bool {
	trimmed := strings.TrimSpace(content)
	if !strings.HasPrefix(trimmed, "{") {
		return false
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &raw); err != nil {
		return false
	}
	if _, hasKind := raw["kind"]; hasKind {
		return false
	}
	var env genericEncryptedJSONEnvelope
	if err := json.Unmarshal([]byte(trimmed), &env); err != nil {
		return false
	}
	if env.Version != genericEncryptedJSONVersion {
		return false
	}
	format := strings.ToLower(strings.TrimSpace(env.Format))
	if format != "" && !strings.HasSuffix(format, "-encrypted") {
		return false
	}
	if strings.TrimSpace(env.Salt) == "" || strings.TrimSpace(env.IV) == "" || strings.TrimSpace(env.Data) == "" {
		return false
	}
	salt, err := base64.StdEncoding.DecodeString(strings.TrimSpace(env.Salt))
	if err != nil || len(salt) < genericEncryptedJSONMinSaltLength {
		return false
	}
	iv, err := base64.StdEncoding.DecodeString(strings.TrimSpace(env.IV))
	if err != nil || len(iv) != genericEncryptedJSONNonceLength {
		return false
	}
	data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(env.Data))
	if err != nil || len(data) < genericEncryptedJSONMinCipherLength {
		return false
	}
	return true
}

func decryptEncryptedGenericJSON(content string, password string) (string, error) {
	if normalizeConnectionPackagePassword(password) == "" {
		return "", errConnectionPackagePasswordRequired
	}
	var env genericEncryptedJSONEnvelope
	if err := json.Unmarshal([]byte(strings.TrimSpace(content)), &env); err != nil {
		return "", errConnectionPackageUnsupported
	}
	salt, err := base64.StdEncoding.DecodeString(strings.TrimSpace(env.Salt))
	if err != nil || len(salt) < genericEncryptedJSONMinSaltLength {
		return "", errConnectionPackageDecryptFailed
	}
	iv, err := base64.StdEncoding.DecodeString(strings.TrimSpace(env.IV))
	if err != nil || len(iv) != genericEncryptedJSONNonceLength {
		return "", errConnectionPackageDecryptFailed
	}
	ciphertext, err := base64.StdEncoding.DecodeString(strings.TrimSpace(env.Data))
	if err != nil || len(ciphertext) < genericEncryptedJSONMinCipherLength {
		return "", errConnectionPackageDecryptFailed
	}
	if len(ciphertext) > connectionPackageMaxCiphertextBytes {
		return "", errConnectionPackagePayloadTooLarge
	}

	key := pbkdf2.Key([]byte(password), salt, genericEncryptedJSONPBKDF2Iterations, genericEncryptedJSONKeyLength, sha256.New)
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", errConnectionPackageDecryptFailed
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", errConnectionPackageDecryptFailed
	}
	plaintext, err := gcm.Open(nil, iv, ciphertext, nil)
	if err != nil || !utf8.Valid(plaintext) {
		return "", errConnectionPackageDecryptFailed
	}
	return string(plaintext), nil
}
