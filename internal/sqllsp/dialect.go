package sqllsp

import "strings"

// DialectFamily groups GoNavi's 53+ data sources into SQL language families.
type DialectFamily string

const (
	FamilyMySQL      DialectFamily = "mysql"
	FamilyPostgres   DialectFamily = "postgres"
	FamilyOracle     DialectFamily = "oracle"
	FamilySQLServer  DialectFamily = "sqlserver"
	FamilySQLite     DialectFamily = "sqlite"
	FamilyDuckDB     DialectFamily = "duckdb"
	FamilyClickHouse DialectFamily = "clickhouse"
	FamilyHive       DialectFamily = "hive"
	FamilyTrino      DialectFamily = "trino"
	FamilyFirebird   DialectFamily = "firebird"
	FamilyIRIS       DialectFamily = "iris"
	FamilyTimeSeries DialectFamily = "timeseries"
	FamilyANSI       DialectFamily = "ansi"
	FamilyNonSQL     DialectFamily = "nonsql"
)

// DialectProfile defines lexical, quoting, syntax, and semantic rules for one dialect.
type DialectProfile struct {
	Canonical                string
	Family                   DialectFamily
	IsSQL                    bool
	BacktickQuotes           bool
	DoubleQuotesIdent        bool
	BracketQuotes            bool
	HashLineComment          bool
	NestedBlockComments      bool
	DollarQuotes             bool // PostgreSQL $$...$$
	OracleAltQuotes          bool // Oracle q'[...]'
	BackslashStringEscape    bool
	GoBatchSeparator         bool // SQL Server GO
	SlashBlockDelimiter      bool // Oracle PL/SQL /
	AllowFromFirst           bool // DuckDB FROM tbl SELECT ...
	CaseSensitiveQuotedIdent bool
	FoldUnquotedUpper        bool
	SystemTables             map[string]struct{}
	PseudoColumns            map[string]struct{}
	ExtraClauseKeywords      map[string]struct{}
}

var nonSQLTypes = map[string]struct{}{
	"mongodb": {}, "mongo": {},
	"redis": {}, "valkey": {},
	"elasticsearch": {}, "elastic": {}, "es": {},
	"opensearch": {}, "open-search": {}, "amazon-opensearch": {}, "aws-opensearch": {},
	"meilisearch": {}, "meili": {}, "meili-search": {},
	"typesense": {}, "typesense-cloud": {},
	"weaviate": {}, "weaviate-db": {}, "weaviatedb": {},
	"chroma": {}, "chromadb": {}, "chroma-db": {},
	"qdrant": {}, "qdrantdb": {}, "qdrant-db": {},
	"milvus": {}, "milvusdb": {}, "milvus-db": {},
	"kafka": {}, "apache-kafka": {}, "apache_kafka": {},
	"rocketmq": {}, "rocket-mq": {}, "rocket_mq": {}, "apache-rocketmq": {}, "apache_rocketmq": {}, "rmq": {},
	"pulsar": {}, "apache-pulsar": {}, "apache_pulsar": {},
	"rabbitmq": {}, "rabbit-mq": {}, "rabbit_mq": {},
	"mqtt": {}, "mqtts": {},
	"nacos": {},
	"etcd":  {}, "etcd3": {}, "etcd-v3": {}, "etcdv3": {},
	"zookeeper": {}, "zk": {}, "apache-zookeeper": {},
	"jvm": {}, "java": {},
	"xxljob": {}, "xxl-job": {}, "xxl_job": {}, "xxl-job-admin": {},
	"codex": {}, "claude": {},
}

var commonSystemSchemas = map[string]struct{}{
	"information_schema": {},
	"mysql":              {},
	"performance_schema": {},
	"sys":                {},
	"pg_catalog":         {},
	"pg_toast":           {},
	"pg_temp":            {},
	"sys_catalog":        {},
	"sys_toast":          {},
	"sys_temp":           {},
	"system":             {},
	"rdb$":               {},
	"dbo":                {},
}

var oraclePseudoColumns = map[string]struct{}{
	"rowid": {}, "rownum": {}, "level": {}, "currval": {}, "nextval": {},
	"ora_rowscn": {}, "connect_by_isleaf": {}, "connect_by_iscycle": {},
	"sysdate": {}, "systimestamp": {}, "user": {}, "uid": {},
}

var postgresPseudoColumns = map[string]struct{}{
	"ctid": {}, "xmin": {}, "xmax": {}, "cmin": {}, "cmax": {}, "tableoid": {},
}

