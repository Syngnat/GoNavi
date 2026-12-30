package app

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
)

func TestCloudBackupTestConnectionSupportsUnsavedWebDAVAndReportsHints(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, ok := r.BasicAuth()
		if !ok || user != "nas-alice" || pass != "nas-secret" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Method == "PROPFIND" && r.URL.Path == "/dav/" {
			w.WriteHeader(http.StatusMultiStatus)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer server.Close()

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()

	// Test unsaved config directly before saving.
	result, err := application.CloudBackupTestConnection(CloudBackupConfigInput{
		Provider:       CloudBackupProviderWebDAV,
		WebDAVEndpoint: server.URL + "/dav",
		WebDAVFilePath: "gonavi/backup.gonavi",
		ProxyMode:      CloudBackupProxyModeDirect,
		WebDAVUsername: "nas-alice",
		WebDAVPassword: "nas-secret",
	})
	if err != nil {
		t.Fatalf("CloudBackupTestConnection returned error: %v (result=%#v)", err, result)
	}
	if !result.Success || result.RemoteExists {
		t.Fatalf("expected reachable empty WebDAV remote, got %#v", result)
	}

	// Wrong password produces auth_failed hint.
	badResult, err := application.CloudBackupTestConnection(CloudBackupConfigInput{
		Provider:       CloudBackupProviderWebDAV,
		WebDAVEndpoint: server.URL + "/dav",
		WebDAVFilePath: "gonavi/backup.gonavi",
		ProxyMode:      CloudBackupProxyModeDirect,
		WebDAVUsername: "nas-alice",
		WebDAVPassword: "wrong",
	})
	if err == nil || badResult.Success || badResult.Hint != "auth_failed" {
		t.Fatalf("expected auth_failed hint, got result=%#v err=%v", badResult, err)
	}
}

func TestCloudBackupConfigReturnsUsernameHintsWithoutPersistingToDisk(t *testing.T) {
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()

	saved, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled:           false,
		Provider:          CloudBackupProviderWebDAV,
		WebDAVEndpoint:    "https://dav.example.test/dav",
		WebDAVFilePath:    "gonavi/backup.gonavi",
		S3Endpoint:        "https://oss-cn-hangzhou.aliyuncs.com",
		S3Bucket:          "my-bucket",
		S3Region:          "oss-cn-hangzhou",
		S3AddressingStyle: CloudBackupS3AddressingVirtualHost,
		ProxyMode:         CloudBackupProxyModeDirect,
		WebDAVUsername:    "alice@nas",
		WebDAVPassword:    "dav-pass",
		S3AccessKey:       "AKIA1234567890WXYZ",
		S3SecretKey:       "s3-secret",
	})
	if err != nil {
		t.Fatalf("SaveCloudBackupConfig returned error: %v", err)
	}
	if saved.WebDAVUsernameHint != "alice@nas" {
		t.Fatalf("WebDAVUsernameHint = %q, want %q", saved.WebDAVUsernameHint, "alice@nas")
	}
	if saved.S3AccessKeyHint != "AKIA••••WXYZ" {
		t.Fatalf("S3AccessKeyHint = %q, want %q", saved.S3AccessKeyHint, "AKIA••••WXYZ")
	}
	raw, err := os.ReadFile(filepath.Join(application.configDir, cloudBackupConfigFileName))
	if err != nil {
		t.Fatalf("read config file: %v", err)
	}
	if strings.Contains(string(raw), "alice@nas") || strings.Contains(string(raw), "AKIA") || strings.Contains(string(raw), "webdavUsernameHint") {
		t.Fatalf("non-persisted credential hints leaked into disk config: %s", raw)
	}
}

