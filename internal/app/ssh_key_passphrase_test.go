package app

import (
	"encoding/json"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestSavedConnectionSSHKeyPassphraseLifecycle(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()

	const initialPassphrase = "initial-ssh-key-passphrase"
	const replacedPassphrase = "replaced-ssh-key-passphrase"

	view, err := app.SaveConnection(connection.SavedConnectionInput{
		ID:   "conn-ssh-passphrase",
		Name: "SSH Encrypted Key",
		Config: connection.ConnectionConfig{
			ID:     "conn-ssh-passphrase",
			Type:   "mysql",
			Host:   "db.internal",
			Port:   3306,
			User:   "root",
			UseSSH: true,
			SSH: connection.SSHConfig{
				Host:          "jump.internal",
				Port:          22,
				User:          "ops",
				KeyPath:       "/tmp/id_ed25519",
				KeyPassphrase: initialPassphrase,
			},
		},
	})
	if err != nil {
		t.Fatalf("SaveConnection returned error: %v", err)
	}
	if !view.HasSSHKeyPassphrase {
		t.Fatalf("expected HasSSHKeyPassphrase=true, got %#v", view)
	}
	if view.Config.SSH.KeyPassphrase != "" {
		t.Fatalf("saved view must strip SSH key passphrase, got %q", view.Config.SSH.KeyPassphrase)
	}

	editable, err := app.GetEditableSavedConnection("conn-ssh-passphrase")
	if err != nil {
		t.Fatalf("GetEditableSavedConnection returned error: %v", err)
	}
	if !editable.HasSSHKeyPassphrase || editable.Config.SSH.KeyPassphrase != "" {
		t.Fatalf("unexpected editable view: %#v", editable)
	}

	resolved, err := app.resolveConnectionSecrets(editable.Config)
	if err != nil {
		t.Fatalf("resolveConnectionSecrets returned error: %v", err)
	}
	if resolved.SSH.KeyPassphrase != initialPassphrase {
		t.Fatalf("expected resolved passphrase %q, got %q", initialPassphrase, resolved.SSH.KeyPassphrase)
	}

	// Inline passphrase takes precedence when explicitly supplied on connect.
	inlineConfig := editable.Config
	inlineConfig.SSH.KeyPassphrase = replacedPassphrase
	inlineResolved, err := app.resolveConnectionSecrets(inlineConfig)
	if err != nil {
		t.Fatalf("resolveConnectionSecrets inline returned error: %v", err)
	}
	if inlineResolved.SSH.KeyPassphrase != replacedPassphrase {
		t.Fatalf("expected inline passphrase %q, got %q", replacedPassphrase, inlineResolved.SSH.KeyPassphrase)
	}

	// Re-saving with blank passphrase retains existing secret.
	retained, err := app.SaveConnection(connection.SavedConnectionInput{
		ID:     "conn-ssh-passphrase",
		Name:   "SSH Encrypted Key",
		Config: editable.Config,
	})
	if err != nil {
		t.Fatalf("SaveConnection retain returned error: %v", err)
	}
	if !retained.HasSSHKeyPassphrase {
		t.Fatalf("expected retained HasSSHKeyPassphrase=true")
	}
	resolvedRetained, err := app.resolveConnectionSecrets(retained.Config)
	if err != nil {
		t.Fatalf("resolveConnectionSecrets retained returned error: %v", err)
	}
	if resolvedRetained.SSH.KeyPassphrase != initialPassphrase {
		t.Fatalf("expected retained passphrase %q, got %q", initialPassphrase, resolvedRetained.SSH.KeyPassphrase)
	}

	// Explicit clear removes the stored passphrase.
	cleared, err := app.SaveConnection(connection.SavedConnectionInput{
		ID:                    "conn-ssh-passphrase",
		Name:                  "SSH Encrypted Key",
		Config:                retained.Config,
		ClearSSHKeyPassphrase: true,
	})
	if err != nil {
		t.Fatalf("SaveConnection clear returned error: %v", err)
	}
	if cleared.HasSSHKeyPassphrase {
		t.Fatalf("expected HasSSHKeyPassphrase=false after clear")
	}
	resolvedCleared, err := app.resolveConnectionSecrets(cleared.Config)
	if err != nil {
		t.Fatalf("resolveConnectionSecrets cleared returned error: %v", err)
	}
	if resolvedCleared.SSH.KeyPassphrase != "" {
		t.Fatalf("expected empty passphrase after clear, got %q", resolvedCleared.SSH.KeyPassphrase)
	}
}

func TestEncryptSecretBundleAndPackageTransferSSHKeyPassphrase(t *testing.T) {
	appKey := []byte("0123456789abcdef0123456789abcdef")
	plain := connectionSecretBundle{
		SSHPassword:      "ssh-secret",
		SSHKeyPassphrase: "key-passphrase-secret",
	}

	encrypted, err := encryptSecretBundle(appKey, plain, "conn-pkg")
	if err != nil {
		t.Fatalf("encryptSecretBundle returned error: %v", err)
	}
	if encrypted.SSHKeyPassphrase == "" || encrypted.SSHKeyPassphrase == plain.SSHKeyPassphrase {
		t.Fatalf("expected encrypted SSHKeyPassphrase, got %q", encrypted.SSHKeyPassphrase)
	}
	decrypted, err := decryptSecretBundle(appKey, encrypted, "conn-pkg")
	if err != nil {
		t.Fatalf("decryptSecretBundle returned error: %v", err)
	}
	if decrypted.SSHKeyPassphrase != plain.SSHKeyPassphrase {
		t.Fatalf("expected decrypted SSHKeyPassphrase %q, got %q", plain.SSHKeyPassphrase, decrypted.SSHKeyPassphrase)
	}

	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()
	_, err = app.SaveConnection(connection.SavedConnectionInput{
		ID:   "conn-pkg",
		Name: "Pkg SSH",
		Config: connection.ConnectionConfig{
			ID:     "conn-pkg",
			Type:   "mysql",
			Host:   "db.internal",
			Port:   3306,
			User:   "root",
			UseSSH: true,
			SSH: connection.SSHConfig{
				Host:          "jump.internal",
				Port:          22,
				User:          "ops",
				KeyPath:       "/tmp/id_ed25519",
				KeyPassphrase: plain.SSHKeyPassphrase,
			},
		},
	})
	if err != nil {
		t.Fatalf("SaveConnection returned error: %v", err)
	}

	payload, err := app.buildConnectionPackagePayload(nil, []string{"conn-pkg"})
	if err != nil {
		t.Fatalf("buildConnectionPackagePayload returned error: %v", err)
	}
	if len(payload.Connections) != 1 {
		t.Fatalf("expected 1 exported connection, got %d", len(payload.Connections))
	}
	item := payload.Connections[0]
	if item.Config.SSH.KeyPassphrase != "" {
		t.Fatalf("package metadata must not contain plaintext passphrase, got %q", item.Config.SSH.KeyPassphrase)
	}
	if item.Secrets.SSHKeyPassphrase != plain.SSHKeyPassphrase {
		t.Fatalf("expected bundled passphrase %q, got %q", plain.SSHKeyPassphrase, item.Secrets.SSHKeyPassphrase)
	}

	raw, err := json.Marshal(item.Config)
	if err != nil {
		t.Fatalf("marshal metadata: %v", err)
	}
	if strings.Contains(string(raw), plain.SSHKeyPassphrase) {
		t.Fatalf("metadata JSON leaked passphrase")
	}

	importedInput := newSavedConnectionInputFromPackageItem(item)
	if importedInput.Config.SSH.KeyPassphrase != plain.SSHKeyPassphrase || importedInput.ClearSSHKeyPassphrase {
		t.Fatalf("expected imported input to keep SSHKeyPassphrase without clearing: %#v", importedInput)
	}

	itemWithoutPassphrase := item
	itemWithoutPassphrase.Secrets.SSHKeyPassphrase = ""
	clearedImport := newSavedConnectionInputFromPackageItem(itemWithoutPassphrase)
	if !clearedImport.ClearSSHKeyPassphrase {
		t.Fatalf("expected omitted passphrase in package to mark ClearSSHKeyPassphrase=true")
	}
}

func TestNacosAndXxlJobCacheKeysIncludeSSHKeyPassphrase(t *testing.T) {
	const passphraseA = "nacos-ssh-passphrase-a"
	const passphraseB = "nacos-ssh-passphrase-b"

	nacosBase := connection.ConnectionConfig{
		Type:   "nacos",
		Host:   "nacos.internal",
		Port:   8848,
		UseSSH: true,
		SSH: connection.SSHConfig{
			Host:          "jump.internal",
			Port:          22,
			User:          "ops",
			KeyPath:       "/tmp/id_ed25519",
			KeyPassphrase: passphraseA,
		},
	}
	nacosChanged := nacosBase
	nacosChanged.SSH.KeyPassphrase = passphraseB

	nacosKeyA := getNacosClientCacheKey(nacosBase)
	nacosKeyB := getNacosClientCacheKey(nacosChanged)
	if nacosKeyA == nacosKeyB {
		t.Fatal("expected getNacosClientCacheKey to change when SSH.KeyPassphrase changes")
	}
	if strings.Contains(nacosKeyA, passphraseA) || strings.Contains(nacosKeyB, passphraseB) {
		t.Fatal("Nacos cache key leaked plaintext SSHKeyPassphrase")
	}

	xxlBase := nacosBase
	xxlBase.Type = "xxljob"
	xxlChanged := xxlBase
	xxlChanged.SSH.KeyPassphrase = passphraseB

	xxlKeyA := getXxlJobClientCacheKey(xxlBase)
	xxlKeyB := getXxlJobClientCacheKey(xxlChanged)
	if xxlKeyA == xxlKeyB {
		t.Fatal("expected getXxlJobClientCacheKey to change when SSH.KeyPassphrase changes")
	}
	if strings.Contains(xxlKeyA, passphraseA) || strings.Contains(xxlKeyB, passphraseB) {
		t.Fatal("XXL-Job cache key leaked plaintext SSHKeyPassphrase")
	}
}
