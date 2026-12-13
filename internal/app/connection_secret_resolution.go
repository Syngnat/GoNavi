package app

import (
	"context"
	"errors"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/secretstore"
)

func (a *App) resolveConnectionSecrets(config connection.ConnectionConfig) (connection.ConnectionConfig, error) {
	return a.resolveConnectionSecretsContext(context.Background(), config)
}

func (a *App) resolveConnectionSecretsContext(ctx context.Context, config connection.ConnectionConfig) (connection.ConnectionConfig, error) {
	if config.HasResolvedSavedSnapshot() {
		return config, nil
	}
	if strings.TrimSpace(config.ID) == "" {
		return config, nil
	}

	repo := newSavedConnectionRepository(a.configDir, a.secretStore)
	var (
		view   connection.SavedConnectionView
		bundle connectionSecretBundle
		err    error
	)
	if strings.TrimSpace(config.ProfileID) != "" {
		view, bundle, err = repo.loadConnectionProfileSnapshotContext(ctx, config.ID, config.ProfileID)
	} else {
		view, bundle, err = repo.loadConnectionSnapshotContext(ctx, config.ID)
	}
	if err != nil {
		if ctx != nil && ctx.Err() != nil {
			return config, ctx.Err()
		}
		if shouldFallbackToInlineConnectionSecrets(config, err) {
			base := config
			allowEndpointFields := true
			// Web/headless 下即使回退到调用方内联密钥，也必须以保存快照为基座：
			// 不允许把内联密钥或 URI/DSN 合并进调用方随意指定的端点。
			if strings.TrimSpace(view.ID) != "" && (a.headlessRuntime || a.webRuntime || connectionMetadataLooksEmpty(base)) {
				base = preserveSafeRuntimeConfigOverrides(view.Config, config, a.webRuntime)
				allowEndpointFields = !(a.headlessRuntime || a.webRuntime)
			}
			resolved := mergeInlineConnectionSecretsForBase(base, config, allowEndpointFields)
			resolved = preserveOracleRuntimeSchema(resolved, config)
			resolved.ProfileID = ""
			if a.headlessRuntime || a.webRuntime {
				resolved = resolved.WithResolvedSavedSnapshot()
			}
			return resolved, nil
		}
		return config, a.normalizeConnectionSecretResolutionError(config, err)
	}

	base := config
	if a.headlessRuntime || a.webRuntime {
		// Headless/Web 调用方只允许通过已保存连接的 ID 引用连接：必须始终以
		// 保存快照的配置为基座再合并密钥，同时保留安全的运行期选库、超时、
		// 进度回调与只读策略，避免切库失效或丢失强制保护。
		base = preserveSafeRuntimeConfigOverrides(view.Config, config, a.webRuntime)
	} else if connectionMetadataLooksEmpty(base) {
		base = view.Config
	}
	resolved := mergeConnectionSecretBundleIntoConfig(base, bundle)
	resolved = preserveOracleRuntimeSchema(resolved, config)
	resolved.ID = view.ID
	resolved.ProfileID = ""
	if a.headlessRuntime || a.webRuntime {
		resolved = resolved.WithResolvedSavedSnapshot()
	}

	return resolved, nil
}

func preserveOracleRuntimeSchema(resolved connection.ConnectionConfig, requested connection.ConnectionConfig) connection.ConnectionConfig {
	if schema := requested.RuntimeOracleCurrentSchema(); schema != "" {
		return resolved.WithRuntimeOracleCurrentSchema(schema)
	}
	return resolved
}

func mergeConnectionProtection(base, extra connection.ConnectionProtectionConfig) connection.ConnectionProtectionConfig {
	return connection.ConnectionProtectionConfig{
		RestrictDataEdit:        base.RestrictDataEdit || extra.RestrictDataEdit,
		RestrictStructureEdit:   base.RestrictStructureEdit || extra.RestrictStructureEdit,
		RestrictScriptExecution: base.RestrictScriptExecution || extra.RestrictScriptExecution,
		RestrictDataImport:      base.RestrictDataImport || extra.RestrictDataImport,
	}
}

// savedConnectionAllowsRuntimeDatabaseOverride 判断保存快照是否允许按请求切换逻辑库名。
// 文件型数据库（sqlite/duckdb 等）的 Database 是宿主机路径，严禁覆盖以防越权读本地文件。
func savedConnectionAllowsRuntimeDatabaseOverride(saved connection.ConnectionConfig) bool {
	driverType := normalizeDriverType(saved.Type)
	if isFileDatabaseType(driverType) {
		return false
	}
	if driverType == "custom" && isFileDatabaseType(normalizeDriverType(saved.Driver)) {
		return false
	}
	if isPluginDataSourceType(saved.Type) {
		return true
	}
	switch driverType {
	case "oceanbase":
		return !isOceanBaseOracleProtocol(saved)
	case "mysql", "mariadb", "goldendb", "diros", "starrocks", "sphinx",
		"postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb",
		"sqlserver", "iris", "cache", "mongodb", "milvus", "tdengine", "iotdb",
		"clickhouse", "trino", "rabbitmq", "dameng", "redis":
		return true
	default:
		return registryDBNameSelectsDatabase(saved.Type)
	}
}

