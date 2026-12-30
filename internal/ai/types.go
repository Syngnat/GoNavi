package ai

// ToolCall 表示 AI 发出的工具调用
type ToolCall struct {
	ID       string           `json:"id"`
	Type     string           `json:"type"` // "function"
	Function ToolCallFunction `json:"function"`
}

// ToolCallFunction 表示单次工具调用的函数信息
type ToolCallFunction struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

// ToolFunction 表示可使用的函数定义
type ToolFunction struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Parameters  any    `json:"parameters"` // JSON Schema definitions
}

// Tool 工具申明
type Tool struct {
	Type     string       `json:"type"` // "function"
	Function ToolFunction `json:"function"`
}

// Message 表示一条对话消息
type Message struct {
	Role             string     `json:"role"` // "system" | "user" | "assistant" | "tool"
	Content          string     `json:"content"`
	Images           []string   `json:"images,omitempty"`            // base64 encoded images with data:image/png;base64,... prefix
	ToolCallID       string     `json:"tool_call_id,omitempty"`      // 当 role 为 "tool" 时必须传递
	ToolCalls        []ToolCall `json:"tool_calls,omitempty"`        // 当 role 为 "assistant" 并试图调工具时传递
	ReasoningContent string     `json:"reasoning_content,omitempty"` // DeepSeek thinking mode 工具调用链路要求原样回传
}

// ChatRequest AI 对话请求
type ChatRequest struct {
	Messages            []Message `json:"messages"`
	Temperature         float64   `json:"temperature"`
	MaxTokens           int       `json:"maxTokens"`
	Tools               []Tool    `json:"tools,omitempty"`
	ImageFallbackPrompt string    `json:"-"`
	ImageOmittedNotice  string    `json:"-"`
	// ReportOutputLimit 要求 provider 在输出被模型的长度上限截断时返回 *OutputLimitError，
	// 而不是把被截断的内容当作正常结束。只有调用方没有显式设置上限、并且能处理截断
	// （agent 续写）时才打开；行内补全等场景用很小的显式上限，本来就期望被截断。
	ReportOutputLimit bool `json:"-"`
}

// OutputLimitError 表示模型输出被长度上限截断（Responses 的 incomplete / max_output_tokens、
// Chat Completions 的 finish_reason=length、Anthropic 的 stop_reason=max_tokens、Gemini 的 MAX_TOKENS）。
// 已经流出的内容仍然有效，调用方可以据此续写。
type OutputLimitError struct {
	Message string
}

func (e *OutputLimitError) Error() string {
	if e == nil || e.Message == "" {
		return "model output was cut off by the output length limit"
	}
	return e.Message
}

// ChatSendOptions 表示一次对话调用的临时覆盖选项，不写回 Provider 配置。
type ChatSendOptions struct {
	Model             string  `json:"model,omitempty"`
	Temperature       float64 `json:"temperature,omitempty"`
	MaxTokens         int     `json:"maxTokens,omitempty"`
	ThinkingIntensity string  `json:"thinkingIntensity,omitempty"` // 会话/面板级思考强度，仅本次请求生效
}

// ChatResponse AI 对话响应
type ChatResponse struct {
	Content          string     `json:"content"`
	ReasoningContent string     `json:"reasoning_content,omitempty"`
	TokensUsed       TokenUsage `json:"tokensUsed"`
	ToolCalls        []ToolCall `json:"tool_calls,omitempty"`
}

// TokenUsage token 用量统计
type TokenUsage struct {
	PromptTokens     int `json:"promptTokens"`
	CompletionTokens int `json:"completionTokens"`
	TotalTokens      int `json:"totalTokens"`
	// CachedTokens is nil when the upstream does not expose cache-hit usage.
	// A non-nil zero means the provider reported that no prompt tokens were cached.
	CachedTokens *int `json:"cachedTokens,omitempty"`
}

// StreamChunk 流式响应片段
type StreamChunk struct {
	Content          string     `json:"content"`
	Thinking         string     `json:"thinking,omitempty"`
	ReasoningContent string     `json:"reasoning_content,omitempty"`
	Done             bool       `json:"done"`
	Error            string     `json:"error,omitempty"`
	ToolCalls        []ToolCall `json:"tool_calls,omitempty"`
	// Usage is normally attached to the terminal chunk. Providers that do not
	// expose usage leave it nil so the UI can show an explicit unavailable value.
	Usage *TokenUsage `json:"usage,omitempty"`
}

