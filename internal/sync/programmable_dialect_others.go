package sync

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/db"
)

// --- Firebird ---

func listFirebirdProgrammableObjects(ctx context.Context, database db.Database, kind ProgrammableObjectKind) ([]ProgrammableObjectMeta, error) {
	var queries []string
	switch kind {
	case ProgrammableKindView:
		queries = []string{"SELECT TRIM(RDB$RELATION_NAME) AS object_name FROM RDB$RELATIONS WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0 AND RDB$VIEW_BLR IS NOT NULL ORDER BY 1"}
	case ProgrammableKindFunction:
		queries = []string{"SELECT TRIM(RDB$FUNCTION_NAME) AS object_name FROM RDB$FUNCTIONS WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0 AND RDB$PACKAGE_NAME IS NULL AND RDB$FUNCTION_SOURCE IS NOT NULL ORDER BY 1"}
	case ProgrammableKindProcedure:
		queries = []string{
			"SELECT TRIM(RDB$PROCEDURE_NAME) AS object_name FROM RDB$PROCEDURES WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0 AND RDB$PACKAGE_NAME IS NULL ORDER BY 1",
			"SELECT TRIM(RDB$PROCEDURE_NAME) AS object_name FROM RDB$PROCEDURES WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0 ORDER BY 1",
		}
	case ProgrammableKindTrigger:
		queries = []string{"SELECT TRIM(RDB$TRIGGER_NAME) AS object_name, TRIM(RDB$RELATION_NAME) AS table_name FROM RDB$TRIGGERS WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0 ORDER BY 2, 1"}
	default:
		return nil, nil
	}
	rows, err := progRunCandidateQueries(ctx, database, queries)
	if err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return nil, ctxErr
		}
		if kind == ProgrammableKindFunction {
			// Firebird 2.5 does not have PSQL functions.
			return nil, nil
		}
		return nil, fmt.Errorf("list firebird %s: %w", kind, err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "name")
		if name == "" {
			continue
		}
		items = append(items, ProgrammableObjectMeta{Kind: kind, Name: name, TableName: progRowValue(row, "table_name")})
	}
	return items, nil
}

func loadFirebirdProgrammableDDL(_ context.Context, database db.Database, obj ProgrammableObjectMeta) (string, error) {
	ddl, err := database.GetCreateStatement("", obj.Name)
	if err != nil {
		return "", fmt.Errorf("load firebird %s %s DDL: %w", obj.Kind, obj.Name, err)
	}
	trimmed := strings.TrimSpace(ddl)
	if trimmed == "" {
		return "", fmt.Errorf("firebird %s %s returned empty DDL", obj.Kind, obj.Name)
	}
	return trimmed, nil
}

// --- GBase 8s (Informix) ---

func listGBase8sProgrammableObjects(ctx context.Context, database db.Database, dbName string, kind ProgrammableObjectKind) ([]ProgrammableObjectMeta, error) {
	var queries []string
	switch kind {
	case ProgrammableKindView:
		queries = []string{
			"SELECT TRIM(tabname) AS object_name FROM systables WHERE tabtype = 'V' AND tabid > (SELECT tabid FROM systables WHERE tabname = ' VERSION') ORDER BY tabname",
			"SELECT TRIM(tabname) AS object_name FROM systables WHERE tabtype = 'V' AND tabid >= 100 ORDER BY tabname",
		}
	case ProgrammableKindFunction:
		queries = []string{"SELECT TRIM(procname) AS object_name FROM sysprocedures WHERE mode IN ('D', 'O', 'P', 'R') AND isproc = 'f' ORDER BY procname"}
	case ProgrammableKindProcedure:
		queries = []string{"SELECT TRIM(procname) AS object_name FROM sysprocedures WHERE mode IN ('D', 'O', 'P', 'R') AND isproc = 't' ORDER BY procname"}
	case ProgrammableKindTrigger:
		queries = []string{"SELECT TRIM(g.trigname) AS object_name, TRIM(t.tabname) AS table_name FROM systriggers g, systables t WHERE g.tabid = t.tabid ORDER BY 2, 1"}
	default:
		return nil, nil
	}
	rows, err := progRunCandidateQueries(ctx, database, queries)
	if err != nil {
		return nil, fmt.Errorf("list gbase8s %s: %w", kind, err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "tabname", "procname", "trigname")
		if name == "" {
			continue
		}
		items = append(items, ProgrammableObjectMeta{Kind: kind, Schema: strings.TrimSpace(dbName), Name: name, TableName: progRowValue(row, "table_name")})
	}
	return items, nil
}

