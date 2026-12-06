package connection

// SchemaVisibilityRule defines how schemas are displayed for one database in a
// saved connection. Mode is interpreted by the client (for example, "include"
// or "exclude") and Schemas contains the affected schema names.
type SchemaVisibilityRule struct {
	Mode    string   `json:"mode"`
	Schemas []string `json:"schemas,omitempty"`
}

type ConnectionProfile struct {
	ID                         string           `json:"id"`
	Name                       string           `json:"name"`
	CreatedAt                  int64            `json:"createdAt,omitempty"`
	EnvironmentType            string           `json:"environmentType,omitempty"`
	Config                     ConnectionConfig `json:"config"`
	HasPrimaryPassword         bool             `json:"hasPrimaryPassword,omitempty"`
	HasSSHPassword             bool             `json:"hasSSHPassword,omitempty"`
	HasSSHKeyPassphrase        bool             `json:"hasSSHKeyPassphrase,omitempty"`
	HasProxyPassword           bool             `json:"hasProxyPassword,omitempty"`
	HasHTTPTunnelPassword      bool             `json:"hasHttpTunnelPassword,omitempty"`
	HasMySQLReplicaPassword    bool             `json:"hasMySQLReplicaPassword,omitempty"`
	HasMongoReplicaPassword    bool             `json:"hasMongoReplicaPassword,omitempty"`
	HasRedisSentinelPassword   bool             `json:"hasRedisSentinelPassword,omitempty"`
	HasOpaqueURI               bool             `json:"hasOpaqueURI,omitempty"`
	HasOpaqueDSN               bool             `json:"hasOpaqueDSN,omitempty"`
	HasJVMJMXPassword          bool             `json:"hasJVMJMXPassword,omitempty"`
	HasJVMEndpointAPIKey       bool             `json:"hasJVMEndpointAPIKey,omitempty"`
	HasJVMAgentAPIKey          bool             `json:"hasJVMAgentAPIKey,omitempty"`
	HasJVMDiagnosticAPIKey     bool             `json:"hasJVMDiagnosticAPIKey,omitempty"`
	HasSensitiveParams         bool             `json:"hasSensitiveConnectionParams,omitempty"`
}

type ConnectionProfileInput struct {
	ConnectionID               string           `json:"connectionId"`
	ID                         string           `json:"id,omitempty"`
	Name                       string           `json:"name"`
	CreatedAt                  int64            `json:"createdAt,omitempty"`
	EnvironmentType            string           `json:"environmentType,omitempty"`
	Config                     ConnectionConfig `json:"config"`
	CloneSecretsFromProfileID  string           `json:"cloneSecretsFromProfileId,omitempty"`
	ClearPrimaryPassword       bool             `json:"clearPrimaryPassword,omitempty"`
	ClearSSHPassword           bool             `json:"clearSSHPassword,omitempty"`
	ClearSSHKeyPassphrase      bool             `json:"clearSSHKeyPassphrase,omitempty"`
	ClearProxyPassword         bool             `json:"clearProxyPassword,omitempty"`
	ClearHTTPTunnelPassword    bool             `json:"clearHttpTunnelPassword,omitempty"`
	ClearMySQLReplicaPassword  bool             `json:"clearMySQLReplicaPassword,omitempty"`
	ClearMongoReplicaPassword  bool             `json:"clearMongoReplicaPassword,omitempty"`
	ClearRedisSentinelPassword bool             `json:"clearRedisSentinelPassword,omitempty"`
	ClearOpaqueURI             bool             `json:"clearOpaqueURI,omitempty"`
	ClearOpaqueDSN             bool             `json:"clearOpaqueDSN,omitempty"`
	ClearJVMJMXPassword        bool             `json:"clearJVMJMXPassword,omitempty"`
	ClearJVMEndpointAPIKey     bool             `json:"clearJVMEndpointAPIKey,omitempty"`
	ClearJVMAgentAPIKey        bool             `json:"clearJVMAgentAPIKey,omitempty"`
	ClearJVMDiagnosticAPIKey   bool             `json:"clearJVMDiagnosticAPIKey,omitempty"`
	ClearSensitiveParams       bool             `json:"clearSensitiveConnectionParams,omitempty"`
}

