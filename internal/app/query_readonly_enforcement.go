package app

import (
	"context"
	"errors"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

// supportsDatabaseEnforcedReadOnlyTransaction reports whether the engine
// underlying config supports database-enforced read-only transactions via
// db.ReadOnlyQueryContexter (BEGIN READ ONLY, START TRANSACTION READ ONLY,
// or PRAGMA query_only = ON). Non-transactional, OLAP, NoSQL, and stateless
// HTTP-tunnel engines return false and rely on Layer 1 static checks.
func supportsDatabaseEnforcedReadOnlyTransaction(config connection.ConnectionConfig) bool {
	if isPluginDataSourceType(config.Type) {
		return true
	}
	if config.UseHTTPTunnel {
		return false
	}

	rawType := strings.ToLower(strings.TrimSpace(config.Type))
	switch rawType {
	case "questdb", "sphinx", "starrocks", "diros", "doris",
		"clickhouse", "mongodb", "redis", "elasticsearch", "elastic", "opensearch",
		"trino", "presto", "tdengine", "iotdb", "apache-iotdb", "apache_iotdb",
		"hive", "influxdb", "milvus", "milvus-db", "weaviate", "meilisearch",
		"typesense", "etcd", "zookeeper", "kafka", "rocketmq", "pulsar",
		"mqtt", "rabbitmq", "nacos", "xxljob", "qdrant", "greptimedb":
		return false
	case "postgres", "postgresql", "timescaledb",
		"opengauss", "open_gauss", "open-gauss",
		"gaussdb", "gauss_db", "gauss-db",
		"gbase8c",
		"kingbase", "kingbase8", "kingbasees", "kingbasev8",
		"highgo", "vastbase", "cockroachdb", "kwdb":
		return true
	case "mysql", "mariadb", "tidb", "goldendb":
		return true
	case "oceanbase":
		return resolveOceanBaseProtocolForApp(config) != "oracle"
	case "sqlite", "sqlite3":
		return true
	case "custom":
		switch resolveDDLDBType(config) {
		case "postgres", "mysql", "mariadb", "sqlite", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb":
			return true
		default:
			return false
		}
	default:
		return false
	}
}

// shouldEnforceReadOnlyTransaction returns true when query execution must run
// inside a database-enforced read-only transaction (failing closed if the
// driver does not implement db.ReadOnlyQueryContexter).
func shouldEnforceReadOnlyTransaction(
	config connection.ConnectionConfig,
	runConfig connection.ConnectionConfig,
	forceReadOnly bool,
	source string,
) bool {
	if pluginQueryRequiresReadOnlyTransaction(source) {
		return true
	}
	if !forceReadOnly && !isConnectionScriptExecutionRestricted(config) && !isConnectionScriptExecutionRestricted(runConfig) {
		return false
	}
	return supportsDatabaseEnforcedReadOnlyTransaction(runConfig)
}

// resolveQueryPolicyConfig resolves the authoritative saved connection snapshot
// in web and headless runtimes before SQL policy and read-only checks run,
// preventing callers from clearing ReadOnly/Protection flags via a forged config.
func (a *App) resolveQueryPolicyConfig(
	ctx context.Context,
	config connection.ConnectionConfig,
	dbName string,
) (connection.ConnectionConfig, connection.ConnectionConfig, error) {
	runConfig := normalizeRunConfig(config, dbName)
	if a == nil || (!a.webRuntime && !a.headlessRuntime) || strings.TrimSpace(config.ID) == "" {
		return config, runConfig, nil
	}
	if config.HasResolvedSavedSnapshot() {
		return config, runConfig, nil
	}
	effective, err := a.resolveEffectiveConnectionConfigContext(ctx, runConfig)
	if err != nil {
		return config, runConfig, err
	}
	effectiveRun := normalizeRunConfig(effective, dbName)
	return effective, effectiveRun, nil
}

// validateEnforcedReadOnlyStatement ensures a statement dispatched to
// QueryReadOnlyContext / QueryReadOnlyContextWithArgs is strictly a single
// non-transaction-control read-only SQL statement under both SQL-standard and
// backslash-escape quoting rules. This prevents multi-statement transaction
// escapes (such as `SELECT 1; ROLLBACK; SET ...; SELECT write_udf()`) inside
// drivers that accept multi-statement strings over the simple query protocol.
func validateEnforcedReadOnlyStatement(dbType string, query string, text func(string, map[string]any) string) error {
	effectiveDialect := dbType
	if isPluginDataSourceType(dbType) {
		dialect, ok := pluginDataSourceDialect(dbType)
		if !ok {
			return errors.New(readOnlyConnectionQueryBlockedMessageWithText(text))
		}
		effectiveDialect = dialect
	}
	if !isSingleReadOnlyStatementMode(effectiveDialect, query, false) {
		return errors.New(readOnlyConnectionQueryBlockedMessageWithText(text))
	}
	if strings.ContainsRune(query, '\\') && !isSingleReadOnlyStatementMode(effectiveDialect, query, true) {
		return errors.New(readOnlyConnectionQueryBlockedMessageWithText(text))
	}
	return nil
}

func isSingleReadOnlyStatementMode(dbType string, query string, backslashEscapes bool) bool {
	statements := splitSQLStatementsForDialectMode(dbType, query, backslashEscapes)
	nonEmpty := 0
	var single string
	for _, stmt := range statements {
		trimmed := strings.TrimSpace(stmt)
		if trimmed == "" {
			continue
		}
		nonEmpty++
		if nonEmpty > 1 {
			return false
		}
		single = trimmed
	}
	if nonEmpty != 1 {
		return false
	}
	if isSQLTransactionControlStatement(single) {
		return false
	}
	return isReadOnlySQLQuery(dbType, single)
}

func executeEnforcedReadOnlyQuery(ctx context.Context, dbType string, database db.Database, query string) ([]map[string]interface{}, []string, error) {
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	if err := validateEnforcedReadOnlyStatement(dbType, query, defaultAppText); err != nil {
		return nil, nil, err
	}
	executor, ok := database.(db.ReadOnlyQueryContexter)
	if !ok {
		return nil, nil, errors.New("driver does not support enforced read-only queries")
	}
	return executor.QueryReadOnlyContext(ctx, query)
}

func executeEnforcedReadOnlyQueryWithArgs(ctx context.Context, dbType string, database db.Database, query string, args []any) ([]map[string]interface{}, []string, error) {
	if len(args) == 0 {
		return executeEnforcedReadOnlyQuery(ctx, dbType, database, query)
	}
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	if err := validateEnforcedReadOnlyStatement(dbType, query, defaultAppText); err != nil {
		return nil, nil, err
	}
	executor, ok := database.(db.ReadOnlyQueryArgsContexter)
	if !ok {
		return nil, nil, errors.New("driver does not support enforced parameterized read-only queries")
	}
	return executor.QueryReadOnlyContextWithArgs(ctx, query, args)
}