// ThinkingIntensity 控制模型思考/推理强度。
// 字面量按服务商差异保留，例如：
//   - OpenAI: none | minimal | low | medium | high | xhigh
//   - Anthropic: off | low | medium | high | xhigh | max
//   - DeepSeek: off | low | medium | high
//   - Gemini: off | minimal | low | medium | high
//
// 不同供应商再映射到 reasoning_effort / thinking / output_config.effort / thinking_level 等字段。
type ThinkingIntensity string

const (
	ThinkingIntensityOff    ThinkingIntensity = "off"
	ThinkingIntensityLow    ThinkingIntensity = "low"
	ThinkingIntensityMedium ThinkingIntensity = "medium"
	ThinkingIntensityHigh   ThinkingIntensity = "high"
)

// ProviderConfig AI Provider 配置
type ProviderConfig struct {
	ID                    string   `json:"id"`
	Type                  string   `json:"type"` // openai | anthropic | gemini | custom
	Name                  string   `json:"name"`
	AuthMode              string   `json:"authMode,omitempty"` // api-key | bearer | local-cli
	APIKey                string   `json:"apiKey"`
	SecretRef             string   `json:"secretRef,omitempty"`
	HasSecret             bool     `json:"hasSecret,omitempty"`
	BaseURL               string   `json:"baseUrl"`
	Model                 string   `json:"model"`
	InlineCompletionModel string   `json:"inlineCompletionModel,omitempty"`
	Models                []string `json:"models,omitempty"`
	// Optional model-picker preferences. They do not alter CLI login or account permissions.
	DisabledModels []string          `json:"disabledModels,omitempty"`
	CustomModels   []string          `json:"customModels,omitempty"`
	// RemovedModels 是用户从模型列表里删除的模型。与 DisabledModels 的区别：
	// 停用只是置灰不可选，删除是从列表里彻底移除（含内置预设与上游同步来的模型，
	// 因此必须持久化，否则下次同步又会回来）。required 模型不允许移除。
	RemovedModels []string `json:"removedModels,omitempty"`
	APIFormat      string            `json:"apiFormat,omitempty"` // openai | openai-responses | anthropic | gemini | cursor-agent | cursor-cli | codex-cli | claude-cli | codebuddy-cli | grok-cli
	Headers        map[string]string `json:"headers,omitempty"`
	ExtraBody      map[string]any    `json:"extraBody,omitempty"`
	MaxTokens      int               `json:"maxTokens,omitempty"`
	ContextWindow  int               `json:"contextWindow,omitempty"`
	// SupportsImages 为 false 表示这个供应商的模型只读文字：智能体不会向它发送图片，
	// 改由桌面端先把图片里的文字识别出来（内置托管模型即是如此）。nil 视为支持。
	SupportsImages *bool             `json:"supportsImages,omitempty"`
	CLIPath        string            `json:"cliPath,omitempty"`
	CLIEnv         map[string]string `json:"cliEnv,omitempty"`
	Temperature    float64           `json:"temperature"`
	// ThinkingIntensity 是 API 供应商的会话级推理强度，合法值域由供应商 profile 决定。
	ThinkingIntensity string `json:"thinkingIntensity,omitempty"`
	// Effort 是本机 CLI 供应商的推理档位。它与 ThinkingIntensity 是两条独立的链：
	// 后者面向 API 供应商，值域由 GoNavi 定义；Effort 的合法值域由目标 CLI 决定，
	// 三个 CLI 两两不同，Codex 还会按模型变化，因此不共用同一个枚举。
	// 空值表示沿用该 CLI 自身的默认档位，不下发任何档位参数。
	Effort string `json:"effort,omitempty"`
	// HeaderTimeoutSeconds 覆盖等待上游响应头的时间，0 表示用 provider 默认值。
	// 托管的内置模型走网关，网关排队 + 冷启动可能明显久于常见上游，需要单独放宽；
	// 它只影响"等到响应头"这一段，不影响流式正文的读取（正文由请求上下文接管）。
	HeaderTimeoutSeconds int `json:"headerTimeoutSeconds,omitempty"`
}

