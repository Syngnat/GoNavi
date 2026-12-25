package app

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"testing"

	"golang.org/x/crypto/pbkdf2"
)

func encryptGenericJSONEnvelopeForTest(t *testing.T, format string, plaintext string, passphrase string) string {
	t.Helper()
	salt := []byte{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15}
	iv := []byte{16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27}
	key := pbkdf2.Key([]byte(passphrase), salt, genericEncryptedJSONPBKDF2Iterations, genericEncryptedJSONKeyLength, sha256.New)
	block, err := aes.NewCipher(key)
	if err != nil {
		t.Fatalf("aes.NewCipher failed: %v", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatalf("cipher.NewGCM failed: %v", err)
	}
	sealed := gcm.Seal(nil, iv, []byte(plaintext), nil)
	raw, err := json.Marshal(genericEncryptedJSONEnvelope{
		Format:  format,
		Version: 1,
		Salt:    base64.StdEncoding.EncodeToString(salt),
		IV:      base64.StdEncoding.EncodeToString(iv),
		Data:    base64.StdEncoding.EncodeToString(sealed),
	})
	if err != nil {
		t.Fatalf("json.Marshal envelope failed: %v", err)
	}
	return string(raw)
}

func TestImportConnectionsPayloadGenericJSONBundleWithLayoutAndTunnels(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()

	raw := `{
  "connections": [
    {
      "id": "src-mysql",
      "name": "Prod Orders MySQL",
      "db_type": "mysql",
      "host": "10.0.1.10",
      "port": 3307,
      "username": "app_ro",
      "password": "mysql-secret",
      "database": "orders",
      "url_params": "charset=utf8mb4",
      "ssl": true,
      "ca_cert_path": "/certs/ca.pem",
      "connect_timeout_secs": 15,
      "query_timeout_secs": 45,
      "keepalive_interval_secs": 180,
      "read_only": true,
      "is_production": true,
      "color": "#e74c3c",
      "visible_databases": ["orders", "billing"],
      "transport_layers": [
        { "type": "ssh", "id": "layer-1", "enabled": true, "profile_id": "tp-bastion" },
        { "type": "proxy", "id": "layer-2", "enabled": true, "proxy_type": "socks5", "host": "127.0.0.1", "port": 1080 }
      ]
    },
    {
      "id": "src-ob-ora",
      "name": "OB Oracle Tenant",
      "db_type": "oceanbase-oracle",
      "host": "10.0.2.20",
      "port": 2883,
      "username": "sys@ora_tenant",
      "database": "APP"
    },
    {
      "id": "src-redis",
      "name": "Session Cache",
      "db_type": "redis",
      "host": "10.0.3.30",
      "port": 6379,
      "password": "redis-secret",
      "redis_connection_mode": "sentinel",
      "redis_sentinel_master": "mymaster",
      "redis_sentinel_nodes": "10.0.3.31:26379,10.0.3.32:26379",
      "redis_database_aliases": { "0": "sessions", "2": "rate-limit" }
    },
    {
      "id": "src-sqlite",
      "name": "Local Archive",
      "db_type": "sqlite",
      "database": "/var/data/archive.db"
    },
    {
      "id": "src-unsupported",
      "name": "Unsupported Source",
      "db_type": "unknown_cloud_engine",
      "host": "example.invalid",
      "port": 443
    }
  ],
  "layout": {
    "groups": [
      { "id": "g-prod", "name": "Production", "collapsed": false },
      { "id": "g-core", "name": "Core", "collapsed": false }
    ],
    "order": [
      {
        "type": "group",
        "id": "g-prod",
        "children": [
          {
            "type": "group",
            "id": "g-core",
            "children": [
              { "type": "connection", "id": "src-mysql" }
            ]
          },
          { "type": "connection", "id": "src-ob-ora" }
        ]
      },
      { "type": "connection", "id": "src-redis" }
    ]
  },
  "tunnelProfiles": [
    {
      "type": "ssh",
      "id": "tp-bastion",
      "host": "bastion.internal",
      "port": 2222,
      "user": "ops",
      "key_path": "/home/ops/.ssh/id_ed25519"
    }
  ]
}`

	res, err := app.ImportConnectionsPayload(raw, "")
	if err != nil {
		t.Fatalf("ImportConnectionsPayload generic JSON bundle failed: %v", err)
	}
	if len(res.Connections) != 4 {
		t.Fatalf("expected 4 imported connections (skipping unsupported), got %d", len(res.Connections))
	}

	byName := make(map[string]int, len(res.Connections))
	for i, c := range res.Connections {
		byName[c.Name] = i
	}

	mysqlConn := res.Connections[byName["Prod Orders MySQL"]]
	if mysqlConn.Config.Type != "mysql" || mysqlConn.Config.Host != "10.0.1.10" || mysqlConn.Config.Port != 3307 || mysqlConn.Config.User != "app_ro" || mysqlConn.Config.Database != "orders" {
		t.Fatalf("unexpected mysql connection config: %+v", mysqlConn.Config)
	}
	if !mysqlConn.HasPrimaryPassword {
		t.Fatalf("expected mysql connection to store primary password")
	}
	if mysqlConn.EnvironmentType != "production" || !mysqlConn.Config.ReadOnly || mysqlConn.IconColor != "#e74c3c" {
		t.Fatalf("unexpected mysql metadata: env=%q readOnly=%v color=%q", mysqlConn.EnvironmentType, mysqlConn.Config.ReadOnly, mysqlConn.IconColor)
	}
	if !mysqlConn.Config.UseSSL || mysqlConn.Config.SSLCAPath != "/certs/ca.pem" {
		t.Fatalf("unexpected mysql ssl config: %+v", mysqlConn.Config)
	}
	if !mysqlConn.Config.UseSSH || mysqlConn.Config.SSH.Host != "bastion.internal" || mysqlConn.Config.SSH.Port != 2222 || mysqlConn.Config.SSH.User != "ops" || mysqlConn.Config.SSH.KeyPath != "/home/ops/.ssh/id_ed25519" {
		t.Fatalf("unexpected mysql ssh tunnel profile resolution: %+v", mysqlConn.Config.SSH)
	}
	if !mysqlConn.Config.UseProxy || mysqlConn.Config.Proxy.Type != "socks5" || mysqlConn.Config.Proxy.Host != "127.0.0.1" || mysqlConn.Config.Proxy.Port != 1080 {
		t.Fatalf("unexpected mysql proxy config: %+v", mysqlConn.Config.Proxy)
	}
	if mysqlConn.Config.Timeout != 15 || mysqlConn.Config.QueryTimeout != 45 || !mysqlConn.Config.KeepAliveEnabled || mysqlConn.Config.KeepAliveIntervalMinutes != 3 {
		t.Fatalf("unexpected timeout/keepalive config: %+v", mysqlConn.Config)
	}

	obConn := res.Connections[byName["OB Oracle Tenant"]]
	if obConn.Config.Type != "oceanbase" || obConn.Config.OceanBaseProtocol != "oracle" || obConn.Config.Port != 2883 {
		t.Fatalf("unexpected oceanbase oracle config: %+v", obConn.Config)
	}

	redisConn := res.Connections[byName["Session Cache"]]
	if redisConn.Config.Type != "redis" || redisConn.Config.Topology != "sentinel" || redisConn.Config.RedisSentinelMaster != "mymaster" || len(redisConn.Config.Hosts) != 2 {
		t.Fatalf("unexpected redis config: %+v", redisConn.Config)
	}
	if aliases := res.RedisDbAliases[redisConn.ID]; aliases["0"] != "sessions" || aliases["2"] != "rate-limit" {
		t.Fatalf("expected redis db aliases keyed by imported id %q, got %+v", redisConn.ID, res.RedisDbAliases)
	}

	sqliteConn := res.Connections[byName["Local Archive"]]
	if sqliteConn.Config.Type != "sqlite" || sqliteConn.Config.Database != "/var/data/archive.db" || sqliteConn.Config.Port != 0 {
		t.Fatalf("unexpected sqlite config: %+v", sqliteConn.Config)
	}

	groupByConn := make(map[string]string, len(res.ExcelGroups))
	for _, g := range res.ExcelGroups {
		groupByConn[g.ConnectionName] = g.GroupPath
	}
	if groupByConn["Prod Orders MySQL"] != "Production/Core" || groupByConn["OB Oracle Tenant"] != "Production" {
		t.Fatalf("unexpected group assignments: %+v", res.ExcelGroups)
	}

	// Re-importing the exact same bundle skips all duplicates cleanly.
	second, err := app.ImportConnectionsPayload(raw, "")
	if err != nil {
		t.Fatalf("re-import returned error: %v", err)
	}
	if len(second.Connections) != 0 || second.SkippedCount != 4 {
		t.Fatalf("expected 0 new / 4 skipped on re-import, got %d / %d", len(second.Connections), second.SkippedCount)
	}
}

func TestImportConnectionsPayloadEncryptedGenericJSONEnvelope(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()

	plaintext := `{
  "format": "generic-config",
  "version": 1,
  "connections": [
    {
      "id": "pg-1",
      "name": "Encrypted Analytics PG",
      "db_type": "postgres",
      "host": "pg.internal",
      "port": 5432,
      "username": "analyst",
      "password": "top-secret-password",
      "database": "warehouse",
      "group": "Data/BI"
    }
  ]
}`
	envelope := encryptGenericJSONEnvelopeForTest(t, "client-encrypted", plaintext, "bundle-pass-123")

	// Empty password triggers password-required error for inline UI prompt.
	if _, err := app.ImportConnectionsPayload(envelope, ""); !errors.Is(err, errConnectionPackagePasswordRequired) {
		t.Fatalf("expected errConnectionPackagePasswordRequired, got %v", err)
	}

	// Wrong password fails decryption cleanly.
	if _, err := app.ImportConnectionsPayload(envelope, "wrong-pass"); !errors.Is(err, errConnectionPackageDecryptFailed) {
		t.Fatalf("expected errConnectionPackageDecryptFailed, got %v", err)
	}

	// Correct password imports connection, password, and group path.
	res, err := app.ImportConnectionsPayload(envelope, "bundle-pass-123")
	if err != nil {
		t.Fatalf("encrypted generic JSON import failed: %v", err)
	}
	if len(res.Connections) != 1 {
		t.Fatalf("expected 1 imported connection, got %d", len(res.Connections))
	}
	pg := res.Connections[0]
	if pg.Name != "Encrypted Analytics PG" || pg.Config.Type != "postgres" || pg.Config.Host != "pg.internal" || !pg.HasPrimaryPassword {
		t.Fatalf("unexpected imported postgres connection: %+v", pg)
	}
	if len(res.ExcelGroups) != 1 || res.ExcelGroups[0].GroupPath != "Data/BI" {
		t.Fatalf("expected group Data/BI, got %+v", res.ExcelGroups)
	}
}

func TestImportConnectionsPayloadGenericFlatJSONArray(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()

	raw := `[
  {
    "id": "flat-1",
    "name": "Flat Oracle SID",
    "db_type": "oracle",
    "host": "ora.internal",
    "port": 1521,
    "username": "system",
    "database": "ORCL",
    "oracle_connection_type": "sid"
  },
  {
    "name": "Flat Doris",
    "type": "doris",
    "host": "doris.internal",
    "port": "9030",
    "user": "admin",
    "folder": "OLAP"
  }
]`

	res, err := app.ImportConnectionsPayload(raw, "")
	if err != nil {
		t.Fatalf("flat generic JSON array import failed: %v", err)
	}
	if len(res.Connections) != 2 {
		t.Fatalf("expected 2 connections, got %d", len(res.Connections))
	}
	ora := res.Connections[0]
	if ora.Config.Type != "oracle" || ora.Config.ConnectionParams != "SID=ORCL" {
		t.Fatalf("unexpected oracle SID config: %+v", ora.Config)
	}
	doris := res.Connections[1]
	if doris.Config.Type != "diros" || doris.Config.Port != 9030 || doris.Config.User != "admin" {
		t.Fatalf("unexpected doris config: %+v", doris.Config)
	}
	if len(res.ExcelGroups) != 1 || res.ExcelGroups[0].ConnectionName != "Flat Doris" || res.ExcelGroups[0].GroupPath != "OLAP" {
		t.Fatalf("expected OLAP group for Flat Doris, got %+v", res.ExcelGroups)
	}
}
