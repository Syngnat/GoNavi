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
			name: "connection params",
			in: connection.ConnectionConfig{
				Type:             "kingbase",
				ConnectionParams: "search_path=%22ldf_server%22%2C%22public%22",
			},
			want: `"ldf_server","public"`,
		},
		{
			name: "uri",
			in: connection.ConnectionConfig{
				Type: "kingbase",
				URI:  "postgres://user@localhost/lab?search_path=archive",
			},
			want: "archive",
		},
		{
			name: "connection params override uri",
			in: connection.ConnectionConfig{
				Type:             "kingbase",
				URI:              "postgres://user@localhost/lab?search_path=archive",
				ConnectionParams: "search_path=public",
			},
			want: "public",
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
