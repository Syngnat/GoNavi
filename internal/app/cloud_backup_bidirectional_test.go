package app

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"GoNavi-Wails/internal/cloudbackup"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/dailysecret"
)

type testCloudBackupRemoteServer struct {
	mu       sync.Mutex
	envelope []byte
	etag     string
	putCount atomic.Int32
	get200   atomic.Int32
	get304   atomic.Int32
	failGet  int
	server   *httptest.Server
}

func newTestCloudBackupRemoteServer(t *testing.T, initialEnvelope []byte, initialETag string) *testCloudBackupRemoteServer {
	t.Helper()
	state := &testCloudBackupRemoteServer{
		envelope: append([]byte(nil), initialEnvelope...),
		etag:     initialETag,
	}
	state.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			state.mu.Lock()
			failCode := state.failGet
			body := append([]byte(nil), state.envelope...)
			etag := state.etag
			state.mu.Unlock()
			if failCode != 0 {
				w.WriteHeader(failCode)
				_, _ = w.Write([]byte("injected remote error"))
				return
			}
			if len(body) == 0 {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			if etag != "" && r.Header.Get("If-None-Match") == etag {
				state.get304.Add(1)
				w.Header().Set("ETag", etag)
				w.WriteHeader(http.StatusNotModified)
				return
			}
			state.get200.Add(1)
			if etag != "" {
				w.Header().Set("ETag", etag)
			}
			w.Header().Set("Last-Modified", "Tue, 29 Dec 2026 12:00:00 GMT")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(body)
		case http.MethodPut:
			body, err := io.ReadAll(r.Body)
			if err != nil {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			n := state.putCount.Add(1)
			nextETag := `"etag-put-` + string(rune('0'+n)) + `"`
			state.mu.Lock()
			state.envelope = body
			state.etag = nextETag
			state.mu.Unlock()
			w.Header().Set("ETag", nextETag)
			w.Header().Set("Last-Modified", "Tue, 29 Dec 2026 12:05:00 GMT")
			w.WriteHeader(http.StatusCreated)
		case "MKCOL":
			w.WriteHeader(http.StatusCreated)
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	t.Cleanup(state.server.Close)
	return state
}

func (s *testCloudBackupRemoteServer) latestEnvelope() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]byte(nil), s.envelope...)
}

func encryptTestCloudBackupPayload(t *testing.T, payload cloudBackupPayload, password string) []byte {
	t.Helper()
	if payload.SchemaVersion == 0 {
		payload.SchemaVersion = cloudBackupPayloadSchemaVersion
	}
	if payload.CreatedAt == "" {
		payload.CreatedAt = "2026-12-29T10:00:00Z"
	}
	plain, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	env, err := cloudbackup.Encrypt(plain, password)
	if err != nil {
		t.Fatalf("encrypt payload: %v", err)
	}
	return env
}

