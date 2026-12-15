package app

import (
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

const dropTablesMultiStatementChunkSize = 50

func supportsMultiTableDropSQL(dbType string) bool {
	switch dbType {
	case "mysql", "mariadb", "oceanbase",
		"postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb",
		"sqlserver":
		return true
	default:
		return false
	}
}

func isDropTableSupportedDBType(dbType string) bool {
	switch dbType {
	case "mysql", "mariadb", "oceanbase", "diros", "starrocks", "sphinx",
		"postgres", "kingbase", "sqlite", "duckdb", "oracle", "dameng",
		"highgo", "vastbase", "opengauss", "gaussdb", "sqlserver",
		"tdengine", "clickhouse", "hive":
		return true
	default:
		return false
	}
}

type dropTablePlan struct {
	originalName string
	quotedTable  string
	singleSQL    string
	preError     string
}

// DropTables drops multiple tables in one RPC, using multi-table DROP TABLE
// statements where the dialect supports it (with automatic per-table fallback
// on error) and performing a single metadata cache invalidation at the end.
func (a *App) DropTables(config connection.ConnectionConfig, dbName string, tableNames []string) (result connection.QueryResult) {
	auditSQL := fmt.Sprintf("DROP TABLES %s", strings.Join(tableNames, ", "))
	defer a.beginSQLAuditUserAction(config, dbName, "object_editor", &auditSQL, &result)()

	if err := ensureConnectionAllowsStructureEdit(config, "connection.backend.action.drop_table"); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}

	objects := make([]string, 0, len(tableNames))
	seen := make(map[string]struct{}, len(tableNames))
	for _, raw := range tableNames {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		if _, dup := seen[trimmed]; dup {
			continue
		}
		seen[trimmed] = struct{}{}
		objects = append(objects, trimmed)
	}
	if len(objects) == 0 {
		return connection.QueryResult{Success: false, Message: a.appText("db.backend.error.table_name_required", nil)}
	}

	dbType := resolveDDLDBType(config)
	_, hasRegistryDrop := registryObjectStatement(config.Type, "dropTable", map[string]string{"table": objects[0]})
	if !hasRegistryDrop && !isDropTableSupportedDBType(dbType) {
		return connection.QueryResult{
			Success: false,
			Message: a.appText("db.backend.error.table_drop_unsupported", map[string]interface{}{"dbType": dbType}),
		}
	}

	plans := make([]dropTablePlan, 0, len(objects))
	for _, tableName := range objects {
		if hasRegistryDrop {
			sqlStmt, _ := registryObjectStatement(config.Type, "dropTable", map[string]string{"table": tableName})
			plans = append(plans, dropTablePlan{originalName: tableName, singleSQL: sqlStmt})
			continue
		}
		schemaName, pureTableName := normalizeSchemaAndTableByType(dbType, dbName, tableName)
		if pureTableName == "" {
			plans = append(plans, dropTablePlan{
				originalName: tableName,
				preError:     a.appText("db.backend.error.table_name_required", nil),
			})
			continue
		}
		if dbType == "dameng" && connection.IsDamengRecycleBinObjectName(pureTableName) {
			plans = append(plans, dropTablePlan{
				originalName: tableName,
				preError:     a.appText("db.backend.error.table_in_recyclebin", map[string]interface{}{"table": pureTableName}),
			})
			continue
		}
		qualifiedTable := quoteTableIdentByType(dbType, schemaName, pureTableName)
		plans = append(plans, dropTablePlan{
			originalName: tableName,
			quotedTable:  qualifiedTable,
			singleSQL:    fmt.Sprintf("DROP TABLE %s", qualifiedTable),
		})
	}

	runConfig := buildRunConfigForDDL(config, dbType, dbName)
	dbInst, err := a.getDatabase(runConfig)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}

	dropped := make([]string, 0, len(plans))
	failed := make([]map[string]string, 0)
	executedSQLs := make([]string, 0, len(plans))

	execSinglePlan := func(plan dropTablePlan) {
		if plan.preError != "" {
			failed = append(failed, map[string]string{"table": plan.originalName, "error": plan.preError})
			return
		}
		if _, execErr := dbInst.Exec(plan.singleSQL); execErr != nil {
			if shouldRefreshCachedConnection(execErr) {
				a.invalidateCachedDatabase(runConfig, execErr)
			}
			failed = append(failed, map[string]string{"table": plan.originalName, "error": execErr.Error()})
			return
		}
		dropped = append(dropped, plan.originalName)
		executedSQLs = append(executedSQLs, plan.singleSQL)
	}

	if !hasRegistryDrop && supportsMultiTableDropSQL(dbType) {
		validChunk := make([]dropTablePlan, 0, dropTablesMultiStatementChunkSize)
		flushChunk := func() {
			if len(validChunk) == 0 {
				return
			}
			chunk := validChunk
			validChunk = validChunk[:0]
			if len(chunk) == 1 {
				execSinglePlan(chunk[0])
				return
			}
			quoted := make([]string, len(chunk))
			for i, item := range chunk {
				quoted[i] = item.quotedTable
			}
			batchSQL := "DROP TABLE " + strings.Join(quoted, ", ")
			if _, batchErr := dbInst.Exec(batchSQL); batchErr == nil {
				for _, item := range chunk {
					dropped = append(dropped, item.originalName)
				}
				executedSQLs = append(executedSQLs, batchSQL)
				return
			}
			// Fall back to dropping tables one-by-one so valid tables still drop cleanly
			// and exact per-table errors (e.g. FK constraint / missing table) are reported.
			for _, item := range chunk {
				execSinglePlan(item)
			}
		}
		for _, plan := range plans {
			if plan.preError != "" {
				failed = append(failed, map[string]string{"table": plan.originalName, "error": plan.preError})
				continue
			}
			validChunk = append(validChunk, plan)
			if len(validChunk) >= dropTablesMultiStatementChunkSize {
				flushChunk()
			}
		}
		flushChunk()
	} else {
		for _, plan := range plans {
			execSinglePlan(plan)
		}
	}

	if len(dropped) > 0 {
		db.InvalidateSchemaCache(dbInst)
		a.invalidateMetadata(config, dbName)
	}
	if len(executedSQLs) > 0 {
		auditSQL = strings.Join(executedSQLs, "; ")
	}

	data := map[string]interface{}{
		"dropped":      dropped,
		"failed":       failed,
		"executedSQLs": executedSQLs,
		"count":        len(dropped),
	}
	if len(failed) > 0 {
		firstErr := failed[0]["error"]
		return connection.QueryResult{
			Success: false,
			Message: fmt.Sprintf("%s: %s", failed[0]["table"], firstErr),
			Data:    data,
		}
	}
	return connection.QueryResult{
		Success: true,
		Message: a.appText("db.backend.message.table_dropped", nil),
		Data:    data,
	}
}
