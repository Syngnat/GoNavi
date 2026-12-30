package sync

import (
	"context"
	"fmt"
	"regexp"
	"strings"

	"GoNavi-Wails/internal/db"
)

var oracleTriggerEnableTailPattern = regexp.MustCompile(`(?is)\r?\n\s*ALTER\s+TRIGGER\s+[^\r\n]+?\s+(?:ENABLE|DISABLE)\s*;?\s*$`)

func oracleOwnerName(dbName, schema string) string {
	if s := strings.TrimSpace(schema); s != "" {
		return strings.ToUpper(s)
	}
	if d := strings.TrimSpace(dbName); d != "" {
		return strings.ToUpper(d)
	}
	return ""
}

func listOracleFamilyProgrammableObjects(
	ctx context.Context,
	database db.Database,
	dialect string,
	dbName string,
	schema string,
	kind ProgrammableObjectKind,
) ([]ProgrammableObjectMeta, error) {
	owner := oracleOwnerName(dbName, schema)
	escapedOwner := progEscapeLiteral(owner)

	switch kind {
	case ProgrammableKindView:
		var queries []string
		if owner != "" {
			queries = []string{
				fmt.Sprintf("SELECT OWNER AS schema_name, VIEW_NAME AS object_name FROM ALL_VIEWS WHERE OWNER = '%s' ORDER BY VIEW_NAME", escapedOwner),
			}
		} else {
			queries = []string{
				"SELECT USER AS schema_name, VIEW_NAME AS object_name FROM USER_VIEWS ORDER BY VIEW_NAME",
			}
		}
		rows, err := progRunCandidateQueries(ctx, database, queries)
		if err != nil {
			return nil, fmt.Errorf("list %s views: %w", dialect, err)
		}
		return buildOracleMetaList(rows, kind, owner), nil

	case ProgrammableKindMaterializedView:
		var queries []string
		if owner != "" {
			queries = []string{
				fmt.Sprintf("SELECT OWNER AS schema_name, MVIEW_NAME AS object_name FROM ALL_MVIEWS WHERE OWNER = '%s' ORDER BY MVIEW_NAME", escapedOwner),
			}
		} else {
			queries = []string{
				"SELECT USER AS schema_name, MVIEW_NAME AS object_name FROM USER_MVIEWS ORDER BY MVIEW_NAME",
			}
		}
		rows, err := progRunCandidateQueries(ctx, database, queries)
		if err != nil {
			// Dameng / YashanDB editions without ALL_MVIEWS degrade gracefully.
			return nil, nil
		}
		return buildOracleMetaList(rows, kind, owner), nil

	case ProgrammableKindFunction, ProgrammableKindProcedure:
		typePredicate := "OBJECT_TYPE = 'PROCEDURE'"
		if kind == ProgrammableKindFunction {
			if dialect == "yashandb" {
				typePredicate = "OBJECT_TYPE IN ('FUNCTION', 'UDF')"
			} else {
				typePredicate = "OBJECT_TYPE = 'FUNCTION'"
			}
		}
		var queries []string
		if owner != "" {
			queries = []string{
				fmt.Sprintf("SELECT OWNER AS schema_name, OBJECT_NAME AS object_name FROM ALL_OBJECTS WHERE OWNER = '%s' AND %s ORDER BY OBJECT_NAME", escapedOwner, typePredicate),
			}
		} else {
			queries = []string{
				fmt.Sprintf("SELECT USER AS schema_name, OBJECT_NAME AS object_name FROM USER_OBJECTS WHERE %s ORDER BY OBJECT_NAME", typePredicate),
			}
		}
		rows, err := progRunCandidateQueries(ctx, database, queries)
		if err != nil {
			return nil, fmt.Errorf("list %s %s: %w", dialect, kind, err)
		}
		return buildOracleMetaList(rows, kind, owner), nil

	case ProgrammableKindTrigger:
		var queries []string
		if owner != "" {
			queries = []string{
				fmt.Sprintf("SELECT OWNER AS schema_name, TRIGGER_NAME AS object_name, TABLE_OWNER AS table_schema, TABLE_NAME AS table_name FROM ALL_TRIGGERS WHERE OWNER = '%s' ORDER BY TABLE_NAME, TRIGGER_NAME", escapedOwner),
			}
		} else {
			queries = []string{
				"SELECT USER AS schema_name, TRIGGER_NAME AS object_name, TABLE_OWNER AS table_schema, TABLE_NAME AS table_name FROM USER_TRIGGERS ORDER BY TABLE_NAME, TRIGGER_NAME",
			}
		}
		rows, err := progRunCandidateQueries(ctx, database, queries)
		if err != nil {
			return nil, fmt.Errorf("list %s triggers: %w", dialect, err)
		}
		items := make([]ProgrammableObjectMeta, 0, len(rows))
		for _, row := range rows {
			name := progRowValue(row, "object_name", "trigger_name", "name")
			if name == "" {
				continue
			}
			rowOwner := progRowValue(row, "schema_name", "owner")
			if rowOwner == "" {
				rowOwner = owner
			}
			items = append(items, ProgrammableObjectMeta{
				Kind:        ProgrammableKindTrigger,
				Schema:      rowOwner,
				Name:        name,
				TableSchema: progRowValue(row, "table_schema", "table_owner"),
				TableName:   progRowValue(row, "table_name"),
			})
		}
		return items, nil
	default:
		return nil, nil
	}
}

