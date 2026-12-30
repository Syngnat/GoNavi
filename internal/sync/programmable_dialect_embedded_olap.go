package sync

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/db"
)

// --- SQLite ---

func listSQLiteProgrammableObjects(ctx context.Context, database db.Database, kind ProgrammableObjectKind) ([]ProgrammableObjectMeta, error) {
	var sqliteType string
	switch kind {
	case ProgrammableKindView:
		sqliteType = "view"
	case ProgrammableKindTrigger:
		sqliteType = "trigger"
	default:
		return nil, nil
	}
	query := fmt.Sprintf("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = '%s' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%%' ORDER BY name", sqliteType)
	rows, _, err := querySyncDatabaseContext(ctx, database, query)
	if err != nil {
		return nil, fmt.Errorf("list sqlite %s: %w", kind, err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "name")
		if name == "" {
			continue
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:       kind,
			Name:       name,
			TableName:  progRowValue(row, "tbl_name"),
			Definition: strings.TrimSpace(progRowRawValue(row, "sql")),
		})
	}
	return items, nil
}

func loadSQLiteProgrammableDDL(ctx context.Context, database db.Database, obj ProgrammableObjectMeta) (string, error) {
	sqliteType := "view"
	if obj.Kind == ProgrammableKindTrigger {
		sqliteType = "trigger"
	}
	rows, _, err := querySyncDatabaseContext(ctx, database, fmt.Sprintf("SELECT sql FROM sqlite_master WHERE type = '%s' AND name = '%s' LIMIT 1", sqliteType, progEscapeLiteral(obj.Name)))
	if err != nil || len(rows) == 0 {
		if err != nil {
			return "", fmt.Errorf("load sqlite %s %s DDL: %w", obj.Kind, obj.Name, err)
		}
		return "", fmt.Errorf("sqlite %s %s definition not found", obj.Kind, obj.Name)
	}
	ddl := strings.TrimSpace(progRowRawValue(rows[0], "sql"))
	if ddl == "" {
		return "", fmt.Errorf("sqlite %s %s returned empty DDL", obj.Kind, obj.Name)
	}
	return ddl, nil
}

// --- DuckDB ---

func listDuckDBProgrammableObjects(ctx context.Context, database db.Database, schema string, kind ProgrammableObjectKind) ([]ProgrammableObjectMeta, error) {
	schemaFilter := "schema_name NOT IN ('information_schema', 'pg_catalog', 'system')"
	infoSchemaFilter := "table_schema NOT IN ('information_schema', 'pg_catalog')"
	if s := strings.TrimSpace(schema); s != "" {
		escaped := progEscapeLiteral(s)
		schemaFilter = fmt.Sprintf("schema_name = '%s'", escaped)
		infoSchemaFilter = fmt.Sprintf("table_schema = '%s'", escaped)
	}
	switch kind {
	case ProgrammableKindView:
		queries := []string{
			fmt.Sprintf("SELECT schema_name, view_name AS object_name, sql AS definition FROM duckdb_views() WHERE NOT internal AND %s ORDER BY schema_name, view_name", schemaFilter),
			fmt.Sprintf("SELECT table_schema AS schema_name, table_name AS object_name, view_definition AS definition FROM information_schema.views WHERE %s ORDER BY table_schema, table_name", infoSchemaFilter),
		}
		rows, err := progRunCandidateQueries(ctx, database, queries)
		if err != nil {
			return nil, fmt.Errorf("list duckdb views: %w", err)
		}
		items := make([]ProgrammableObjectMeta, 0, len(rows))
		for _, row := range rows {
			name := progRowValue(row, "object_name", "view_name", "table_name")
			if name == "" {
				continue
			}
			rowSchema := progRowValue(row, "schema_name", "table_schema")
			if rowSchema == "" {
				rowSchema = "main"
			}
			def := strings.TrimSpace(progRowRawValue(row, "definition", "sql", "view_definition"))
			if def != "" && looksLikeSelectBody(def) {
				def = fmt.Sprintf("CREATE OR REPLACE VIEW %s AS %s", progQuoteQualified("duckdb", rowSchema, name), strings.TrimSuffix(def, ";"))
			}
			items = append(items, ProgrammableObjectMeta{Kind: kind, Schema: rowSchema, Name: name, Definition: def})
		}
		return items, nil

	case ProgrammableKindFunction:
		query := fmt.Sprintf(`SELECT schema_name, function_name AS object_name, function_type, parameters, macro_definition
FROM duckdb_functions()
WHERE NOT internal AND function_type IN ('macro', 'table_macro') AND %s
ORDER BY schema_name, function_name`, schemaFilter)
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			return nil, fmt.Errorf("list duckdb macros: %w", err)
		}
		items := make([]ProgrammableObjectMeta, 0, len(rows))
		for _, row := range rows {
			name := progRowValue(row, "object_name", "function_name")
			if name == "" {
				continue
			}
			rowSchema := progRowValue(row, "schema_name")
			if rowSchema == "" {
				rowSchema = "main"
			}
			fnType := strings.ToLower(progRowValue(row, "function_type"))
			rawParams, _ := progRowRawCell(row, "parameters")
			params := normalizeDuckDBMacroParams(rawParams)
			body := strings.TrimSpace(progRowRawValue(row, "macro_definition"))
			ddl := ""
			if body != "" {
				if fnType == "table_macro" {
					ddl = fmt.Sprintf("CREATE OR REPLACE MACRO %s(%s) AS TABLE %s", progQuoteQualified("duckdb", rowSchema, name), params, body)
				} else {
					ddl = fmt.Sprintf("CREATE OR REPLACE MACRO %s(%s) AS %s", progQuoteQualified("duckdb", rowSchema, name), params, body)
				}
			}
			items = append(items, ProgrammableObjectMeta{Kind: kind, Schema: rowSchema, Name: name, Definition: ddl, NativeKey: fnType})
		}
		return items, nil
	default:
		return nil, nil
	}
}