func loadGBase8sProgrammableDDL(_ context.Context, database db.Database, dbName string, obj ProgrammableObjectMeta) (string, error) {
	ddl, err := database.GetCreateStatement(dbName, obj.Name)
	if err != nil {
		return "", fmt.Errorf("load gbase8s %s %s DDL: %w", obj.Kind, obj.Name, err)
	}
	trimmed := strings.TrimSpace(ddl)
	if trimmed == "" {
		return "", fmt.Errorf("gbase8s %s %s returned empty DDL", obj.Kind, obj.Name)
	}
	return trimmed, nil
}

// --- InterSystems IRIS / Caché ---

func listIRISProgrammableObjects(ctx context.Context, database db.Database, schema string, kind ProgrammableObjectKind) ([]ProgrammableObjectMeta, error) {
	filter := "SUBSTRING(TABLE_SCHEMA, 1, 1) <> '%' AND TABLE_SCHEMA <> 'INFORMATION_SCHEMA'"
	if s := strings.TrimSpace(schema); s != "" {
		filter = fmt.Sprintf("TABLE_SCHEMA = '%s'", progEscapeLiteral(s))
	}
	switch kind {
	case ProgrammableKindView:
		query := fmt.Sprintf("SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS object_name, VIEW_DEFINITION AS definition FROM INFORMATION_SCHEMA.VIEWS WHERE %s ORDER BY TABLE_SCHEMA, TABLE_NAME", filter)
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			return nil, fmt.Errorf("list iris views: %w", err)
		}
		items := make([]ProgrammableObjectMeta, 0, len(rows))
		for _, row := range rows {
			name := progRowValue(row, "object_name", "table_name")
			if name == "" {
				continue
			}
			rowSchema := progRowValue(row, "schema_name", "table_schema")
			def := strings.TrimSpace(progRowRawValue(row, "definition", "view_definition"))
			if def != "" && looksLikeSelectBody(def) {
				def = fmt.Sprintf("CREATE VIEW %s AS %s", progQuoteQualified("iris", rowSchema, name), strings.TrimSuffix(def, ";"))
			}
			items = append(items, ProgrammableObjectMeta{Kind: kind, Schema: rowSchema, Name: name, Definition: def})
		}
		return items, nil
	case ProgrammableKindFunction, ProgrammableKindProcedure:
		rFilter := "SUBSTRING(ROUTINE_SCHEMA, 1, 1) <> '%' AND ROUTINE_SCHEMA <> 'INFORMATION_SCHEMA'"
		if s := strings.TrimSpace(schema); s != "" {
			rFilter = fmt.Sprintf("ROUTINE_SCHEMA = '%s'", progEscapeLiteral(s))
		}
		rType := "PROCEDURE"
		if kind == ProgrammableKindFunction {
			rType = "FUNCTION"
		}
		query := fmt.Sprintf("SELECT ROUTINE_SCHEMA AS schema_name, ROUTINE_NAME AS object_name, ROUTINE_DEFINITION AS definition FROM INFORMATION_SCHEMA.ROUTINES WHERE ROUTINE_TYPE = '%s' AND %s ORDER BY ROUTINE_SCHEMA, ROUTINE_NAME", rType, rFilter)
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			if ctxErr := ctx.Err(); ctxErr != nil {
				return nil, ctxErr
			}
			return nil, nil
		}
		items := buildGenericMetaList(rows, kind, "")
		for i := range items {
			if items[i].Definition != "" && !startsWithCreateDDL(items[i].Definition) {
				items[i].Definition = ""
			}
		}
		return items, nil
	case ProgrammableKindTrigger:
		tFilter := "SUBSTRING(TRIGGER_SCHEMA, 1, 1) <> '%' AND TRIGGER_SCHEMA <> 'INFORMATION_SCHEMA'"
		if s := strings.TrimSpace(schema); s != "" {
			tFilter = fmt.Sprintf("TRIGGER_SCHEMA = '%s'", progEscapeLiteral(s))
		}
		query := fmt.Sprintf(
			"SELECT TRIGGER_SCHEMA AS schema_name, TRIGGER_NAME AS object_name, EVENT_OBJECT_SCHEMA AS table_schema, EVENT_OBJECT_TABLE AS table_name, ACTION_TIMING, EVENT_MANIPULATION, ACTION_ORIENTATION, ACTION_STATEMENT AS definition FROM INFORMATION_SCHEMA.TRIGGERS WHERE %s ORDER BY TRIGGER_SCHEMA, TRIGGER_NAME",
			tFilter,
		)
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			if ctxErr := ctx.Err(); ctxErr != nil {
				return nil, ctxErr
			}
			return nil, nil
		}
		items := make([]ProgrammableObjectMeta, 0, len(rows))
		for _, row := range rows {
			name := progRowValue(row, "object_name", "trigger_name", "name")
			if name == "" {
				continue
			}
			rowSchema := progRowValue(row, "schema_name", "trigger_schema")
			tableSchema := progRowValue(row, "table_schema", "event_object_schema")
			tableName := progRowValue(row, "table_name", "event_object_table")
			rawStmt := strings.TrimSpace(progRowRawValue(row, "definition", "action_statement"))
			ddl := ""
			if startsWithCreateDDL(rawStmt) {
				ddl = rawStmt
			} else {
				ddl = synthesizeANSITriggerDDL("iris", row, rowSchema, name)
			}
			items = append(items, ProgrammableObjectMeta{
				Kind:        ProgrammableKindTrigger,
				Schema:      rowSchema,
				Name:        name,
				TableSchema: tableSchema,
				TableName:   tableName,
				Definition:  ddl,
			})
		}
		return items, nil
	default:
		return nil, nil
	}
}