func buildOracleMetaList(rows []map[string]interface{}, kind ProgrammableObjectKind, fallbackOwner string) []ProgrammableObjectMeta {
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "view_name", "mview_name", "name")
		if name == "" {
			continue
		}
		rowOwner := progRowValue(row, "schema_name", "owner")
		if rowOwner == "" {
			rowOwner = fallbackOwner
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:   kind,
			Schema: rowOwner,
			Name:   name,
		})
	}
	return items
}

func oracleNameCandidates(name string) []string {
	exact := strings.TrimSpace(name)
	if exact == "" {
		return nil
	}
	escapedExact := progEscapeLiteral(exact)
	upper := strings.ToUpper(exact)
	if upper == exact {
		return []string{escapedExact}
	}
	return []string{escapedExact, progEscapeLiteral(upper)}
}

func loadOracleFamilyProgrammableDDL(
	ctx context.Context,
	database db.Database,
	dialect string,
	dbName string,
	obj ProgrammableObjectMeta,
) (string, error) {
	owner := strings.TrimSpace(obj.Schema)
	if owner == "" {
		owner = oracleOwnerName(dbName, obj.Schema)
	}
	escapedOwner := progEscapeLiteral(owner)
	nameCandidates := oracleNameCandidates(obj.Name)
	if len(nameCandidates) == 0 {
		return "", fmt.Errorf("%s %s name is empty", dialect, obj.Kind)
	}
	if dialect == "yashandb" {
		return loadYashanProgrammableDDL(ctx, database, owner, escapedOwner, nameCandidates, obj)
	}
	switch obj.Kind {
	case ProgrammableKindView:
		return loadOracleViewDDL(ctx, database, dialect, owner, escapedOwner, nameCandidates, obj)
	case ProgrammableKindMaterializedView:
		rows, err := progRunCandidateNonEmptyQueries(ctx, database, buildOracleGetDDLQueries("MATERIALIZED_VIEW", escapedOwner, nameCandidates))
		if err != nil || len(rows) == 0 {
			if err != nil {
				return "", fmt.Errorf("load %s materialized view %s DDL: %w", dialect, obj.QualifiedName(), err)
			}
			return "", fmt.Errorf("materialized view %s definition not found", obj.QualifiedName())
		}
		ddl := strings.TrimSpace(progRowRawValue(rows[0], "ddl"))
		if ddl == "" {
			return "", fmt.Errorf("materialized view %s returned empty DDL", obj.QualifiedName())
		}
		return ddl, nil
	case ProgrammableKindFunction, ProgrammableKindProcedure:
		return loadOracleRoutineDDL(ctx, database, dialect, owner, escapedOwner, nameCandidates, obj)
	case ProgrammableKindTrigger:
		return loadOracleTriggerDDL(ctx, database, dialect, owner, escapedOwner, nameCandidates, obj)
	default:
		return "", fmt.Errorf("unsupported object kind %s", obj.Kind)
	}
}

