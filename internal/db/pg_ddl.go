package db

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

type pgDDLColumn struct {
	name          string
	dataType      string
	nullable      bool
	defaultExpr   string
	identityKind  string
	generatedKind string
	comment       string
}

type pgDDLConstraint struct {
	name       string
	kind       string
	definition string
}

type pgDDLRelation struct {
	oid          string
	schemaName   string
	tableName    string
	kind         string
	persistence  string
	tableComment string
}

type pgDDLStatementArtifacts struct {
	columns     []pgDDLColumn
	constraints []pgDDLConstraint
	partKey     string
	indexes     []string
}

type pgSQLTxQueryer struct {
	ctx context.Context
	tx  *sql.Tx
}

func (q pgSQLTxQueryer) Query(query string) ([]map[string]interface{}, []string, error) {
	rows, err := q.tx.QueryContext(q.ctx, query)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	return scanRowsContext(q.ctx, rows)
}

func runWithEmptyPGLikeSearchPath(
	ctx context.Context,
	sqlDB *sql.DB,
	fallback pgLikeMetadataQueryer,
	fn func(pgLikeMetadataQueryer) error,
) error {
	if sqlDB == nil {
		return fn(fallback)
	}
	if ctx == nil {
		ctx = context.Background()
	}
	conn, err := sqlDB.Conn(ctx)
	if err != nil {
		if ctx.Err() != nil {
			return err
		}
		return fn(fallback)
	}
	defer conn.Close()

	tx, err := conn.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		if ctx.Err() != nil {
			return err
		}
		tx, err = conn.BeginTx(ctx, nil)
		if err != nil {
			if ctx.Err() != nil {
				return err
			}
			return fn(fallback)
		}
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, "SET LOCAL search_path = ''"); err != nil {
		_ = tx.Rollback()
		if ctx.Err() != nil {
			return err
		}
		return fn(fallback)
	}

	return fn(pgSQLTxQueryer{ctx: ctx, tx: tx})
}

func buildPGLikeCreateTableStatement(
	queryer pgLikeMetadataQueryer,
	state *pgMetadataQueryState,
	dbName string,
	tableName string,
) (string, error) {
	ddl, _, err := buildPGLikeCreateTableStatementWithConn(context.Background(), nil, queryer, state, dbName, tableName, false)
	return ddl, err
}

func buildPGLikeCreateTableStatementWithConn(
	ctx context.Context,
	sqlDB *sql.DB,
	queryer pgLikeMetadataQueryer,
	state *pgMetadataQueryState,
	dbName string,
	tableName string,
	splitForeignKeys bool,
) (string, []string, error) {
	schema, table := normalizePGLikeMetadataTable(dbName, tableName)
	if table == "" {
		return "", nil, localizedDatabaseRuntimeError("db.backend.error.table_name_required", nil)
	}

	// Resolve target relation under the session's active search_path first so
	// unqualified table names continue to honor pg_table_is_visible(c.oid).
	rel, found, err := queryPGLikeDDLRelation(queryer, schema, table)
	if err != nil || !found {
		return "", nil, err
	}

	var artifacts pgDDLStatementArtifacts
	err = runWithEmptyPGLikeSearchPath(ctx, sqlDB, queryer, func(scoped pgLikeMetadataQueryer) error {
		var loadErr error
		artifacts, loadErr = loadPGLikeDDLArtifacts(scoped, state, rel)
		return loadErr
	})
	if err != nil {
		return "", nil, err
	}
	if len(artifacts.columns) == 0 {
		return "", nil, nil
	}

	return assemblePGLikeCreateTableDDL(rel, artifacts, splitForeignKeys)
}

func loadPGLikeDDLArtifacts(
	queryer pgLikeMetadataQueryer,
	state *pgMetadataQueryState,
	rel pgDDLRelation,
) (pgDDLStatementArtifacts, error) {
	columns, err := queryPGLikeDDLColumns(queryer, state, rel)
	if err != nil || len(columns) == 0 {
		return pgDDLStatementArtifacts{}, err
	}
	constraints, err := queryPGLikeDDLConstraints(queryer, rel)
	if err != nil {
		return pgDDLStatementArtifacts{}, err
	}
	var partKey string
	if rel.kind == "p" {
		partKey, err = queryPGLikeDDLPartitionKey(queryer, rel)
		if err != nil {
			return pgDDLStatementArtifacts{}, err
		}
	}
	indexes, err := queryPGLikeDDLIndexes(queryer, rel)
	if err != nil {
		return pgDDLStatementArtifacts{}, err
	}
	return pgDDLStatementArtifacts{
		columns:     columns,
		constraints: constraints,
		partKey:     partKey,
		indexes:     indexes,
	}, nil
}

