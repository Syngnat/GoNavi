package sync

import (
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/datasource"
)

// ProgrammableObjectKind identifies a non-table database object synchronized alongside schema.
type ProgrammableObjectKind string

const (
	ProgrammableKindView             ProgrammableObjectKind = "view"
	ProgrammableKindMaterializedView ProgrammableObjectKind = "materialized_view"
	ProgrammableKindFunction         ProgrammableObjectKind = "function"
	ProgrammableKindProcedure        ProgrammableObjectKind = "procedure"
	ProgrammableKindTrigger          ProgrammableObjectKind = "trigger"
)

const (
	ProgrammableConflictReplace      = "replace"
	ProgrammableConflictSkipExisting = "skip_existing"
	ProgrammableConflictDropRecreate = "drop_recreate"
)

// ProgrammableObjectOptions configures programmable object synchronization in SyncConfig.
type ProgrammableObjectOptions struct {
	IncludeViews       bool     `json:"includeViews,omitempty"`
	IncludeFunctions   bool     `json:"includeFunctions,omitempty"`
	IncludeProcedures  bool     `json:"includeProcedures,omitempty"`
	IncludeTriggers    bool     `json:"includeTriggers,omitempty"`
	ConflictPolicy     string   `json:"conflictPolicy,omitempty"`
	StripDefiner       *bool    `json:"stripDefiner,omitempty"`
	SelectedViews      []string `json:"selectedViews,omitempty"`
	SelectedFunctions  []string `json:"selectedFunctions,omitempty"`
	SelectedProcedures []string `json:"selectedProcedures,omitempty"`
	SelectedTriggers   []string `json:"selectedTriggers,omitempty"`
}

func (o *ProgrammableObjectOptions) HasAnyEnabled() bool {
	if o == nil {
		return false
	}
	return o.IncludeViews || o.IncludeFunctions || o.IncludeProcedures || o.IncludeTriggers
}

func (o *ProgrammableObjectOptions) EffectiveConflictPolicy() string {
	if o == nil {
		return ProgrammableConflictReplace
	}
	switch strings.ToLower(strings.TrimSpace(o.ConflictPolicy)) {
	case "", ProgrammableConflictReplace:
		return ProgrammableConflictReplace
	case ProgrammableConflictSkipExisting:
		return ProgrammableConflictSkipExisting
	case ProgrammableConflictDropRecreate:
		return ProgrammableConflictDropRecreate
	default:
		return strings.ToLower(strings.TrimSpace(o.ConflictPolicy))
	}
}

// ValidateProgrammableOptions checks that ConflictPolicy is recognized whenever any programmable object category is enabled.
func ValidateProgrammableOptions(o *ProgrammableObjectOptions) error {
	if o == nil || !o.HasAnyEnabled() {
		return nil
	}
	switch strings.ToLower(strings.TrimSpace(o.ConflictPolicy)) {
	case "", ProgrammableConflictReplace, ProgrammableConflictSkipExisting, ProgrammableConflictDropRecreate:
		return nil
	default:
		return fmt.Errorf("unsupported programmable object conflict policy %q", o.ConflictPolicy)
	}
}

func (o *ProgrammableObjectOptions) EffectiveStripDefiner() bool {
	if o == nil || o.StripDefiner == nil {
		return true
	}
	return *o.StripDefiner
}

func (o *ProgrammableObjectOptions) EnabledKinds() []ProgrammableObjectKind {
	if o == nil {
		return nil
	}
	kinds := make([]ProgrammableObjectKind, 0, 5)
	if o.IncludeFunctions {
		kinds = append(kinds, ProgrammableKindFunction)
	}
	if o.IncludeProcedures {
		kinds = append(kinds, ProgrammableKindProcedure)
	}
	if o.IncludeViews {
		kinds = append(kinds, ProgrammableKindView, ProgrammableKindMaterializedView)
	}
	if o.IncludeTriggers {
		kinds = append(kinds, ProgrammableKindTrigger)
	}
	return kinds
}

