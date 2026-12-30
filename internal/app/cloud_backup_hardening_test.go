package app

import (
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"GoNavi-Wails/internal/cloudbackup"
	"GoNavi-Wails/internal/connection"
)

func TestGlobalProxyLocalProxyTLSFallbackTransportClosesIdleConnections(t *testing.T) {
	var primaryClosed, fallbackClosed atomic.Int32
	primaryClosedCh := make(chan struct{}, 1)
	fallbackClosedCh := make(chan struct{}, 1)

	newTrackingServer := func(counter *atomic.Int32, closedCh chan struct{}) *httptest.Server {
		srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("ok"))
		}))
		srv.Config.ConnState = func(_ net.Conn, state http.ConnState) {
			if state == http.StateClosed {
				if counter.Add(1) == 1 {
					select {
					case closedCh <- struct{}{}:
					default:
					}
				}
			}
		}
		srv.Start()
		return srv
	}

	primarySrv := newTrackingServer(&primaryClosed, primaryClosedCh)
	defer primarySrv.Close()
	fallbackSrv := newTrackingServer(&fallbackClosed, fallbackClosedCh)
	defer fallbackSrv.Close()

	primaryTransport := &http.Transport{MaxIdleConnsPerHost: 2}
	fallbackTransport := &http.Transport{MaxIdleConnsPerHost: 2}
	wrapper := &localProxyTLSFallbackTransport{
		primary:       primaryTransport,
		fallback:      fallbackTransport,
		proxyEndpoint: "http://127.0.0.1:7890",
	}

	// Compile-time / runtime contract: http.Client.CloseIdleConnections() relies on this method.
	var _ interface{ CloseIdleConnections() } = wrapper

	// Warm one keep-alive connection on primary and one on fallback.
	for _, tc := range []struct {
		tr  *http.Transport
		url string
	}{
		{primaryTransport, primarySrv.URL},
		{fallbackTransport, fallbackSrv.URL},
	} {
		req, err := http.NewRequest(http.MethodGet, tc.url, nil)
		if err != nil {
			t.Fatalf("NewRequest: %v", err)
		}
		resp, err := tc.tr.RoundTrip(req)
		if err != nil {
			t.Fatalf("RoundTrip(%s): %v", tc.url, err)
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
	}

	client := &http.Client{Transport: wrapper}
	client.CloseIdleConnections()

	select {
	case <-primaryClosedCh:
	case <-time.After(2 * time.Second):
		t.Fatal("primary transport idle connection was not closed via http.Client.CloseIdleConnections()")
	}
	select {
	case <-fallbackClosedCh:
	case <-time.After(2 * time.Second):
		t.Fatal("fallback transport idle connection was not closed via http.Client.CloseIdleConnections()")
	}
}

