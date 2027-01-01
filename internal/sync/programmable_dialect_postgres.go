package sync

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/db"
)

func pgSchemaFilterClause(alias, schema string) string {
	trimmed := strings.TrimSpace(schema)
	if trimmed != "" {
		return fmt.Sprintf("%s.nspname = '%s'", alias, progEscapeLiteral(trimmed))
	}
	return fmt.Sprintf("%s.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') AND %s.nspname NOT LIKE 'pg\\_%%' ESCAPE '\\'", alias, alias)
}

func listPostgresFamilyProgrammableObjects(
	ctx context.Context,
	database db.Database,
	dialect string,
	schema string,
	kind ProgrammableObjectKind,
) ([]ProgrammableObjectMeta, error) {
	switch kind {
	case ProgrammableKindView:
		return listPostgresFamilyViews(ctx, database, dialect, schema, "v", ProgrammableKindView)
	case ProgrammableKindMaterializedView:
		return listPostgresFamilyViews(ctx, database, dialect, schema, "m", ProgrammableKindMaterializedView)
	case ProgrammableKindFunction:
		return listPostgresFamilyRoutines(ctx, database, dialect, schema, "f", ProgrammableKindFunction)
	case ProgrammableKindProcedure:
		return listPostgresFamilyRoutines(ctx, database, dialect, schema, "p", ProgrammableKindProcedure)
	case ProgrammableKindTrigger:
		return listPostgresFamilyTriggers(ctx, database, dialect, schema)
	default:
		return nil, nil
	}
}

func listPostgresFamilyViews(
	ctx context.Context,
	database db.Database,
	dialect string,
	schema string,
	relkind string,
	kind ProgrammableObjectKind,
) ([]ProgrammableObjectMeta, error) {
	extFilter := ""
	if progHidesExtensionViews(dialect) {
		extFilter = " AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')"
	}
	query := fmt.Sprintf(`SELECT n.nspname AS schema_name, c.relname AS object_name, pg_catalog.pg_get_viewdef(c.oid, true) AS definition
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = '%s'
  AND %s%s
ORDER BY n.nspname, c.relname`, relkind, pgSchemaFilterClause("n", schema), extFilter)

	fallback := fmt.Sprintf(`SELECT n.nspname AS schema_name, c.relname AS object_name
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = '%s'
  AND %s%s
ORDER BY n.nspname, c.relname`, relkind, pgSchemaFilterClause("n", schema), extFilter)

	rows, err := progRunCandidateQueries(ctx, database, []string{query, fallback})
	if err != nil {
		return nil, fmt.Errorf("list %s %s: %w", dialect, kind, err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "relname", "table_name", "viewname")
		if name == "" {
			continue
		}
		rowSchema := progRowValue(row, "schema_name", "nspname", "schemaname")
		if rowSchema == "" {
			rowSchema = "public"
		}
		def := strings.TrimSpace(progRowRawValue(row, "definition", "pg_get_viewdef"))
		if def != "" && looksLikeSelectBody(def) {
			if kind == ProgrammableKindMaterializedView {
				def = fmt.Sprintf("CREATE MATERIALIZED VIEW %s AS\n%s", progQuoteQualified("postgres", rowSchema, name), strings.TrimSuffix(def, ";"))
			} else {
				def = fmt.Sprintf("CREATE OR REPLACE VIEW %s AS\n%s", progQuoteQualified("postgres", rowSchema, name), strings.TrimSuffix(def, ";"))
			}
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:       kind,
			Schema:     rowSchema,
			Name:       name,
			Definition: def,
		})
	}
	return items, nil
}