func normalizeDuckDBMacroParams(raw interface{}) string {
	if raw == nil {
		return ""
	}
	switch typed := raw.(type) {
	case []string:
		cleaned := make([]string, 0, len(typed))
		for _, part := range typed {
			p := strings.Trim(strings.TrimSpace(part), `"'`)
			if p != "" {
				cleaned = append(cleaned, p)
			}
		}
		return strings.Join(cleaned, ", ")
	case []interface{}:
		cleaned := make([]string, 0, len(typed))
		for _, part := range typed {
			if part == nil {
				continue
			}
			p := strings.Trim(strings.TrimSpace(fmt.Sprint(part)), `"'`)
			if p != "" && p != "<nil>" {
				cleaned = append(cleaned, p)
			}
		}
		return strings.Join(cleaned, ", ")
	}
	var text string
	switch typed := raw.(type) {
	case []byte:
		text = string(typed)
	case string:
		text = typed
	default:
		text = fmt.Sprint(typed)
	}
	trimmed := strings.TrimSpace(text)
	if trimmed == "" || trimmed == "<nil>" {
		return ""
	}
	bracketed := strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]")
	trimmed = strings.TrimPrefix(trimmed, "[")
	trimmed = strings.TrimSuffix(trimmed, "]")
	trimmed = strings.TrimSpace(trimmed)
	if trimmed == "" {
		return ""
	}
	var parts []string
	if strings.Contains(trimmed, ",") {
		parts = strings.Split(trimmed, ",")
	} else if bracketed && !strings.Contains(trimmed, "=") {
		parts = strings.Fields(trimmed)
	} else {
		parts = []string{trimmed}
	}
	cleaned := make([]string, 0, len(parts))
	for _, part := range parts {
		p := strings.Trim(strings.TrimSpace(part), `"'`)
		if p != "" {
			cleaned = append(cleaned, p)
		}
	}
	return strings.Join(cleaned, ", ")
}