// ProgrammableObjectCapability describes which programmable object categories can be
// synchronized for a given source/target connection pair.
type ProgrammableObjectCapability struct {
	Views                 bool   `json:"views"`
	MaterializedViews     bool   `json:"materializedViews,omitempty"`
	Functions             bool   `json:"functions"`
	Procedures            bool   `json:"procedures"`
	Triggers              bool   `json:"triggers"`
	CrossDialect          bool   `json:"crossDialect,omitempty"`
	SourceFamily          string `json:"sourceFamily,omitempty"`
	TargetFamily          string `json:"targetFamily,omitempty"`
	SupportsStripDefiner  bool   `json:"supportsStripDefiner,omitempty"`
	ViewsReason           string `json:"viewsReason,omitempty"`
	FunctionsReason       string `json:"functionsReason,omitempty"`
	ProceduresReason      string `json:"proceduresReason,omitempty"`
	TriggersReason        string `json:"triggersReason,omitempty"`
}

func (c ProgrammableObjectCapability) SupportsKind(kind ProgrammableObjectKind) bool {
	switch kind {
	case ProgrammableKindView:
		return c.Views
	case ProgrammableKindMaterializedView:
		return c.MaterializedViews
	case ProgrammableKindFunction:
		return c.Functions
	case ProgrammableKindProcedure:
		return c.Procedures
	case ProgrammableKindTrigger:
		return c.Triggers
	default:
		return false
	}
}

// ProgrammableObjectMeta describes one discovered programmable object in a database.
type ProgrammableObjectMeta struct {
	Kind         ProgrammableObjectKind `json:"kind"`
	Schema       string                 `json:"schema,omitempty"`
	Name         string                 `json:"name"`
	IdentityArgs string                 `json:"identityArgs,omitempty"` // PostgreSQL overload disambiguation
	TableSchema  string                 `json:"tableSchema,omitempty"`  // Owning table schema for triggers
	TableName    string                 `json:"tableName,omitempty"`    // Owning table name for triggers
	Definition   string                 `json:"definition,omitempty"`
	NativeKey    string                 `json:"nativeKey,omitempty"`
}

func (m ProgrammableObjectMeta) QualifiedName() string {
	schema := strings.TrimSpace(m.Schema)
	name := strings.TrimSpace(m.Name)
	if schema == "" {
		return name
	}
	return schema + "." + name
}

func (m ProgrammableObjectMeta) DisplayName() string {
	base := m.QualifiedName()
	if args := strings.TrimSpace(m.IdentityArgs); args != "" {
		return base + "(" + args + ")"
	}
	return base
}

func (m ProgrammableObjectMeta) CanonicalKey() string {
	kind := strings.ToLower(strings.TrimSpace(string(m.Kind)))
	name := strings.ToLower(strings.TrimSpace(m.Name))
	args := strings.ToLower(strings.TrimSpace(m.IdentityArgs))
	table := strings.ToLower(strings.TrimSpace(m.TableName))
	switch m.Kind {
	case ProgrammableKindTrigger:
		if table != "" {
			return kind + ":" + table + ":" + name
		}
	case ProgrammableKindFunction, ProgrammableKindProcedure:
		if args != "" {
			return kind + ":" + name + "(" + args + ")"
		}
	}
	return kind + ":" + name
}

func (m ProgrammableObjectMeta) CanonicalKeyForTarget(tableRenames map[string]string) string {
	if m.Kind == ProgrammableKindTrigger && len(tableRenames) > 0 {
		if renamed, ok := tableRenames[strings.ToLower(strings.TrimSpace(m.TableName))]; ok && strings.TrimSpace(renamed) != "" {
			copied := m
			copied.TableName = strings.TrimSpace(renamed)
			return copied.CanonicalKey()
		}
	}
	return m.CanonicalKey()
}

