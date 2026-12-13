package app

import (
	"strings"
	"testing"

	"GoNavi-Wails/shared/i18n"
)

func TestParseJDBCURL(t *testing.T) {
	tests := []struct {
		name      string
		url       string
		wantType  string
		wantHost  string
		wantPort  int
		wantDB    string
		wantParam string
		wantSSL   bool
	}{
		{
			name:     "mysql standard",
			url:      "jdbc:mysql://10.0.0.10:3307/shop?useSSL=true&serverTimezone=UTC",
			wantType: "mysql",
			wantHost: "10.0.0.10",
			wantPort: 3307,
			wantDB:   "shop",
			wantSSL:  true,
		},
		{
			name:     "postgresql sslmode require",
			url:      "jdbc:postgresql://pg.internal:5432/analytics?sslmode=require",
			wantType: "postgres",
			wantHost: "pg.internal",
			wantPort: 5432,
			wantDB:   "analytics",
			wantSSL:  true,
		},
		{
			name:     "sqlserver databaseName and encrypt",
			url:      "jdbc:sqlserver://mssql.local:1433;databaseName=ERP;encrypt=true;trustServerCertificate=true",
			wantType: "sqlserver",
			wantHost: "mssql.local",
			wantPort: 1433,
			wantDB:   "ERP",
			wantSSL:  true,
		},
		{
			name:     "oracle thin service",
			url:      "jdbc:oracle:thin:@//ora.local:1521/ORCLPDB1",
			wantType: "oracle",
			wantHost: "ora.local",
			wantPort: 1521,
			wantDB:   "ORCLPDB1",
		},
		{
			name:      "oracle thin sid",
			url:       "jdbc:oracle:thin:@ora.local:1521:XE",
			wantType:  "oracle",
			wantHost:  "ora.local",
			wantPort:  1521,
			wantParam: "SID=XE",
		},
		{
			name:     "sqlite file path",
			url:      "jdbc:sqlite:/var/data/app.db",
			wantType: "sqlite",
			wantHost: "/var/data/app.db",
			wantPort: 0,
			wantDB:   "/var/data/app.db",
		},
		{
			name:     "sqlite windows drive path",
			url:      "jdbc:sqlite:/C:/data/app.db",
			wantType: "sqlite",
			wantHost: "C:/data/app.db",
			wantPort: 0,
			wantDB:   "C:/data/app.db",
		},
		{
			name:     "clickhouse http subprotocol",
			url:      "jdbc:clickhouse:http://ch.local:8123/default",
			wantType: "clickhouse",
			wantHost: "ch.local",
			wantPort: 8123,
			wantDB:   "default",
		},
		{
			name:     "dameng",
			url:      "jdbc:dm://dm.local:5236/SYSDBA",
			wantType: "dameng",
			wantHost: "dm.local",
			wantPort: 5236,
			wantDB:   "SYSDBA",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := parseJDBCURL(tc.url)
			if !ok {
				t.Fatalf("expected parseJDBCURL(%q) to succeed", tc.url)
			}
			if got.Type != tc.wantType || got.Host != tc.wantHost || got.Port != tc.wantPort || got.Database != tc.wantDB || got.ConnectionParams != tc.wantParam || got.UseSSL != tc.wantSSL {
				t.Fatalf("parseJDBCURL(%q) = %+v, want type=%s host=%s port=%d db=%s params=%s ssl=%v",
					tc.url, got, tc.wantType, tc.wantHost, tc.wantPort, tc.wantDB, tc.wantParam, tc.wantSSL)
			}
		})
	}
}