func TestSaveCloudBackupConfigValidatesEndpointWhenEnabled(t *testing.T) {
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()

	_, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled:            true,
		Provider:           CloudBackupProviderWebDAV,
		WebDAVEndpoint:     "http://public.example.test/dav",
		WebDAVFilePath:     "gonavi/backup.gonavi",
		WebDAVUsername:     "user",
		WebDAVPassword:     "pass",
		EncryptionPassword: "secret",
	})
	if err == nil || !strings.Contains(err.Error(), "HTTPS") {
		t.Fatalf("expected HTTPS validation error when enabled, got %v", err)
	}
}

func TestCloudBackupOnExitSkipsSyncWhenNotDirty(t *testing.T) {
	var putHits atomic.Int32
	var totalHits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		totalHits.Add(1)
		if r.Method == http.MethodGet {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.Method == http.MethodPut {
			putHits.Add(1)
		}
		w.WriteHeader(http.StatusCreated)
	}))
	defer server.Close()

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled:            true,
		Provider:           CloudBackupProviderWebDAV,
		WebDAVEndpoint:     server.URL,
		WebDAVFilePath:     "backup.gonavi",
		Schedule:           CloudBackupScheduleOnExit,
		WebDAVUsername:     "user",
		WebDAVPassword:     "pass",
		EncryptionPassword: "secret",
	}); err != nil {
		t.Fatalf("SaveCloudBackupConfig failed: %v", err)
	}

	// Sync once to clear dirty state, then verify shutdown skips upload.
	if _, err := application.CloudBackupSyncNow(); err != nil {
		t.Fatalf("CloudBackupSyncNow failed: %v", err)
	}
	if got := putHits.Load(); got != 1 {
		t.Fatalf("expected 1 upload from CloudBackupSyncNow, got %d", got)
	}
	hitsAfterSync := totalHits.Load()
	application.shutdownCloudBackup()
	if got := putHits.Load(); got != 1 || totalHits.Load() != hitsAfterSync {
		t.Fatalf("shutdownCloudBackup made extra requests despite clean state: puts=%d total=%d (afterSync=%d)", got, totalHits.Load(), hitsAfterSync)
	}
}

func TestCloudBackupRevealSecretReturnsStoredValuesAndRejectsUnknownField(t *testing.T) {
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()

	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled:            false,
		Provider:           CloudBackupProviderWebDAV,
		WebDAVEndpoint:     "https://dav.example.test/dav",
		WebDAVFilePath:     "gonavi/backup.gonavi",
		WebDAVUsername:     "alice@nas",
		WebDAVPassword:     "dav-secret-123",
		S3AccessKey:        "AKIA1234567890WXYZ",
		S3SecretKey:        "s3-secret-456",
		EncryptionPassword: "enc-password-789",
	}); err != nil {
		t.Fatalf("SaveCloudBackupConfig failed: %v", err)
	}

	cases := map[string]string{
		"webdavUsername":     "alice@nas",
		"webdavPassword":     "dav-secret-123",
		"s3AccessKey":        "AKIA1234567890WXYZ",
		"s3SecretKey":        "s3-secret-456",
		"encryptionPassword": "enc-password-789",
	}
	for field, want := range cases {
		got, err := application.CloudBackupRevealSecret(field)
		if err != nil {
			t.Fatalf("CloudBackupRevealSecret(%q) returned error: %v", field, err)
		}
		if got != want {
			t.Fatalf("CloudBackupRevealSecret(%q) = %q, want %q", field, got, want)
		}
	}

	if _, err := application.CloudBackupRevealSecret("unknownField"); err == nil {
		t.Fatal("expected error for unsupported secret field")
	}
}