func TestCloudBackupSyncNowBidirectionalLocalFirstAcrossAllCategories(t *testing.T) {
	const encPass = "bidir-enc-pass"

	// Build remote payload representing another machine's backup.
	remoteDailySecrets, err := json.MarshalIndent(dailysecret.File{
		SchemaVersion: 1,
		Connections: map[string]dailysecret.ConnectionBundle{
			"conn-shared":      {Password: "remote-old-pass"},
			"conn-remote-only": {Password: "remote-only-pass"},
		},
		AIProviders: map[string]dailysecret.ProviderBundle{
			"ai-shared":      {APIKey: "sk-remote-old"},
			"ai-remote-only": {APIKey: "sk-remote-only"},
		},
		GlobalProxy: &dailysecret.GlobalProxyBundle{Password: "remote-proxy-pass"},
	}, "", "  ")
	if err != nil {
		t.Fatalf("marshal remote daily secrets: %v", err)
	}

	remoteSavedQueriesMeta := `{
		"version": 3,
		"queries": [
			{"id": "q-shared", "name": "Remote Old Query", "fileName": "q-shared.sql", "connectionId": "conn-shared", "dbName": "app", "createdAt": 10},
			{"id": "q-remote-only", "name": "Remote Only Query", "fileName": "q-remote-only.sql", "connectionId": "conn-remote-only", "dbName": "analytics", "createdAt": 20}
		],
		"groups": [
			{"id": "qg-shared", "name": "Remote Old Group Name", "queryIds": ["q-shared"], "childOrder": ["query:q-shared"]},
			{"id": "qg-remote", "name": "Remote Folder", "queryIds": ["q-remote-only"], "childOrder": ["query:q-remote-only"]}
		]
	}`

	remotePayload := cloudBackupPayload{
		Connections: connectionPackagePayload{
			Connections: []connectionPackageItem{
				{
					ID:   "conn-shared",
					Name: "Remote Old Name",
					Config: connection.ConnectionConfig{
						ID: "conn-shared", Type: "mysql", Host: "remote-old.example.test", Port: 3306, User: "old", Database: "app",
					},
					Secrets: connectionSecretBundle{Password: "remote-old-pass"},
				},
				{
					ID:   "conn-remote-only",
					Name: "Remote Analytics",
					Config: connection.ConnectionConfig{
						ID: "conn-remote-only", Type: "postgresql", Host: "analytics.example.test", Port: 5432, User: "ro", Database: "analytics",
					},
					Secrets: connectionSecretBundle{Password: "remote-only-pass"},
				},
			},
		},
		ConnectionSidebarLayout: &connection.ConnectionSidebarLayout{
			Initialized: true,
			Revision:    50,
			ConnectionTags: []connection.ConnectionTag{
				{
					ID:            "tag-shared",
					Name:          "Old Remote Tag Name",
					ConnectionIDs: []string{"conn-shared"},
					ChildOrder:    []string{"connection:conn-shared"},
				},
				{
					ID:            "tag-remote-parent",
					Name:          "Cloud Parent",
					ConnectionIDs: []string{},
					ChildOrder:    []string{"tag:tag-remote-child"},
				},
				{
					ID:            "tag-remote-child",
					Name:          "Cloud Child",
					ParentTagID:   "tag-remote-parent",
					ConnectionIDs: []string{"conn-remote-only"},
					ChildOrder:    []string{"connection:conn-remote-only"},
				},
			},
			SidebarRootOrder: []string{"tag:tag-shared", "tag:tag-remote-parent"},
		},
		Files: []cloudBackupFile{
			{Path: "ai_config.json", Data: []byte(`{"provider":"remote-ai"}`)},
			{Path: "global_proxy.json", Data: []byte(`{"host":"127.0.0.1","port":7890}`)},
			{Path: "update_channel.json", Data: []byte(`{"channel":"beta"}`)},
			{Path: "daily_secrets.json", Data: remoteDailySecrets},
			{Path: "saved_queries.json", Data: []byte(remoteSavedQueriesMeta)},
			{Path: "saved_queries/q-shared.sql", Data: []byte("SELECT 'remote-old';")},
			{Path: "saved_queries/q-remote-only.sql", Data: []byte("SELECT 'remote-only';")},
		},
	}

	remoteSrv := newTestCloudBackupRemoteServer(t, encryptTestCloudBackupPayload(t, remotePayload, encPass), `"etag-init"`)

	// Configure local app with overlapping + local-only data.
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.shutdownCloudBackup)

	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled:            true,
		Provider:           CloudBackupProviderWebDAV,
		WebDAVEndpoint:     remoteSrv.server.URL,
		WebDAVFilePath:     "gonavi/backup.gonavi",
		Schedule:           CloudBackupScheduleManual,
		BackupCategories:   defaultCloudBackupCategories(),
		WebDAVUsername:     "dav-user",
		WebDAVPassword:     "dav-pass",
		EncryptionPassword: encPass,
	}); err != nil {
		t.Fatalf("SaveCloudBackupConfig: %v", err)
	}

	// Local connections: conn-shared (modified locally) + conn-local-only.
	for _, input := range []connection.SavedConnectionInput{
		{
			ID:   "conn-shared",
			Name: "Local Updated Name",
			Config: connection.ConnectionConfig{
				ID: "conn-shared", Type: "mysql", Host: "local-new.example.test", Port: 3306, User: "local", Database: "app", Password: "local-new-pass",
			},
		},
		{
			ID:   "conn-local-only",
			Name: "Local Only DB",
			Config: connection.ConnectionConfig{
				ID: "conn-local-only", Type: "redis", Host: "127.0.0.1", Port: 6379, Password: "local-redis-pass",
			},
		},
	} {
		if _, err := application.SaveConnection(input); err != nil {
			t.Fatalf("SaveConnection(%s): %v", input.ID, err)
		}
	}
	if _, err := application.BootstrapConnectionSidebarLayout(connection.ConnectionSidebarLayoutInput{
		ConnectionTags: []connection.ConnectionTag{{
			ID:            "tag-shared",
			Name:          "Local Tag Name",
			ConnectionIDs: []string{"conn-shared"},
			ChildOrder:    []string{"connection:conn-shared"},
		}},
		SidebarRootOrder: []string{"tag:tag-shared", "connection:conn-local-only"},
	}); err != nil {
		t.Fatalf("BootstrapConnectionSidebarLayout: %v", err)
	}

	// Local saved queries: q-shared (modified locally) + q-local-only.
	for _, query := range []connection.SavedQuery{
		{ID: "q-shared", Name: "Local Updated Query", SQL: "SELECT 'local-new';", ConnectionID: "conn-shared", DBName: "app", CreatedAt: 100},
		{ID: "q-local-only", Name: "Local Only Query", SQL: "SELECT 'local-only';", ConnectionID: "conn-local-only", DBName: "0", CreatedAt: 200},
	} {
		if _, err := application.SaveQuery(query); err != nil {
			t.Fatalf("SaveQuery(%s): %v", query.ID, err)
		}
	}
	if _, err := application.SaveSavedQueryGroup(connection.SavedQueryGroup{
		ID: "qg-shared", Name: "Local Group Name", QueryIDs: []string{"q-shared"}, ChildOrder: []string{"query:q-shared"},
	}); err != nil {
		t.Fatalf("SaveSavedQueryGroup: %v", err)
	}

	// Local ai_config.json exists (must win!); global_proxy.json & update_channel.json are missing (must be pulled!).
	if err := os.WriteFile(filepath.Join(application.configDir, "ai_config.json"), []byte(`{"provider":"local-ai"}`), 0o644); err != nil {
		t.Fatalf("write local ai_config.json: %v", err)
	}
	// Seed local AI provider secret so local ai-shared wins while ai-remote-only + globalProxy are pulled.
	localSecrets, err := application.savedConnectionRepository().dailySecrets().Load()
	if err != nil {
		t.Fatalf("load local daily secrets: %v", err)
	}
	if localSecrets.AIProviders == nil {
		localSecrets.AIProviders = make(map[string]dailysecret.ProviderBundle)
	}
	localSecrets.AIProviders["ai-shared"] = dailysecret.ProviderBundle{APIKey: "sk-local-wins"}
	if err := application.savedConnectionRepository().dailySecrets().Save(localSecrets); err != nil {
		t.Fatalf("save local daily secrets: %v", err)
	}

	// Execute one-click bidirectional SyncNow.
	status, err := application.CloudBackupSyncNow()
	if err != nil {
		t.Fatalf("CloudBackupSyncNow failed: %v", err)
	}
	if !status.LastSyncSuccess || status.Dirty {
		t.Fatalf("unexpected sync status: %#v", status)
	}
	if status.PulledConnections != 1 || status.PulledQueries != 1 || status.PulledFiles != 3 || !status.RestartRequired {
		t.Fatalf("unexpected bidirectional pull summary: got %#v, want conn=1 query=1 files=3 restart=true", status)
	}

	// 1. Verify local connections: shared kept local values, local-only kept, remote-only pulled with secret.
	conns, err := application.GetSavedConnections()
	if err != nil {
		t.Fatalf("GetSavedConnections: %v", err)
	}
	if len(conns) != 3 {
		t.Fatalf("expected 3 merged connections, got %d: %#v", len(conns), conns)
	}
	sharedConn, err := application.savedConnectionRepository().Find("conn-shared")
	if err != nil || sharedConn.Name != "Local Updated Name" || sharedConn.Config.Host != "local-new.example.test" {
		t.Fatalf("local-first violated on conn-shared: %#v err=%v", sharedConn, err)
	}
	sharedSec, err := application.savedConnectionRepository().loadSecretBundle(sharedConn)
	if err != nil || sharedSec.Password != "local-new-pass" {
		t.Fatalf("local-first violated on conn-shared secret: %#v err=%v", sharedSec, err)
	}
	pulledConn, err := application.savedConnectionRepository().Find("conn-remote-only")
	if err != nil || pulledConn.Name != "Remote Analytics" || pulledConn.Config.Host != "analytics.example.test" {
		t.Fatalf("remote-only connection was not pulled: %#v err=%v", pulledConn, err)
	}
	pulledSec, err := application.savedConnectionRepository().loadSecretBundle(pulledConn)
	if err != nil || pulledSec.Password != "remote-only-pass" {
		t.Fatalf("remote-only connection secret was not pulled: %#v err=%v", pulledSec, err)
	}

	// 2. Verify sidebar layout kept local tag name and attached nested remote tags for pulled connection.
	layout, err := application.LoadConnectionSidebarLayout()
	if err != nil {
		t.Fatalf("LoadConnectionSidebarLayout: %v", err)
	}
	tagsByID := make(map[string]connection.ConnectionTag, len(layout.ConnectionTags))
	for _, tag := range layout.ConnectionTags {
		tagsByID[tag.ID] = tag
	}
	if tagsByID["tag-shared"].Name != "Local Tag Name" {
		t.Fatalf("local tag name overwritten: got %q", tagsByID["tag-shared"].Name)
	}
	if tagsByID["tag-remote-parent"].Name != "Cloud Parent" || tagsByID["tag-remote-child"].ParentTagID != "tag-remote-parent" {
		t.Fatalf("nested remote tags not preserved for pulled connection: %#v", tagsByID)
	}
	if !slices.Contains(tagsByID["tag-remote-child"].ConnectionIDs, "conn-remote-only") {
		t.Fatalf("pulled connection not placed into remote child tag: %#v", tagsByID["tag-remote-child"])
	}

	// 3. Verify saved queries & groups: local wins on q-shared & qg-shared, q-remote-only & qg-remote pulled.
	queries, err := application.GetSavedQueries()
	if err != nil {
		t.Fatalf("GetSavedQueries: %v", err)
	}
	queriesByID := make(map[string]connection.SavedQuery, len(queries))
	for _, q := range queries {
		queriesByID[q.ID] = q
	}
	if len(queriesByID) != 3 {
		t.Fatalf("expected 3 merged queries, got %#v", queries)
	}
	if queriesByID["q-shared"].SQL != "SELECT 'local-new';" || queriesByID["q-shared"].Name != "Local Updated Query" {
		t.Fatalf("local-first violated on q-shared: %#v", queriesByID["q-shared"])
	}
	if queriesByID["q-remote-only"].SQL != "SELECT 'remote-only';" {
		t.Fatalf("remote-only query not pulled: %#v", queriesByID["q-remote-only"])
	}
	groups, err := application.GetSavedQueryGroups()
	if err != nil {
		t.Fatalf("GetSavedQueryGroups: %v", err)
	}
	groupsByID := make(map[string]connection.SavedQueryGroup, len(groups))
	for _, g := range groups {
		groupsByID[g.ID] = g
	}
	if groupsByID["qg-shared"].Name != "Local Group Name" {
		t.Fatalf("local query group overwritten: %#v", groupsByID["qg-shared"])
	}
	if !slices.Contains(groupsByID["qg-remote"].QueryIDs, "q-remote-only") {
		t.Fatalf("remote query group not pulled: %#v", groupsByID)
	}

	// 4. Verify singleton files & daily_secrets: local ai_config won, missing proxy/update/secrets pulled.
	aiRaw, err := os.ReadFile(filepath.Join(application.configDir, "ai_config.json"))
	if err != nil || string(aiRaw) != `{"provider":"local-ai"}` {
		t.Fatalf("local ai_config.json overwritten: got %q err=%v", aiRaw, err)
	}
	proxyRaw, err := os.ReadFile(filepath.Join(application.configDir, "global_proxy.json"))
	if err != nil || !strings.Contains(string(proxyRaw), "7890") {
		t.Fatalf("missing global_proxy.json not pulled: got %q err=%v", proxyRaw, err)
	}
	updateRaw, err := os.ReadFile(filepath.Join(application.configDir, "update_channel.json"))
	if err != nil || !strings.Contains(string(updateRaw), "beta") {
		t.Fatalf("missing update_channel.json not pulled: got %q err=%v", updateRaw, err)
	}
	mergedSecrets, err := application.savedConnectionRepository().dailySecrets().Load()
	if err != nil {
		t.Fatalf("load merged daily secrets: %v", err)
	}
	if mergedSecrets.AIProviders["ai-shared"].APIKey != "sk-local-wins" {
		t.Fatalf("local AI secret overwritten: %#v", mergedSecrets.AIProviders)
	}
	if mergedSecrets.AIProviders["ai-remote-only"].APIKey != "sk-remote-only" {
		t.Fatalf("remote-only AI secret not pulled: %#v", mergedSecrets.AIProviders)
	}
	if mergedSecrets.GlobalProxy == nil || mergedSecrets.GlobalProxy.Password != "remote-proxy-pass" {
		t.Fatalf("remote-only global proxy secret not pulled: %#v", mergedSecrets.GlobalProxy)
	}

	// 5. Verify uploaded remote backup now holds the full local-first union!
	uploadedPlain, err := cloudbackup.Decrypt(remoteSrv.latestEnvelope(), encPass)
	if err != nil {
		t.Fatalf("decrypt uploaded envelope: %v", err)
	}
	var uploaded cloudBackupPayload
	if err := json.Unmarshal(uploadedPlain, &uploaded); err != nil {
		t.Fatalf("unmarshal uploaded payload: %v", err)
	}
	if len(uploaded.Connections.Connections) != 3 {
		t.Fatalf("uploaded payload missing merged connections: got %d", len(uploaded.Connections.Connections))
	}
	for _, item := range uploaded.Connections.Connections {
		if item.ID == "conn-shared" && item.Config.Host != "local-new.example.test" {
			t.Fatalf("uploaded payload did not preserve local-priority conn-shared: %#v", item)
		}
	}
}