func listPostgresFamilyRoutines(
	ctx context.Context,
	database db.Database,
	dialect string,
	schema string,
	prokind string,
	kind ProgrammableObjectKind,
) ([]ProgrammableObjectMeta, error) {
	extFilter := ""
	if progHidesExtensionRoutines(dialect) {
		extFilter = " AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')"
	}
	modernQuery := fmt.Sprintf(`SELECT n.nspname AS schema_name,
	p.proname AS object_name,
	pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_args,
	pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE p.prokind = '%s'
  AND %s%s
ORDER BY n.nspname, p.proname, identity_args`, prokind, pgSchemaFilterClause("n", schema), extFilter)

	modernListOnly := fmt.Sprintf(`SELECT n.nspname AS schema_name,
	p.proname AS object_name,
	pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_args
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE p.prokind = '%s'
  AND %s%s
ORDER BY n.nspname, p.proname, identity_args`, prokind, pgSchemaFilterClause("n", schema), extFilter)

	queries := []string{modernQuery, modernListOnly}
	// PostgreSQL < 11 / GBase 8c (PG 9.2 kernel) has no prokind column; only functions exist there.
	if prokind == "f" {
		legacyQuery := fmt.Sprintf(`SELECT n.nspname AS schema_name,
	p.proname AS object_name,
	pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_args,
	pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE NOT p.proisagg AND NOT p.proiswindow
  AND %s%s
ORDER BY n.nspname, p.proname, identity_args`, pgSchemaFilterClause("n", schema), extFilter)
		queries = append(queries, legacyQuery)
	}

	rows, err := progRunCandidateQueries(ctx, database, queries)
	if err != nil {
		if prokind == "p" && isPGColumnMissingError(err, "prokind") {
			return nil, nil
		}
		return nil, fmt.Errorf("list %s %s: %w", dialect, kind, err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "proname", "routine_name")
		if name == "" {
			continue
		}
		rowSchema := progRowValue(row, "schema_name", "nspname", "routine_schema")
		if rowSchema == "" {
			rowSchema = "public"
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:         kind,
			Schema:       rowSchema,
			Name:         name,
			IdentityArgs: progRowValue(row, "identity_args"),
			Definition:   strings.TrimSpace(progRowRawValue(row, "definition", "pg_get_functiondef")),
		})
	}
	return items, nil
}

func isPGColumnMissingError(err error, column string) bool {
	if err == nil {
		return false
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, strings.ToLower(column)) &&
		(strings.Contains(lower, "does not exist") || strings.Contains(lower, "undefined") || strings.Contains(lower, "42703"))
}

func listPostgresFamilyTriggers(
	ctx context.Context,
	database db.Database,
	dialect string,
	schema string,
) ([]ProgrammableObjectMeta, error) {
	query := fmt.Sprintf(`SELECT n.nspname AS schema_name,
	c.relname AS table_name,
	t.tgname AS object_name,
	pg_catalog.pg_get_triggerdef(t.oid, true) AS definition
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal
  AND %s
ORDER BY n.nspname, c.relname, t.tgname`, pgSchemaFilterClause("n", schema))

	rows, _, err := querySyncDatabaseContext(ctx, database, query)
	if err != nil {
		return nil, fmt.Errorf("list %s triggers: %w", dialect, err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "tgname", "trigger_name")
		if name == "" {
			continue
		}
		rowSchema := progRowValue(row, "schema_name", "nspname")
		if rowSchema == "" {
			rowSchema = "public"
		}
		tableName := progRowValue(row, "table_name", "relname")
		items = append(items, ProgrammableObjectMeta{
			Kind:        ProgrammableKindTrigger,
			Schema:      rowSchema,
			Name:        name,
			TableSchema: rowSchema,
			TableName:   tableName,
			Definition:  strings.TrimSpace(progRowRawValue(row, "definition", "pg_get_triggerdef")),
		})
	}
	return items, nil
}