func synthesizeANSITriggerDDL(dialect string, row map[string]interface{}, fallbackSchema, fallbackName string) string {
	triggerSchema := progRowValue(row, "schema_name", "trigger_schema")
	if triggerSchema == "" {
		triggerSchema = fallbackSchema
	}
	triggerName := progRowValue(row, "object_name", "trigger_name", "name")
	if triggerName == "" {
		triggerName = fallbackName
	}
	tableSchema := progRowValue(row, "table_schema", "event_object_schema")
	if tableSchema == "" {
		tableSchema = triggerSchema
	}
	tableName := progRowValue(row, "table_name", "event_object_table")
	timing := strings.ToUpper(progRowValue(row, "action_timing"))
	event := strings.ToUpper(progRowValue(row, "event_manipulation"))
	orientation := strings.ToUpper(progRowValue(row, "action_orientation"))
	if orientation == "" {
		orientation = "ROW"
	}
	stmt := strings.TrimSpace(progRowRawValue(row, "definition", "action_statement"))
	if timing == "" || event == "" || tableName == "" || stmt == "" {
		return ""
	}
	return fmt.Sprintf(
		"CREATE TRIGGER %s %s %s ON %s FOR EACH %s %s",
		progQuoteQualified(dialect, triggerSchema, triggerName),
		timing,
		event,
		progQuoteQualified(dialect, tableSchema, tableName),
		orientation,
		stmt,
	)
}

func loadIRISProgrammableDDL(_ context.Context, _ db.Database, obj ProgrammableObjectMeta) (string, error) {
	if trimmed := strings.TrimSpace(obj.Definition); trimmed != "" && startsWithCreateDDL(trimmed) {
		return trimmed, nil
	}
	return "", fmt.Errorf("iris %s %s metadata does not provide a complete CREATE DDL statement", obj.Kind, obj.QualifiedName())
}

// --- Trino / Presto ---

func listTrinoProgrammableObjects(ctx context.Context, database db.Database, dbName, schema string, kind ProgrammableObjectKind) ([]ProgrammableObjectMeta, error) {
	if kind != ProgrammableKindView {
		return nil, nil
	}
	catalog := ""
	resolvedSchema := strings.TrimSpace(schema)
	trimmedDB := strings.TrimSpace(dbName)
	if trimmedDB != "" {
		if cat, sch, ok := strings.Cut(trimmedDB, "."); ok {
			catalog = strings.TrimSpace(cat)
			if resolvedSchema == "" {
				resolvedSchema = strings.TrimSpace(sch)
			}
		} else {
			catalog = trimmedDB
		}
	}
	where := "table_schema NOT IN ('information_schema', 'system')"
	if resolvedSchema != "" {
		where = fmt.Sprintf("table_schema = '%s'", progEscapeLiteral(resolvedSchema))
	}
	infoSchemaViews := "information_schema.views"
	if catalog != "" {
		infoSchemaViews = progQuoteIdent("trino", catalog) + ".information_schema.views"
	}
	query := fmt.Sprintf("SELECT table_schema AS schema_name, table_name AS object_name, view_definition AS definition FROM %s WHERE %s ORDER BY table_schema, table_name", infoSchemaViews, where)
	rows, _, err := querySyncDatabaseContext(ctx, database, query)
	if err != nil {
		return nil, fmt.Errorf("list trino views: %w", err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "table_name")
		if name == "" {
			continue
		}
		rowSchema := progRowValue(row, "schema_name", "table_schema")
		def := strings.TrimSpace(progRowRawValue(row, "definition", "view_definition"))
		if def != "" && looksLikeSelectBody(def) {
			viewRef := progQuoteQualified("trino", rowSchema, name)
			if catalog != "" && rowSchema != "" {
				viewRef = progQuoteIdent("trino", catalog) + "." + viewRef
			}
			def = fmt.Sprintf("CREATE OR REPLACE VIEW %s AS %s", viewRef, strings.TrimSuffix(def, ";"))
		}
		items = append(items, ProgrammableObjectMeta{Kind: kind, Schema: rowSchema, Name: name, Definition: def})
	}
	return items, nil
}