func loadDuckDBProgrammableDDL(ctx context.Context, database db.Database, obj ProgrammableObjectMeta) (string, error) {
	schema := strings.TrimSpace(obj.Schema)
	if schema == "" {
		schema = "main"
	}
	switch obj.Kind {
	case ProgrammableKindView:
		queries := []string{
			fmt.Sprintf("SELECT sql AS ddl FROM duckdb_views() WHERE schema_name = '%s' AND view_name = '%s' LIMIT 1", progEscapeLiteral(schema), progEscapeLiteral(obj.Name)),
			fmt.Sprintf("SELECT view_definition AS ddl FROM information_schema.views WHERE table_schema = '%s' AND table_name = '%s' LIMIT 1", progEscapeLiteral(schema), progEscapeLiteral(obj.Name)),
		}
		var firstErr error
		for _, q := range queries {
			if err := ctx.Err(); err != nil {
				return "", err
			}
			rows, _, err := querySyncDatabaseContext(ctx, database, q)
			if err != nil {
				if firstErr == nil {
					firstErr = err
				}
				continue
			}
			if len(rows) == 0 {
				continue
			}
			ddl := strings.TrimSpace(progRowRawValue(rows[0], "ddl", "sql", "view_definition"))
			if ddl == "" {
				continue
			}
			if looksLikeSelectBody(ddl) {
				return fmt.Sprintf("CREATE OR REPLACE VIEW %s AS %s", progQuoteQualified("duckdb", schema, obj.Name), strings.TrimSuffix(ddl, ";")), nil
			}
			return ddl, nil
		}
		if firstErr != nil {
			return "", fmt.Errorf("load duckdb view %s DDL: %w", obj.QualifiedName(), firstErr)
		}
		return "", fmt.Errorf("duckdb view %s definition not found", obj.QualifiedName())
	case ProgrammableKindFunction:
		query := fmt.Sprintf(`SELECT function_type, parameters, macro_definition
FROM duckdb_functions()
WHERE NOT internal AND function_type IN ('macro', 'table_macro') AND schema_name = '%s' AND function_name = '%s'
LIMIT 1`, progEscapeLiteral(schema), progEscapeLiteral(obj.Name))
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			return "", fmt.Errorf("load duckdb macro %s DDL: %w", obj.QualifiedName(), err)
		}
		if len(rows) == 0 {
			return "", fmt.Errorf("duckdb macro %s definition not found", obj.QualifiedName())
		}
		fnType := strings.ToLower(progRowValue(rows[0], "function_type"))
		rawParams, _ := progRowRawCell(rows[0], "parameters")
		params := normalizeDuckDBMacroParams(rawParams)
		body := strings.TrimSpace(progRowRawValue(rows[0], "macro_definition"))
		if body == "" {
			return "", fmt.Errorf("duckdb macro %s returned empty DDL", obj.QualifiedName())
		}
		if fnType == "table_macro" {
			return fmt.Sprintf("CREATE OR REPLACE MACRO %s(%s) AS TABLE %s", progQuoteQualified("duckdb", schema, obj.Name), params, body), nil
		}
		return fmt.Sprintf("CREATE OR REPLACE MACRO %s(%s) AS %s", progQuoteQualified("duckdb", schema, obj.Name), params, body), nil
	default:
		return "", fmt.Errorf("duckdb %s %s definition not found", obj.Kind, obj.QualifiedName())
	}
}

// --- ClickHouse ---

func listClickHouseProgrammableObjects(ctx context.Context, database db.Database, dbName string, kind ProgrammableObjectKind) ([]ProgrammableObjectMeta, error) {
	dbFilter := "database = currentDatabase()"
	if d := strings.TrimSpace(dbName); d != "" {
		dbFilter = fmt.Sprintf("database = '%s'", progEscapeLiteralForDialect("clickhouse", d))
	}
	switch kind {
	case ProgrammableKindView:
		query := fmt.Sprintf("SELECT database AS schema_name, name AS object_name, engine, create_table_query AS definition FROM system.tables WHERE %s AND engine IN ('View', 'LiveView', 'WindowView') ORDER BY name", dbFilter)
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			return nil, fmt.Errorf("list clickhouse views: %w", err)
		}
		return buildClickHouseMetaList(rows, kind, dbName), nil
	case ProgrammableKindMaterializedView:
		query := fmt.Sprintf("SELECT database AS schema_name, name AS object_name, engine, create_table_query AS definition FROM system.tables WHERE %s AND engine = 'MaterializedView' ORDER BY name", dbFilter)
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			return nil, fmt.Errorf("list clickhouse materialized views: %w", err)
		}
		return buildClickHouseMetaList(rows, kind, dbName), nil
	case ProgrammableKindFunction:
		rows, _, err := querySyncDatabaseContext(ctx, database, "SELECT name AS object_name, create_query AS definition FROM system.functions WHERE origin = 'SQLUserDefined' AND create_query != '' ORDER BY name")
		if err != nil {
			if ctxErr := ctx.Err(); ctxErr != nil {
				return nil, ctxErr
			}
			// Older ClickHouse servers lack system.functions.origin/create_query.
			return nil, nil
		}
		return buildClickHouseMetaList(rows, kind, ""), nil
	default:
		return nil, nil
	}
}

func buildClickHouseMetaList(rows []map[string]interface{}, kind ProgrammableObjectKind, fallbackDB string) []ProgrammableObjectMeta {
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "name")
		if name == "" {
			continue
		}
		schema := progRowValue(row, "schema_name", "database")
		if schema == "" {
			schema = fallbackDB
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:       kind,
			Schema:     schema,
			Name:       name,
			Definition: strings.TrimSpace(progRowRawValue(row, "definition", "create_table_query", "create_query")),
			NativeKey:  progRowValue(row, "engine"),
		})
	}
	return items
}