func TestCloudBackupPreviewItemHandlesUTF8BoundaryMalformedJSONAndArrayRedaction(t *testing.T) {
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.shutdownCloudBackup)

	// Build a >64 KiB SQL file composed of 3-byte Chinese runes and 4-byte emoji so byte-slicing
	// at cloudBackupPreviewMaxBytes lands mid-rune.
	longUTF8SQL := "SELECT '" + strings.Repeat("数据库备份😀", 6000) + "';"
	malformedJSON := `{"provider":"openai","apiKey":"sk-malformed-raw-secret",`
	richJSON := `{
		"provider": "openai",
		"security": "tls1.3",
		"cliEnv": ["OPENAI_API_KEY=sk-env-secret", "PATH=/usr/bin"],
		"headers": ["Authorization: Bearer hdr-secret"],
		"dsn": "postgres://admin:dsn-secret@db.internal:5432/prod",
		"uri": "redis://:uri-secret@redis.internal:6379/0",
		"accessKey": "AKIA_ACCESS_SECRET",
		"secretKey": "SK_SECRET_VALUE",
		"credentials": ["cred-item-1", "cred-item-2"]
	}`

	configureCloudBackupRestoreTestPayload(t, application, cloudBackupPayload{
		Files: []cloudBackupFile{
			{Path: "saved_queries/utf8.sql", Data: []byte(longUTF8SQL)},
			{Path: "ai_config.json", Data: []byte(richJSON)},
			{Path: "global_proxy.json", Data: []byte(malformedJSON)},
		},
	})

	preview, err := application.CloudBackupPreviewRestore()
	if err != nil {
		t.Fatalf("CloudBackupPreviewRestore failed: %v", err)
	}

	utf8Item, err := application.CloudBackupPreviewItem(preview.ConfirmationToken, CloudBackupCategorySavedQueries, "saved_queries/utf8.sql")
	if err != nil {
		t.Fatalf("CloudBackupPreviewItem(utf8.sql) failed: %v", err)
	}
	if !utf8Item.Truncated || len(utf8Item.Content) > cloudBackupPreviewMaxBytes {
		t.Fatalf("expected truncated preview <= %d bytes, got truncated=%v len=%d", cloudBackupPreviewMaxBytes, utf8Item.Truncated, len(utf8Item.Content))
	}
	if !utf8.ValidString(utf8Item.Content) {
		t.Fatal("truncated SQL preview split a multi-byte UTF-8 rune and produced invalid UTF-8")
	}

	malformedItem, err := application.CloudBackupPreviewItem(preview.ConfirmationToken, CloudBackupCategoryProxySettings, "global_proxy.json")
	if err != nil {
		t.Fatalf("CloudBackupPreviewItem(malformed json) failed: %v", err)
	}
	if !malformedItem.Redacted || strings.Contains(malformedItem.Content, "sk-malformed-raw-secret") {
		t.Fatalf("malformed JSON leaked raw content: %#v", malformedItem)
	}

	richItem, err := application.CloudBackupPreviewItem(preview.ConfirmationToken, CloudBackupCategoryAISettings, "ai_config.json")
	if err != nil {
		t.Fatalf("CloudBackupPreviewItem(ai_config.json) failed: %v", err)
	}
	if !richItem.Redacted {
		t.Fatalf("expected rich JSON to be marked redacted: %#v", richItem)
	}
	for _, secret := range []string{
		"sk-env-secret", "hdr-secret", "dsn-secret", "uri-secret",
		"AKIA_ACCESS_SECRET", "SK_SECRET_VALUE", "cred-item-1", "cred-item-2",
	} {
		if strings.Contains(richItem.Content, secret) {
			t.Fatalf("sensitive value %q leaked in preview:\n%s", secret, richItem.Content)
		}
	}
	if !strings.Contains(richItem.Content, "tls1.3") {
		t.Fatalf("non-sensitive key 'security' was unexpectedly redacted:\n%s", richItem.Content)
	}
}

