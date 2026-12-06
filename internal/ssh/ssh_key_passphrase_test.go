package ssh

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"unicode"

	"GoNavi-Wails/internal/connection"
	cryptossh "golang.org/x/crypto/ssh"
)

func generateTestPrivateKeyFiles(t *testing.T, passphrase string) (encryptedPath string, plainPath string, pubKey cryptossh.PublicKey) {
	t.Helper()

	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("generate ed25519 key: %v", err)
	}
	sshPub, err := cryptossh.NewPublicKey(pub)
	if err != nil {
		t.Fatalf("create ssh public key: %v", err)
	}

	dir := t.TempDir()

	encBlock, err := cryptossh.MarshalPrivateKeyWithPassphrase(priv, "test-encrypted", []byte(passphrase))
	if err != nil {
		t.Fatalf("marshal encrypted private key: %v", err)
	}
	encryptedPath = filepath.Join(dir, "id_ed25519_enc")
	if err := os.WriteFile(encryptedPath, pem.EncodeToMemory(encBlock), 0o600); err != nil {
		t.Fatalf("write encrypted key: %v", err)
	}

	plainBlock, err := cryptossh.MarshalPrivateKey(priv, "test-plain")
	if err != nil {
		t.Fatalf("marshal unencrypted private key: %v", err)
	}
	plainPath = filepath.Join(dir, "id_ed25519_plain")
	if err := os.WriteFile(plainPath, pem.EncodeToMemory(plainBlock), 0o600); err != nil {
		t.Fatalf("write unencrypted key: %v", err)
	}

	return encryptedPath, plainPath, sshPub
}

func startPublicKeyAuthSSHServer(t *testing.T, allowedKey cryptossh.PublicKey) (connection.SSHConfig, func()) {
	t.Helper()

	hostSigner := newTestHostSigner(t)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	t.Cleanup(func() { _ = listener.Close() })

	allowedBytes := allowedKey.Marshal()
	serverConfig := &cryptossh.ServerConfig{
		PublicKeyCallback: func(_ cryptossh.ConnMetadata, key cryptossh.PublicKey) (*cryptossh.Permissions, error) {
			if bytes.Equal(key.Marshal(), allowedBytes) {
				return &cryptossh.Permissions{}, nil
			}
			return nil, cryptossh.ErrNoAuth
		},
	}
	serverConfig.AddHostKey(hostSigner)

	go func() {
		for {
			conn, acceptErr := listener.Accept()
			if acceptErr != nil {
				return
			}
			go func() {
				serverConn, channels, requests, handshakeErr := cryptossh.NewServerConn(conn, serverConfig)
				if handshakeErr != nil {
					_ = conn.Close()
					return
				}
				go cryptossh.DiscardRequests(requests)
				for ch := range channels {
					_ = ch.Reject(cryptossh.UnknownChannelType, "unsupported")
				}
				_ = serverConn.Close()
			}()
		}
	}()

	host, portText, err := net.SplitHostPort(listener.Addr().String())
	if err != nil {
		t.Fatalf("split host/port: %v", err)
	}
	port, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatalf("parse port: %v", err)
	}

	cfg := connection.SSHConfig{
		Host:               host,
		Port:               port,
		User:               "tester",
		HostKeyFingerprint: cryptossh.FingerprintSHA256(hostSigner.PublicKey()),
	}
	return cfg, func() { _ = listener.Close() }
}

func TestParseSSHPrivateKeyPassphraseScenarios(t *testing.T) {
	t.Cleanup(CloseAllSSHClients)

	const correctPassphrase = "  correct-horse-battery-staple  "
	const wrongPassphrase = "wrong-passphrase-never-leak"

	encryptedPath, plainPath, pubKey := generateTestPrivateKeyFiles(t, correctPassphrase)
	serverBaseConfig, stop := startPublicKeyAuthSSHServer(t, pubKey)
	defer stop()

	t.Run("encrypted key without passphrase fails in English without Han", func(t *testing.T) {
		cfg := serverBaseConfig
		cfg.KeyPath = encryptedPath
		_, err := connectSSH(cfg)
		if err == nil {
			t.Fatal("expected error when encrypted key has no passphrase")
		}
		msg := err.Error()
		for _, r := range msg {
			if unicode.Is(unicode.Han, r) {
				t.Fatalf("expected English error without Han characters, got %q", msg)
			}
		}
		if !strings.Contains(strings.ToLower(msg), "passphrase") {
			t.Fatalf("expected passphrase hint in error, got %q", msg)
		}
		if !strings.Contains(msg, encryptedPath) {
			t.Fatalf("expected keyPath in error, got %q", msg)
		}
	})

	t.Run("encrypted key with wrong passphrase fails without leaking passphrase", func(t *testing.T) {
		cfg := serverBaseConfig
		cfg.KeyPath = encryptedPath
		cfg.KeyPassphrase = wrongPassphrase
		_, err := connectSSH(cfg)
		if err == nil {
			t.Fatal("expected error when wrong passphrase is supplied")
		}
		msg := err.Error()
		if !strings.Contains(strings.ToLower(msg), "passphrase") {
			t.Fatalf("expected passphrase hint in error, got %q", msg)
		}
		if !strings.Contains(msg, encryptedPath) {
			t.Fatalf("expected keyPath in error, got %q", msg)
		}
		if strings.Contains(msg, wrongPassphrase) {
			t.Fatalf("error leaked passphrase value: %q", msg)
		}
	})

	t.Run("encrypted key with correct passphrase connects successfully", func(t *testing.T) {
		cfg := serverBaseConfig
		cfg.KeyPath = encryptedPath
		cfg.KeyPassphrase = correctPassphrase
		client, err := connectSSH(cfg)
		if err != nil {
			t.Fatalf("connectSSH with passphrase failed: %v", err)
		}
		_ = client.Close()
	})

	t.Run("unencrypted key ignores extra passphrase and connects", func(t *testing.T) {
		cfg := serverBaseConfig
		cfg.KeyPath = plainPath
		cfg.KeyPassphrase = "extra-unused-passphrase"
		client, err := connectSSH(cfg)
		if err != nil {
			t.Fatalf("connectSSH with unencrypted key failed: %v", err)
		}
		_ = client.Close()
	})
}

func TestSSHCacheKeyAndNetworkNameVaryByKeyPassphrase(t *testing.T) {
	const secretA = "passphrase-alpha-secret"
	const secretB = "passphrase-beta-secret"

	base := connection.SSHConfig{
		Host:          "jump.example.com",
		Port:          22,
		User:          "ops",
		KeyPath:       "/tmp/id_ed25519",
		KeyPassphrase: secretA,
	}
	other := base
	other.KeyPassphrase = secretB

	keyA := newSSHClientCacheKey(base)
	keyB := newSSHClientCacheKey(other)
	if keyA == keyB {
		t.Fatal("expected different SSH client cache keys when KeyPassphrase differs")
	}

	netA := sshNetworkName(keyA, false)
	netB := sshNetworkName(keyB, false)
	if netA == netB {
		t.Fatal("expected different SSH network names when KeyPassphrase differs")
	}
	if strings.Contains(netA, secretA) || strings.Contains(netB, secretB) ||
		strings.Contains(keyA.auth, secretA) || strings.Contains(keyB.auth, secretB) {
		t.Fatal("cache key or network name leaked plaintext key passphrase")
	}
}
