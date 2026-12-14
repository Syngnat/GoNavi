package app

import (
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

type starRocksMaterializedViewFakeDB struct {
	fakeObjectMetadataDB
	queryFunc func(sql string) ([]map[string]interface{}, []string, error)
}

func (f *starRocksMaterializedViewFakeDB) Query(query string) ([]map[string]interface{}, []string, error) {
	if f.queryFunc != nil {
		return f.queryFunc(query)
	}
	return nil, nil, nil
}

type fakeObjectMetadataDB struct{}

func (*fakeObjectMetadataDB) Connect(connection.ConnectionConfig) error { return nil }
func (*fakeObjectMetadataDB) Close() error                              { return nil }
func (*fakeObjectMetadataDB) Ping() error                               { return nil }
func (*fakeObjectMetadataDB) Query(string) ([]map[string]interface{}, []string, error) {
	return nil, nil, nil
}
func (*fakeObjectMetadataDB) Exec(string) (int64, error)             { return 0, nil }
func (*fakeObjectMetadataDB) GetDatabases() ([]string, error)        { return []string{"analytics"}, nil }
func (*fakeObjectMetadataDB) GetTables(string) ([]string, error)     { return []string{"orders"}, nil }
func (*fakeObjectMetadataDB) GetCreateStatement(string, string) (string, error) {
	return "", nil
}
func (*fakeObjectMetadataDB) GetColumns(string, string) ([]connection.ColumnDefinition, error) {
	return nil, nil
}
func (*fakeObjectMetadataDB) GetAllColumns(string) ([]connection.ColumnDefinitionWithTable, error) {
	return nil, nil
}
func (*fakeObjectMetadataDB) GetIndexes(string, string) ([]connection.IndexDefinition, error) {
	return nil, nil
}
func (*fakeObjectMetadataDB) GetForeignKeys(string, string) ([]connection.ForeignKeyDefinition, error) {
	return nil, nil
}
func (*fakeObjectMetadataDB) GetTriggers(string, string) ([]connection.TriggerDefinition, error) {
	return nil, nil
}

var _ db.Database = (*starRocksMaterializedViewFakeDB)(nil)

func TestBuildMaterializedViewMetadataQueriesStarRocksPrefersInformationSchemaMaterializedViews(t *testing.T) {
	specs := buildMaterializedViewMetadataQueries("starrocks", "analytics")
	if len(specs) == 0 {
		t.Fatal("expected StarRocks materialized view metadata queries")
	}
	firstSQL := strings.ToLower(specs[0].sql)
	if !strings.Contains(firstSQL, "information_schema.materialized_views") {
		t.Fatalf("expected information_schema.materialized_views to be queried first for StarRocks, got %q", specs[0].sql)
	}
	if !strings.Contains(specs[0].sql, "TABLE_SCHEMA = 'analytics'") {
		t.Fatalf("expected database filter in primary query, got %q", specs[0].sql)
	}
}

func TestListStarRocksMaterializedViewObjectsReadsInformationSchemaAndShowFallback(t *testing.T) {
	config := connection.ConnectionConfig{Type: "starrocks", Database: "analytics"}

	t.Run("StarRocks 3.5 information_schema.materialized_views returns MVs even when information_schema.tables uses VIEW", func(t *testing.T) {
		fake := &starRocksMaterializedViewFakeDB{
			queryFunc: func(sql string) ([]map[string]interface{}, []string, error) {
				lower := strings.ToLower(sql)
				if strings.Contains(lower, "information_schema.materialized_views") {
					return []map[string]interface{}{
						{"schema_name": "analytics", "object_name": "mv_daily_orders"},
					}, []string{"schema_name", "object_name"}, nil
				}
				// StarRocks 3.5 reports TABLE_TYPE='VIEW' for MVs in information_schema.tables,
				// so LIKE '%MATERIALIZED%' returns 0 rows.
				return []map[string]interface{}{}, nil, nil
			},
		}

		objects, err := listObjectsByQueries(fake, config, "analytics", "materialized_view", buildMaterializedViewMetadataQueries("starrocks", "analytics"))
		if err != nil {
			t.Fatalf("listObjectsByQueries failed: %v", err)
		}
		if len(objects) != 1 || objects[0].Schema != "analytics" || objects[0].Name != "mv_daily_orders" {
			t.Fatalf("unexpected materialized view objects: %#v", objects)
		}
	})

	t.Run("SHOW MATERIALIZED VIEWS fallback preserves database_name as schema", func(t *testing.T) {
		row := map[string]interface{}{
			"id":            "10042",
			"database_name": "analytics",
			"name":          "mv_hourly_revenue",
			"refresh_type":  "ASYNC",
		}
		object := databaseObjectFromRow("analytics", "materialized_view", "MATERIALIZED VIEW", row)
		if object.Schema != "analytics" || object.Name != "mv_hourly_revenue" {
			t.Fatalf("expected schema=analytics name=mv_hourly_revenue from SHOW MATERIALIZED VIEWS row, got %#v", object)
		}
	})
}