func assemblePGLikeCreateTableDDL(
	rel pgDDLRelation,
	artifacts pgDDLStatementArtifacts,
	splitForeignKeys bool,
) (string, []string, error) {
	qualified := quotePGLikeQualifiedTable(rel.schemaName, rel.tableName)
	lines, columnComments := formatPGLikeDDLColumnLines(qualified, artifacts.columns)
	if len(lines) == 0 {
		return "", nil, nil
	}

	inlineConstraints, deferredAlters, splitFKStatements := partitionPGLikeDDLConstraints(
		qualified,
		artifacts.constraints,
		splitForeignKeys,
	)
	lines = append(lines, inlineConstraints...)

	var script strings.Builder
	script.WriteString(resolvePGLikeCreateTableHeader(rel.persistence))
	script.WriteString(qualified)
	script.WriteString(" (\n")
	script.WriteString(strings.Join(lines, ",\n"))
	script.WriteString("\n)")
	if rel.kind == "p" && artifacts.partKey != "" {
		script.WriteString(" PARTITION BY ")
		script.WriteString(artifacts.partKey)
	}
	script.WriteString(";")

	for _, indexDef := range artifacts.indexes {
		if normalized := normalizePGLikeIndexDefinition(indexDef, rel.schemaName, rel.tableName); normalized != "" {
			script.WriteString("\n")
			script.WriteString(normalized)
		}
	}
	for _, alterStmt := range deferredAlters {
		script.WriteString("\n")
		script.WriteString(alterStmt)
	}
	if rel.tableComment != "" {
		script.WriteString(fmt.Sprintf(
			"\nCOMMENT ON TABLE %s IS %s;",
			qualified,
			quotePGLikeStringLiteral(rel.tableComment),
		))
	}
	for _, commentStmt := range columnComments {
		script.WriteString("\n")
		script.WriteString(commentStmt)
	}

	return script.String(), splitFKStatements, nil
}

func resolvePGLikeCreateTableHeader(persistence string) string {
	switch persistence {
	case "u":
		return "CREATE UNLOGGED TABLE "
	case "t":
		return "CREATE TEMP TABLE "
	default:
		return "CREATE TABLE "
	}
}

func formatPGLikeDDLColumnLines(qualifiedTable string, columns []pgDDLColumn) ([]string, []string) {
	lines := make([]string, 0, len(columns)+4)
	comments := make([]string, 0, len(columns))

	for _, col := range columns {
		if col.name == "" {
			continue
		}
		colIdent := quotePGLikeIdentifier(col.name)
		dataType := col.dataType
		if dataType == "" {
			dataType = "text"
		}
		parts := []string{colIdent, dataType}
		if !col.nullable {
			parts = append(parts, "NOT NULL")
		}
		switch {
		case col.generatedKind == "s" && col.defaultExpr != "":
			parts = append(parts, "GENERATED ALWAYS AS ("+col.defaultExpr+") STORED")
		case col.generatedKind == "v" && col.defaultExpr != "":
			parts = append(parts, "GENERATED ALWAYS AS ("+col.defaultExpr+") VIRTUAL")
		case col.identityKind == "a":
			parts = append(parts, "GENERATED ALWAYS AS IDENTITY")
		case col.identityKind == "d":
			parts = append(parts, "GENERATED BY DEFAULT AS IDENTITY")
		case col.defaultExpr != "":
			parts = append(parts, "DEFAULT "+col.defaultExpr)
		}
		lines = append(lines, "  "+strings.Join(parts, " "))

		if col.comment != "" {
			comments = append(comments, fmt.Sprintf(
				"COMMENT ON COLUMN %s.%s IS %s;",
				qualifiedTable,
				colIdent,
				quotePGLikeStringLiteral(col.comment),
			))
		}
	}
	return lines, comments
}

func partitionPGLikeDDLConstraints(
	qualifiedTable string,
	constraints []pgDDLConstraint,
	splitForeignKeys bool,
) ([]string, []string, []string) {
	inline := make([]string, 0, len(constraints))
	deferredAlters := make([]string, 0)
	splitFKs := make([]string, 0)

	for _, constraint := range constraints {
		if constraint.name == "" || constraint.definition == "" {
			continue
		}
		alterStmt := fmt.Sprintf(
			"ALTER TABLE %s ADD CONSTRAINT %s %s;",
			qualifiedTable,
			quotePGLikeIdentifier(constraint.name),
			constraint.definition,
		)
		if splitForeignKeys && constraint.kind == "f" {
			splitFKs = append(splitFKs, alterStmt)
			continue
		}
		if hasPGLikeTrailingNotValidClause(constraint.definition) {
			deferredAlters = append(deferredAlters, alterStmt)
			continue
		}
		inline = append(inline, fmt.Sprintf(
			"  CONSTRAINT %s %s",
			quotePGLikeIdentifier(constraint.name),
			constraint.definition,
		))
	}
	return inline, deferredAlters, splitFKs
}