func loadTrinoProgrammableDDL(ctx context.Context, database db.Database, dbName string, obj ProgrammableObjectMeta) (string, error) {
	ref := progQuoteQualified("trino", obj.Schema, obj.Name)
	trimmedDB := strings.TrimSpace(dbName)
	if trimmedDB != "" && obj.Schema != "" {
		catalog := trimmedDB
		if cat, _, ok := strings.Cut(trimmedDB, "."); ok {
			catalog = strings.TrimSpace(cat)
		}
		if catalog != "" {
			ref = progQuoteIdent("trino", catalog) + "." + ref
		}
	}
	rows, _, err := querySyncDatabaseContext(ctx, database, "SHOW CREATE VIEW "+ref)
	if err != nil || len(rows) == 0 {
		if err != nil {
			return "", fmt.Errorf("load trino view %s DDL: %w", obj.QualifiedName(), err)
		}
		return "", fmt.Errorf("trino view %s definition not found", obj.QualifiedName())
	}
	ddl := strings.TrimSpace(progRowRawValue(rows[0], "create view", "ddl"))
	if ddl == "" {
		ddl = progFirstNonEmptyCell(rows[0])
	}
	if ddl == "" {
		return "", fmt.Errorf("trino view %s returned empty DDL", obj.QualifiedName())
	}
	return ddl, nil
}

// --- QuestDB ---

func listQuestDBProgrammableObjects(ctx context.Context, database db.Database, kind ProgrammableObjectKind) ([]ProgrammableObjectMeta, error) {
	var queries []string
	switch kind {
	case ProgrammableKindView:
		queries = []string{"SELECT view_name AS object_name FROM views() ORDER BY view_name"}
	case ProgrammableKindMaterializedView:
		queries = []string{"SELECT view_name AS object_name FROM materialized_views() ORDER BY view_name"}
	default:
		return nil, nil
	}
	rows, err := progRunCandidateQueries(ctx, database, queries)
	if err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return nil, ctxErr
		}
		return nil, nil
	}
	return buildGenericMetaList(rows, kind, ""), nil
}

func loadQuestDBProgrammableDDL(ctx context.Context, database db.Database, obj ProgrammableObjectMeta) (string, error) {
	stmt := "SHOW CREATE VIEW " + progQuoteIdent("questdb", obj.Name)
	if obj.Kind == ProgrammableKindMaterializedView {
		stmt = "SHOW CREATE MATERIALIZED VIEW " + progQuoteIdent("questdb", obj.Name)
	}
	rows, _, err := querySyncDatabaseContext(ctx, database, stmt)
	if err != nil || len(rows) == 0 {
		if err != nil {
			return "", fmt.Errorf("load questdb %s %s DDL: %w", obj.Kind, obj.Name, err)
		}
		return "", fmt.Errorf("questdb %s %s definition not found", obj.Kind, obj.Name)
	}
	ddl := strings.TrimSpace(progRowRawValue(rows[0], "ddl", "create_statement"))
	if ddl == "" {
		ddl = progFirstNonEmptyCell(rows[0])
	}
	if ddl == "" {
		return "", fmt.Errorf("questdb %s %s returned empty DDL", obj.Kind, obj.Name)
	}
	return ddl, nil
}

// --- Generic SQL Fallback (custom / future drivers) ---

