//go:build gonavi_full_drivers || gonavi_kingbase_driver

package db

import (
	"context"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

const kingbaseSearchPathPoolExpected = `"Tenant.Schema", "tenant_b", "public", "sys_catalog"`

func TestKingbaseConnectInitializesSearchPathForEveryPhysicalConnection(t *testing.T) {
	state := newSearchPathPoolState(false)
	state.expectedSearchPath = kingbaseSearchPathPoolExpected
	previousOpen := openKingbaseDB
	openKingbaseDB = state.open
	t.Cleanup(func() {
		openKingbaseDB = previousOpen
	})

	db := &KingbaseDB{}
	if err := db.Connect(connection.ConnectionConfig{
		Type:     "kingbase",
		Host:     "127.0.0.1",
		Port:     54321,
		User:     "gonavi",
		Password: "test",
		Database: "app",
		SSLMode:  "disable",
	}); err != nil {
		t.Fatalf("Connect returned error: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	first, err := db.conn.Conn(context.Background())
	if err != nil {
		t.Fatalf("获取第一个物理连接失败: %v", err)
	}
	t.Cleanup(func() { _ = first.Close() })
	second, err := db.conn.Conn(context.Background())
	if err != nil {
		t.Fatalf("获取第二个物理连接失败: %v", err)
	}
	t.Cleanup(func() { _ = second.Close() })

	assertUnqualifiedDuplicateObjectUsesTargetSchema(t, first)
	assertUnqualifiedDuplicateObjectUsesTargetSchema(t, second)
	state.assertAllPathConnectionsInitialized(t, 2)
	state.assertNoSessionSearchPath(t)
}

func TestKingbaseDSNAppendsSysCatalogFallbackToExplicitSearchPath(t *testing.T) {
	dsn := (&KingbaseDB{}).getDSN(connection.ConnectionConfig{
		Type:             "kingbase",
		Host:             "127.0.0.1",
		Port:             54321,
		User:             "gonavi",
		Password:         "test",
		Database:         "ldf_server_dbs",
		SSLMode:          "disable",
		ConnectionParams: "search_path=%22ldf_server%22%2C%22public%22",
	})
	want := `search_path="ldf_server","public","sys_catalog"`
	if !strings.Contains(dsn, want) {
		t.Fatalf("getDSN() = %q, want substring %q so sys_catalog does not shadow user sys_user", dsn, want)
	}
}

func TestKingbaseConnectFailsWhenDSNSearchPathCannotInitialize(t *testing.T) {
	state := newSearchPathPoolState(true)
	state.expectedSearchPath = kingbaseSearchPathPoolExpected
	previousOpen := openKingbaseDB
	openKingbaseDB = state.open
	t.Cleanup(func() {
		openKingbaseDB = previousOpen
	})

	db := &KingbaseDB{}
	err := db.Connect(connection.ConnectionConfig{
		Type:     "kingbase",
		Host:     "127.0.0.1",
		Port:     54321,
		User:     "gonavi",
		Password: "test",
		Database: "app",
		SSLMode:  "disable",
	})
	if err == nil {
		t.Fatal("DSN search_path 初始化失败时 Connect 应返回错误")
	}
	state.assertPoolUsedTwoPhysicalConnections(t)
	state.assertNoSessionSearchPath(t)
}