func TestCloudBackupSyncNowPullingOnlyConnectionDoesNotTriggerRestartRequired(t *testing.T) {
	const encPass = "conn-only-enc"
	remoteSecrets, _ := json.MarshalIndent(dailysecret.File{
		SchemaVersion: 1,
		Connections: map[string]dailysecret.ConnectionBundle{
			"conn-b": {Password: "pass-b"},
		},
	}, "", "  ")
	remotePayload := cloudBackupPayload{
		Connections: connectionPackagePayload{
			Connections: []connectionPackageItem{
				{
					ID:      "conn-b",
					Name:    "Machine B DB",
					Config:  connection.ConnectionConfig{ID: "conn-b", Type: "mysql", Host: "b.example.test", Port: 3306},
					Secrets: connectionSecretBundle{Password: "pass-b"},
				},
			},
		},
		Files: []cloudBackupFile{
			{Path: "daily_secrets.json", Data: remoteSecrets},
		},
	}
	remoteSrv := newTestCloudBackupRemoteServer(t, encryptTestCloudBackupPayload(t, remotePayload, encPass), `"etag-1"`)

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.shutdownCloudBackup)

	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled:            true,
		Provider:           CloudBackupProviderWebDAV,
		WebDAVEndpoint:     remoteSrv.server.URL,
		WebDAVFilePath:     "backup.gonavi",
		Schedule:           CloudBackupScheduleManual,
		BackupCategories:   defaultCloudBackupCategories(),
		WebDAVUsername:     "u",
		WebDAVPassword:     "p",
		EncryptionPassword: encPass,
	}); err != nil {
		t.Fatalf("SaveCloudBackupConfig: %v", err)
	}
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "conn-a", Name: "Machine A DB",
		Config: connection.ConnectionConfig{ID: "conn-a", Type: "mysql", Host: "a.example.test", Port: 3306, Password: "pass-a"},
	}); err != nil {
		t.Fatalf("SaveConnection: %v", err)
	}

	status, err := application.CloudBackupSyncNow()
	if err != nil {
		t.Fatalf("CloudBackupSyncNow failed: %v", err)
	}
	if status.PulledConnections != 1 || status.PulledFiles != 0 || status.RestartRequired {
		t.Fatalf("pulling only a connection must not mark restartRequired: %#v", status)
	}
}