func (r pgDDLRelation) relationFilter(relAlias, nsAlias string) string {
	if isASCIIUint(r.oid) {
		return fmt.Sprintf("%s.oid = %s", relAlias, r.oid)
	}
	if r.schemaName != "" {
		return fmt.Sprintf(
			"%s.nspname = '%s' AND %s.relname = '%s'",
			nsAlias,
			escapePGLikeMetadataLiteral(r.schemaName),
			relAlias,
			escapePGLikeMetadataLiteral(r.tableName),
		)
	}
	return fmt.Sprintf(
		"%s AND %s.relname = '%s'",
		buildPGLikeVisibleRelationPredicateWithNamespace(relAlias, nsAlias, ""),
		relAlias,
		escapePGLikeMetadataLiteral(r.tableName),
	)
}

func buildPGLikeDDLRelationQuery(schemaName, tableName string, includePersistence bool) string {
	persistenceExpr := "'p'"
	if includePersistence {
		persistenceExpr = "COALESCE(c.relpersistence::text, 'p')"
	}
	return fmt.Sprintf(`
SELECT
	c.oid::text AS rel_oid,
	n.nspname AS schema_name,
	c.relname AS table_name,
	c.relkind::text AS rel_kind,
	%s AS rel_persistence,
	pg_catalog.obj_description(c.oid, 'pg_class') AS table_comment
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p')
  AND %s
  AND c.relname = '%s'
ORDER BY c.oid
LIMIT 1`,
		persistenceExpr,
		buildPGLikeVisibleRelationPredicate("c", schemaName),
		escapePGLikeMetadataLiteral(tableName),
	)
}

func queryPGLikeDDLRelation(queryer pgLikeMetadataQueryer, schemaName, tableName string) (pgDDLRelation, bool, error) {
	rows, _, err := queryer.Query(buildPGLikeDDLRelationQuery(schemaName, tableName, true))
	if err != nil {
		if !isPGLikeMetadataCapabilityError(err, "relpersistence") {
			return pgDDLRelation{}, false, err
		}
		var fallbackErr error
		rows, _, fallbackErr = queryer.Query(buildPGLikeDDLRelationQuery(schemaName, tableName, false))
		if fallbackErr != nil {
			return pgDDLRelation{}, false, fmt.Errorf("relation metadata query failed: %w; compatibility query failed: %w", err, fallbackErr)
		}
	}
	if len(rows) == 0 {
		return pgDDLRelation{}, false, nil
	}

	row := rows[0]
	resolvedSchema := strings.TrimSpace(pgDDLRawString(row, "schema_name"))
	if resolvedSchema == "" {
		resolvedSchema = schemaName
	}
	resolvedTable := strings.TrimSpace(pgDDLRawString(row, "table_name"))
	if resolvedTable == "" {
		resolvedTable = tableName
	}
	return pgDDLRelation{
		oid:          strings.TrimSpace(pgDDLRawString(row, "rel_oid")),
		schemaName:   resolvedSchema,
		tableName:    resolvedTable,
		kind:         strings.TrimSpace(pgDDLRawString(row, "rel_kind")),
		persistence:  strings.TrimSpace(pgDDLRawString(row, "rel_persistence")),
		tableComment: pgDDLRawString(row, "table_comment"),
	}, true, nil
}

func buildPGLikeDDLColumnsQuery(rel pgDDLRelation, mode pgMetadataQueryMode) string {
	identityExpr := "COALESCE(a.attidentity::text, '')"
	generatedExpr := "COALESCE(a.attgenerated::text, '')"
	switch mode {
	case pgMetadataQueryLegacy:
		generatedExpr = "''"
	case pgMetadataQueryMinimal:
		identityExpr = "''"
		generatedExpr = "''"
	}
	return fmt.Sprintf(`
SELECT
	a.attname AS column_name,
	pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
	CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
	pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) AS column_default,
	%s AS identity_generation,
	%s AS generated_kind,
	pg_catalog.col_description(a.attrelid, a.attnum) AS comment
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = c.oid AND ad.adnum = a.attnum
WHERE %s
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY a.attnum`,
		identityExpr,
		generatedExpr,
		rel.relationFilter("c", "n"),
	)
}

