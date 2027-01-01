package sync

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/db"
)

func mysqlSchemaPredicate(column, dbName string) string {
	trimmed := strings.TrimSpace(dbName)
	if trimmed == "" {
		return column + " = DATABASE()"
	}
	return fmt.Sprintf("%s = '%s'", column, progEscapeLiteralForDialect("mysql", trimmed))
}

func listMySQLFamilyProgrammableObjects(
	ctx context.Context,
	database db.Database,
	dialect string,
	dbName string,
	kind ProgrammableObjectKind,
) ([]ProgrammableObjectMeta, error) {
	schema := strings.TrimSpace(dbName)
	switch kind {
	case ProgrammableKindView:
		return listMySQLFamilyViews(ctx, database, dialect, schema)
	case ProgrammableKindMaterializedView:
		return listMySQLFamilyMaterializedViews(ctx, database, dialect, schema)
	case ProgrammableKindFunction:
		return listMySQLFamilyRoutines(ctx, database, schema, "FUNCTION", ProgrammableKindFunction)
	case ProgrammableKindProcedure:
		return listMySQLFamilyRoutines(ctx, database, schema, "PROCEDURE", ProgrammableKindProcedure)
	case ProgrammableKindTrigger:
		return listMySQLFamilyTriggers(ctx, database, schema)
	default:
		return nil, nil
	}
}

func listMySQLFamilyViews(ctx context.Context, database db.Database, dialect, dbName string) ([]ProgrammableObjectMeta, error) {
	var queries []string
	if dialect == "greptimedb" {
		queries = []string{
			fmt.Sprintf("SELECT table_schema AS schema_name, table_name AS object_name FROM information_schema.tables WHERE table_type = 'VIEW' AND %s ORDER BY table_name", mysqlSchemaPredicate("table_schema", dbName)),
			"SHOW VIEWS",
		}
	} else {
		queries = []string{
			fmt.Sprintf("SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS object_name FROM information_schema.tables WHERE TABLE_TYPE = 'VIEW' AND %s ORDER BY TABLE_NAME", mysqlSchemaPredicate("TABLE_SCHEMA", dbName)),
		}
		if dbName != "" {
			queries = append(queries, fmt.Sprintf("SHOW FULL TABLES FROM %s WHERE Table_type = 'VIEW'", progQuoteIdent("mysql", dbName)))
		} else {
			queries = append(queries, "SHOW FULL TABLES WHERE Table_type = 'VIEW'")
		}
	}
	rows, err := progRunCandidateQueries(ctx, database, queries)
	if err != nil {
		return nil, fmt.Errorf("list %s views: %w", dialect, err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "table_name", "view_name", "views", "name")
		if name == "" {
			name = inferMySQLShowTableRowName(row)
		}
		if name == "" {
			continue
		}
		rowSchema := progRowValue(row, "schema_name", "table_schema")
		if rowSchema == "" {
			rowSchema = dbName
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:   ProgrammableKindView,
			Schema: rowSchema,
			Name:   name,
		})
	}
	return items, nil
}

func inferMySQLShowTableRowName(row map[string]interface{}) string {
	for key, value := range row {
		lower := strings.ToLower(strings.TrimSpace(key))
		if strings.Contains(lower, "type") {
			continue
		}
		if strings.HasPrefix(lower, "tables_in_") || strings.Contains(lower, "view") || strings.Contains(lower, "table") {
			if value != nil {
				text := strings.TrimSpace(fmt.Sprint(value))
				if text != "" && text != "<nil>" {
					return text
				}
			}
		}
	}
	return ""
}

func listMySQLFamilyMaterializedViews(ctx context.Context, database db.Database, dialect, dbName string) ([]ProgrammableObjectMeta, error) {
	if dialect != "starrocks" && dialect != "diros" {
		return nil, nil
	}
	queries := []string{
		fmt.Sprintf("SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS object_name, MATERIALIZED_VIEW_DEFINITION AS definition FROM information_schema.materialized_views WHERE %s ORDER BY TABLE_NAME", mysqlSchemaPredicate("TABLE_SCHEMA", dbName)),
		fmt.Sprintf("SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS object_name FROM information_schema.tables WHERE TABLE_TYPE = 'MATERIALIZED VIEW' AND %s ORDER BY TABLE_NAME", mysqlSchemaPredicate("TABLE_SCHEMA", dbName)),
	}
	rows, err := progRunCandidateQueries(ctx, database, queries)
	if err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return nil, ctxErr
		}
		// Older Doris/StarRocks clusters may not expose information_schema.materialized_views.
		return nil, nil
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "table_name", "name")
		if name == "" {
			continue
		}
		rowSchema := progRowValue(row, "schema_name", "table_schema")
		if rowSchema == "" {
			rowSchema = dbName
		}
		def := strings.TrimSpace(progRowRawValue(row, "definition", "materialized_view_definition"))
		if def != "" && !startsWithCreateDDL(def) {
			// Clear bare SELECT body so loadMySQLFamilyProgrammableDDL runs SHOW CREATE MATERIALIZED VIEW.
			def = ""
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:       ProgrammableKindMaterializedView,
			Schema:     rowSchema,
			Name:       name,
			Definition: def,
		})
	}
	return items, nil
}