func TestCloudBackupPreviewItemReturnsSQLAndRedactsSecrets(t *testing.T) {
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()

	configureCloudBackupRestoreTestPayload(t, application, cloudBackupPayload{
		Connections: connectionPackagePayload{
			Connections: []connectionPackageItem{
				{
					ID:   "conn-prod",
					Name: "Prod MySQL",
					Config: connection.ConnectionConfig{
						ID:       "conn-prod",
						Type:     "mysql",
						Host:     "10.0.0.8",
						Port:     3306,
						User:     "admin",
						Password: "super-secret-password",
						Database: "orders",
					},
				},
			},
		},
		Files: []cloudBackupFile{
			{Path: "saved_queries/daily.sql", Data: []byte("SELECT id, total FROM orders LIMIT 10;")},
			{Path: "ai_config.json", Data: []byte(`{"provider":"openai","apiKey":"sk-secret-123","model":"gpt-4o"}`)},
			{Path: "daily_secrets.json", Data: []byte(`{"connections":{"conn-prod":{"password":"db-secret"}}}`)},
		},
	})

	preview, err := application.CloudBackupPreviewRestore()
	if err != nil {
		t.Fatalf("CloudBackupPreviewRestore failed: %v", err)
	}

	sqlItem, err := application.CloudBackupPreviewItem(preview.ConfirmationToken, CloudBackupCategorySavedQueries, "saved_queries/daily.sql")
	if err != nil || sqlItem.Format != "sql" || !strings.Contains(sqlItem.Content, "SELECT id, total") {
		t.Fatalf("unexpected SQL preview: item=%#v err=%v", sqlItem, err)
	}

	connItem, err := application.CloudBackupPreviewItem(preview.ConfirmationToken, CloudBackupCategoryConnections, "conn-prod")
	if err != nil || !connItem.Redacted || strings.Contains(connItem.Content, "super-secret-password") || !strings.Contains(connItem.Content, "10.0.0.8") {
		t.Fatalf("unexpected connection preview: item=%#v err=%v", connItem, err)
	}

	aiItem, err := application.CloudBackupPreviewItem(preview.ConfirmationToken, CloudBackupCategoryAISettings, "ai_config.json")
	if err != nil || !aiItem.Redacted || strings.Contains(aiItem.Content, "sk-secret-123") || !strings.Contains(aiItem.Content, "gpt-4o") {
		t.Fatalf("unexpected AI config preview: item=%#v err=%v", aiItem, err)
	}

	secItem, err := application.CloudBackupPreviewItem(preview.ConfirmationToken, CloudBackupCategoryDailySecrets, "daily_secrets.json")
	if err != nil || !secItem.Redacted || strings.Contains(secItem.Content, "db-secret") || !strings.Contains(secItem.Content, `"connectionsWithSecrets": 1`) {
		t.Fatalf("unexpected daily_secrets preview: item=%#v err=%v", secItem, err)
	}
}