// preserveSafeRuntimeConfigOverrides 以保存快照为端点基座，只合并安全的运行期字段
// （逻辑选库、超时、SSH 进度回调、只读保护），绝不接管调用方指定的网络端点与凭据。
func preserveSafeRuntimeConfigOverrides(
	saved connection.ConnectionConfig,
	requested connection.ConnectionConfig,
	webRuntime bool,
) connection.ConnectionConfig {
	base := saved
	if requested.Timeout > 0 {
		base.Timeout = requested.Timeout
	}
	if requested.QueryTimeout > 0 {
		base.QueryTimeout = requested.QueryTimeout
	}
	base.SSH = base.SSH.WithInheritedProgressReporter(requested.SSH)
	base = preserveOracleRuntimeSchema(base, requested)
	if normalizeDriverType(base.Type) == "oceanbase" && isOceanBaseOracleProtocol(base) {
		if schema := requested.RuntimeOceanBaseOracleSchema(); schema != "" {
			base = applyOceanBaseOracleCurrentSchemaInit(base, schema)
			base = base.WithRuntimeOceanBaseOracleSchema(schema)
		}
	}
	if requested.HasRuntimeDatabaseOverride() {
		base = base.WithRuntimeDatabaseOverride(requested.RuntimeDatabaseOverride())
	}
	if savedConnectionAllowsRuntimeDatabaseOverride(base) {
		requestedDB := strings.TrimSpace(requested.Database)
		if requestedDB != "" {
			base.Database = requestedDB
		}
		if normalizeDriverType(base.Type) == "redis" {
			if idx, err := strconv.Atoi(requestedDB); requestedDB != "" && err == nil && idx >= 0 {
				base.RedisDB = idx
			} else if requested.RedisDB > 0 {
				base.RedisDB = requested.RedisDB
			}
		}
	}
	if webRuntime {
		base.ReadOnly = base.ReadOnly || requested.ReadOnly
		base.Protection = mergeConnectionProtection(base.Protection, requested.Protection)
	}
	return base
}

func (a *App) validateTestConnectionRequest(config connection.ConnectionConfig) error {
	if err := validateTestConnectionInputWithText(config, a.appText); err != nil {
		return err
	}
	if !a.webRuntime || strings.TrimSpace(config.ID) == "" || connectionMetadataLooksEmpty(config) {
		return nil
	}
	repo := newSavedConnectionRepository(a.configDir, a.secretStore)
	var (
		saved connection.ConnectionConfig
		err   error
	)
	if strings.TrimSpace(config.ProfileID) != "" {
		view, _, loadErr := repo.loadConnectionProfileSnapshotContext(context.Background(), config.ID, config.ProfileID)
		saved, err = view.Config, loadErr
	} else {
		view, findErr := repo.Find(config.ID)
		saved, err = view.Config, findErr
	}
	if err != nil {
		return nil
	}
	if !savedEndpointMatchesRequest(saved, config) {
		return fmt.Errorf("saved connection endpoint cannot be overridden in web runtime; save changes before testing")
	}
	return nil
}

func savedEndpointMatchesRequest(saved, requested connection.ConnectionConfig) bool {
	if reqType := strings.TrimSpace(requested.Type); reqType != "" && normalizeDriverType(reqType) != normalizeDriverType(saved.Type) {
		return false
	}
	if reqHost := strings.TrimSpace(requested.Host); reqHost != "" && !strings.EqualFold(reqHost, strings.TrimSpace(saved.Host)) {
		return false
	}
	if requested.Port > 0 && saved.Port > 0 && requested.Port != saved.Port {
		return false
	}
	if len(requested.Hosts) > 0 && !slices.Equal(requested.Hosts, saved.Hosts) {
		return false
	}
	if !savedConnectionAllowsRuntimeDatabaseOverride(saved) {
		if reqDB := strings.TrimSpace(requested.Database); reqDB != "" && reqDB != strings.TrimSpace(saved.Database) {
			return false
		}
	}
	if requested.UseSSH && (!saved.UseSSH ||
		(strings.TrimSpace(requested.SSH.Host) != "" && !strings.EqualFold(strings.TrimSpace(requested.SSH.Host), strings.TrimSpace(saved.SSH.Host))) ||
		(requested.SSH.Port > 0 && saved.SSH.Port > 0 && requested.SSH.Port != saved.SSH.Port)) {
		return false
	}
	if requested.UseProxy && (!saved.UseProxy ||
		(strings.TrimSpace(requested.Proxy.Host) != "" && !strings.EqualFold(strings.TrimSpace(requested.Proxy.Host), strings.TrimSpace(saved.Proxy.Host))) ||
		(requested.Proxy.Port > 0 && saved.Proxy.Port > 0 && requested.Proxy.Port != saved.Proxy.Port)) {
		return false
	}
	if requested.UseHTTPTunnel && (!saved.UseHTTPTunnel ||
		(strings.TrimSpace(requested.HTTPTunnel.Host) != "" && !strings.EqualFold(strings.TrimSpace(requested.HTTPTunnel.Host), strings.TrimSpace(saved.HTTPTunnel.Host))) ||
		(requested.HTTPTunnel.Port > 0 && saved.HTTPTunnel.Port > 0 && requested.HTTPTunnel.Port != saved.HTTPTunnel.Port)) {
		return false
	}
	return true
}