var sqlitePseudoColumns = map[string]struct{}{
	"rowid": {}, "_rowid_": {}, "oid": {},
}

var irisPseudoColumns = map[string]struct{}{
	"%id": {}, "%tablename": {}, "%classname": {},
}

var oracleSystemTables = map[string]struct{}{
	"dual": {},
}

// ResolveDialect maps any GoNavi connection type, custom driver, or OceanBase
// protocol into a concrete DialectProfile covering all 53+ data sources.
func ResolveDialect(rawType, rawDriver, oceanBaseProtocol string) DialectProfile {
	source := normalizeDialectInput(rawType, rawDriver)
	if source == "" {
		return buildProfile("ansi", FamilyANSI)
	}
	if _, ok := nonSQLTypes[source]; ok {
		return DialectProfile{Canonical: source, Family: FamilyNonSQL, IsSQL: false}
	}
	if source == "oceanbase" && strings.EqualFold(strings.TrimSpace(oceanBaseProtocol), "oracle") {
		return buildProfile("oracle", FamilyOracle)
	}

	canonical, family := classifySQLDialect(source)
	return buildProfile(canonical, family)
}

func normalizeDialectInput(rawType, rawDriver string) string {
	t := strings.ToLower(strings.TrimSpace(rawType))
	d := strings.ToLower(strings.TrimSpace(rawDriver))
	if t == "custom" && d != "" {
		return d
	}
	// Plugin-namespaced data sources (`plugin:<id>:<type>`): inspect trailing type.
	if strings.HasPrefix(t, "plugin:") {
		parts := strings.Split(t, ":")
		if len(parts) >= 3 && strings.TrimSpace(parts[len(parts)-1]) != "" {
			return strings.TrimSpace(parts[len(parts)-1])
		}
	}
	if t == "" {
		return d
	}
	return t
}

func classifySQLDialect(source string) (string, DialectFamily) {
	switch source {
	case "mysql", "mariadb", "tidb", "pingcap-tidb", "tidb-server", "oceanbase", "goldendb", "greatdb", "gdb":
		return canonicalName(source), FamilyMySQL
	case "diros", "doris", "starrocks", "sphinx", "sphinxql", "gbase8a", "gbase-8a", "gbase", "greptimedb", "greptime":
		return canonicalName(source), FamilyMySQL
	case "postgres", "postgresql", "pg", "pq", "pgx",
		"kingbase", "kingbase8", "kingbasees", "kingbasev8",
		"highgo", "vastbase",
		"opengauss", "open_gauss", "open-gauss",
		"gaussdb", "gauss_db", "gauss-db",
		"cockroachdb", "cockroach", "crdb",
		"timescaledb", "timescale", "tsdb-timescale",
		"kwdb", "kaiwudb",
		"gbase8c", "gbase-8c":
		return canonicalName(source), FamilyPostgres
	case "oracle", "dameng", "dm", "dm8", "yashandb", "yashan", "yasdb", "gbase8s", "gbase-8s":
		return canonicalName(source), FamilyOracle
	case "sqlserver", "mssql", "sql_server", "sql-server":
		return "sqlserver", FamilySQLServer
	case "sqlite", "sqlite3":
		return "sqlite", FamilySQLite
	case "duckdb":
		return "duckdb", FamilyDuckDB
	case "clickhouse":
		return "clickhouse", FamilyClickHouse
	case "hive", "hive2", "hiveserver2", "hs2", "apache-hive":
		return "hive", FamilyHive
	case "trino", "presto", "prestodb", "prestosql", "presto-db":
		return canonicalName(source), FamilyTrino
	case "firebird", "firebirdsql":
		return "firebird", FamilyFirebird
	case "iris", "intersystems", "intersystemsiris", "inter-systems", "inter-systems-iris",
		"cache", "caché", "cache-db", "cachedb", "intersystems-cache":
		return "iris", FamilyIRIS
	case "tdengine", "iotdb", "apache-iotdb", "apache_iotdb",
		"questdb", "quest-db", "quest_db",
		"influxdb", "influx", "influxdb2", "influxdb3":
		return canonicalName(source), FamilyTimeSeries
	}

	// Substring fallback matching sqlDialectCore.ts heuristics.
	switch {
	case strings.Contains(source, "opengauss") || strings.Contains(source, "gaussdb") || strings.Contains(source, "postgres"):
		return source, FamilyPostgres
	case strings.Contains(source, "mysql") || strings.Contains(source, "mariadb") || strings.Contains(source, "doris") || strings.Contains(source, "diros") || strings.Contains(source, "starrocks") || strings.Contains(source, "oceanbase") || strings.Contains(source, "tidb"):
		return source, FamilyMySQL
	case strings.Contains(source, "oracle") || strings.Contains(source, "dameng") || strings.Contains(source, "dm8"):
		return source, FamilyOracle
	case strings.Contains(source, "sqlserver") || strings.Contains(source, "mssql"):
		return "sqlserver", FamilySQLServer
	case strings.Contains(source, "sqlite"):
		return "sqlite", FamilySQLite
	case strings.Contains(source, "duckdb"):
		return "duckdb", FamilyDuckDB
	case strings.Contains(source, "clickhouse"):
		return "clickhouse", FamilyClickHouse
	case strings.Contains(source, "hive"):
		return "hive", FamilyHive
	case strings.Contains(source, "trino") || strings.Contains(source, "presto"):
		return source, FamilyTrino
	case strings.Contains(source, "iris") || strings.Contains(source, "intersystems"):
		return "iris", FamilyIRIS
	case strings.Contains(source, "tdengine") || strings.Contains(source, "iotdb") || strings.Contains(source, "questdb") || strings.Contains(source, "influx"):
		return source, FamilyTimeSeries
	default:
		return source, FamilyANSI
	}
}