func TestCloudBackupPreviewIncludesConnectionSidebarGroupsDBTypesAndUses304Cache(t *testing.T) {
	var storedEnvelope []byte
	var currentETag string
	var get200Hits atomic.Int32
	var get304Hits atomic.Int32

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodPut:
			body := make([]byte, 0, 4096)
			buf := make([]byte, 1024)
			for {
				n, readErr := r.Body.Read(buf)
				if n > 0 {
					body = append(body, buf[:n]...)
				}
				if readErr != nil {
					break
				}
			}
			storedEnvelope = body
			currentETag = `"etag-sync-1"`
			w.Header().Set("ETag", currentETag)
			w.WriteHeader(http.StatusCreated)
		case http.MethodGet:
			if len(storedEnvelope) == 0 {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			if r.Header.Get("If-None-Match") == currentETag && currentETag != "" {
				get304Hits.Add(1)
				w.Header().Set("ETag", currentETag)
				w.WriteHeader(http.StatusNotModified)
				return
			}
			get200Hits.Add(1)
			w.Header().Set("ETag", currentETag)
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(storedEnvelope)
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer server.Close()

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled: true, Provider: CloudBackupProviderWebDAV, WebDAVEndpoint: server.URL,
		WebDAVFilePath: "backup.gonavi", Schedule: CloudBackupScheduleManual,
		WebDAVUsername: "u", WebDAVPassword: "p", EncryptionPassword: "secret",
	}); err != nil {
		t.Fatalf("SaveCloudBackupConfig failed: %v", err)
	}
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "conn-redis", Name: "Redis Dev", IconType: "redis", IconColor: "#DC382D",
		Config: connection.ConnectionConfig{ID: "conn-redis", Type: "redis", Host: "192.168.1.240", Port: 6379},
	}); err != nil {
		t.Fatalf("SaveConnection failed: %v", err)
	}
	if _, err := application.BootstrapConnectionSidebarLayout(connection.ConnectionSidebarLayoutInput{
		ConnectionTags: []connection.ConnectionTag{{
			ID: "tag-dev", Name: "开发", ConnectionIDs: []string{"conn-redis"}, ChildOrder: []string{"connection:conn-redis"},
		}},
		SidebarRootOrder: []string{"tag:tag-dev"},
	}); err != nil {
		t.Fatalf("BootstrapConnectionSidebarLayout failed: %v", err)
	}

	if _, err := application.CloudBackupSyncNow(); err != nil {
		t.Fatalf("CloudBackupSyncNow failed: %v", err)
	}

	// Because SyncNow primed the remote snapshot cache with ETag, PreviewRestore should get HTTP 304 (0 full downloads).
	preview, err := application.CloudBackupPreviewRestore()
	if err != nil {
		t.Fatalf("CloudBackupPreviewRestore failed: %v", err)
	}
	if get304Hits.Load() != 1 || get200Hits.Load() != 0 {
		t.Fatalf("expected 1 conditional 304 hit and 0 full downloads, got 304=%d 200=%d", get304Hits.Load(), get200Hits.Load())
	}
	if preview.ConnectionSidebarLayout == nil || len(preview.ConnectionSidebarLayout.ConnectionTags) != 1 || preview.ConnectionSidebarLayout.ConnectionTags[0].Name != "开发" {
		t.Fatalf("preview omitted connection sidebar layout: %#v", preview.ConnectionSidebarLayout)
	}
	if len(preview.Categories) == 0 || len(preview.Categories[0].Connections) != 1 {
		t.Fatalf("unexpected connections preview: %#v", preview.Categories)
	}
	connSummary := preview.Categories[0].Connections[0]
	if connSummary.Type != "redis" || connSummary.IconType != "redis" || connSummary.IconColor != "#DC382D" {
		t.Fatalf("preview connection summary missing DB logo metadata: %#v", connSummary)
	}
	itemPreview, err := application.CloudBackupPreviewItem(preview.ConfirmationToken, CloudBackupCategoryConnections, "conn-redis")
	if err != nil || !strings.Contains(itemPreview.Content, `"group": "开发"`) {
		t.Fatalf("connection detail preview missing group path: item=%#v err=%v", itemPreview, err)
	}
}

func TestCloudBackupTestConnectionMeasuresHandshakeRTTLikeMirrorProbe(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Simulate slow NAS/WebDAV PROPFIND + HEAD handler processing (220ms total)
		// over loopback (<5ms TCP handshake). Mirror-aligned latency must report
		// handshake RTT, not inflated server handler time.
		time.Sleep(110 * time.Millisecond)
		if r.Method == "PROPFIND" {
			w.WriteHeader(http.StatusMultiStatus)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer server.Close()

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()

	result, err := application.CloudBackupTestConnection(CloudBackupConfigInput{
		Provider:       CloudBackupProviderWebDAV,
		WebDAVEndpoint: server.URL + "/dav",
		WebDAVFilePath: "gonavi/backup.gonavi",
		ProxyMode:      CloudBackupProxyModeDirect,
		WebDAVUsername: "u",
		WebDAVPassword: "p",
	})
	if err != nil || !result.Success {
		t.Fatalf("CloudBackupTestConnection failed: result=%#v err=%v", result, err)
	}
	if result.LatencyMs < 1 || result.LatencyMs >= 100 {
		t.Fatalf("expected loopback handshake RTT in [1, 100) ms like mirror probe, got %d ms", result.LatencyMs)
	}
}