func TestCloudBackupCacheLifecycleWeakETagAndShutdownCancellation(t *testing.T) {
	var storedEnvelope []byte
	const weakETag = `W/"weak-app-etag-1"`
	var get304Hits atomic.Int32
	var get200Hits atomic.Int32

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodPut:
			body, _ := io.ReadAll(r.Body)
			storedEnvelope = body
			w.Header().Set("ETag", weakETag)
			w.WriteHeader(http.StatusCreated)
		case http.MethodGet:
			if r.Header.Get("If-None-Match") == weakETag {
				get304Hits.Add(1)
				w.Header().Set("ETag", weakETag)
				w.WriteHeader(http.StatusNotModified)
				return
			}
			get200Hits.Add(1)
			w.Header().Set("ETag", weakETag)
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(storedEnvelope)
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer server.Close()

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.shutdownCloudBackup)

	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled: true, Provider: CloudBackupProviderWebDAV, WebDAVEndpoint: server.URL,
		WebDAVFilePath: "backup.gonavi", Schedule: CloudBackupScheduleManual,
		WebDAVUsername: "u", WebDAVPassword: "p", EncryptionPassword: "secret",
	}); err != nil {
		t.Fatalf("SaveCloudBackupConfig failed: %v", err)
	}
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "conn-cache-test", Name: "Cache Conn",
		Config: connection.ConnectionConfig{ID: "conn-cache-test", Type: "mysql", Host: "127.0.0.1", Port: 3306},
	}); err != nil {
		t.Fatalf("SaveConnection failed: %v", err)
	}
	if _, err := application.BootstrapConnectionSidebarLayout(connection.ConnectionSidebarLayoutInput{
		ConnectionTags: []connection.ConnectionTag{{
			ID: "tag-prod", Name: "Prod", ConnectionIDs: []string{"conn-cache-test"}, ChildOrder: []string{"connection:conn-cache-test"},
		}},
		SidebarRootOrder: []string{"tag:tag-prod"},
	}); err != nil {
		t.Fatalf("BootstrapConnectionSidebarLayout failed: %v", err)
	}

	// Background cloudBackupSync must NOT prime remoteSnapshotCache.
	if _, err := application.cloudBackupSync(t.Context()); err != nil {
		t.Fatalf("background cloudBackupSync failed: %v", err)
	}
	cfg, _ := application.loadCloudBackupConfig()
	if _, cached := application.loadCloudBackupRemoteSnapshotCache(cfg, "secret"); cached {
		t.Fatal("background cloudBackupSync must not cache remote snapshot in memory")
	}

	// Interactive CloudBackupSyncNow performs a bidirectional pull against the uncached remote
	// (1 full GET) before uploading and priming remoteSnapshotCache with the weak ETag.
	if _, err := application.CloudBackupSyncNow(); err != nil {
		t.Fatalf("CloudBackupSyncNow failed: %v", err)
	}
	if got := get200Hits.Load(); got != 1 {
		t.Fatalf("expected bidirectional CloudBackupSyncNow to read uncached remote once, got 200=%d", got)
	}
	get200Hits.Store(0)

	// Subsequent PreviewRestore must hit HTTP 304 with 0 full downloads using the primed weak ETag cache.
	preview, err := application.CloudBackupPreviewRestore()
	if err != nil {
		t.Fatalf("CloudBackupPreviewRestore failed: %v", err)
	}
	if get304Hits.Load() != 1 || get200Hits.Load() != 0 {
		t.Fatalf("expected weak ETag 304 hit with 0 full downloads, got 304=%d 200=%d", get304Hits.Load(), get200Hits.Load())
	}

	// Mutating returned preview layout must NOT corrupt the cached preview payload (deep-clone check).
	if preview.ConnectionSidebarLayout == nil || len(preview.ConnectionSidebarLayout.ConnectionTags) != 1 {
		t.Fatalf("expected preview ConnectionSidebarLayout, got %#v", preview.ConnectionSidebarLayout)
	}
	preview.ConnectionSidebarLayout.ConnectionTags[0].Name = "MUTATED"
	preview.ConnectionSidebarLayout.ConnectionTags[0].ConnectionIDs[0] = "MUTATED"
	connItem, err := application.CloudBackupPreviewItem(preview.ConfirmationToken, CloudBackupCategoryConnections, "conn-cache-test")
	if err != nil || !strings.Contains(connItem.Content, `"group": "Prod"`) {
		t.Fatalf("cached preview layout was mutated by caller aliasing: item=%#v err=%v", connItem, err)
	}

	// Consuming restore confirmation token must clear cached preview payload immediately.
	if _, err := application.CloudBackupRestore(CloudBackupRestoreRequest{
		ConfirmationToken: preview.ConfirmationToken,
		Categories:        []string{CloudBackupCategoryConnections},
	}); err != nil {
		t.Fatalf("CloudBackupRestore failed: %v", err)
	}
	if _, err := application.CloudBackupPreviewItem(preview.ConfirmationToken, CloudBackupCategoryConnections, "conn-cache-test"); err == nil {
		t.Fatal("expected CloudBackupRestore token consumption to clear preview cache")
	}

	// Saving config clears cached remote snapshot as well.
	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled: false, Provider: CloudBackupProviderWebDAV, WebDAVEndpoint: server.URL,
		WebDAVFilePath: "backup.gonavi", Schedule: CloudBackupScheduleManual,
	}); err != nil {
		t.Fatalf("disable SaveCloudBackupConfig failed: %v", err)
	}
	if _, cached := application.loadCloudBackupRemoteSnapshotCache(cfg, "secret"); cached {
		t.Fatal("expected SaveCloudBackupConfig to clear remote snapshot cache")
	}
}