func canonicalName(source string) string {
	switch source {
	case "postgresql", "pg", "pq", "pgx":
		return "postgres"
	case "doris":
		return "diros"
	case "dm", "dm8":
		return "dameng"
	case "pingcap-tidb", "tidb-server":
		return "tidb"
	case "kingbase8", "kingbasees", "kingbasev8":
		return "kingbase"
	case "open_gauss", "open-gauss":
		return "opengauss"
	case "gauss_db", "gauss-db":
		return "gaussdb"
	case "cockroach", "crdb":
		return "cockroachdb"
	case "timescale", "tsdb-timescale":
		return "timescaledb"
	case "kaiwudb":
		return "kwdb"
	case "gbase-8a", "gbase":
		return "gbase8a"
	case "gbase-8c":
		return "gbase8c"
	case "gbase-8s":
		return "gbase8s"
	case "greptime":
		return "greptimedb"
	case "yashan", "yasdb":
		return "yashandb"
	case "prestodb", "prestosql", "presto-db":
		return "presto"
	case "apache-iotdb", "apache_iotdb":
		return "iotdb"
	case "quest-db", "quest_db":
		return "questdb"
	case "influx", "influxdb2", "influxdb3":
		return "influxdb"
	case "gdb", "greatdb":
		return "goldendb"
	case "sphinxql":
		return "sphinx"
	default:
		return source
	}
}