func TestCloudBackupSyncNowRefusesToOverwriteRemoteOnDecryptOrServerError(t *testing.T) {
	initialPayload := cloudBackupPayload{
		Connections: connectionPackagePayload{
			Connections: []connectionPackageItem{
				cloudBackupLayoutTestConnection("important-prod", "Important Prod", "prod.example.test"),
			},
		},
	}
	initialEnvelope := encryptTestCloudBackupPayload(t, initialPayload, "correct-password")

	t.Run("wrong encryption password", func(t *testing.T) {
		remoteSrv := newTestCloudBackupRemoteServer(t, initialEnvelope, `"etag-ok"`)
		application := NewAppWithSecretStore(newFakeAppSecretStore())
		application.configDir = t.TempDir()
		t.Cleanup(application.shutdownCloudBackup)

		if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
			Enabled:            true,
			Provider:           CloudBackupProviderWebDAV,
			WebDAVEndpoint:     remoteSrv.server.URL,
			WebDAVFilePath:     "backup.gonavi",
			Schedule:           CloudBackupScheduleManual,
			WebDAVUsername:     "u",
			WebDAVPassword:     "p",
			EncryptionPassword: "wrong-password",
		}); err != nil {
			t.Fatalf("SaveCloudBackupConfig: %v", err)
		}

		if _, err := application.CloudBackupSyncNow(); err == nil {
			t.Fatal("expected CloudBackupSyncNow to fail when remote cannot be decrypted")
		}
		if remoteSrv.putCount.Load() != 0 {
			t.Fatalf("CloudBackupSyncNow overwrote remote despite decrypt failure: puts=%d", remoteSrv.putCount.Load())
		}
		if !bytes.Equal(remoteSrv.latestEnvelope(), initialEnvelope) {
			t.Fatal("remote backup bytes changed after decrypt failure")
		}
	})

	t.Run("remote HTTP 500 on fetch", func(t *testing.T) {
		remoteSrv := newTestCloudBackupRemoteServer(t, initialEnvelope, `"etag-ok"`)
		remoteSrv.failGet = http.StatusInternalServerError

		application := NewAppWithSecretStore(newFakeAppSecretStore())
		application.configDir = t.TempDir()
		t.Cleanup(application.shutdownCloudBackup)

		if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
			Enabled:            true,
			Provider:           CloudBackupProviderWebDAV,
			WebDAVEndpoint:     remoteSrv.server.URL,
			WebDAVFilePath:     "backup.gonavi",
			Schedule:           CloudBackupScheduleManual,
			WebDAVUsername:     "u",
			WebDAVPassword:     "p",
			EncryptionPassword: "correct-password",
		}); err != nil {
			t.Fatalf("SaveCloudBackupConfig: %v", err)
		}

		if _, err := application.CloudBackupSyncNow(); err == nil {
			t.Fatal("expected CloudBackupSyncNow to fail on HTTP 500 GET")
		}
		if remoteSrv.putCount.Load() != 0 {
			t.Fatalf("CloudBackupSyncNow overwrote remote despite HTTP 500 GET: puts=%d", remoteSrv.putCount.Load())
		}
	})
}