func loadClickHouseProgrammableDDL(ctx context.Context, database db.Database, dbName string, obj ProgrammableObjectMeta) (string, error) {
	schema := strings.TrimSpace(obj.Schema)
	if schema == "" {
		schema = strings.TrimSpace(dbName)
	}
	if obj.Kind == ProgrammableKindFunction {
		rows, _, err := querySyncDatabaseContext(ctx, database, fmt.Sprintf("SELECT create_query AS ddl FROM system.functions WHERE name = '%s' AND origin = 'SQLUserDefined' LIMIT 1", progEscapeLiteralForDialect("clickhouse", obj.Name)))
		if err != nil || len(rows) == 0 {
			if err != nil {
				return "", err
			}
			return "", fmt.Errorf("clickhouse function %s definition not found", obj.Name)
		}
		ddl := strings.TrimSpace(progRowRawValue(rows[0], "ddl", "create_query"))
		if ddl == "" {
			return "", fmt.Errorf("clickhouse function %s returned empty DDL", obj.Name)
		}
		return ddl, nil
	}
	rows, _, err := querySyncDatabaseContext(ctx, database, "SHOW CREATE TABLE "+progQuoteQualified("clickhouse", schema, obj.Name))
	if err != nil || len(rows) == 0 {
		if err != nil {
			return "", fmt.Errorf("load clickhouse %s %s DDL: %w", obj.Kind, obj.QualifiedName(), err)
		}
		return "", fmt.Errorf("clickhouse %s %s definition not found", obj.Kind, obj.QualifiedName())
	}
	ddl := strings.TrimSpace(progRowRawValue(rows[0], "statement", "ddl"))
	if ddl == "" {
		ddl = progFirstNonEmptyCell(rows[0])
	}
	if ddl == "" {
		return "", fmt.Errorf("clickhouse %s %s returned empty DDL", obj.Kind, obj.QualifiedName())
	}
	return ddl, nil
}

// --- Hive ---

func listHiveProgrammableObjects(ctx context.Context, database db.Database, dbName string, kind ProgrammableObjectKind) ([]ProgrammableObjectMeta, error) {
	if kind != ProgrammableKindView {
		return nil, nil
	}
	if provider, ok := database.(db.HiveViewProvider); ok {
		names, err := provider.HiveViews(ctx, dbName)
		if err != nil {
			return nil, fmt.Errorf("list hive views: %w", err)
		}
		items := make([]ProgrammableObjectMeta, 0, len(names))
		for _, name := range names {
			trimmed := strings.TrimSpace(name)
			if trimmed == "" {
				continue
			}
			items = append(items, ProgrammableObjectMeta{Kind: ProgrammableKindView, Schema: strings.TrimSpace(dbName), Name: trimmed})
		}
		return items, nil
	}
	queries := []string{"SHOW VIEWS"}
	if d := strings.TrimSpace(dbName); d != "" {
		queries = []string{
			"SHOW VIEWS IN " + progQuoteIdent("hive", d),
			"SHOW VIEWS",
		}
	}
	rows, err := progRunCandidateQueries(ctx, database, queries)
	if err != nil {
		return nil, fmt.Errorf("list hive views: %w", err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "tab_name", "view_name", "table_name", "name")
		if name == "" {
			name = progFirstNonEmptyCell(row)
		}
		if name == "" {
			continue
		}
		items = append(items, ProgrammableObjectMeta{Kind: ProgrammableKindView, Schema: strings.TrimSpace(dbName), Name: name})
	}
	return items, nil
}

func loadHiveProgrammableDDL(ctx context.Context, database db.Database, dbName string, obj ProgrammableObjectMeta) (string, error) {
	schema := strings.TrimSpace(obj.Schema)
	if schema == "" {
		schema = strings.TrimSpace(dbName)
	}
	rows, _, err := querySyncDatabaseContext(ctx, database, "SHOW CREATE TABLE "+progQuoteQualified("hive", schema, obj.Name))
	if err != nil || len(rows) == 0 {
		if err != nil {
			return "", fmt.Errorf("load hive view %s DDL: %w", obj.QualifiedName(), err)
		}
		return "", fmt.Errorf("hive view %s definition not found", obj.QualifiedName())
	}
	var lines []string
	for _, row := range rows {
		line := progRowRawValue(row, "createtab_stmt", "create_statement", "ddl")
		if line == "" {
			line = progFirstNonEmptyCell(row)
		}
		if line != "" {
			lines = append(lines, line)
		}
	}
	ddl := strings.TrimSpace(strings.Join(lines, "\n"))
	if ddl == "" {
		return "", fmt.Errorf("hive view %s returned empty DDL", obj.QualifiedName())
	}
	return ddl, nil
}
