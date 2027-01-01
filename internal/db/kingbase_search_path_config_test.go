package db

import (
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestKingbaseConfiguredSearchPath(t *testing.T) {
	tests := []struct {
		name string
		in   connection.ConnectionConfig
		want string
	}{
		{
			name: "connection params appends sys_catalog fallback",
			in: connection.ConnectionConfig{
				Type:             "kingbase",
				ConnectionParams: "search_path=%22ldf_server%22%2C%22public%22",
			},
			want: `"ldf_server","public","sys_catalog"`,
		},
		{
			name: "uri appends sys_catalog fallback",
			in: connection.ConnectionConfig{
				Type: "kingbase",
				URI:  "postgres://user@localhost/lab?search_path=archive",
			},
			want: `archive,"sys_catalog"`,
		},
		{
			name: "connection params override uri and append sys_catalog fallback",
			in: connection.ConnectionConfig{
				Type:             "kingbase",
				URI:              "postgres://user@localhost/lab?search_path=archive",
				ConnectionParams: "search_path=public",
			},
			want: `public,"sys_catalog"`,
		},
		{
			name: "preserves explicit sys_catalog placement",
			in: connection.ConnectionConfig{
				Type:             "kingbase",
				ConnectionParams: "search_path=%22sys_catalog%22%2C%22ldf_server%22",
			},
			want: `"sys_catalog","ldf_server"`,
		},
		{
			name: "does not duplicate unquoted sys_catalog",
			in: connection.ConnectionConfig{
				Type:             "kingbase",
				ConnectionParams: "search_path=%22ldf_server%22%2C%22public%22%2Csys_catalog",
			},
			want: `"ldf_server","public",sys_catalog`,
		},
		{
			name: "ignores comma inside quoted schema name when checking sys_catalog",
			in: connection.ConnectionConfig{
				Type:             "kingbase",
				ConnectionParams: "search_path=%22team%2Csys_catalog%22%2C%22public%22",
			},
			want: `"team,sys_catalog","public","sys_catalog"`,
		},
		{
			name: "missing",
			in:   connection.ConnectionConfig{Type: "kingbase"},
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := kingbaseConfiguredSearchPath(tt.in); got != tt.want {
				t.Fatalf("kingbaseConfiguredSearchPath() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestWithNormalizedKingbaseSearchPathConfig(t *testing.T) {
	tests := []struct {
		name           string
		in             connection.ConnectionConfig
		wantSearchPath string
		wantAppName    string
		wantUnchanged  bool
	}{
		{
			name: "appends sys_catalog and preserves sibling params",
			in: connection.ConnectionConfig{
				Type:             "kingbase",
				ConnectionParams: "application_name=gonavi&search_path=%22ldf_server%22%2C%22public%22",
			},
			wantSearchPath: `"ldf_server","public","sys_catalog"`,
			wantAppName:    "gonavi",
		},
		{
			name: "normalizes URI search_path into connection params",
			in: connection.ConnectionConfig{
				Type: "kingbase",
				URI:  "kingbase://user@localhost:54321/ldf_server_dbs?search_path=ldf_server",
			},
			wantSearchPath: `ldf_server,"sys_catalog"`,
		},
		{
			name: "leaves config untouched when sys_catalog already present",
			in: connection.ConnectionConfig{
				Type:             "kingbase",
				ConnectionParams: "search_path=%22ldf_server%22%2C%22public%22%2C%22sys_catalog%22",
			},
			wantUnchanged: true,
		},
		{
			name: "leaves config untouched when no explicit search_path",
			in: connection.ConnectionConfig{
				Type:             "kingbase",
				ConnectionParams: "application_name=gonavi",
			},
			wantUnchanged: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := withNormalizedKingbaseSearchPathConfig(tt.in)
			if tt.wantUnchanged {
				if got.ConnectionParams != tt.in.ConnectionParams {
					t.Fatalf("ConnectionParams changed from %q to %q", tt.in.ConnectionParams, got.ConnectionParams)
				}
				return
			}
			params := connectionParamsFromText(got.ConnectionParams)
			if actual := params.Get("search_path"); actual != tt.wantSearchPath {
				t.Fatalf("search_path = %q, want %q (params=%q)", actual, tt.wantSearchPath, got.ConnectionParams)
			}
			if tt.wantAppName != "" && params.Get("application_name") != tt.wantAppName {
				t.Fatalf("application_name = %q, want %q", params.Get("application_name"), tt.wantAppName)
			}
		})
	}
}

func TestBuildKingbaseAutoSearchPath(t *testing.T) {
	tests := []struct {
		name      string
		in        []string
		wantSQL   string
		wantParts int
	}{
		{
			name:      "moves sys_catalog behind user schemas and drops toast/temp schemas",
			in:        []string{"ldf_server", "public", "sys_catalog", "sys_toast", "sys_temp_1", "sys_toast_temp_1", "user_app"},
			wantSQL:   `"ldf_server", "public", "user_app", "sys_catalog"`,
			wantParts: 4,
		},
		{
			name:      "keeps custom business schemas starting with sys_",
			in:        []string{"sys_admin", "sys_biz", "sys_catalog"},
			wantSQL:   `"sys_admin", "sys_biz", "public", "sys_catalog"`,
			wantParts: 4,
		},
		{
			name:      "falls back to public then sys_catalog when only system schemas returned",
			in:        []string{"sys_catalog", "pg_catalog"},
			wantSQL:   `"public", "sys_catalog"`,
			wantParts: 2,
		},
		{
			name:      "empty input stays empty",
			in:        nil,
			wantSQL:   "",
			wantParts: 0,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotSQL, parts := buildKingbaseAutoSearchPath(tt.in)
			if gotSQL != tt.wantSQL || len(parts) != tt.wantParts {
				t.Fatalf("buildKingbaseAutoSearchPath(%v) = (%q, %v), want (%q, len=%d)", tt.in, gotSQL, parts, tt.wantSQL, tt.wantParts)
			}
		})
	}
}
