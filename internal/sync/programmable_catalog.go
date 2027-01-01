package sync

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/datasource"
	"GoNavi-Wails/internal/db"
)

func dialectEscapesBackslashInStrings(dialect string) bool {
	switch strings.ToLower(strings.TrimSpace(dialect)) {
	case "mysql", "mariadb", "tidb", "oceanbase", "goldendb", "gbase8a", "diros", "starrocks", "greptimedb", "clickhouse", "hive":
		return true
	default:
		return false
	}
}

func progEscapeLiteral(value string) string {
	return strings.ReplaceAll(strings.TrimSpace(value), "'", "''")
}

func progEscapeLiteralForDialect(dialect, value string) string {
	trimmed := strings.TrimSpace(value)
	if dialectEscapesBackslashInStrings(dialect) {
		trimmed = strings.ReplaceAll(trimmed, `\`, `\\`)
	}
	return strings.ReplaceAll(trimmed, "'", "''")
}

func progRowRawCell(row map[string]interface{}, candidates ...string) (interface{}, bool) {
	if len(row) == 0 || len(candidates) == 0 {
		return nil, false
	}
	for _, candidate := range candidates {
		target := strings.ToLower(strings.TrimSpace(candidate))
		if target == "" {
			continue
		}
		for key, value := range row {
			if strings.ToLower(strings.TrimSpace(key)) == target {
				return value, true
			}
		}
	}
	return nil, false
}

func progRowValue(row map[string]interface{}, candidates ...string) string {
	if len(row) == 0 || len(candidates) == 0 {
		return ""
	}
	for _, candidate := range candidates {
		target := strings.ToLower(strings.TrimSpace(candidate))
		if target == "" {
			continue
		}
		for key, value := range row {
			if strings.ToLower(strings.TrimSpace(key)) != target {
				continue
			}
			if value == nil {
				return ""
			}
			switch typed := value.(type) {
			case []byte:
				return strings.TrimSpace(string(typed))
			case string:
				return strings.TrimSpace(typed)
			default:
				text := strings.TrimSpace(fmt.Sprint(typed))
				if text == "<nil>" {
					return ""
				}
				return text
			}
		}
	}
	return ""
}

func progRowRawValue(row map[string]interface{}, candidates ...string) string {
	if len(row) == 0 || len(candidates) == 0 {
		return ""
	}
	for _, candidate := range candidates {
		target := strings.ToLower(strings.TrimSpace(candidate))
		if target == "" {
			continue
		}
		for key, value := range row {
			if strings.ToLower(strings.TrimSpace(key)) != target {
				continue
			}
			if value == nil {
				return ""
			}
			switch typed := value.(type) {
			case []byte:
				return string(typed)
			case string:
				return typed
			default:
				text := fmt.Sprint(typed)
				if text == "<nil>" {
					return ""
				}
				return text
			}
		}
	}
	return ""
}

func progFirstNonEmptyCell(row map[string]interface{}) string {
	if len(row) == 0 {
		return ""
	}
	keys := make([]string, 0, len(row))
	for k := range row {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		val := progRowValue(row, k)
		if val != "" {
			return val
		}
	}
	return ""
}

func progQuoteIdent(dialect, ident string) string {
	name := strings.TrimSpace(ident)
	if name == "" {
		return ""
	}
	switch dialect {
	case "mysql", "mariadb", "tidb", "oceanbase", "goldendb", "gbase8a", "diros", "starrocks", "sphinx", "greptimedb", "clickhouse", "hive":
		return "`" + strings.ReplaceAll(name, "`", "``") + "`"
	case "sqlserver":
		return "[" + strings.ReplaceAll(name, "]", "]]") + "]"
	default:
		return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
	}
}

func progQuoteQualified(dialect, schema, name string) string {
	s := strings.TrimSpace(schema)
	n := strings.TrimSpace(name)
	if n == "" {
		return ""
	}
	if s == "" {
		return progQuoteIdent(dialect, n)
	}
	return progQuoteIdent(dialect, s) + "." + progQuoteIdent(dialect, n)
}

func progHidesSchema(dialect, schema string) bool {
	s := strings.ToLower(strings.TrimSpace(schema))
	if s == "" {
		return false
	}
	if spec, ok := datasource.Lookup(dialect); ok && spec.UI.HidesSchema(s) {
		return true
	}
	switch s {
	case "information_schema", "pg_catalog", "pg_toast", "performance_schema", "sys":
		return true
	}
	return strings.HasPrefix(s, "pg_temp_") || strings.HasPrefix(s, "pg_toast_temp_")
}

func progHidesExtensionViews(dialect string) bool {
	spec, ok := datasource.Lookup(dialect)
	return ok && spec.UI.HideExtensionViews
}

func progHidesExtensionRoutines(dialect string) bool {
	spec, ok := datasource.Lookup(dialect)
	return ok && spec.UI.HideExtensionRoutines
}

func progRunCandidateQueries(ctx context.Context, database db.Database, queries []string) ([]map[string]interface{}, error) {
	var firstErr error
	for _, query := range queries {
		trimmed := strings.TrimSpace(query)
		if trimmed == "" {
			continue
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		rows, _, err := querySyncDatabaseContext(ctx, database, trimmed)
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		return rows, nil
	}
	if firstErr != nil {
		return nil, firstErr
	}
	return nil, nil
}

func progRunCandidateNonEmptyQueries(ctx context.Context, database db.Database, queries []string) ([]map[string]interface{}, error) {
	var firstErr error
	succeededEmpty := false
	for _, query := range queries {
		trimmed := strings.TrimSpace(query)
		if trimmed == "" {
			continue
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		rows, _, err := querySyncDatabaseContext(ctx, database, trimmed)
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		if len(rows) > 0 {
			return rows, nil
		}
		succeededEmpty = true
	}
	if succeededEmpty {
		return nil, nil
	}
	if firstErr != nil {
		return nil, firstErr
	}
	return nil, nil
}

func listProgrammableObjectsContext(
	ctx context.Context,
	database db.Database,
	config connection.ConnectionConfig,
	dbName string,
	schema string,
	kind ProgrammableObjectKind,
) ([]ProgrammableObjectMeta, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	dialect, support := resolveProgrammableSupportForConfig(config)
	switch kind {
	case ProgrammableKindView:
		if !support.views {
			return nil, nil
		}
	case ProgrammableKindMaterializedView:
		if !support.materializedViews {
			return nil, nil
		}
	case ProgrammableKindFunction:
		if !support.functions {
			return nil, nil
		}
	case ProgrammableKindProcedure:
		if !support.procedures {
			return nil, nil
		}
	case ProgrammableKindTrigger:
		if !support.triggers {
			return nil, nil
		}
	}

	var items []ProgrammableObjectMeta
	var err error
	switch dialect {
	case "mysql", "mariadb", "tidb", "oceanbase", "goldendb", "gbase8a", "diros", "starrocks", "greptimedb":
		items, err = listMySQLFamilyProgrammableObjects(ctx, database, dialect, dbName, kind)
	case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "gbase8c", "cockroachdb", "timescaledb", "kwdb":
		items, err = listPostgresFamilyProgrammableObjects(ctx, database, dialect, schema, kind)
	case "oracle", "oceanbase_oracle", "yashandb", "dameng":
		items, err = listOracleFamilyProgrammableObjects(ctx, database, dialect, dbName, schema, kind)
	case "sqlserver":
		items, err = listSQLServerProgrammableObjects(ctx, database, schema, kind)
	case "sqlite":
		items, err = listSQLiteProgrammableObjects(ctx, database, kind)
	case "duckdb":
		items, err = listDuckDBProgrammableObjects(ctx, database, schema, kind)
	case "clickhouse":
		items, err = listClickHouseProgrammableObjects(ctx, database, dbName, kind)
	case "hive":
		items, err = listHiveProgrammableObjects(ctx, database, dbName, kind)
	case "firebird":
		items, err = listFirebirdProgrammableObjects(ctx, database, kind)
	case "gbase8s":
		items, err = listGBase8sProgrammableObjects(ctx, database, dbName, kind)
	case "iris", "cache":
		items, err = listIRISProgrammableObjects(ctx, database, schema, kind)
	case "trino", "presto":
		items, err = listTrinoProgrammableObjects(ctx, database, dbName, schema, kind)
	case "questdb":
		items, err = listQuestDBProgrammableObjects(ctx, database, kind)
	default:
		items, err = listGenericSQLProgrammableObjects(ctx, database, dialect, dbName, schema, kind)
	}
	if err != nil {
		return nil, err
	}

	filtered := make([]ProgrammableObjectMeta, 0, len(items))
	seen := make(map[string]struct{}, len(items))
	for _, item := range items {
		if strings.TrimSpace(item.Name) == "" {
			continue
		}
		if progHidesSchema(dialect, item.Schema) {
			continue
		}
		key := item.CanonicalKey() + "|" + strings.ToLower(strings.TrimSpace(item.Schema))
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		filtered = append(filtered, item)
	}
	sort.Slice(filtered, func(i, j int) bool {
		return filtered[i].DisplayName() < filtered[j].DisplayName()
	})
	return filtered, nil
}

func loadProgrammableObjectDDLContext(
	ctx context.Context,
	database db.Database,
	config connection.ConnectionConfig,
	dbName string,
	obj ProgrammableObjectMeta,
) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if trimmed := strings.TrimSpace(obj.Definition); trimmed != "" {
		return trimmed, nil
	}
	dialect := resolveProgrammableDialect(config)
	switch dialect {
	case "mysql", "mariadb", "tidb", "oceanbase", "goldendb", "gbase8a", "diros", "starrocks", "greptimedb":
		return loadMySQLFamilyProgrammableDDL(ctx, database, dialect, dbName, obj)
	case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "gbase8c", "cockroachdb", "timescaledb", "kwdb":
		return loadPostgresFamilyProgrammableDDL(ctx, database, dialect, obj)
	case "oracle", "oceanbase_oracle", "yashandb", "dameng":
		return loadOracleFamilyProgrammableDDL(ctx, database, dialect, dbName, obj)
	case "sqlserver":
		return loadSQLServerProgrammableDDL(ctx, database, obj)
	case "sqlite":
		return loadSQLiteProgrammableDDL(ctx, database, obj)
	case "duckdb":
		return loadDuckDBProgrammableDDL(ctx, database, obj)
	case "clickhouse":
		return loadClickHouseProgrammableDDL(ctx, database, dbName, obj)
	case "hive":
		return loadHiveProgrammableDDL(ctx, database, dbName, obj)
	case "firebird":
		return loadFirebirdProgrammableDDL(ctx, database, obj)
	case "gbase8s":
		return loadGBase8sProgrammableDDL(ctx, database, dbName, obj)
	case "iris", "cache":
		return loadIRISProgrammableDDL(ctx, database, obj)
	case "trino", "presto":
		return loadTrinoProgrammableDDL(ctx, database, dbName, obj)
	case "questdb":
		return loadQuestDBProgrammableDDL(ctx, database, obj)
	default:
		return loadGenericSQLProgrammableDDL(ctx, database, dialect, dbName, obj)
	}
}

func filterProgrammableObjectsBySelection(items []ProgrammableObjectMeta, kind ProgrammableObjectKind, opts *ProgrammableObjectOptions) []ProgrammableObjectMeta {
	if opts == nil || len(items) == 0 {
		return items
	}
	var allow []string
	switch kind {
	case ProgrammableKindView, ProgrammableKindMaterializedView:
		allow = opts.SelectedViews
	case ProgrammableKindFunction:
		allow = opts.SelectedFunctions
	case ProgrammableKindProcedure:
		allow = opts.SelectedProcedures
	case ProgrammableKindTrigger:
		allow = opts.SelectedTriggers
	}
	if len(allow) == 0 {
		return items
	}
	allowed := make(map[string]struct{}, len(allow))
	for _, raw := range allow {
		key := strings.ToLower(strings.TrimSpace(raw))
		if key != "" {
			allowed[key] = struct{}{}
		}
	}
	out := make([]ProgrammableObjectMeta, 0, len(items))
	for _, item := range items {
		if _, ok := allowed[strings.ToLower(item.Name)]; ok {
			out = append(out, item)
			continue
		}
		if _, ok := allowed[strings.ToLower(item.QualifiedName())]; ok {
			out = append(out, item)
			continue
		}
		if _, ok := allowed[strings.ToLower(item.DisplayName())]; ok {
			out = append(out, item)
		}
	}
	return out
}