func loadYashanProgrammableDDL(
	ctx context.Context,
	database db.Database,
	owner, escapedOwner string,
	nameCandidates []string,
	obj ProgrammableObjectMeta,
) (string, error) {
	// YashanDB stores routine/trigger/view DDL cleanly through DBMS_METADATA.GET_DDL (ALL_SOURCE has no LINE column).
	ddlType := oracleDBMSMetadataType(obj.Kind)
	ownerExpr := "USER"
	if owner != "" {
		ownerExpr = "'" + escapedOwner + "'"
	}
	queries := make([]string, 0, len(nameCandidates))
	for _, cand := range nameCandidates {
		queries = append(queries, fmt.Sprintf("SELECT DBMS_METADATA.GET_DDL('%s', '%s', %s) AS ddl FROM DUAL", ddlType, cand, ownerExpr))
	}
	rows, err := progRunCandidateNonEmptyQueries(ctx, database, queries)
	if err != nil {
		return "", fmt.Errorf("load yashandb %s %s DDL: %w", obj.Kind, obj.QualifiedName(), err)
	}
	if len(rows) == 0 {
		return "", fmt.Errorf("yashandb %s %s definition not found", obj.Kind, obj.QualifiedName())
	}
	ddl := strings.TrimSpace(progRowRawValue(rows[0], "ddl"))
	if obj.Kind == ProgrammableKindTrigger {
		ddl = strings.TrimSpace(oracleTriggerEnableTailPattern.ReplaceAllString(ddl, ""))
	}
	if ddl == "" {
		return "", fmt.Errorf("yashandb %s %s returned empty DDL", obj.Kind, obj.QualifiedName())
	}
	return ddl, nil
}

func loadOracleViewDDL(
	ctx context.Context,
	database db.Database,
	dialect, owner, escapedOwner string,
	nameCandidates []string,
	obj ProgrammableObjectMeta,
) (string, error) {
	queries := buildOracleGetDDLQueries("VIEW", escapedOwner, nameCandidates)
	for _, cand := range nameCandidates {
		if owner != "" {
			queries = append(queries, fmt.Sprintf("SELECT TEXT AS ddl FROM ALL_VIEWS WHERE OWNER = '%s' AND VIEW_NAME = '%s'", escapedOwner, cand))
		} else {
			queries = append(queries, fmt.Sprintf("SELECT TEXT AS ddl FROM USER_VIEWS WHERE VIEW_NAME = '%s'", cand))
		}
	}
	rows, err := progRunCandidateNonEmptyQueries(ctx, database, queries)
	if err != nil || len(rows) == 0 {
		if err != nil {
			return "", fmt.Errorf("load %s view %s DDL: %w", dialect, obj.QualifiedName(), err)
		}
		return "", fmt.Errorf("view %s definition not found", obj.QualifiedName())
	}
	ddl := strings.TrimSpace(progRowRawValue(rows[0], "ddl", "text"))
	if ddl == "" {
		return "", fmt.Errorf("view %s returned empty DDL", obj.QualifiedName())
	}
	if looksLikeSelectBody(ddl) {
		return fmt.Sprintf("CREATE OR REPLACE VIEW %s AS\n%s", progQuoteQualified(dialect, owner, obj.Name), strings.TrimSuffix(ddl, ";")), nil
	}
	return ddl, nil
}

func loadOracleRoutineDDL(
	ctx context.Context,
	database db.Database,
	dialect, owner, escapedOwner string,
	nameCandidates []string,
	obj ProgrammableObjectMeta,
) (string, error) {
	srcType := "PROCEDURE"
	if obj.Kind == ProgrammableKindFunction {
		srcType = "FUNCTION"
	}
	sourceQueries := make([]string, 0, len(nameCandidates))
	for _, cand := range nameCandidates {
		if owner != "" {
			sourceQueries = append(sourceQueries, fmt.Sprintf("SELECT TEXT FROM ALL_SOURCE WHERE OWNER = '%s' AND NAME = '%s' AND TYPE = '%s' ORDER BY LINE", escapedOwner, cand, srcType))
		} else {
			sourceQueries = append(sourceQueries, fmt.Sprintf("SELECT TEXT FROM USER_SOURCE WHERE NAME = '%s' AND TYPE = '%s' ORDER BY LINE", cand, srcType))
		}
	}
	if rows, err := progRunCandidateNonEmptyQueries(ctx, database, sourceQueries); err == nil && len(rows) > 0 {
		var builder strings.Builder
		for _, row := range rows {
			builder.WriteString(progRowRawValue(row, "text"))
		}
		text := strings.TrimSpace(builder.String())
		if text != "" {
			if !startsWithCreateDDL(text) {
				text = "CREATE OR REPLACE " + text
			}
			return text, nil
		}
	}
	rows, err := progRunCandidateNonEmptyQueries(ctx, database, buildOracleGetDDLQueries(srcType, escapedOwner, nameCandidates))
	if err != nil || len(rows) == 0 {
		if err != nil {
			return "", fmt.Errorf("load %s %s %s DDL: %w", dialect, strings.ToLower(srcType), obj.QualifiedName(), err)
		}
		return "", fmt.Errorf("%s %s definition not found", strings.ToLower(srcType), obj.QualifiedName())
	}
	ddl := strings.TrimSpace(progRowRawValue(rows[0], "ddl"))
	if ddl == "" {
		return "", fmt.Errorf("%s %s returned empty DDL", strings.ToLower(srcType), obj.QualifiedName())
	}
	return ddl, nil
}