func buildProfile(canonical string, family DialectFamily) DialectProfile {
	p := DialectProfile{
		Canonical:           canonical,
		Family:              family,
		IsSQL:               true,
		DoubleQuotesIdent:   true,
		SystemTables:        map[string]struct{}{},
		PseudoColumns:       map[string]struct{}{},
		ExtraClauseKeywords: map[string]struct{}{},
	}

	switch family {
	case FamilyMySQL:
		p.BacktickQuotes = true
		p.DoubleQuotesIdent = false
		p.HashLineComment = true
		p.BackslashStringEscape = true
		p.ExtraClauseKeywords = keywordSet("straight_join", "force", "ignore", "use", "partition", "duplicate", "regexp", "rlike", "sounds", "div", "mod", "xor")
	case FamilyPostgres:
		p.DoubleQuotesIdent = true
		p.NestedBlockComments = true
		p.DollarQuotes = true
		p.CaseSensitiveQuotedIdent = true
		p.PseudoColumns = postgresPseudoColumns
		p.ExtraClauseKeywords = keywordSet("ilike", "returning", "conflict", "lateral", "ordinality", "filter", "distinct", "fetch", "nulls", "first", "last", "similar", "materialized")
	case FamilyOracle:
		p.DoubleQuotesIdent = true
		p.OracleAltQuotes = true
		p.SlashBlockDelimiter = true
		p.CaseSensitiveQuotedIdent = true
		p.FoldUnquotedUpper = true
		p.SystemTables = oracleSystemTables
		p.PseudoColumns = oraclePseudoColumns
		p.ExtraClauseKeywords = keywordSet("connect", "start", "prior", "minus", "pivot", "unpivot", "keep", "within", "fetch", "next", "only", "ties", "merge", "matched", "returning", "model", "siblings")
	case FamilySQLServer:
		p.BracketQuotes = true
		p.DoubleQuotesIdent = true
		p.GoBatchSeparator = true
		p.ExtraClauseKeywords = keywordSet("top", "apply", "output", "nolock", "merge", "matched", "pivot", "unpivot", "fetch", "next", "only", "exec", "execute", "option")
	case FamilySQLite:
		p.BacktickQuotes = true
		p.DoubleQuotesIdent = true
		p.BracketQuotes = true
		p.PseudoColumns = sqlitePseudoColumns
		p.ExtraClauseKeywords = keywordSet("pragma", "glob", "regexp", "conflict", "returning", "indexed", "rowid", "without")
	case FamilyDuckDB:
		p.DoubleQuotesIdent = true
		p.AllowFromFirst = true
		p.ExtraClauseKeywords = keywordSet("qualify", "exclude", "replace", "pivot", "unpivot", "asof", "positional", "summarize", "attach", "install", "load", "copy", "returning", "using", "sample", "ilike")
	case FamilyClickHouse:
		p.BacktickQuotes = true
		p.DoubleQuotesIdent = true
		p.HashLineComment = true
		p.BackslashStringEscape = true
		p.ExtraClauseKeywords = keywordSet("prewhere", "final", "sample", "array", "global", "settings", "format", "totals", "rollup", "cube", "fill", "interpolate", "ilike", "asof", "any", "all", "semi", "anti")
	case FamilyHive:
		p.BacktickQuotes = true
		p.DoubleQuotesIdent = false
		p.BackslashStringEscape = true
		p.ExtraClauseKeywords = keywordSet("lateral", "view", "explode", "distribute", "cluster", "sort", "tablesample", "overwrite", "msck", "repair", "stored", "location", "partitioned", "rlike", "regexp")
	case FamilyTrino:
		p.DoubleQuotesIdent = true
		p.ExtraClauseKeywords = keywordSet("unnest", "ordinality", "tablesample", "grouping", "sets", "cube", "rollup", "try", "try_cast", "fetch", "only", "ties")
	case FamilyFirebird:
		p.DoubleQuotesIdent = true
		p.ExtraClauseKeywords = keywordSet("first", "skip", "rows", "returning", "block", "execute", "plan", "matching")
	case FamilyIRIS:
		p.DoubleQuotesIdent = true
		p.PseudoColumns = irisPseudoColumns
		p.ExtraClauseKeywords = keywordSet("top", "foreach", "nolock", "noidx")
	case FamilyTimeSeries:
		p.BacktickQuotes = true
		p.DoubleQuotesIdent = true
		p.HashLineComment = canonical == "tdengine"
		p.ExtraClauseKeywords = keywordSet("interval", "sliding", "fill", "state_window", "session", "align", "slimit", "soffset", "latest", "sample", "asof", "lt", "splice", "tags", "stable")
	default:
		p.BacktickQuotes = true
		p.DoubleQuotesIdent = true
		p.BracketQuotes = true
	}
	return p
}

func keywordSet(words ...string) map[string]struct{} {
	set := make(map[string]struct{}, len(words))
	for _, w := range words {
		set[w] = struct{}{}
	}
	return set
}

// IsSystemSchemaOrTable reports whether an unresolvable table reference belongs
// to a well-known engine system schema or pseudo-table (like Oracle DUAL or V$SESSION).
func (p DialectProfile) IsSystemSchemaOrTable(schema, table string) bool {
	s := strings.ToLower(strings.TrimSpace(schema))
	t := strings.ToLower(strings.TrimSpace(table))
	if s != "" {
		if _, ok := commonSystemSchemas[s]; ok {
			return true
		}
		if p.Family == FamilyOracle && (s == "sys" || s == "ordsys" || s == "system" || s == "public") {
			return true
		}
	}
	if _, ok := p.SystemTables[t]; ok {
		return true
	}
	if p.Family == FamilyOracle && (strings.HasPrefix(t, "v$") || strings.HasPrefix(t, "gv$") || strings.HasPrefix(t, "dba_") || strings.HasPrefix(t, "all_") || strings.HasPrefix(t, "user_")) {
		return true
	}
	if p.Family == FamilyFirebird && strings.HasPrefix(t, "rdb$") {
		return true
	}
	if p.Family == FamilySQLServer && (strings.HasPrefix(t, "#") || strings.HasPrefix(t, "@")) {
		return true
	}
	return false
}

// NormalizeIdentifier normalizes an identifier for lookup comparisons according to dialect rules.
func (p DialectProfile) NormalizeIdentifier(name string, quoted bool) string {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return ""
	}
	if p.CaseSensitiveQuotedIdent && quoted {
		return trimmed
	}
	return strings.ToLower(trimmed)
}
