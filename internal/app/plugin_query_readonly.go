package app

import (
	"context"

	"GoNavi-Wails/internal/db"
)

func pluginQueryRequiresReadOnlyTransaction(source string) bool {
	return source == pluginPageQueryAuditSource
}

func executePluginReadOnlyQuery(ctx context.Context, database db.Database, query string) ([]map[string]interface{}, []string, error) {
	return executeEnforcedReadOnlyQuery(ctx, "", database, query)
}
