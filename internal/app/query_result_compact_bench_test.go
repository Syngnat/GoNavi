package app

import (
	"fmt"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/secretstore"
)

// BenchmarkCompactQueryResponse 覆盖绑定返回前的计时、请求诊断和压缩，排除数据库 I/O。
func BenchmarkCompactQueryResponse(b *testing.B) {
	for _, count := range []int{100, 1000, 5000} {
		b.Run(fmt.Sprintf("%d_rows", count), func(b *testing.B) {
			rows := make([]map[string]interface{}, count)
			for i := range rows {
				rows[i] = map[string]interface{}{
					"id": i, "group_id": i % 16, "code": "sample-code", "name": "item",
					"note": "测试备注", "amount": 199.95, "active": true, "deleted_at": nil,
					"created_at": "2026-12-14T10:00:00Z", "ship_date": "2026-12-14",
				}
			}
			database := &sqlAuditTestDatabase{
				rows:    rows,
				columns: []string{"id", "group_id", "code", "name", "note", "amount", "active", "deleted_at", "created_at", "ship_date"},
			}
			original := newDatabaseFunc
			b.Cleanup(func() { newDatabaseFunc = original })
			newDatabaseFunc = func(string) (db.Database, error) { return database, nil }
			application := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
			application.configDir = b.TempDir()
			b.Cleanup(application.closeCachedDatabasesForShutdown)
			config := connection.ConnectionConfig{Type: "postgres", Database: "app"}
			options := QueryResultBudgetOptions{
				MaxRowsPerResult: -1, MaxTotalRows: -1, MaxTotalBytes: -1, MaxFieldBytes: queryEditorSafeMaxFieldBytes,
			}
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				result := application.DBQueryMultiWithOptionsCompact(config, "app", "SELECT * FROM items", "", options)
				if !result.Success || (result.Data == nil && len(result.EncodedData) == 0) {
					b.Fatalf("compact query failed: %s", result.Message)
				}
			}
		})
	}
}