func TestImportConnectionsPayloadDBeaverJSON(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()

	raw := `{
  "folders": {
    "Prod": {},
    "Prod/Core": {}
  },
  "connections": {
    "mysql8-1": {
      "provider": "mysql",
      "driver": "mysql8",
      "name": "Prod MySQL",
      "folder": "Prod/Core",
      "configuration": {
        "host": "10.1.0.2",
        "port": "3306",
        "database": "orders",
        "url": "jdbc:mysql://10.1.0.2:3306/orders",
        "user": "app_user",
        "properties": {
          "useSSL": "true"
        },
        "handlers": {
          "ssh_tunnel": {
            "enabled": true,
            "properties": {
              "host": "bastion.corp",
              "port": 2222,
              "user": "ops",
              "keyPath": "/home/ops/.ssh/id_ed25519"
            }
          }
        }
      }
    },
    "pg-2": {
      "provider": "postgresql",
      "driver": "postgres-jdbc",
      "name": "Analytics PG",
      "configuration": {
        "url": "jdbc:postgresql://pg.corp:5432/bi?sslmode=require",
        "user": "bi_reader"
      }
    },
    "unsupported-3": {
      "provider": "custom_unknown",
      "driver": "unknown_driver",
      "name": "Unsupported",
      "configuration": {
        "host": "127.0.0.1"
      }
    }
  }
}`

	res, err := app.ImportConnectionsPayload(raw, "")
	if err != nil {
		t.Fatalf("ImportConnectionsPayload DBeaver returned error: %v", err)
	}
	if len(res.Connections) != 2 {
		t.Fatalf("expected 2 imported connections, got %d", len(res.Connections))
	}
	if len(res.ExcelGroups) != 1 || res.ExcelGroups[0].ConnectionName != "Prod MySQL" || res.ExcelGroups[0].GroupPath != "Prod/Core" {
		t.Fatalf("expected folder group assignment Prod/Core for Prod MySQL, got %+v", res.ExcelGroups)
	}

	byName := make(map[string]int, len(res.Connections))
	for i, c := range res.Connections {
		byName[c.Name] = i
	}
	mysqlConn := res.Connections[byName["Prod MySQL"]]
	if mysqlConn.Config.Type != "mysql" || mysqlConn.Config.Host != "10.1.0.2" || mysqlConn.Config.Port != 3306 || mysqlConn.Config.Database != "orders" {
		t.Fatalf("unexpected mysql config: %+v", mysqlConn.Config)
	}
	if !mysqlConn.Config.UseSSL || !mysqlConn.Config.UseSSH || mysqlConn.Config.SSH.Host != "bastion.corp" || mysqlConn.Config.SSH.Port != 2222 || mysqlConn.Config.SSH.KeyPath != "/home/ops/.ssh/id_ed25519" {
		t.Fatalf("unexpected mysql ssl/ssh config: %+v", mysqlConn.Config)
	}

	pgConn := res.Connections[byName["Analytics PG"]]
	if pgConn.Config.Type != "postgres" || pgConn.Config.Host != "pg.corp" || pgConn.Config.Port != 5432 || pgConn.Config.Database != "bi" || !pgConn.Config.UseSSL {
		t.Fatalf("unexpected postgres config: %+v", pgConn.Config)
	}

	// Re-importing the exact same file skips duplicates rather than duplicating entries.
	second, err := app.ImportConnectionsPayload(raw, "")
	if err != nil {
		t.Fatalf("second ImportConnectionsPayload returned error: %v", err)
	}
	if len(second.Connections) != 0 || second.SkippedCount != 2 {
		t.Fatalf("expected 0 new and 2 skipped on re-import, got %d new / %d skipped", len(second.Connections), second.SkippedCount)
	}
}