func queryPGLikeDDLColumns(queryer pgLikeMetadataQueryer, state *pgMetadataQueryState, rel pgDDLRelation) ([]pgDDLColumn, error) {
	mode := pgMetadataQueryUnknown
	if state != nil {
		mode = state.ddlColumnsMode()
	}
	if mode != pgMetadataQueryUnknown {
		rows, _, err := queryer.Query(buildPGLikeDDLColumnsQuery(rel, mode))
		if err != nil {
			return nil, err
		}
		return parsePGLikeDDLColumns(rows), nil
	}

	rows, _, primaryErr := queryer.Query(buildPGLikeDDLColumnsQuery(rel, pgMetadataQueryModern))
	if primaryErr == nil {
		if state != nil {
			state.setDDLColumnsMode(pgMetadataQueryModern)
		}
		return parsePGLikeDDLColumns(rows), nil
	}
	if isPGLikeMetadataCapabilityError(primaryErr, "attgenerated") {
		legacyRows, _, legacyErr := queryer.Query(buildPGLikeDDLColumnsQuery(rel, pgMetadataQueryLegacy))
		if legacyErr == nil {
			if state != nil {
				state.setDDLColumnsMode(pgMetadataQueryLegacy)
			}
			return parsePGLikeDDLColumns(legacyRows), nil
		}
		if !isPGLikeMetadataCapabilityError(legacyErr, "attidentity") {
			return nil, fmt.Errorf("ddl column metadata query failed: %w; compatibility query failed: %w", primaryErr, legacyErr)
		}
		minimalRows, _, minimalErr := queryer.Query(buildPGLikeDDLColumnsQuery(rel, pgMetadataQueryMinimal))
		if minimalErr != nil {
			return nil, fmt.Errorf("ddl column metadata query failed: %w; compatibility query failed: %w", legacyErr, minimalErr)
		}
		if state != nil {
			state.setDDLColumnsMode(pgMetadataQueryMinimal)
		}
		return parsePGLikeDDLColumns(minimalRows), nil
	}
	if isPGLikeMetadataCapabilityError(primaryErr, "attidentity") {
		minimalRows, _, minimalErr := queryer.Query(buildPGLikeDDLColumnsQuery(rel, pgMetadataQueryMinimal))
		if minimalErr != nil {
			return nil, fmt.Errorf("ddl column metadata query failed: %w; compatibility query failed: %w", primaryErr, minimalErr)
		}
		if state != nil {
			state.setDDLColumnsMode(pgMetadataQueryMinimal)
		}
		return parsePGLikeDDLColumns(minimalRows), nil
	}
	return nil, primaryErr
}

func parsePGLikeDDLColumns(rows []map[string]interface{}) []pgDDLColumn {
	out := make([]pgDDLColumn, 0, len(rows))
	for _, row := range rows {
		out = append(out, pgDDLColumn{
			name:          strings.TrimSpace(pgDDLRawString(row, "column_name")),
			dataType:      strings.TrimSpace(pgDDLRawString(row, "data_type")),
			nullable:      !strings.EqualFold(strings.TrimSpace(pgDDLRawString(row, "is_nullable")), "NO"),
			defaultExpr:   strings.TrimSpace(pgDDLRawString(row, "column_default")),
			identityKind:  strings.ToLower(strings.TrimSpace(pgDDLRawString(row, "identity_generation"))),
			generatedKind: strings.ToLower(strings.TrimSpace(pgDDLRawString(row, "generated_kind"))),
			comment:       pgDDLRawString(row, "comment"),
		})
	}
	return out
}

func buildPGLikeDDLConstraintsQuery(rel pgDDLRelation) string {
	return fmt.Sprintf(`
SELECT
	con.conname AS constraint_name,
	con.contype::text AS constraint_type,
	pg_catalog.pg_get_constraintdef(con.oid) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE %s
  AND con.contype IN ('p', 'u', 'c', 'x', 'f')
ORDER BY
	CASE con.contype
		WHEN 'p' THEN 1
		WHEN 'u' THEN 2
		WHEN 'c' THEN 3
		WHEN 'x' THEN 4
		WHEN 'f' THEN 5
		ELSE 6
	END,
	con.conname`,
		rel.relationFilter("c", "n"),
	)
}

func queryPGLikeDDLConstraints(queryer pgLikeMetadataQueryer, rel pgDDLRelation) ([]pgDDLConstraint, error) {
	rows, _, err := queryer.Query(buildPGLikeDDLConstraintsQuery(rel))
	if err != nil {
		return nil, err
	}
	out := make([]pgDDLConstraint, 0, len(rows))
	for _, row := range rows {
		out = append(out, pgDDLConstraint{
			name:       strings.TrimSpace(pgDDLRawString(row, "constraint_name")),
			kind:       strings.TrimSpace(pgDDLRawString(row, "constraint_type")),
			definition: strings.TrimSpace(pgDDLRawString(row, "definition")),
		})
	}
	return out, nil
}