// ProgrammableObjectDiffSummary represents one programmable object's comparison status.
type ProgrammableObjectDiffSummary struct {
	Kind         ProgrammableObjectKind `json:"kind"`
	Name         string                 `json:"name"`
	SourceObject string                 `json:"sourceObject,omitempty"`
	TargetObject string                 `json:"targetObject,omitempty"`
	TableName    string                 `json:"tableName,omitempty"`
	Status       string                 `json:"status"` // "missing_in_target", "changed", "identical", "unsupported", "error"
	CanSync      bool                   `json:"canSync"`
	TargetExists bool                   `json:"targetExists"`
	Statements   []string               `json:"statements,omitempty"`
	SourceDDL    string                 `json:"sourceDdl,omitempty"`
	TargetDDL    string                 `json:"targetDdl,omitempty"`
	Message      string                 `json:"message,omitempty"`
	Warnings     []string               `json:"warnings,omitempty"`
}

// ProgrammableObjectSyncItem records the execution outcome for a single programmable object.
type ProgrammableObjectSyncItem struct {
	Kind         ProgrammableObjectKind `json:"kind"`
	Name         string                 `json:"name"`
	TargetObject string                 `json:"targetObject,omitempty"`
	Status       string                 `json:"status"` // "synced", "skipped", "failed", "unsupported"
	Message      string                 `json:"message,omitempty"`
}

type dialectProgrammableSupport struct {
	family            string
	views             bool
	materializedViews bool
	functions         bool
	procedures        bool
	triggers          bool
	stripDefiner      bool
}

// resolveProgrammableDialect returns the exact dialect key for programmable-object extraction,
// preserving distinct engines (e.g. firebird, gbase8s, tidb, cockroachdb, yashandb, questdb,
// greptimedb, starrocks, diros) instead of collapsing them prematurely.
func resolveProgrammableDialect(config connection.ConnectionConfig) string {
	raw := strings.ToLower(strings.TrimSpace(config.Type))
	if raw == "custom" {
		driver := strings.ToLower(strings.TrimSpace(config.Driver))
		if driver != "" {
			raw = driver
		}
	}
	if raw == "oceanbase" && isOceanBaseOracleSyncConnection(config) {
		return "oceanbase_oracle"
	}
	switch raw {
	case "doris":
		return "diros"
	case "postgresql", "pg", "pq", "pgx":
		return "postgres"
	case "mssql", "sql_server", "sql-server":
		return "sqlserver"
	case "dm", "dm8":
		return "dameng"
	case "sqlite3":
		return "sqlite"
	case "kingbase8", "kingbasees", "kingbasev8":
		return "kingbase"
	case "open_gauss", "open-gauss":
		return "opengauss"
	case "gauss_db", "gauss-db":
		return "gaussdb"
	case "greatdb", "gdb":
		return "goldendb"
	case "sphinxql":
		return "sphinx"
	case "intersystems", "intersystemsiris", "inter-systems", "inter-systems-iris":
		return "iris"
	case "caché", "intersystems cache", "intersystems caché", "intersystems-cache", "intersystems-caché", "intersystemscache", "intersystemscaché", "inter-systems-cache", "inter-systems-caché", "intersystems-cache-database", "cache-db", "cachedb":
		return "cache"
	case "taos":
		return "tdengine"
	case "mongo":
		return "mongodb"
	case "elastic", "es":
		return "elasticsearch"
	case "apache-iotdb", "apache_iotdb":
		return "iotdb"
	case "chromadb", "chroma-db":
		return "chroma"
	case "qdrantdb", "qdrant-db":
		return "qdrant"
	case "milvusdb", "milvus-db":
		return "milvus"
	case "rocket-mq", "rocket_mq", "apache-rocketmq", "apache_rocketmq", "rmq":
		return "rocketmq"
	case "mqtts":
		return "mqtt"
	case "apache-kafka", "apache_kafka":
		return "kafka"
	case "rabbit-mq", "rabbit_mq":
		return "rabbitmq"
	case "apache-pulsar", "apache_pulsar":
		return "pulsar"
	}
	if spec, ok := datasource.Lookup(raw); ok && strings.TrimSpace(spec.Type) != "" {
		return strings.ToLower(strings.TrimSpace(spec.Type))
	}
	return raw
}