func TestCloudBackupSyncNowRollsBackLocalMutationsWhenSavedQueryMergeFails(t *testing.T) {
	const encPass = "rollback-enc"
	remoteDailySecrets, err := json.MarshalIndent(dailysecret.File{
		SchemaVersion: 1,
		Connections: map[string]dailysecret.ConnectionBundle{
			"conn-remote": {Password: "remote-secret-must-rollback"},
		},
		AIProviders: map[string]dailysecret.ProviderBundle{
			"ai-remote": {APIKey: "sk-remote-must-rollback"},
		},
	}, "", "  ")
	if err != nil {
		t.Fatalf("marshal remote daily secrets: %v", err)
	}
	remoteConn := cloudBackupLayoutTestConnection("conn-remote", "Remote Conn", "remote.example.test")
	remoteConn.Secrets = connectionSecretBundle{Password: "remote-secret-must-rollback"}
	remotePayload := cloudBackupPayload{
		Connections: connectionPackagePayload{
			Connections: []connectionPackageItem{remoteConn},
		},
		Files: []cloudBackupFile{
			{Path: "global_proxy.json", Data: []byte(`{"host":"127.0.0.1","port":7890}`)},
			{Path: "daily_secrets.json", Data: remoteDailySecrets},
			{Path: savedQueriesFileName, Data: []byte(`{"version":3,"queries":[{"id":"q-remote","name":"Remote Q","sql":"select 1","connectionId":"conn-remote","dbName":"db","createdAt":1}]}`)},
		},
	}
	remoteSrv := newTestCloudBackupRemoteServer(t, encryptTestCloudBackupPayload(t, remotePayload, encPass), `"etag-rb"`)

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.shutdownCloudBackup)

	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled:            true,
		Provider:           CloudBackupProviderWebDAV,
		WebDAVEndpoint:     remoteSrv.server.URL,
		WebDAVFilePath:     "backup.gonavi",
		Schedule:           CloudBackupScheduleManual,
		BackupCategories:   defaultCloudBackupCategories(),
		WebDAVUsername:     "u",
		WebDAVPassword:     "p",
		EncryptionPassword: encPass,
	}); err != nil {
		t.Fatalf("SaveCloudBackupConfig: %v", err)
	}
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "conn-local", Name: "Local Conn",
		Config: connection.ConnectionConfig{ID: "conn-local", Type: "mysql", Host: "local.example.test", Port: 3306, Password: "local-secret-keep"},
	}); err != nil {
		t.Fatalf("SaveConnection: %v", err)
	}
	// Make saved_queries.json a directory so ImportMissing fails after connections, daily_secrets & global_proxy.json were written.
	if err := os.Mkdir(filepath.Join(application.configDir, savedQueriesFileName), 0o755); err != nil {
		t.Fatalf("create saved_queries failure fixture: %v", err)
	}

	if _, err := application.CloudBackupSyncNow(); err == nil {
		t.Fatal("expected CloudBackupSyncNow to fail when saved query merge fails")
	}
	if remoteSrv.putCount.Load() != 0 {
		t.Fatalf("remote should not be overwritten on merge failure: puts=%d", remoteSrv.putCount.Load())
	}
	conns, err := application.GetSavedConnections()
	if err != nil {
		t.Fatalf("GetSavedConnections after rollback: %v", err)
	}
	if len(conns) != 1 || conns[0].ID != "conn-local" {
		t.Fatalf("connections were not rolled back: %#v", conns)
	}
	if _, err := os.Stat(filepath.Join(application.configDir, "global_proxy.json")); !os.IsNotExist(err) {
		t.Fatalf("global_proxy.json was not removed on rollback: err=%v", err)
	}
	secretsAfter, err := application.savedConnectionRepository().dailySecrets().Load()
	if err != nil {
		t.Fatalf("load daily secrets after rollback: %v", err)
	}
	if _, leaked := secretsAfter.Connections["conn-remote"]; leaked {
		t.Fatalf("daily_secrets.json leaked conn-remote secret after rollback: %#v", secretsAfter.Connections)
	}
	if _, leaked := secretsAfter.AIProviders["ai-remote"]; leaked {
		t.Fatalf("daily_secrets.json leaked ai-remote secret after rollback: %#v", secretsAfter.AIProviders)
	}
	if secretsAfter.Connections["conn-local"].Password != "local-secret-keep" {
		t.Fatalf("local connection secret lost during rollback: %#v", secretsAfter.Connections)
	}
}