func loadOracleTriggerDDL(
	ctx context.Context,
	database db.Database,
	dialect, owner, escapedOwner string,
	nameCandidates []string,
	obj ProgrammableObjectMeta,
) (string, error) {
	if rows, err := progRunCandidateNonEmptyQueries(ctx, database, buildOracleGetDDLQueries("TRIGGER", escapedOwner, nameCandidates)); err == nil && len(rows) > 0 {
		ddl := strings.TrimSpace(progRowRawValue(rows[0], "ddl"))
		ddl = strings.TrimSpace(oracleTriggerEnableTailPattern.ReplaceAllString(ddl, ""))
		if ddl != "" {
			return ddl, nil
		}
	}
	metaQueries := make([]string, 0, len(nameCandidates))
	for _, cand := range nameCandidates {
		if owner != "" {
			metaQueries = append(metaQueries, fmt.Sprintf("SELECT DESCRIPTION, WHEN_CLAUSE, TRIGGER_BODY FROM ALL_TRIGGERS WHERE OWNER = '%s' AND TRIGGER_NAME = '%s'", escapedOwner, cand))
		} else {
			metaQueries = append(metaQueries, fmt.Sprintf("SELECT DESCRIPTION, WHEN_CLAUSE, TRIGGER_BODY FROM USER_TRIGGERS WHERE TRIGGER_NAME = '%s'", cand))
		}
	}
	rows, err := progRunCandidateNonEmptyQueries(ctx, database, metaQueries)
	if err != nil || len(rows) == 0 {
		if err != nil {
			return "", fmt.Errorf("load %s trigger %s DDL: %w", dialect, obj.QualifiedName(), err)
		}
		return "", fmt.Errorf("trigger %s definition not found", obj.QualifiedName())
	}
	desc := strings.TrimSpace(progRowRawValue(rows[0], "description"))
	whenClause := strings.TrimSpace(progRowRawValue(rows[0], "when_clause"))
	body := strings.TrimSpace(progRowRawValue(rows[0], "trigger_body"))
	if desc == "" || body == "" {
		return "", fmt.Errorf("trigger %s returned incomplete metadata", obj.QualifiedName())
	}
	header := "CREATE OR REPLACE TRIGGER " + desc
	if whenClause != "" {
		header += "\nWHEN (" + whenClause + ")"
	}
	return header + "\n" + body, nil
}

func oracleDBMSMetadataType(kind ProgrammableObjectKind) string {
	switch kind {
	case ProgrammableKindView:
		return "VIEW"
	case ProgrammableKindMaterializedView:
		return "MATERIALIZED_VIEW"
	case ProgrammableKindFunction:
		return "FUNCTION"
	case ProgrammableKindProcedure:
		return "PROCEDURE"
	case ProgrammableKindTrigger:
		return "TRIGGER"
	default:
		return "VIEW"
	}
}

func buildOracleGetDDLQueries(ddlType, escapedOwner string, nameCandidates []string) []string {
	queries := make([]string, 0, len(nameCandidates))
	for _, escapedName := range nameCandidates {
		if escapedOwner != "" {
			queries = append(queries, fmt.Sprintf("SELECT DBMS_METADATA.GET_DDL('%s', '%s', '%s') AS ddl FROM DUAL", ddlType, escapedName, escapedOwner))
		} else {
			queries = append(queries, fmt.Sprintf("SELECT DBMS_METADATA.GET_DDL('%s', '%s') AS ddl FROM DUAL", ddlType, escapedName))
		}
	}
	return queries
}

// --- SQL Server ---

func sqlServerSchemaClause(alias, schema string) string {
	trimmed := strings.TrimSpace(schema)
	if trimmed == "" {
		return alias + ".name NOT IN ('sys', 'INFORMATION_SCHEMA')"
	}
	return fmt.Sprintf("%s.name = N'%s'", alias, progEscapeLiteral(trimmed))
}

