package app

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/secretstore"
)

// tableClearReconnectFake 模拟「清空语句执行时报传输层错误」的驱动实例：
// ExecContext 走上下文链路（驱动代理据此可取消在途请求），root Exec 不允许被调用。
type tableClearReconnectFake struct {
	fakeExportQueryDB
	execContextCalls int
	rootExecCalls    int
	failure          error
}

func (f *tableClearReconnectFake) Ping() error { return nil }

func (f *tableClearReconnectFake) Exec(query string) (int64, error) {
	f.rootExecCalls++
	return 0, fmt.Errorf("root Exec must not run for table clear: %s", query)
}

func (f *tableClearReconnectFake) ExecContext(ctx context.Context, query string) (int64, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	f.execContextCalls++
	if f.failure != nil {
		return 0, f.failure
	}
	return 0, nil
}

var _ db.ExecContexter = (*tableClearReconnectFake)(nil)

// 清空/截断执行遇到传输类错误时，缓存连接必须被立即失效，
// 否则后续查询会一直失败在同一条坏连接上，用户只能手动重连。
func TestTableDataClearInvalidatesCachedConnectionOnTransportError(t *testing.T) {
	database := &tableClearReconnectFake{failure: errors.New("driver: bad connection")}
	installHiveTransferClearDatabase(t, database)
	application := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))

	config := connection.ConnectionConfig{Type: "kingbase", Database: "appdb", Host: "127.0.0.1", Port: 54321, User: "test"}
	result := application.runTableDataClear(config, "appdb", []string{"ldf_server.md_parameter"}, tableDataClearModeTruncate)

	if result.Success {
		t.Fatalf("expected clear to fail, got %#v", result)
	}
	if database.execContextCalls != 1 {
		t.Fatalf("expected ExecContext to be used once, got %d", database.execContextCalls)
	}
	if database.rootExecCalls != 0 {
		t.Fatalf("root Exec must not be used for table clear, got %d calls", database.rootExecCalls)
	}
	application.mu.RLock()
	cached := len(application.dbCache)
	application.mu.RUnlock()
	if cached != 0 {
		t.Fatalf("expected cached connection to be invalidated after transport error, %d entries left", cached)
	}
}

// 业务语义错误（如表不存在）不得触发连接失效：重建连接对这类错误没有帮助。
func TestTableDataClearKeepsCachedConnectionOnSemanticError(t *testing.T) {
	database := &tableClearReconnectFake{failure: errors.New(`kb: relation "md_parameter" does not exist`)}
	installHiveTransferClearDatabase(t, database)
	application := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))

	config := connection.ConnectionConfig{Type: "kingbase", Database: "appdb", Host: "127.0.0.1", Port: 54321, User: "test"}
	result := application.runTableDataClear(config, "appdb", []string{"ldf_server.md_parameter"}, tableDataClearModeTruncate)

	if result.Success {
		t.Fatalf("expected clear to fail, got %#v", result)
	}
	application.mu.RLock()
	cached := len(application.dbCache)
	application.mu.RUnlock()
	if cached != 1 {
		t.Fatalf("expected cached connection to survive semantic errors, got %d entries", cached)
	}
}