type SwitchConnectionProfileResult struct {
	Switched                        bool                `json:"switched"`
	RequiresTransactionConfirmation bool                `json:"requiresTransactionConfirmation,omitempty"`
	PendingTransactionCount         int                 `json:"pendingTransactionCount,omitempty"`
	RolledBackTransactions          int                 `json:"rolledBackTransactions,omitempty"`
	Connection                      SavedConnectionView `json:"connection"`
}

type SavedConnectionInput struct {
	ID                         string                          `json:"id,omitempty"`
	Name                       string                          `json:"name"`
	CreatedAt                  int64                           `json:"createdAt,omitempty"`
	EnvironmentType            string                          `json:"environmentType,omitempty"`
	Config                     ConnectionConfig                `json:"config"`
	ActiveProfileID            string                          `json:"activeProfileId,omitempty"`
	Profiles                   []ConnectionProfile             `json:"profiles,omitempty"`
	ReplaceProfiles            bool                            `json:"replaceProfiles,omitempty"`
	IncludeDatabases           []string                        `json:"includeDatabases,omitempty"`
	IncludeDatabasePatterns    []string                        `json:"includeDatabasePatterns,omitempty"`
	ExcludeDatabasePatterns    []string                        `json:"excludeDatabasePatterns,omitempty"`
	IncludeRedisDatabases      []int                           `json:"includeRedisDatabases,omitempty"`
	SchemaVisibilityByDatabase map[string]SchemaVisibilityRule `json:"schemaVisibilityByDatabase,omitempty"`
	IconType                   string                          `json:"iconType,omitempty"`
	IconColor                  string                          `json:"iconColor,omitempty"`
	ClearPrimaryPassword       bool                            `json:"clearPrimaryPassword,omitempty"`
	ClearSSHPassword           bool                            `json:"clearSSHPassword,omitempty"`
	ClearSSHKeyPassphrase      bool                            `json:"clearSSHKeyPassphrase,omitempty"`
	ClearProxyPassword         bool                            `json:"clearProxyPassword,omitempty"`
	ClearHTTPTunnelPassword    bool                            `json:"clearHttpTunnelPassword,omitempty"`
	ClearMySQLReplicaPassword  bool                            `json:"clearMySQLReplicaPassword,omitempty"`
	ClearMongoReplicaPassword  bool                            `json:"clearMongoReplicaPassword,omitempty"`
	ClearRedisSentinelPassword bool                            `json:"clearRedisSentinelPassword,omitempty"`
	ClearOpaqueURI             bool                            `json:"clearOpaqueURI,omitempty"`
	ClearOpaqueDSN             bool                            `json:"clearOpaqueDSN,omitempty"`
	ClearJVMJMXPassword        bool                            `json:"clearJVMJMXPassword,omitempty"`
	ClearJVMEndpointAPIKey     bool                            `json:"clearJVMEndpointAPIKey,omitempty"`
	ClearJVMAgentAPIKey        bool                            `json:"clearJVMAgentAPIKey,omitempty"`
	ClearJVMDiagnosticAPIKey   bool                            `json:"clearJVMDiagnosticAPIKey,omitempty"`
	ClearSensitiveParams       bool                            `json:"clearSensitiveConnectionParams,omitempty"`
	// Revision 是客户端读取时的版本号。非 0 时服务端会拒绝覆盖已被其他客户端修改的记录。
	Revision uint64 `json:"revision,omitempty"`
}

// ConnectionVisibilityInput updates only the database and schema visibility
// metadata of an existing saved connection.
type ConnectionVisibilityInput struct {
	ID                         string                          `json:"id"`
	IncludeDatabases           []string                        `json:"includeDatabases,omitempty"`
	IncludeDatabasePatterns    []string                        `json:"includeDatabasePatterns,omitempty"`
	ExcludeDatabasePatterns    []string                        `json:"excludeDatabasePatterns,omitempty"`
	IncludeRedisDatabases      []int                           `json:"includeRedisDatabases,omitempty"`
	SchemaVisibilityByDatabase map[string]SchemaVisibilityRule `json:"schemaVisibilityByDatabase,omitempty"`
}