func TestCloudBackupShutdownCancelsInFlightManualSyncNow(t *testing.T) {
	putStarted := make(chan struct{})
	releaseFirstPut := make(chan struct{})
	var putCount atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut {
			if putCount.Add(1) == 1 {
				close(putStarted)
				select {
				case <-r.Context().Done():
				case <-releaseFirstPut:
				}
				return
			}
			// Second PUT is the on_exit final sync after the stalled manual sync was cancelled.
			w.WriteHeader(http.StatusCreated)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()
	defer close(releaseFirstPut)

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled: true, Provider: CloudBackupProviderWebDAV, WebDAVEndpoint: server.URL,
		WebDAVFilePath: "backup.gonavi", Schedule: CloudBackupScheduleOnExit,
		WebDAVUsername: "u", WebDAVPassword: "p", EncryptionPassword: "secret",
	}); err != nil {
		t.Fatalf("SaveCloudBackupConfig failed: %v", err)
	}

	syncDone := make(chan error, 1)
	go func() {
		_, err := application.CloudBackupSyncNow()
		syncDone <- err
	}()

	<-putStarted

	shutdownStarted := time.Now()
	application.shutdownCloudBackup()
	if elapsed := time.Since(shutdownStarted); elapsed > 3*time.Second {
		t.Fatalf("shutdownCloudBackup stalled waiting for manual CloudBackupSyncNow: %v", elapsed)
	}
	if got := putCount.Load(); got != 2 {
		t.Fatalf("expected stalled manual PUT (1) cancelled then on_exit PUT (2) completed, got %d PUTs", got)
	}

	select {
	case err := <-syncDone:
		if err == nil {
			t.Fatal("expected in-flight CloudBackupSyncNow to be cancelled during shutdown")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("CloudBackupSyncNow did not exit after shutdownCloudBackup cancelled lifecycle context")
	}
}

func TestCloudBackupDiagnosticHintDirectLoopbackDoesNotReportProxyReset(t *testing.T) {
	connRefusedErr := errors.New(`Put "http://127.0.0.1:9000/bucket/backup.gonavi": dial tcp 127.0.0.1:9000: connect: connection refused`)

	directCfg := CloudBackupConfig{ProxyMode: CloudBackupProxyModeDirect}
	if hint := cloudBackupDiagnosticHint(directCfg, connRefusedErr); hint == "proxy_reset" {
		t.Fatalf("direct mode against 127.0.0.1 must not report proxy_reset, got %q", hint)
	}

	globalProxyCfg := CloudBackupConfig{ProxyMode: CloudBackupProxyModeGlobal}
	if hint := cloudBackupDiagnosticHint(globalProxyCfg, connRefusedErr); hint != "proxy_reset" {
		t.Fatalf("global proxy mode against 127.0.0.1 expected proxy_reset, got %q", hint)
	}

	// Ensure derived key cache clears on IdleMemory reclaim as well.
	raw, err := cloudbackup.Encrypt([]byte("idle-trim-check"), "trim-pass")
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	if _, err := cloudbackup.Decrypt(raw, "trim-pass"); err != nil {
		t.Fatalf("Decrypt: %v", err)
	}
	app := &App{configDir: t.TempDir()}
	app.reclaimIdleRuntimeCaches(time.Now())
	// Re-decrypting still works cleanly after idle cache clear.
	if _, err := cloudbackup.Decrypt(raw, "trim-pass"); err != nil {
		t.Fatalf("Decrypt after idle trim clear failed: %v", err)
	}
}