func TestCloudBackupSyncNowDoesNotResurrectLocalClearedConnectionOrProfileSecrets(t *testing.T) {
	const encPass = "secret-scope-enc"
	remoteSecrets, err := json.MarshalIndent(dailysecret.File{
		SchemaVersion: 1,
		Connections: map[string]dailysecret.ConnectionBundle{
			"conn-passwordless":                  {Password: "old-remote-pass"},
			"conn-passwordless::profile::old-p1": {Password: "old-profile-pass"},
			"conn-unselected-remote":             {Password: "unselected-conn-pass"},
		},
	}, "", "  ")
	if err != nil {
		t.Fatalf("marshal remote secrets: %v", err)
	}
	remotePayload := cloudBackupPayload{
		Connections: connectionPackagePayload{
			Connections: []connectionPackageItem{
				{
					ID:     "conn-passwordless",
					Name:   "Remote With Old Pass",
					Config: connection.ConnectionConfig{ID: "conn-passwordless", Type: "mysql", Host: "db.example.test", Port: 3306},
				},
				{
					ID:     "conn-unselected-remote",
					Name:   "Remote Only",
					Config: connection.ConnectionConfig{ID: "conn-unselected-remote", Type: "mysql", Host: "other.example.test", Port: 3306},
				},
			},
		},
		Files: []cloudBackupFile{
			{Path: "daily_secrets.json", Data: remoteSecrets},
		},
	}

	t.Run("passwordless local connection keeps empty password and ignores deleted profile secret", func(t *testing.T) {
		remoteSrv := newTestCloudBackupRemoteServer(t, encryptTestCloudBackupPayload(t, remotePayload, encPass), `"etag-sec-1"`)
		application := NewAppWithSecretStore(newFakeAppSecretStore())
		application.configDir = t.TempDir()
		t.Cleanup(application.shutdownCloudBackup)

		if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
			Enabled:            true,
			Provider:           CloudBackupProviderWebDAV,
			WebDAVEndpoint:     remoteSrv.server.URL,
			WebDAVFilePath:     "backup.gonavi",
			Schedule:           CloudBackupScheduleManual,
			BackupCategories:   []string{CloudBackupCategoryConnections, CloudBackupCategoryDailySecrets},
			WebDAVUsername:     "u",
			WebDAVPassword:     "p",
			EncryptionPassword: encPass,
		}); err != nil {
			t.Fatalf("SaveCloudBackupConfig: %v", err)
		}
		if _, err := application.SaveConnection(connection.SavedConnectionInput{
			ID: "conn-passwordless", Name: "Local Passwordless",
			Config: connection.ConnectionConfig{ID: "conn-passwordless", Type: "mysql", Host: "db.example.test", Port: 3306},
		}); err != nil {
			t.Fatalf("SaveConnection: %v", err)
		}

		status, err := application.CloudBackupSyncNow()
		if err != nil {
			t.Fatalf("CloudBackupSyncNow: %v", err)
		}
		if status.PulledConnections != 1 {
			t.Fatalf("expected 1 pulled connection, got %#v", status)
		}
		loaded, err := application.savedConnectionRepository().dailySecrets().Load()
		if err != nil {
			t.Fatalf("load daily secrets: %v", err)
		}
		if _, resurrected := loaded.Connections["conn-passwordless"]; resurrected {
			t.Fatalf("passwordless local connection received stale remote password: %#v", loaded.Connections)
		}
		if _, resurrected := loaded.Connections["conn-passwordless::profile::old-p1"]; resurrected {
			t.Fatalf("deleted local profile secret was resurrected: %#v", loaded.Connections)
		}
		if loaded.Connections["conn-unselected-remote"].Password != "unselected-conn-pass" {
			t.Fatalf("pulled connection fallback secret from daily_secrets missing: %#v", loaded.Connections)
		}
	})

	t.Run("daily_secrets without connections category does not import orphan connection secrets", func(t *testing.T) {
		remoteSrv := newTestCloudBackupRemoteServer(t, encryptTestCloudBackupPayload(t, remotePayload, encPass), `"etag-sec-2"`)
		application := NewAppWithSecretStore(newFakeAppSecretStore())
		application.configDir = t.TempDir()
		t.Cleanup(application.shutdownCloudBackup)

		if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
			Enabled:            true,
			Provider:           CloudBackupProviderWebDAV,
			WebDAVEndpoint:     remoteSrv.server.URL,
			WebDAVFilePath:     "backup.gonavi",
			Schedule:           CloudBackupScheduleManual,
			BackupCategories:   []string{CloudBackupCategoryDailySecrets},
			WebDAVUsername:     "u",
			WebDAVPassword:     "p",
			EncryptionPassword: encPass,
		}); err != nil {
			t.Fatalf("SaveCloudBackupConfig: %v", err)
		}

		status, err := application.CloudBackupSyncNow()
		if err != nil {
			t.Fatalf("CloudBackupSyncNow: %v", err)
		}
		if status.PulledConnections != 0 || status.PulledFiles != 0 || status.RestartRequired {
			t.Fatalf("expected zero pulled connection secrets when connections category is unselected, got %#v", status)
		}
		loaded, err := application.savedConnectionRepository().dailySecrets().Load()
		if err != nil {
			t.Fatalf("load daily secrets: %v", err)
		}
		if len(loaded.Connections) != 0 {
			t.Fatalf("expected no orphan connection secrets, got %#v", loaded.Connections)
		}
	})
}

