package app

import (
	"net/url"
	"strconv"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

func normalizeRunConfig(config connection.ConnectionConfig, dbName string) connection.ConnectionConfig {
	// Catalog visibility is a request filter, never part of a cached connection or driver configuration.
	config.MetadataScope = nil
	runConfig := config
	name := strings.TrimSpace(dbName)
	if name == "" {
		return runConfig
	}
	if isPluginDataSourceType(config.Type) {
		// A plugin's database field is explicit configuration, independent of its SQL dialect.
		runConfig.Database = name
		return runConfig
	}

	switch normalizeDriverType(config.Type) {
	case "rocketmq", "rocket-mq", "rocket_mq", "apache-rocketmq", "apache_rocketmq", "rmq":
		// RocketMQ 的 Database 字段表示默认 Topic，不能被树上的 synthetic database(topics) 覆盖。
	case "mqtt", "mqtts":
		// MQTT 的 Database 字段表示默认 Topic，不能被树上的 synthetic database(topics) 覆盖。
	case "kafka", "apache-kafka", "apache_kafka":
		// Kafka 的 Database 字段表示默认 Topic，不能被树上的 synthetic database(topics) 覆盖。
	case "oceanbase":
		if isOceanBaseOracleProtocol(config) {
			runConfig = applyOceanBaseOracleCurrentSchemaInit(runConfig, name)
			// 同步写入未导出运行期字段，供 Web/headless 换保存快照基座后安全重建
			// CURRENT_SCHEMA，不信任调用方传入的 ConnectionParams。
			runConfig = runConfig.WithRuntimeOceanBaseOracleSchema(name)
		} else {
			runConfig.Database = name
		}
	case "oracle":
		// Oracle 的 Database 是 Service Name；所选 Schema 作为独立运行期上下文传给驱动。
		runConfig = runConfig.WithRuntimeOracleCurrentSchema(name)
	case "mysql", "mariadb", "goldendb", "diros", "starrocks", "sphinx", "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "sqlserver", "iris", "cache", "mongodb", "milvus", "tdengine", "iotdb", "clickhouse", "trino", "rabbitmq":
		// 这些类型的 dbName 表示"数据库"，需要写入连接配置以选择目标库。
		runConfig.Database = name
	case "dameng":
		// 达梦使用 schema 参数，沿用现有行为：dbName 表示 schema。
		runConfig.Database = name
	case "redis":
		runConfig.Database = name
		if idx, err := strconv.Atoi(name); err == nil && idx >= 0 {
			runConfig.RedisDB = idx
		}
	case "custom":
		if resolveDDLDBType(config) == "clickhouse" {
			runConfig = runConfig.WithRuntimeDatabaseOverride(name)
		}
	default:
		// sqlite: 无需设置 Database
		// 其他 custom: 语义不明确，避免污染缓存 key
		if registryDBNameSelectsDatabase(config.Type) {
			runConfig.Database = name
		}
	}

	return runConfig
}

func normalizeMetadataRunConfig(config connection.ConnectionConfig, dbName string) connection.ConnectionConfig {
	if strings.EqualFold(strings.TrimSpace(config.Type), "oracle") {
		// Oracle 元数据 API 显式接收 owner，不需要为每个 owner 建立独立会话池。
		return config.WithoutRuntimeOracleCurrentSchema()
	}
	if strings.EqualFold(strings.TrimSpace(config.Type), "oceanbase") && isOceanBaseOracleProtocol(config) {
		return normalizeRunConfig(config, "")
	}
	return normalizeRunConfig(config, dbName)
}

func applyOceanBaseOracleCurrentSchemaInit(config connection.ConnectionConfig, schema string) connection.ConnectionConfig {
	normalizedSchema := strings.TrimSpace(schema)
	if normalizedSchema == "" {
		return config
	}
	values, err := url.ParseQuery(strings.TrimSpace(config.ConnectionParams))
	if err != nil {
		return config
	}
	statement := "ALTER SESSION SET CURRENT_SCHEMA = " + quoteOracleCurrentSchemaIdentifier(normalizedSchema)
	for _, existing := range values["init"] {
		if strings.EqualFold(strings.TrimSpace(existing), statement) {
			return config
		}
	}
	values.Add("init", statement)
	config.ConnectionParams = values.Encode()
	return config
}

func quoteOracleCurrentSchemaIdentifier(schema string) string {
	normalized := strings.TrimSpace(schema)
	if normalized == "" {
		return normalized
	}
	if isSimpleOracleIdentifier(normalized) {
		return strings.ToUpper(normalized)
	}
	return `"` + strings.ReplaceAll(normalized, `"`, `""`) + `"`
}

func isSimpleOracleIdentifier(value string) bool {
	text := strings.TrimSpace(value)
	if text == "" {
		return false
	}
	for index, r := range text {
		isLetter := (r >= 'A' && r <= 'Z') || (r >= 'a' && r <= 'z')
		isDigit := r >= '0' && r <= '9'
		isSpecial := r == '_' || r == '$' || r == '#'
		if index == 0 {
			if !isLetter && r != '_' {
				return false
			}
			continue
		}
		if !isLetter && !isDigit && !isSpecial {
			return false
		}
	}
	return true
}

func normalizeSchemaAndTable(config connection.ConnectionConfig, dbName string, tableName string) (string, string) {
	rawTable := strings.TrimSpace(tableName)
	rawDB := strings.TrimSpace(dbName)
	if rawTable == "" {
		return rawDB, rawTable
	}

	dbType := normalizeDriverType(resolveDDLDBType(config))

	// Elasticsearch：索引名可能含多个点（如 iot_pro_biz_operate_log.index.20240626），
	// 不能按点分割，直接返回原始数据库名和完整表名；描述表里声明 flatObjectNames 的类型（etcd 键路径）同理。
	if registryUsesFlatObjectNames(dbType) || dbType == "elasticsearch" || dbType == "iotdb" || dbType == "rocketmq" || dbType == "mqtt" || dbType == "kafka" || dbType == "rabbitmq" || dbType == "pulsar" || dbType == "trino" {
		return rawDB, rawTable
	}

	if dbType == "sqlserver" {
		// SQL Server 的 DB 接口约定：第一个参数是数据库名，schema 由 tableName(如 dbo.users) 自行解析。
		// 不能把 schema(dbo) 传到第一个参数，否则会拼出 dbo.sys.columns 等无效对象名。
		targetDB := rawDB
		if targetDB == "" {
			targetDB = strings.TrimSpace(config.Database)
		}
		return targetDB, rawTable
	}

	if dbType == "duckdb" {
		return rawDB, rawTable
	}

	if dbType == "sqlite" {
		return normalizeSQLiteSchemaAndTable(rawDB, rawTable)
	}

	if dbType == "kingbase" {
		schema, table := db.SplitKingbaseQualifiedName(rawTable)
		if schema != "" && table != "" {
			return schema, table
		}
		if table != "" {
			return "", table
		}
	}

	if dbType == "iris" {
		schema, table := db.SplitSQLQualifiedNameForDialect(rawTable, dbType)
		if schema != "" && table != "" {
			return schema, table
		}
		if table != "" {
			return "", table
		}
	}

	// Keep quoted table delimiters for dialects whose metadata helpers parse
	// the table argument again. Without this, `order.items` is mistaken for
	// schema=order/table=items after the first normalization pass.
	if shouldPreserveQuotedTableSegment(dbType) {
		schema, table := db.SplitSQLQualifiedNamePreserveTableQuoteForDialect(rawTable, dbType)
		if schema != "" && table != "" {
			return schema, table
		}
		if table != "" {
			return rawDB, table
		}
	} else if schema, table := db.SplitSQLQualifiedNameForDialect(rawTable, dbType); table != "" {
		if schema != "" {
			return schema, table
		}
		// The caller still needs the historical public fallback for PostgreSQL
		// family connections, but the object part must be the logical value.
		// Returning rawTable here leaks delimiters into later quoters and turns
		// a name such as "order.items" into a triple-quoted identifier.
		switch dbType {
		case "postgres", "highgo", "vastbase", "opengauss", "gaussdb":
			return "public", table
		default:
			return rawDB, table
		}
	}

	switch dbType {
	case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb":
		// PG/金仓/瀚高/海量：dbName 在 UI 里是"数据库"，未限定 schema 的普通导出/DDL 路径沿用 public。
		return "public", rawTable
	default:
		// MySQL：dbName 表示数据库；Oracle/达梦：dbName 表示 schema/owner。
		return rawDB, rawTable
	}
}

func shouldPreserveQuotedTableSegment(dbType string) bool {
	switch strings.ToLower(strings.TrimSpace(dbType)) {
	case "mysql", "mariadb", "oceanbase", "diros", "starrocks", "sphinx", "tidb", "sqlite", "clickhouse", "tdengine", "hive":
		return true
	default:
		return false
	}
}

// normalizeSQLiteSchemaAndTable keeps the ambiguity between an attached
// database qualifier and a literal dotted SQLite table name deterministic.
// SQLite's catalog returns the latter without delimiters, so only an explicit
// selected/known database prefix may be split.
func normalizeSQLiteSchemaAndTable(dbName, tableName string) (string, string) {
	return db.NormalizeSQLiteSchemaAndTable(dbName, tableName)
}

func normalizeMetadataSchemaAndTable(config connection.ConnectionConfig, dbName string, tableName string) (string, string) {
	schema, table := normalizeSchemaAndTable(config, dbName, tableName)
	switch normalizeDriverType(resolveDDLDBType(config)) {
	case "rocketmq", "mqtt", "kafka", "rabbitmq", "pulsar", "trino":
		return schema, table
	case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb":
		rawTable := strings.TrimSpace(tableName)
		if rawTable == "" {
			return schema, table
		}
		parsedSchema, parsedTable := db.SplitSQLQualifiedNamePreserveTableQuoteForDialect(rawTable, resolveDDLDBType(config))
		if parsedTable != "" {
			if parsedSchema != "" {
				return parsedSchema, parsedTable
			}
			return "", parsedTable
		}
		if strings.Contains(rawTable, ".") {
			return schema, table
		}
		return "", table
	default:
		return schema, table
	}
}