func shouldFallbackToInlineConnectionSecrets(config connection.ConnectionConfig, err error) bool {
	if err == nil || !connectionConfigCarriesInlineSecrets(config) || secretstore.IsUnavailable(err) {
		return false
	}
	if errors.Is(err, os.ErrNotExist) {
		return true
	}
	lower := strings.ToLower(strings.TrimSpace(err.Error()))
	return strings.Contains(lower, "saved connection not found:")
}

func connectionConfigCarriesInlineSecrets(config connection.ConnectionConfig) bool {
	return strings.TrimSpace(config.Password) != "" ||
		strings.TrimSpace(config.SSH.Password) != "" ||
		strings.TrimSpace(config.SSH.KeyPassphrase) != "" ||
		strings.TrimSpace(config.Proxy.Password) != "" ||
		strings.TrimSpace(config.HTTPTunnel.Password) != "" ||
		strings.TrimSpace(config.MySQLReplicaPassword) != "" ||
		strings.TrimSpace(config.MongoReplicaPassword) != "" ||
		strings.TrimSpace(config.RedisSentinelPassword) != "" ||
		strings.TrimSpace(config.URI) != "" ||
		strings.TrimSpace(config.DSN) != "" ||
		strings.TrimSpace(config.JVM.JMX.Password) != "" ||
		strings.TrimSpace(config.JVM.Endpoint.APIKey) != "" ||
		strings.TrimSpace(config.JVM.Agent.APIKey) != "" ||
		strings.TrimSpace(config.JVM.Diagnostic.APIKey) != "" ||
		func() bool {
			_, sensitive := partitionConnectionParams(config.ConnectionParams)
			return strings.TrimSpace(sensitive) != ""
		}()
}

func mergeInlineConnectionSecrets(base connection.ConnectionConfig, inline connection.ConnectionConfig) connection.ConnectionConfig {
	return mergeInlineConnectionSecretsForBase(base, inline, true)
}

func mergeInlineConnectionSecretsForBase(base connection.ConnectionConfig, inline connection.ConnectionConfig, allowEndpointFields bool) connection.ConnectionConfig {
	merged := base
	if strings.TrimSpace(inline.Password) != "" {
		merged.Password = inline.Password
	}
	if strings.TrimSpace(inline.SSH.Password) != "" {
		merged.SSH.Password = inline.SSH.Password
	}
	if strings.TrimSpace(inline.SSH.KeyPassphrase) != "" {
		merged.SSH.KeyPassphrase = inline.SSH.KeyPassphrase
	}
	if strings.TrimSpace(inline.Proxy.Password) != "" {
		merged.Proxy.Password = inline.Proxy.Password
	}
	if strings.TrimSpace(inline.HTTPTunnel.Password) != "" {
		merged.HTTPTunnel.Password = inline.HTTPTunnel.Password
	}
	if strings.TrimSpace(inline.MySQLReplicaPassword) != "" {
		merged.MySQLReplicaPassword = inline.MySQLReplicaPassword
	}
	if strings.TrimSpace(inline.MongoReplicaPassword) != "" {
		merged.MongoReplicaPassword = inline.MongoReplicaPassword
	}
	if strings.TrimSpace(inline.RedisSentinelPassword) != "" {
		merged.RedisSentinelPassword = inline.RedisSentinelPassword
	}
	if allowEndpointFields {
		if strings.TrimSpace(inline.URI) != "" {
			merged.URI = inline.URI
		}
		if strings.TrimSpace(inline.DSN) != "" {
			merged.DSN = inline.DSN
		}
	}
	if strings.TrimSpace(inline.JVM.JMX.Password) != "" {
		merged.JVM.JMX.Password = inline.JVM.JMX.Password
	}
	if strings.TrimSpace(inline.JVM.Endpoint.APIKey) != "" {
		merged.JVM.Endpoint.APIKey = inline.JVM.Endpoint.APIKey
	}
	if strings.TrimSpace(inline.JVM.Agent.APIKey) != "" {
		merged.JVM.Agent.APIKey = inline.JVM.Agent.APIKey
	}
	if strings.TrimSpace(inline.JVM.Diagnostic.APIKey) != "" {
		merged.JVM.Diagnostic.APIKey = inline.JVM.Diagnostic.APIKey
	}
	publicParams, sensitiveParams := partitionConnectionParams(inline.ConnectionParams)
	if strings.TrimSpace(sensitiveParams) != "" {
		merged.ConnectionParams = mergeConnectionParams(merged.ConnectionParams, sensitiveParams)
	} else if allowEndpointFields && strings.TrimSpace(merged.ConnectionParams) == "" {
		merged.ConnectionParams = publicParams
	}
	return merged
}