type SavedConnectionView struct {
	ID                         string                          `json:"id"`
	Name                       string                          `json:"name"`
	CreatedAt                  int64                           `json:"createdAt,omitempty"`
	EnvironmentType            string                          `json:"environmentType,omitempty"`
	Config                     ConnectionConfig                `json:"config"`
	IncludeDatabases           []string                        `json:"includeDatabases,omitempty"`
	IncludeDatabasePatterns    []string                        `json:"includeDatabasePatterns,omitempty"`
	ExcludeDatabasePatterns    []string                        `json:"excludeDatabasePatterns,omitempty"`
	IncludeRedisDatabases      []int                           `json:"includeRedisDatabases,omitempty"`
	SchemaVisibilityByDatabase map[string]SchemaVisibilityRule `json:"schemaVisibilityByDatabase,omitempty"`
	IconType                   string                          `json:"iconType,omitempty"`
	IconColor                  string                          `json:"iconColor,omitempty"`
	SecretRef                  string                          `json:"secretRef,omitempty"`
	HasPrimaryPassword         bool                            `json:"hasPrimaryPassword,omitempty"`
	HasSSHPassword             bool                            `json:"hasSSHPassword,omitempty"`
	HasSSHKeyPassphrase        bool                            `json:"hasSSHKeyPassphrase,omitempty"`
	HasProxyPassword           bool                            `json:"hasProxyPassword,omitempty"`
	HasHTTPTunnelPassword      bool                            `json:"hasHttpTunnelPassword,omitempty"`
	HasMySQLReplicaPassword    bool                            `json:"hasMySQLReplicaPassword,omitempty"`
	HasMongoReplicaPassword    bool                            `json:"hasMongoReplicaPassword,omitempty"`
	HasRedisSentinelPassword   bool                            `json:"hasRedisSentinelPassword,omitempty"`
	HasOpaqueURI               bool                            `json:"hasOpaqueURI,omitempty"`
	HasOpaqueDSN               bool                            `json:"hasOpaqueDSN,omitempty"`
	HasJVMJMXPassword          bool                            `json:"hasJVMJMXPassword,omitempty"`
	HasJVMEndpointAPIKey       bool                            `json:"hasJVMEndpointAPIKey,omitempty"`
	HasJVMAgentAPIKey          bool                            `json:"hasJVMAgentAPIKey,omitempty"`
	HasJVMDiagnosticAPIKey     bool                            `json:"hasJVMDiagnosticAPIKey,omitempty"`
	HasSensitiveParams         bool                            `json:"hasSensitiveConnectionParams,omitempty"`
	ActiveProfileID            string                          `json:"activeProfileId,omitempty"`
	ActiveProfileName          string                          `json:"activeProfileName,omitempty"`
	Profiles                   []ConnectionProfile             `json:"profiles,omitempty"`
	// Revision 每次保存自增；客户端保存时回传该值以实现乐观并发控制。
	Revision uint64 `json:"revision,omitempty"`
}

type LegacySavedConnection = SavedConnectionInput

type SaveGlobalProxyInput struct {
	Enabled       bool   `json:"enabled"`
	Type          string `json:"type"`
	Host          string `json:"host"`
	Port          int    `json:"port"`
	User          string `json:"user,omitempty"`
	Password      string `json:"password,omitempty"`
	ClearPassword bool   `json:"clearPassword,omitempty"`
}

type TestGlobalProxyInput struct {
	Proxy          SaveGlobalProxyInput `json:"proxy"`
	URL            string               `json:"url"`
	TimeoutSeconds int                  `json:"timeoutSeconds,omitempty"`
}

type GlobalProxyTestResult struct {
	URL        string `json:"url"`
	FinalURL   string `json:"finalUrl,omitempty"`
	StatusCode int    `json:"statusCode,omitempty"`
	Status     string `json:"status,omitempty"`
	DurationMs int64  `json:"durationMs"`
	ViaProxy   bool   `json:"viaProxy"`
}

type GlobalProxyView struct {
	Enabled     bool   `json:"enabled"`
	Type        string `json:"type"`
	Host        string `json:"host"`
	Port        int    `json:"port"`
	User        string `json:"user,omitempty"`
	Password    string `json:"password,omitempty"`
	HasPassword bool   `json:"hasPassword,omitempty"`
	SecretRef   string `json:"secretRef,omitempty"`
}

type LegacyGlobalProxyInput = SaveGlobalProxyInput