func TestCloudBackupSyncNowPreservesPulledTagMetadataAndClearsCacheOnRemote404(t *testing.T) {
	const encPass = "tag-meta-enc"
	remotePayload := cloudBackupPayload{
		Connections: connectionPackagePayload{
			Connections: []connectionPackageItem{
				cloudBackupLayoutTestConnection("conn-r", "Remote DB", "r.example.test"),
			},
		},
		ConnectionSidebarLayout: &connection.ConnectionSidebarLayout{
			Initialized: true,
			Revision:    2,
			ConnectionTags: []connection.ConnectionTag{
				{
					ID:                 "tag-r",
					Name:               "Remote Group",
					CreatedAt:          1735000000000,
					ConnectionIDs:      []string{"conn-r"},
					ChildOrder:         []string{"connection:conn-r"},
					SortMode:           "manual",
					ConnectionSortMode: "name",
				},
			},
			SidebarRootOrder: []string{"tag:tag-r"},
		},
	}
	remoteSrv := newTestCloudBackupRemoteServer(t, encryptTestCloudBackupPayload(t, remotePayload, encPass), `"etag-meta"`)
	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.shutdownCloudBackup)

	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled:            true,
		Provider:           CloudBackupProviderWebDAV,
		WebDAVEndpoint:     remoteSrv.server.URL,
		WebDAVFilePath:     "backup.gonavi",
		Schedule:           CloudBackupScheduleManual,
		BackupCategories:   []string{CloudBackupCategoryConnections},
		WebDAVUsername:     "u",
		WebDAVPassword:     "p",
		EncryptionPassword: encPass,
	}); err != nil {
		t.Fatalf("SaveCloudBackupConfig: %v", err)
	}
	if _, err := application.SaveConnection(connection.SavedConnectionInput{
		ID: "conn-l", Name: "Local DB",
		Config: connection.ConnectionConfig{ID: "conn-l", Type: "mysql", Host: "l.example.test", Port: 3306},
	}); err != nil {
		t.Fatalf("SaveConnection: %v", err)
	}
	if _, err := application.BootstrapConnectionSidebarLayout(connection.ConnectionSidebarLayoutInput{
		ConnectionTags:   []connection.ConnectionTag{},
		SidebarRootOrder: []string{"connection:conn-l"},
	}); err != nil {
		t.Fatalf("BootstrapConnectionSidebarLayout: %v", err)
	}

	if _, err := application.CloudBackupSyncNow(); err != nil {
		t.Fatalf("first CloudBackupSyncNow: %v", err)
	}
	layout, err := application.LoadConnectionSidebarLayout()
	if err != nil {
		t.Fatalf("LoadConnectionSidebarLayout: %v", err)
	}
	var pulledTag *connection.ConnectionTag
	for i := range layout.ConnectionTags {
		if layout.ConnectionTags[i].ID == "tag-r" {
			pulledTag = &layout.ConnectionTags[i]
			break
		}
	}
	if pulledTag == nil {
		t.Fatalf("expected tag-r in merged layout, got %#v", layout.ConnectionTags)
	}
	if pulledTag.CreatedAt != 1735000000000 || pulledTag.ConnectionSortMode != "name" {
		t.Fatalf("pulled tag metadata lost: got %#v", pulledTag)
	}

	// Simulate remote file deleted externally (404): SyncNow must clear stale cache and re-upload cleanly.
	remoteSrv.mu.Lock()
	remoteSrv.envelope = nil
	remoteSrv.etag = ""
	remoteSrv.mu.Unlock()
	if _, err := application.CloudBackupSyncNow(); err != nil {
		t.Fatalf("SyncNow after remote 404 failed: %v", err)
	}
	if len(remoteSrv.latestEnvelope()) == 0 {
		t.Fatal("expected SyncNow after remote 404 to upload local backup")
	}
}