func loadPostgresFamilyProgrammableDDL(
	ctx context.Context,
	database db.Database,
	dialect string,
	obj ProgrammableObjectMeta,
) (string, error) {
	schema := strings.TrimSpace(obj.Schema)
	if schema == "" {
		schema = "public"
	}
	switch obj.Kind {
	case ProgrammableKindView, ProgrammableKindMaterializedView:
		regClass := progEscapeLiteral(progQuoteQualified("postgres", schema, obj.Name))
		rows, _, err := querySyncDatabaseContext(ctx, database, fmt.Sprintf("SELECT pg_catalog.pg_get_viewdef('%s'::regclass, true) AS definition", regClass))
		if err != nil {
			return "", fmt.Errorf("load %s view %s DDL: %w", dialect, obj.QualifiedName(), err)
		}
		if len(rows) == 0 {
			return "", fmt.Errorf("view %s definition not found", obj.QualifiedName())
		}
		body := strings.TrimSpace(progRowRawValue(rows[0], "definition", "pg_get_viewdef"))
		if body == "" {
			return "", fmt.Errorf("view %s returned empty DDL", obj.QualifiedName())
		}
		if looksLikeSelectBody(body) {
			if obj.Kind == ProgrammableKindMaterializedView {
				return fmt.Sprintf("CREATE MATERIALIZED VIEW %s AS\n%s", progQuoteQualified("postgres", schema, obj.Name), strings.TrimSuffix(body, ";")), nil
			}
			return fmt.Sprintf("CREATE OR REPLACE VIEW %s AS\n%s", progQuoteQualified("postgres", schema, obj.Name), strings.TrimSuffix(body, ";")), nil
		}
		return body, nil

	case ProgrammableKindFunction, ProgrammableKindProcedure:
		prokind := "f"
		if obj.Kind == ProgrammableKindProcedure {
			prokind = "p"
		}
		escapedSchema := progEscapeLiteral(schema)
		escapedName := progEscapeLiteral(obj.Name)
		escapedArgs := progEscapeLiteral(obj.IdentityArgs)
		queries := []string{
			fmt.Sprintf(`SELECT pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = '%s' AND p.proname = '%s' AND p.prokind = '%s'
  AND pg_catalog.pg_get_function_identity_arguments(p.oid) = '%s'
LIMIT 1`, escapedSchema, escapedName, prokind, escapedArgs),
			fmt.Sprintf(`SELECT pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = '%s' AND p.proname = '%s'
  AND pg_catalog.pg_get_function_identity_arguments(p.oid) = '%s'
LIMIT 1`, escapedSchema, escapedName, escapedArgs),
			fmt.Sprintf(`SELECT pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = '%s' AND p.proname = '%s'
ORDER BY pg_catalog.pg_get_function_identity_arguments(p.oid)
LIMIT 1`, escapedSchema, escapedName),
		}
		rows, err := progRunCandidateNonEmptyQueries(ctx, database, queries)
		if err != nil {
			return "", fmt.Errorf("load %s routine %s DDL: %w", dialect, obj.DisplayName(), err)
		}
		if len(rows) == 0 {
			return "", fmt.Errorf("routine %s definition not found", obj.DisplayName())
		}
		ddl := strings.TrimSpace(progRowRawValue(rows[0], "definition", "pg_get_functiondef"))
		if ddl == "" {
			return "", fmt.Errorf("routine %s returned empty DDL", obj.DisplayName())
		}
		return ddl, nil

	case ProgrammableKindTrigger:
		tableFilter := ""
		if strings.TrimSpace(obj.TableName) != "" {
			tableFilter = fmt.Sprintf(" AND c.relname = '%s'", progEscapeLiteral(obj.TableName))
		}
		query := fmt.Sprintf(`SELECT pg_catalog.pg_get_triggerdef(t.oid, true) AS definition
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal AND n.nspname = '%s' AND t.tgname = '%s'%s
LIMIT 1`, progEscapeLiteral(schema), progEscapeLiteral(obj.Name), tableFilter)
		rows, _, err := querySyncDatabaseContext(ctx, database, query)
		if err != nil {
			return "", fmt.Errorf("load %s trigger %s DDL: %w", dialect, obj.QualifiedName(), err)
		}
		if len(rows) == 0 {
			return "", fmt.Errorf("trigger %s definition not found", obj.QualifiedName())
		}
		ddl := strings.TrimSpace(progRowRawValue(rows[0], "definition", "pg_get_triggerdef"))
		if ddl == "" {
			return "", fmt.Errorf("trigger %s returned empty DDL", obj.QualifiedName())
		}
		return ddl, nil
	default:
		return "", fmt.Errorf("unsupported object kind %s", obj.Kind)
	}
}