func buildPGLikeDDLIndexesQuery(rel pgDDLRelation) string {
	return fmt.Sprintf(`
SELECT
	i.relname AS index_name,
	pg_catalog.pg_get_indexdef(ix.indexrelid) AS definition
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_index ix ON ix.indrelid = c.oid
JOIN pg_catalog.pg_class i ON i.oid = ix.indexrelid
WHERE %s
  AND ix.indisvalid
  AND NOT ix.indisprimary
  AND NOT EXISTS (
	SELECT 1
	FROM pg_catalog.pg_constraint con
	WHERE con.conrelid = ix.indrelid
	  AND con.conindid = ix.indexrelid
	  AND con.contype IN ('p', 'u', 'x')
  )
ORDER BY i.relname`,
		rel.relationFilter("c", "n"),
	)
}

func queryPGLikeDDLIndexes(queryer pgLikeMetadataQueryer, rel pgDDLRelation) ([]string, error) {
	rows, _, err := queryer.Query(buildPGLikeDDLIndexesQuery(rel))
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(rows))
	for _, row := range rows {
		if def := strings.TrimSpace(pgDDLRawString(row, "definition")); def != "" {
			out = append(out, def)
		}
	}
	return out, nil
}

func queryPGLikeDDLPartitionKey(queryer pgLikeMetadataQueryer, rel pgDDLRelation) (string, error) {
	query := fmt.Sprintf(`
SELECT pg_catalog.pg_get_partkeydef(c.oid) AS part_key
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE %s
LIMIT 1`, rel.relationFilter("c", "n"))
	rows, _, err := queryer.Query(query)
	if err != nil {
		return "", err
	}
	if len(rows) == 0 {
		return "", nil
	}
	return strings.TrimSpace(pgDDLRawString(rows[0], "part_key")), nil
}

func normalizePGLikeIndexDefinition(definition, schemaName, tableName string) string {
	trimmed := strings.TrimSpace(definition)
	trimmed = strings.TrimRight(trimmed, "; \t\r\n")
	if trimmed == "" {
		return ""
	}
	if schemaName != "" && tableName != "" {
		trimmed = qualifyPGLikeIndexHeaderTarget(trimmed, schemaName, tableName)
	}
	return trimmed + ";"
}

func qualifyPGLikeIndexHeaderTarget(trimmed, schemaName, tableName string) string {
	upper := strings.ToUpper(trimmed)
	headerEnd := strings.Index(upper, " USING ")
	if headerEnd < 0 {
		headerEnd = strings.Index(trimmed, " (")
	}
	if headerEnd <= 0 {
		return trimmed
	}
	header := trimmed[:headerEnd]
	rest := trimmed[headerEnd:]
	quotedSchema := quotePGLikeIdentifier(schemaName)

	for _, prefix := range []string{" ON ONLY ", " ON "} {
		for _, candidateTable := range []string{quotePGLikeIdentifier(tableName), tableName} {
			target := prefix + candidateTable
			if strings.HasSuffix(header, target) {
				return header[:len(header)-len(target)] + prefix + quotedSchema + "." + candidateTable + rest
			}
		}
	}
	return trimmed
}

func hasPGLikeTrailingNotValidClause(definition string) bool {
	upper := strings.ToUpper(strings.TrimSpace(definition))
	return strings.HasSuffix(upper, " NOT VALID")
}

func quotePGLikeQualifiedTable(schemaName, tableName string) string {
	if strings.TrimSpace(schemaName) == "" {
		return quotePGLikeIdentifier(tableName)
	}
	return quotePGLikeIdentifier(schemaName) + "." + quotePGLikeIdentifier(tableName)
}

func quotePGLikeIdentifier(name string) string {
	if name == "" {
		return `""`
	}
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}

func quotePGLikeStringLiteral(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "''") + "'"
}

func pgDDLRawString(row map[string]interface{}, key string) string {
	for k, v := range row {
		if strings.EqualFold(k, key) {
			if v == nil {
				return ""
			}
			if typed, ok := v.([]byte); ok {
				return string(typed)
			}
			return fmt.Sprintf("%v", v)
		}
	}
	return ""
}

func isASCIIUint(raw string) bool {
	if raw == "" {
		return false
	}
	for i := 0; i < len(raw); i++ {
		if raw[i] < '0' || raw[i] > '9' {
			return false
		}
	}
	return true
}