func listGenericSQLProgrammableObjects(
	ctx context.Context,
	database db.Database,
	dialect string,
	dbName string,
	schema string,
	kind ProgrammableObjectKind,
) ([]ProgrammableObjectMeta, error) {
	scope := strings.TrimSpace(schema)
	if scope == "" {
		scope = strings.TrimSpace(dbName)
	}
	switch kind {
	case ProgrammableKindView:
		query := "SELECT table_schema AS schema_name, table_name AS object_name, view_definition AS definition FROM information_schema.views"
		if scope != "" {
			query += fmt.Sprintf(" WHERE table_schema = '%s'", progEscapeLiteral(scope))
		}
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			return nil, fmt.Errorf("list %s views: %w", dialect, err)
		}
		items := buildGenericMetaList(rows, kind, scope)
		for i := range items {
			if looksLikeSelectBody(items[i].Definition) {
				items[i].Definition = fmt.Sprintf("CREATE VIEW %s AS %s", progQuoteQualified(dialect, items[i].Schema, items[i].Name), strings.TrimSuffix(items[i].Definition, ";"))
			}
		}
		return items, nil
	case ProgrammableKindFunction, ProgrammableKindProcedure:
		rType := "PROCEDURE"
		if kind == ProgrammableKindFunction {
			rType = "FUNCTION"
		}
		query := fmt.Sprintf("SELECT routine_schema AS schema_name, routine_name AS object_name, routine_definition AS definition FROM information_schema.routines WHERE routine_type = '%s'", rType)
		if scope != "" {
			query += fmt.Sprintf(" AND routine_schema = '%s'", progEscapeLiteral(scope))
		}
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			if ctxErr := ctx.Err(); ctxErr != nil {
				return nil, ctxErr
			}
			return nil, nil
		}
		items := buildGenericMetaList(rows, kind, scope)
		for i := range items {
			if items[i].Definition != "" && !startsWithCreateDDL(items[i].Definition) {
				items[i].Definition = ""
			}
		}
		return items, nil
	case ProgrammableKindTrigger:
		query := "SELECT trigger_schema AS schema_name, trigger_name AS object_name, event_object_schema AS table_schema, event_object_table AS table_name, action_timing, event_manipulation, action_orientation, action_statement AS definition FROM information_schema.triggers"
		if scope != "" {
			query += fmt.Sprintf(" WHERE trigger_schema = '%s'", progEscapeLiteral(scope))
		}
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			if ctxErr := ctx.Err(); ctxErr != nil {
				return nil, ctxErr
			}
			return nil, nil
		}
		items := make([]ProgrammableObjectMeta, 0, len(rows))
		for _, row := range rows {
			name := progRowValue(row, "object_name", "trigger_name", "name")
			if name == "" {
				continue
			}
			rowSchema := progRowValue(row, "schema_name", "trigger_schema")
			if rowSchema == "" {
				rowSchema = scope
			}
			rawStmt := strings.TrimSpace(progRowRawValue(row, "definition", "action_statement"))
			ddl := ""
			if startsWithCreateDDL(rawStmt) {
				ddl = rawStmt
			} else {
				ddl = synthesizeANSITriggerDDL(dialect, row, rowSchema, name)
			}
			items = append(items, ProgrammableObjectMeta{
				Kind:        ProgrammableKindTrigger,
				Schema:      rowSchema,
				Name:        name,
				TableSchema: progRowValue(row, "table_schema", "event_object_schema"),
				TableName:   progRowValue(row, "table_name", "event_object_table"),
				Definition:  ddl,
			})
		}
		return items, nil
	default:
		return nil, nil
	}
}

func loadGenericSQLProgrammableDDL(_ context.Context, database db.Database, _ string, dbName string, obj ProgrammableObjectMeta) (string, error) {
	if trimmed := strings.TrimSpace(obj.Definition); trimmed != "" && startsWithCreateDDL(trimmed) {
		return trimmed, nil
	}
	ddl, err := database.GetCreateStatement(dbName, obj.QualifiedName())
	if err != nil {
		return "", err
	}
	trimmed := strings.TrimSpace(ddl)
	if !startsWithCreateDDL(trimmed) {
		return "", fmt.Errorf("%s %s metadata does not provide a complete CREATE DDL statement", obj.Kind, obj.QualifiedName())
	}
	return trimmed, nil
}

func buildGenericMetaList(rows []map[string]interface{}, kind ProgrammableObjectKind, fallbackSchema string) []ProgrammableObjectMeta {
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "view_name", "table_name", "routine_name", "trigger_name", "name")
		if name == "" {
			continue
		}
		schema := progRowValue(row, "schema_name", "table_schema", "routine_schema", "trigger_schema")
		if schema == "" {
			schema = fallbackSchema
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:       kind,
			Schema:     schema,
			Name:       name,
			TableName:  progRowValue(row, "table_name", "event_object_table"),
			Definition: strings.TrimSpace(progRowRawValue(row, "definition", "view_definition", "routine_definition", "action_statement")),
		})
	}
	return items
}