func TestImportConnectionsPayloadDataGripXML(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()

	raw := `<?xml version="1.0" encoding="UTF-8"?>
<project version="4">
  <component name="DataSourceManagerImpl" format="xml" multifile-model="true">
    <data-source source="LOCAL" name="DataGrip PG" group="Backend/Primary" uuid="u-1">
      <driver-ref>postgresql</driver-ref>
      <jdbc-driver>org.postgresql.Driver</jdbc-driver>
      <jdbc-url>jdbc:postgresql://db.internal:5433/core_db?sslmode=require</jdbc-url>
      <user-name>pgadmin</user-name>
      <ssh-properties>
        <enabled>true</enabled>
        <host>jump.internal</host>
        <port>22</port>
        <username>deploy</username>
        <key-file>/Users/dev/.ssh/id_rsa</key-file>
      </ssh-properties>
    </data-source>
    <data-source source="LOCAL" name="Local SQLite" uuid="u-2">
      <driver-ref>sqlite.xerial</driver-ref>
      <jdbc-url>jdbc:sqlite:/tmp/demo.sqlite</jdbc-url>
    </data-source>
  </component>
</project>`

	res, err := app.ImportConnectionsPayload(raw, "")
	if err != nil {
		t.Fatalf("ImportConnectionsPayload DataGrip returned error: %v", err)
	}
	if len(res.Connections) != 2 {
		t.Fatalf("expected 2 imported connections, got %d", len(res.Connections))
	}
	if len(res.ExcelGroups) != 1 || res.ExcelGroups[0].ConnectionName != "DataGrip PG" || res.ExcelGroups[0].GroupPath != "Backend/Primary" {
		t.Fatalf("expected group Backend/Primary for DataGrip PG, got %+v", res.ExcelGroups)
	}

	pg := res.Connections[0]
	if pg.Config.Type != "postgres" || pg.Config.Host != "db.internal" || pg.Config.Port != 5433 || pg.Config.Database != "core_db" || pg.Config.User != "pgadmin" {
		t.Fatalf("unexpected DataGrip PG config: %+v", pg.Config)
	}
	if !pg.Config.UseSSH || pg.Config.SSH.Host != "jump.internal" || pg.Config.SSH.User != "deploy" {
		t.Fatalf("unexpected DataGrip SSH config: %+v", pg.Config.SSH)
	}

	sqliteConn := res.Connections[1]
	if sqliteConn.Config.Type != "sqlite" || sqliteConn.Config.Database != "/tmp/demo.sqlite" {
		t.Fatalf("unexpected DataGrip SQLite config: %+v", sqliteConn.Config)
	}
}

func TestBuildImportConfigDialogOptionsFiltersAndLocalization(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.SetLanguage(string(i18n.LanguageZhCN))

	allOpts := buildImportConfigDialogOptions("all", app.appText)
	if allOpts.Title != app.appText("file.backend.dialog.select_config_file", nil) {
		t.Fatalf("unexpected default title: %q", allOpts.Title)
	}
	if len(allOpts.Filters) < 7 {
		t.Fatalf("expected at least 7 filters for all mode, got %d", len(allOpts.Filters))
	}
	if allOpts.Filters[0].Pattern != allSupportedConnectionImportPattern {
		t.Fatalf("expected first filter to show all supported formats, got %q", allOpts.Filters[0].Pattern)
	}
	if strings.Contains(allOpts.Filters[0].DisplayName, "GoNavi Connection Package") {
		t.Fatalf("expected localized zh-CN filter display name, got %q", allOpts.Filters[0].DisplayName)
	}

	cases := []struct {
		source      string
		wantPattern string
	}{
		{source: "gonavi", wantPattern: "*.gonavi-conn;*.json"},
		{source: "navicat", wantPattern: "*.ncx"},
		{source: "dbeaver", wantPattern: "*.json"},
		{source: "datagrip", wantPattern: "*.xml"},
		{source: "workbench", wantPattern: "*.xml"},
		{source: "excel", wantPattern: "*.xlsx"},
	}

	for _, tc := range cases {
		t.Run(tc.source, func(t *testing.T) {
			opts := buildImportConfigDialogOptions(tc.source, app.appText)
			if len(opts.Filters) != 3 {
				t.Fatalf("expected 3 filters for source %q, got %d", tc.source, len(opts.Filters))
			}
			if opts.Filters[0].Pattern != tc.wantPattern {
				t.Fatalf("source %q first filter pattern = %q, want %q", tc.source, opts.Filters[0].Pattern, tc.wantPattern)
			}
			if opts.Filters[1].Pattern != allSupportedConnectionImportPattern {
				t.Fatalf("source %q second filter should be all supported formats, got %q", tc.source, opts.Filters[1].Pattern)
			}
			if opts.Filters[2].Pattern != "*.*" {
				t.Fatalf("source %q third filter should be all files, got %q", tc.source, opts.Filters[2].Pattern)
			}
		})
	}
}