// CLICapabilityView 是按 CLI 的模型/档位能力在前端的只读投影。
// 前端不得自己维护一份值域副本：值域、拒绝语义与预填来源都只有 Go 侧一个 owner，
// 复制一份必然随上游 CLI 版本漂移而失真。
type CLICapabilityView struct {
	APIFormat string `json:"apiFormat"`
	Command   string `json:"command"`
	// SupportsEffort 为 false 时前端不应显示档位控件，而不是显示一个无效的通用输入框。
	SupportsEffort bool     `json:"supportsEffort"`
	EffortValues   []string `json:"effortValues"`
	// EffortValuesVerified 为 false 表示值域来自推断，界面应提示该档位未经实测确认。
	EffortValuesVerified bool `json:"effortValuesVerified"`
	// SupportsModelDiscovery 为 true 时该 CLI 能自行枚举模型，界面可给下拉而非手填。
	SupportsModelDiscovery bool `json:"supportsModelDiscovery"`
	HasConfigSource        bool `json:"hasConfigSource"`
	// DefaultModel / DefaultEffort 来自该 CLI 自身的用户配置，仅用于预填。
	DefaultModel  string `json:"defaultModel"`
	DefaultEffort string `json:"defaultEffort"`
}

// UserPromptSettings 表示用户级自定义提示词配置
type UserPromptSettings struct {
	Global        string `json:"global"`
	Database      string `json:"database"`
	JVM           string `json:"jvm"`
	JVMDiagnostic string `json:"jvmDiagnostic"`
}

// MCPTransport 表示 MCP 服务的传输方式
type MCPTransport string

const (
	MCPTransportStdio          MCPTransport = "stdio"
	MCPTransportStreamableHTTP MCPTransport = "streamable-http"
	MCPTransportSSE            MCPTransport = "sse"
)

// MCPServerConfig 表示一个可配置的 MCP 服务
type MCPServerConfig struct {
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Transport      MCPTransport      `json:"transport"`
	Command        string            `json:"command"`
	Args           []string          `json:"args,omitempty"`
	Env            map[string]string `json:"env,omitempty"`
	URL            string            `json:"url,omitempty"`
	Headers        map[string]string `json:"headers,omitempty"`
	Enabled        bool              `json:"enabled"`
	TimeoutSeconds int               `json:"timeoutSeconds"`
}

// ImportableMCPServer 描述从本机外部 AI 客户端配置中扫描到的可导入 MCP 服务。
type ImportableMCPServer struct {
	Fingerprint     string          `json:"fingerprint"`
	SourceClient    string          `json:"sourceClient"`
	SourceName      string          `json:"sourceName"`
	ConfigPath      string          `json:"configPath"`
	ServerKey       string          `json:"serverKey"`
	AlreadyImported bool            `json:"alreadyImported"`
	HasSecrets      bool            `json:"hasSecrets,omitempty"`
	MaskedPreview   string          `json:"maskedPreview,omitempty"`
	Server          MCPServerConfig `json:"server"`
}

// MCPImportRequest 指定要从本机客户端批量导入的扫描指纹列表。
type MCPImportRequest struct {
	Fingerprints []string `json:"fingerprints"`
	EnableOnSave bool     `json:"enableOnSave,omitempty"`
}

// MCPImportResult 返回一键导入外部客户端 MCP 服务的汇总结果。
type MCPImportResult struct {
	ImportedCount int               `json:"importedCount"`
	SkippedCount  int               `json:"skippedCount"`
	Servers       []MCPServerConfig `json:"servers"`
	Message       string            `json:"message"`
}

// MCPToolDescriptor 表示暴露给模型和前端的 MCP 工具描述
type MCPToolDescriptor struct {
	Alias        string         `json:"alias"`
	ServerID     string         `json:"serverId"`
	ServerName   string         `json:"serverName"`
	OriginalName string         `json:"originalName"`
	Title        string         `json:"title,omitempty"`
	Description  string         `json:"description,omitempty"`
	InputSchema  map[string]any `json:"inputSchema,omitempty"`
}