func listMySQLFamilyRoutines(
	ctx context.Context,
	database db.Database,
	dbName string,
	routineType string,
	kind ProgrammableObjectKind,
) ([]ProgrammableObjectMeta, error) {
	query := fmt.Sprintf(
		"SELECT ROUTINE_SCHEMA AS schema_name, ROUTINE_NAME AS object_name FROM information_schema.routines WHERE ROUTINE_TYPE = '%s' AND %s ORDER BY ROUTINE_NAME",
		progEscapeLiteralForDialect("mysql", routineType),
		mysqlSchemaPredicate("ROUTINE_SCHEMA", dbName),
	)
	rows, _, err := querySyncDatabaseContext(ctx, database, query)
	if err != nil {
		return nil, fmt.Errorf("list mysql %s: %w", strings.ToLower(routineType), err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "routine_name", "name")
		if name == "" {
			continue
		}
		rowSchema := progRowValue(row, "schema_name", "routine_schema")
		if rowSchema == "" {
			rowSchema = dbName
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:   kind,
			Schema: rowSchema,
			Name:   name,
		})
	}
	return items, nil
}

func listMySQLFamilyTriggers(ctx context.Context, database db.Database, dbName string) ([]ProgrammableObjectMeta, error) {
	query := fmt.Sprintf(
		"SELECT TRIGGER_SCHEMA AS schema_name, TRIGGER_NAME AS object_name, EVENT_OBJECT_SCHEMA AS table_schema, EVENT_OBJECT_TABLE AS table_name FROM information_schema.triggers WHERE %s ORDER BY EVENT_OBJECT_TABLE, TRIGGER_NAME",
		mysqlSchemaPredicate("TRIGGER_SCHEMA", dbName),
	)
	rows, _, err := querySyncDatabaseContext(ctx, database, query)
	if err != nil {
		return nil, fmt.Errorf("list mysql triggers: %w", err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "trigger_name", "name")
		if name == "" {
			continue
		}
		rowSchema := progRowValue(row, "schema_name", "trigger_schema")
		if rowSchema == "" {
			rowSchema = dbName
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:        ProgrammableKindTrigger,
			Schema:      rowSchema,
			Name:        name,
			TableSchema: progRowValue(row, "table_schema", "event_object_schema"),
			TableName:   progRowValue(row, "table_name", "event_object_table"),
		})
	}
	return items, nil
}