func (a *App) normalizeConnectionSecretResolutionError(config connection.ConnectionConfig, err error) error {
	if err == nil {
		return nil
	}

	lower := strings.ToLower(strings.TrimSpace(err.Error()))
	switch {
	case strings.Contains(lower, "saved connection not found:"):
		if connectionMetadataLooksEmpty(config) {
			return fmt.Errorf("%s", a.appText("connection_modal.secret.error.saved_connection_deleted", nil))
		}
		return fmt.Errorf("%s", a.appText("connection_modal.secret.error.saved_connection_missing", nil))
	case errors.Is(err, os.ErrNotExist):
		return fmt.Errorf("%s", a.appText("connection_modal.secret.error.saved_connection_missing", nil))
	case strings.Contains(lower, "secret store unavailable"):
		return fmt.Errorf("%s", a.appText("connection_modal.secret.error.store_unavailable", nil))
	default:
		return err
	}
}

func connectionMetadataLooksEmpty(config connection.ConnectionConfig) bool {
	return strings.TrimSpace(config.Type) == "" &&
		strings.TrimSpace(config.Host) == "" &&
		config.Port == 0 &&
		strings.TrimSpace(config.User) == "" &&
		strings.TrimSpace(config.Database) == "" &&
		strings.TrimSpace(config.DSN) == "" &&
		strings.TrimSpace(config.URI) == "" &&
		len(config.Hosts) == 0
}

func mergeConnectionSecretBundleIntoConfig(config connection.ConnectionConfig, bundle connectionSecretBundle) connection.ConnectionConfig {
	merged := config
	if strings.TrimSpace(merged.Password) == "" {
		merged.Password = bundle.Password
	}
	if strings.TrimSpace(merged.SSH.Password) == "" {
		merged.SSH.Password = bundle.SSHPassword
	}
	if strings.TrimSpace(merged.SSH.KeyPassphrase) == "" {
		merged.SSH.KeyPassphrase = bundle.SSHKeyPassphrase
	}
	if strings.TrimSpace(merged.Proxy.Password) == "" {
		merged.Proxy.Password = bundle.ProxyPassword
	}
	if strings.TrimSpace(merged.HTTPTunnel.Password) == "" {
		merged.HTTPTunnel.Password = bundle.HTTPTunnelPassword
	}
	if strings.TrimSpace(merged.MySQLReplicaPassword) == "" {
		merged.MySQLReplicaPassword = bundle.MySQLReplicaPassword
	}
	if strings.TrimSpace(merged.MongoReplicaPassword) == "" {
		merged.MongoReplicaPassword = bundle.MongoReplicaPassword
	}
	if strings.TrimSpace(merged.RedisSentinelPassword) == "" {
		merged.RedisSentinelPassword = bundle.RedisSentinelPassword
	}
	if strings.TrimSpace(merged.URI) == "" {
		merged.URI = bundle.OpaqueURI
	}
	if strings.TrimSpace(merged.DSN) == "" {
		merged.DSN = bundle.OpaqueDSN
	}
	if strings.TrimSpace(merged.JVM.JMX.Password) == "" {
		merged.JVM.JMX.Password = bundle.JVMJMXPassword
	}
	if strings.TrimSpace(merged.JVM.Endpoint.APIKey) == "" {
		merged.JVM.Endpoint.APIKey = bundle.JVMEndpointAPIKey
	}
	if strings.TrimSpace(merged.JVM.Agent.APIKey) == "" {
		merged.JVM.Agent.APIKey = bundle.JVMAgentAPIKey
	}
	if strings.TrimSpace(merged.JVM.Diagnostic.APIKey) == "" {
		merged.JVM.Diagnostic.APIKey = bundle.JVMDiagnosticAPIKey
	}
	merged.ConnectionParams = mergeConnectionParams(merged.ConnectionParams, bundle.SensitiveParams)
	return merged
}