func isKnownUnsupportedProgrammableDialect(dialect string) bool {
	switch strings.ToLower(strings.TrimSpace(dialect)) {
	case "tdengine", "iotdb", "influxdb", "mongodb", "redis",
		"elasticsearch", "opensearch", "meilisearch", "typesense",
		"qdrant", "chroma", "milvus", "weaviate",
		"etcd", "zookeeper", "kafka", "rabbitmq", "rocketmq", "pulsar", "mqtt", "xxljob",
		"nacos", "jvm", "cassandra", "memcached", "hbase", "sphinx",
		"consul", "apollo", "skywalking", "prometheus", "neo4j":
		return true
	default:
		return false
	}
}

func resolveProgrammableSupportForConfig(config connection.ConnectionConfig) (string, dialectProgrammableSupport) {
	dialect := resolveProgrammableDialect(config)
	sup := resolveDialectProgrammableSupport(dialect)
	if sup.family == "" && strings.EqualFold(strings.TrimSpace(config.Type), "custom") &&
		dialect != "" && !isKnownUnsupportedProgrammableDialect(dialect) {
		sup = dialectProgrammableSupport{
			family:     dialect,
			views:      true,
			functions:  true,
			procedures: true,
			triggers:   true,
		}
	}
	return dialect, sup
}

func resolveDialectProgrammableSupport(dialect string) dialectProgrammableSupport {
	switch dialect {
	case "mysql", "mariadb", "oceanbase", "goldendb":
		return dialectProgrammableSupport{
			family: "mysql", views: true, functions: true, procedures: true, triggers: true, stripDefiner: true,
		}
	case "gbase8a":
		return dialectProgrammableSupport{
			family: "mysql", views: true, functions: true, procedures: true, triggers: false, stripDefiner: true,
		}
	case "tidb":
		return dialectProgrammableSupport{
			family: "mysql", views: true, functions: false, procedures: false, triggers: false, stripDefiner: true,
		}
	case "diros", "starrocks":
		return dialectProgrammableSupport{
			family: dialect, views: true, materializedViews: true, functions: false, procedures: false, triggers: false, stripDefiner: true,
		}
	case "sphinx":
		return dialectProgrammableSupport{family: "sphinx"}
	case "greptimedb":
		return dialectProgrammableSupport{family: "greptimedb", views: true}
	case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "gbase8c", "timescaledb":
		return dialectProgrammableSupport{
			family: "postgres", views: true, materializedViews: true, functions: true, procedures: true, triggers: true,
		}
	case "cockroachdb":
		return dialectProgrammableSupport{
			family: "postgres", views: true, materializedViews: true, functions: true, procedures: false, triggers: false,
		}
	case "kwdb":
		return dialectProgrammableSupport{
			family: "postgres", views: true, materializedViews: false, functions: true, procedures: true, triggers: true,
		}
	case "oracle", "oceanbase_oracle", "yashandb":
		return dialectProgrammableSupport{
			family: "oracle", views: true, materializedViews: true, functions: true, procedures: true, triggers: true,
		}
	case "dameng":
		return dialectProgrammableSupport{
			family: "dameng", views: true, materializedViews: true, functions: true, procedures: true, triggers: true,
		}
	case "sqlserver":
		return dialectProgrammableSupport{
			family: "sqlserver", views: true, functions: true, procedures: true, triggers: true,
		}
	case "sqlite":
		return dialectProgrammableSupport{
			family: "sqlite", views: true, triggers: true,
		}
	case "duckdb":
		return dialectProgrammableSupport{
			family: "duckdb", views: true, functions: true,
		}
	case "clickhouse":
		return dialectProgrammableSupport{
			family: "clickhouse", views: true, materializedViews: true, functions: true,
		}
	case "hive":
		return dialectProgrammableSupport{
			family: "hive", views: true,
		}
	case "firebird":
		return dialectProgrammableSupport{
			family: "firebird", views: true, functions: true, procedures: true, triggers: true,
		}
	case "gbase8s":
		return dialectProgrammableSupport{
			family: "gbase8s", views: true, functions: true, procedures: true, triggers: true,
		}
	case "iris", "cache":
		return dialectProgrammableSupport{
			family: "iris", views: true, functions: true, procedures: true, triggers: true,
		}
	case "trino", "presto":
		return dialectProgrammableSupport{
			family: "trino", views: true,
		}
	case "questdb":
		return dialectProgrammableSupport{
			family: "questdb", views: true, materializedViews: true,
		}
	default:
		return dialectProgrammableSupport{}
	}
}