// MCPToolCallResult 表示一次 MCP 工具调用的结果
type MCPToolCallResult struct {
	Alias             string `json:"alias"`
	ServerID          string `json:"serverId"`
	ServerName        string `json:"serverName"`
	OriginalName      string `json:"originalName"`
	Title             string `json:"title,omitempty"`
	Content           string `json:"content"`
	StructuredContent any    `json:"structuredContent,omitempty"`
	IsError           bool   `json:"isError"`
}

// MCPClientInstallRequest 描述统一 MCP 客户端写入或更新参数。
type MCPClientInstallRequest struct {
	Client               string   `json:"client"`
	Transport            string   `json:"transport,omitempty"`
	AccessMode           string   `json:"accessMode,omitempty"`
	AllowedConnectionIDs []string `json:"allowedConnectionIds,omitempty"`
	InjectGuideSkill     bool     `json:"injectGuideSkill,omitempty"`
}

// MCPClientInstallResult 表示安装或卸载外部 MCP 客户端配置文件的结果。
type MCPClientInstallResult struct {
	Success    bool     `json:"success"`
	Client     string   `json:"client,omitempty"`
	Message    string   `json:"message"`
	ConfigPath string   `json:"configPath,omitempty"`
	GuidePath  string   `json:"guidePath,omitempty"`
	Command    string   `json:"command,omitempty"`
	Args       []string `json:"args,omitempty"`
	Transport  string   `json:"transport,omitempty"`
}

// MCPClientInstallStatus 表示 GoNavi MCP 在外部客户端中的当前安装状态。
type MCPClientInstallStatus struct {
	Client               string   `json:"client"`
	DisplayName          string   `json:"displayName"`
	Category             string   `json:"category,omitempty"`
	InstallMode          string   `json:"installMode,omitempty"`
	Installed            bool     `json:"installed"`
	MatchesCurrent       bool     `json:"matchesCurrent"`
	ClientDetected       bool     `json:"clientDetected"`
	ClientCommand        string   `json:"clientCommand,omitempty"`
	ClientPath           string   `json:"clientPath,omitempty"`
	Message              string   `json:"message"`
	ConfigPath           string   `json:"configPath,omitempty"`
	Command              string   `json:"command,omitempty"`
	Args                 []string `json:"args,omitempty"`
	Transport            string   `json:"transport,omitempty"`
	EndpointURL          string   `json:"endpointUrl,omitempty"`
	SupportsHTTP         bool     `json:"supportsHttp,omitempty"`
	AccessMode           string   `json:"accessMode,omitempty"`
	AllowedConnectionIDs []string `json:"allowedConnectionIds,omitempty"`
}

// MCPVerifyRequest 描述本地 MCP 真实协议握手验活请求。
type MCPVerifyRequest struct {
	Transport            string   `json:"transport,omitempty"`
	AccessMode           string   `json:"accessMode,omitempty"`
	AllowedConnectionIDs []string `json:"allowedConnectionIds,omitempty"`
}

// MCPVerifyResult 描述本地 MCP 协议握手验活结果。
type MCPVerifyResult struct {
	Success       bool     `json:"success"`
	Transport     string   `json:"transport"`
	Endpoint      string   `json:"endpoint,omitempty"`
	ServerName    string   `json:"serverName,omitempty"`
	ServerVersion string   `json:"serverVersion,omitempty"`
	LatencyMs     int64    `json:"latencyMs"`
	ToolCount     int      `json:"toolCount"`
	ToolNames     []string `json:"toolNames,omitempty"`
	Message       string   `json:"message"`
}

// MCPHTTPServerOptions 表示从客户端启动 GoNavi Streamable HTTP MCP 的参数。
type MCPHTTPServerOptions struct {
	Addr                   string   `json:"addr,omitempty"`
	Path                   string   `json:"path,omitempty"`
	Token                  string   `json:"token,omitempty"`
	SchemaOnly             bool     `json:"schemaOnly"`
	AccessMode             string   `json:"accessMode,omitempty"`
	AllowedConnectionIDs   []string `json:"allowedConnectionIds,omitempty"`
	ExposeWorkspaceContext bool     `json:"exposeWorkspaceContext,omitempty"`
	ExposePluginTools      bool     `json:"exposePluginTools,omitempty"`
}