func TestCloudBackupSyncNowHonorsSelectedCategoriesAndWarmCache304(t *testing.T) {
	const encPass = "scope-cache-enc"
	remotePayload := cloudBackupPayload{
		Connections: connectionPackagePayload{
			Connections: []connectionPackageItem{
				cloudBackupLayoutTestConnection("conn-remote", "Remote Conn", "remote.example.test"),
			},
		},
		Files: []cloudBackupFile{
			{Path: "ai_config.json", Data: []byte(`{"provider":"should-not-be-pulled"}`)},
		},
	}
	remoteSrv := newTestCloudBackupRemoteServer(t, encryptTestCloudBackupPayload(t, remotePayload, encPass), `"etag-scope"`)

	application := NewAppWithSecretStore(newFakeAppSecretStore())
	application.configDir = t.TempDir()
	t.Cleanup(application.shutdownCloudBackup)

	// Only connections selected — ai_settings intentionally excluded.
	if _, err := application.SaveCloudBackupConfig(CloudBackupConfigInput{
		Enabled:            true,
		Provider:           CloudBackupProviderWebDAV,
		WebDAVEndpoint:     remoteSrv.server.URL,
		WebDAVFilePath:     "backup.gonavi",
		Schedule:           CloudBackupScheduleManual,
		BackupCategories:   []string{CloudBackupCategoryConnections},
		WebDAVUsername:     "u",
		WebDAVPassword:     "p",
		EncryptionPassword: encPass,
	}); err != nil {
		t.Fatalf("SaveCloudBackupConfig: %v", err)
	}

	// First preview warms remoteSnapshotCache so SyncNow gets HTTP 304 without a second full download.
	if _, err := application.CloudBackupPreviewRestore(); err != nil {
		t.Fatalf("CloudBackupPreviewRestore: %v", err)
	}
	remoteSrv.get200.Store(0)

	status, err := application.CloudBackupSyncNow()
	if err != nil {
		t.Fatalf("CloudBackupSyncNow: %v", err)
	}
	if remoteSrv.get304.Load() != 1 || remoteSrv.get200.Load() != 0 {
		t.Fatalf("expected SyncNow to reuse warm cache via 304, got 304=%d 200=%d", remoteSrv.get304.Load(), remoteSrv.get200.Load())
	}
	if status.PulledConnections != 1 || status.PulledFiles != 0 {
		t.Fatalf("unexpected pull summary: %#v", status)
	}
	if _, err := os.Stat(filepath.Join(application.configDir, "ai_config.json")); !os.IsNotExist(err) {
		t.Fatalf("unselected ai_config.json was pulled into local config dir: err=%v", err)
	}
}