func familiesShareProceduralDialect(sourceFamily, targetFamily string) bool {
	if sourceFamily == "" || targetFamily == "" {
		return false
	}
	if sourceFamily == targetFamily {
		return true
	}
	// Oracle and Dameng share Oracle-compatible PL/SQL syntax for most routines/triggers.
	if (sourceFamily == "oracle" && targetFamily == "dameng") ||
		(sourceFamily == "dameng" && targetFamily == "oracle") {
		return true
	}
	return false
}

func familiesShareViewDialect(sourceFamily, targetFamily string) bool {
	if sourceFamily == "" || targetFamily == "" {
		return false
	}
	if sourceFamily == targetFamily {
		return true
	}
	if (sourceFamily == "diros" || sourceFamily == "starrocks" || sourceFamily == "mysql") &&
		(targetFamily == "diros" || targetFamily == "starrocks" || targetFamily == "mysql") {
		return true
	}
	return false
}

// ResolveProgrammableObjectCapability determines which programmable object categories
// can be synced for a source/target connection pair.
func ResolveProgrammableObjectCapability(sourceConfig, targetConfig connection.ConnectionConfig) ProgrammableObjectCapability {
	_, src := resolveProgrammableSupportForConfig(sourceConfig)
	targetDialect, tgt := resolveProgrammableSupportForConfig(targetConfig)

	cap := ProgrammableObjectCapability{
		SourceFamily:         src.family,
		TargetFamily:         tgt.family,
		SupportsStripDefiner: src.stripDefiner || tgt.stripDefiner,
	}

	// Presto is read-only as a migration target.
	if targetDialect == "presto" {
		reason := "target_read_only"
		cap.ViewsReason = reason
		cap.FunctionsReason = reason
		cap.ProceduresReason = reason
		cap.TriggersReason = reason
		return cap
	}

	sameProcedural := familiesShareProceduralDialect(src.family, tgt.family)
	sameView := sameProcedural || familiesShareViewDialect(src.family, tgt.family)
	cap.CrossDialect = src.family != "" && tgt.family != "" && src.family != tgt.family

	// Views: native on same/compatible SQL family; best-effort SQL translation across any two view-capable SQL dialects.
	switch {
	case !src.views:
		cap.ViewsReason = "source_unsupported"
	case !tgt.views:
		cap.ViewsReason = "target_unsupported"
	default:
		cap.Views = true
		if !sameView {
			cap.ViewsReason = "cross_dialect_best_effort"
		}
	}

	// Materialized views require native engine compatibility (syntax differs drastically across engines).
	if src.materializedViews && tgt.materializedViews && (src.family == tgt.family || sameProcedural) {
		cap.MaterializedViews = true
	}

	// Functions, Procedures, Triggers require compatible procedural languages.
	resolveProcedural := func(srcOK, tgtOK bool) (bool, string) {
		if !srcOK {
			return false, "source_unsupported"
		}
		if !tgtOK {
			return false, "target_unsupported"
		}
		if !sameProcedural {
			return false, "cross_dialect_unsupported"
		}
		if src.family != tgt.family {
			return true, "cross_family_compatible"
		}
		return true, ""
	}
	cap.Functions, cap.FunctionsReason = resolveProcedural(src.functions, tgt.functions)
	cap.Procedures, cap.ProceduresReason = resolveProcedural(src.procedures, tgt.procedures)
	cap.Triggers, cap.TriggersReason = resolveProcedural(src.triggers, tgt.triggers)
	return cap
}