func loadMySQLFamilyProgrammableDDL(
	ctx context.Context,
	database db.Database,
	dialect string,
	dbName string,
	obj ProgrammableObjectMeta,
) (string, error) {
	schema := strings.TrimSpace(obj.Schema)
	if schema == "" {
		schema = strings.TrimSpace(dbName)
	}
	ref := progQuoteQualified("mysql", schema, obj.Name)

	switch obj.Kind {
	case ProgrammableKindView:
		queries := []string{
			"SHOW CREATE VIEW " + ref,
			fmt.Sprintf("SELECT VIEW_DEFINITION AS ddl FROM information_schema.views WHERE %s AND TABLE_NAME = '%s' LIMIT 1", mysqlSchemaPredicate("TABLE_SCHEMA", schema), progEscapeLiteralForDialect(dialect, obj.Name)),
		}
		rows, err := progRunCandidateQueries(ctx, database, queries)
		if err != nil || len(rows) == 0 {
			if err != nil {
				return "", fmt.Errorf("load %s view %s DDL: %w", dialect, obj.QualifiedName(), err)
			}
			return "", fmt.Errorf("view %s definition not found", obj.QualifiedName())
		}
		ddl := progRowRawValue(rows[0], "create view", "create_statement", "ddl", "view_definition", "sql")
		if strings.TrimSpace(ddl) == "" {
			ddl = extractCreatePrefixedCell(rows[0], "CREATE ")
		}
		if strings.TrimSpace(ddl) == "" {
			return "", fmt.Errorf("view %s returned empty DDL", obj.QualifiedName())
		}
		trimmed := strings.TrimSpace(ddl)
		if looksLikeSelectBody(trimmed) {
			return fmt.Sprintf("CREATE VIEW %s AS %s", ref, strings.TrimSuffix(trimmed, ";")), nil
		}
		return trimmed, nil

	case ProgrammableKindMaterializedView:
		queries := []string{
			"SHOW CREATE MATERIALIZED VIEW " + ref,
			"SHOW CREATE TABLE " + ref,
		}
		rows, err := progRunCandidateQueries(ctx, database, queries)
		if err != nil || len(rows) == 0 {
			if err != nil {
				return "", fmt.Errorf("load %s materialized view %s DDL: %w", dialect, obj.QualifiedName(), err)
			}
			return "", fmt.Errorf("materialized view %s definition not found", obj.QualifiedName())
		}
		ddl := progRowRawValue(rows[0], "create materialized view", "create view", "create table", "create_statement", "ddl")
		if strings.TrimSpace(ddl) == "" {
			ddl = extractCreatePrefixedCell(rows[0], "CREATE ")
		}
		if strings.TrimSpace(ddl) == "" {
			return "", fmt.Errorf("materialized view %s returned empty DDL", obj.QualifiedName())
		}
		return strings.TrimSpace(ddl), nil

	case ProgrammableKindFunction, ProgrammableKindProcedure:
		keyword := "FUNCTION"
		colKey := "create function"
		if obj.Kind == ProgrammableKindProcedure {
			keyword = "PROCEDURE"
			colKey = "create procedure"
		}
		rows, _, err := querySyncDatabaseContext(ctx, database, fmt.Sprintf("SHOW CREATE %s %s", keyword, ref))
		if err != nil {
			return "", fmt.Errorf("load mysql %s %s DDL: %w", strings.ToLower(keyword), obj.QualifiedName(), err)
		}
		if len(rows) == 0 {
			return "", fmt.Errorf("%s %s definition not found", strings.ToLower(keyword), obj.QualifiedName())
		}
		ddl := strings.TrimSpace(progRowRawValue(rows[0], colKey, "create_statement", "ddl"))
		if ddl == "" {
			ddl = extractCreatePrefixedCell(rows[0], "CREATE ")
		}
		if ddl == "" {
			return "", fmt.Errorf("%s %s returned empty DDL (check SHOW ROUTINE privilege)", strings.ToLower(keyword), obj.QualifiedName())
		}
		return ddl, nil

	case ProgrammableKindTrigger:
		rows, _, err := querySyncDatabaseContext(ctx, database, "SHOW CREATE TRIGGER "+ref)
		if err == nil && len(rows) > 0 {
			ddl := strings.TrimSpace(progRowRawValue(rows[0], "sql original statement", "create trigger", "trigger_definition", "ddl"))
			if ddl == "" {
				ddl = extractCreatePrefixedCell(rows[0], "CREATE ")
			}
			if ddl != "" {
				return ddl, nil
			}
		}
		metaQuery := fmt.Sprintf(
			"SELECT TRIGGER_SCHEMA, TRIGGER_NAME, EVENT_OBJECT_SCHEMA, EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION, ACTION_ORIENTATION, ACTION_STATEMENT FROM information_schema.triggers WHERE %s AND TRIGGER_NAME = '%s' LIMIT 1",
			mysqlSchemaPredicate("TRIGGER_SCHEMA", schema),
			progEscapeLiteralForDialect(dialect, obj.Name),
		)
		metaRows, _, metaErr := querySyncDatabaseContext(ctx, database, metaQuery)
		if metaErr != nil || len(metaRows) == 0 {
			if err != nil {
				return "", fmt.Errorf("load mysql trigger %s DDL: %w", obj.QualifiedName(), err)
			}
			return "", fmt.Errorf("trigger %s definition not found", obj.QualifiedName())
		}
		ddl := synthesizeMySQLTriggerDDL(metaRows[0], schema, obj.Name)
		if strings.TrimSpace(ddl) == "" {
			return "", fmt.Errorf("trigger %s returned incomplete metadata", obj.QualifiedName())
		}
		return ddl, nil
	default:
		return "", fmt.Errorf("unsupported object kind %s", obj.Kind)
	}
}

func synthesizeMySQLTriggerDDL(row map[string]interface{}, fallbackSchema, fallbackName string) string {
	triggerSchema := progRowValue(row, "trigger_schema")
	if triggerSchema == "" {
		triggerSchema = fallbackSchema
	}
	triggerName := progRowValue(row, "trigger_name")
	if triggerName == "" {
		triggerName = fallbackName
	}
	tableSchema := progRowValue(row, "event_object_schema")
	if tableSchema == "" {
		tableSchema = triggerSchema
	}
	tableName := progRowValue(row, "event_object_table")
	timing := strings.ToUpper(progRowValue(row, "action_timing"))
	event := strings.ToUpper(progRowValue(row, "event_manipulation"))
	orientation := strings.ToUpper(progRowValue(row, "action_orientation"))
	if orientation == "" {
		orientation = "ROW"
	}
	stmt := strings.TrimSpace(progRowRawValue(row, "action_statement"))
	if timing == "" || event == "" || tableName == "" || stmt == "" {
		return ""
	}
	return fmt.Sprintf(
		"CREATE TRIGGER %s %s %s ON %s FOR EACH %s %s",
		progQuoteQualified("mysql", triggerSchema, triggerName),
		timing,
		event,
		progQuoteQualified("mysql", tableSchema, tableName),
		orientation,
		stmt,
	)
}

func extractCreatePrefixedCell(row map[string]interface{}, prefix string) string {
	upperPrefix := strings.ToUpper(prefix)
	for _, value := range row {
		if value == nil {
			continue
		}
		var text string
		switch typed := value.(type) {
		case []byte:
			text = strings.TrimSpace(string(typed))
		case string:
			text = strings.TrimSpace(typed)
		default:
			text = strings.TrimSpace(fmt.Sprint(typed))
		}
		if strings.HasPrefix(strings.ToUpper(text), upperPrefix) {
			return text
		}
	}
	return ""
}