// MCPHTTPServerConfig 表示客户端内置 HTTP MCP 服务的持久化偏好。
// Token 仅保存在 secret store，不会序列化到 ai_config.json。
type MCPHTTPServerConfig struct {
	Enabled                bool     `json:"enabled"`
	Addr                   string   `json:"addr,omitempty"`
	Path                   string   `json:"path,omitempty"`
	SchemaOnly             bool     `json:"schemaOnly"`
	AccessMode             string   `json:"accessMode,omitempty"`
	AllowedConnectionIDs   []string `json:"allowedConnectionIds,omitempty"`
	ExposeWorkspaceContext bool     `json:"exposeWorkspaceContext,omitempty"`
	ExposePluginTools      bool     `json:"exposePluginTools,omitempty"`
	Token                  string   `json:"-"`
}

// MCPHTTPServerStatus 表示客户端内置 HTTP MCP 服务运行状态。
type MCPHTTPServerStatus struct {
	Enabled                bool     `json:"enabled"`
	Running                bool     `json:"running"`
	Addr                   string   `json:"addr"`
	Path                   string   `json:"path"`
	URL                    string   `json:"url"`
	SchemaOnly             bool     `json:"schemaOnly"`
	AccessMode             string   `json:"accessMode,omitempty"`
	AllowedConnectionIDs   []string `json:"allowedConnectionIds,omitempty"`
	ExposeWorkspaceContext bool     `json:"exposeWorkspaceContext,omitempty"`
	ExposePluginTools      bool     `json:"exposePluginTools,omitempty"`
	Token                  string   `json:"token,omitempty"`
	AuthorizationHeader    string   `json:"authorizationHeader,omitempty"`
	StartedAt              int64    `json:"startedAt,omitempty"`
	Message                string   `json:"message"`
}

// ClaudeCodeMCPInstallResult 兼容旧命名，便于平滑迁移到通用结果类型。
type ClaudeCodeMCPInstallResult = MCPClientInstallResult

// SkillScope 表示 Skill 的适用场景
type SkillScope string

const (
	SkillScopeGlobal        SkillScope = "global"
	SkillScopeDatabase      SkillScope = "database"
	SkillScopeJVM           SkillScope = "jvm"
	SkillScopeJVMDiagnostic SkillScope = "jvmDiagnostic"
)

// SkillConfig 表示一个可配置的 Skill
type SkillConfig struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	Description   string   `json:"description,omitempty"`
	SystemPrompt  string   `json:"systemPrompt"`
	Enabled       bool     `json:"enabled"`
	Scopes        []string `json:"scopes,omitempty"`
	RequiredTools []string `json:"requiredTools,omitempty"`
}

// SQLPermissionLevel AI SQL 执行权限级别
type SQLPermissionLevel string

const (
	PermissionReadOnly  SQLPermissionLevel = "readonly"
	PermissionReadWrite SQLPermissionLevel = "readwrite"
	PermissionFull      SQLPermissionLevel = "full"
)

// ContextLevel AI 上下文传递级别
type ContextLevel string

const (
	ContextSchemaOnly  ContextLevel = "schema_only"
	ContextWithSamples ContextLevel = "with_samples"
	ContextWithResults ContextLevel = "with_results"
)

// SQLOperationType SQL 操作类型
type SQLOperationType string

const (
	SQLOpQuery SQLOperationType = "query" // SELECT, SHOW, DESCRIBE, EXPLAIN
	SQLOpDML   SQLOperationType = "dml"   // INSERT, UPDATE, DELETE
	SQLOpDDL   SQLOperationType = "ddl"   // CREATE, ALTER, DROP, TRUNCATE
	SQLOpOther SQLOperationType = "other"
)

// SafetyResult 安全检查结果
type SafetyResult struct {
	Allowed         bool             `json:"allowed"`
	OperationType   SQLOperationType `json:"operationType"`
	RequiresConfirm bool             `json:"requiresConfirm"`
	WarningMessage  string           `json:"warningMessage,omitempty"`
}