func listSQLServerProgrammableObjects(
	ctx context.Context,
	database db.Database,
	schema string,
	kind ProgrammableObjectKind,
) ([]ProgrammableObjectMeta, error) {
	var query string
	switch kind {
	case ProgrammableKindView:
		query = fmt.Sprintf(`SELECT s.name AS schema_name, v.name AS object_name, m.definition AS definition
FROM sys.views v
JOIN sys.schemas s ON v.schema_id = s.schema_id
JOIN sys.sql_modules m ON v.object_id = m.object_id
WHERE v.is_ms_shipped = 0 AND m.definition IS NOT NULL AND %s
ORDER BY s.name, v.name`, sqlServerSchemaClause("s", schema))
	case ProgrammableKindFunction:
		query = fmt.Sprintf(`SELECT s.name AS schema_name, o.name AS object_name, m.definition AS definition
FROM sys.objects o
JOIN sys.schemas s ON o.schema_id = s.schema_id
JOIN sys.sql_modules m ON o.object_id = m.object_id
WHERE o.type IN ('FN', 'IF', 'TF') AND o.is_ms_shipped = 0 AND m.definition IS NOT NULL AND %s
ORDER BY s.name, o.name`, sqlServerSchemaClause("s", schema))
	case ProgrammableKindProcedure:
		query = fmt.Sprintf(`SELECT s.name AS schema_name, o.name AS object_name, m.definition AS definition
FROM sys.objects o
JOIN sys.schemas s ON o.schema_id = s.schema_id
JOIN sys.sql_modules m ON o.object_id = m.object_id
WHERE o.type IN ('P', 'PC') AND o.is_ms_shipped = 0 AND m.definition IS NOT NULL AND %s
ORDER BY s.name, o.name`, sqlServerSchemaClause("s", schema))
	case ProgrammableKindTrigger:
		query = fmt.Sprintf(`SELECT s.name AS schema_name, t.name AS object_name, p.name AS table_name, m.definition AS definition
FROM sys.triggers t
JOIN sys.objects p ON t.parent_id = p.object_id
JOIN sys.schemas s ON p.schema_id = s.schema_id
JOIN sys.sql_modules m ON t.object_id = m.object_id
WHERE t.parent_class = 1 AND t.is_ms_shipped = 0 AND m.definition IS NOT NULL AND %s
ORDER BY s.name, p.name, t.name`, sqlServerSchemaClause("s", schema))
	default:
		return nil, nil
	}

	rows, _, err := querySyncDatabaseContext(ctx, database, query)
	if err != nil {
		return nil, fmt.Errorf("list sqlserver %s: %w", kind, err)
	}
	items := make([]ProgrammableObjectMeta, 0, len(rows))
	for _, row := range rows {
		name := progRowValue(row, "object_name", "name")
		if name == "" {
			continue
		}
		rowSchema := progRowValue(row, "schema_name")
		if rowSchema == "" {
			rowSchema = "dbo"
		}
		items = append(items, ProgrammableObjectMeta{
			Kind:        kind,
			Schema:      rowSchema,
			Name:        name,
			TableSchema: rowSchema,
			TableName:   progRowValue(row, "table_name"),
			Definition:  strings.TrimSpace(progRowRawValue(row, "definition")),
		})
	}
	return items, nil
}

func loadSQLServerProgrammableDDL(ctx context.Context, database db.Database, obj ProgrammableObjectMeta) (string, error) {
	schema := strings.TrimSpace(obj.Schema)
	if schema == "" {
		schema = "dbo"
	}
	ref := progEscapeLiteral(progQuoteQualified("sqlserver", schema, obj.Name))
	queries := []string{
		fmt.Sprintf("SELECT OBJECT_DEFINITION(OBJECT_ID(N'%s')) AS definition", ref),
		fmt.Sprintf(`SELECT m.definition AS definition
FROM sys.objects o
JOIN sys.schemas s ON o.schema_id = s.schema_id
JOIN sys.sql_modules m ON o.object_id = m.object_id
WHERE s.name = N'%s' AND o.name = N'%s' AND m.definition IS NOT NULL`, progEscapeLiteral(schema), progEscapeLiteral(obj.Name)),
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
		if len(rows) > 0 {
			if ddl := strings.TrimSpace(progRowRawValue(rows[0], "definition")); ddl != "" {
				return ddl, nil
			}
		}
	}
	if firstErr != nil {
		return "", fmt.Errorf("load sqlserver %s %s DDL: %w", obj.Kind, obj.QualifiedName(), firstErr)
	}
	return "", fmt.Errorf("sqlserver %s %s returned empty DDL (may be encrypted)", obj.Kind, obj.QualifiedName())
}
