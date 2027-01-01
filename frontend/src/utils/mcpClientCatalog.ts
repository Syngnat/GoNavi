import type { AIMCPClientInstallStatus } from '../types';

export type MCPClientKey =
  | 'claude-code'
  | 'codex'
  | 'opencode'
  | 'cursor'
  | 'antigravity'
  | 'workbuddy'
  | 'qoder'
  | 'zcode'
  | 'deepseek-harness'
  | 'kimi'
  | 'grok-build'
  | 'claude-desktop'
  | 'vscode'
  | 'vscode-insiders'
  | 'windsurf'
  | 'trae'
  | 'trae-cn'
  | 'kiro'
  | 'zed'
  | 'gemini-cli'
  | 'qwen-code'
  | 'codebuddy'
  | 'cline'
  | 'roo-code'
  | 'kilo-code'
  | 'lm-studio'
  | 'openclaw'
  | 'hermans'
  | 'dify'
  | 'n8n'
  | 'coze'
  | 'generic-http';

export const AUTO_MCP_CLIENTS = new Set<MCPClientKey>([
  'claude-code',
  'codex',
  'opencode',
  'cursor',
  'antigravity',
  'workbuddy',
  'qoder',
  'zcode',
  'deepseek-harness',
  'kimi',
  'grok-build',
  'claude-desktop',
  'vscode',
  'vscode-insiders',
  'windsurf',
  'trae',
  'trae-cn',
  'kiro',
  'zed',
  'gemini-cli',
  'qwen-code',
  'codebuddy',
  'cline',
  'roo-code',
  'kilo-code',
  'lm-studio',
]);

export const REMOTE_MCP_CLIENTS = new Set<MCPClientKey>([
  'openclaw',
  'hermans',
  'dify',
  'n8n',
  'coze',
  'generic-http',
]);

const autoEntry = (
  client: MCPClientKey,
  displayName: string,
  category: AIMCPClientInstallStatus['category'],
  clientCommand: string,
  supportsHttp?: boolean,
): AIMCPClientInstallStatus => ({
  client,
  displayName,
  category,
  installMode: 'auto',
  installed: false,
  matchesCurrent: false,
  clientDetected: false,
  clientCommand,
  ...(supportsHttp ? { supportsHttp: true } : {}),
  message: `No ${displayName} user-level GoNavi MCP configuration was detected`,
});

const remoteEntry = (
  client: MCPClientKey,
  displayName: string,
  clientCommand: string,
  message: string,
): AIMCPClientInstallStatus => ({
  client,
  displayName,
  category: 'remote',
  installMode: 'remote',
  installed: false,
  matchesCurrent: false,
  clientDetected: false,
  clientCommand,
  message,
});

export const EMPTY_MCP_CLIENT_STATUSES: AIMCPClientInstallStatus[] = [
  autoEntry('claude-code', 'Claude Code', 'cli', 'claude', true),
  autoEntry('codex', 'Codex', 'cli', 'codex'),
  autoEntry('opencode', 'OpenCode', 'cli', 'opencode', true),
  autoEntry('cursor', 'Cursor', 'ide', 'cursor', true),
  autoEntry('antigravity', 'Antigravity', 'ide', 'agy', true),
  autoEntry('workbuddy', 'WorkBuddy', 'desktop', 'workbuddy', true),
  autoEntry('qoder', 'Qoder', 'ide', 'qodercli', true),
  autoEntry('zcode', 'ZCode', 'cli', 'zcode'),
  autoEntry('deepseek-harness', 'DeepSeek Harness', 'cli', 'dsh'),
  autoEntry('kimi', 'Kimi Code', 'cli', 'kimi', true),
  autoEntry('grok-build', 'Grok Build', 'cli', 'grok'),
  autoEntry('claude-desktop', 'Claude Desktop', 'desktop', 'claude-desktop'),
  autoEntry('vscode', 'VS Code', 'ide', 'code', true),
  autoEntry('vscode-insiders', 'VS Code Insiders', 'ide', 'code-insiders', true),
  autoEntry('windsurf', 'Windsurf', 'ide', 'windsurf', true),
  autoEntry('trae', 'Trae', 'ide', 'trae', true),
  autoEntry('trae-cn', 'Trae CN', 'ide', 'trae-cn', true),
  autoEntry('kiro', 'Kiro', 'ide', 'kiro', true),
  autoEntry('zed', 'Zed', 'ide', 'zed', true),
  autoEntry('gemini-cli', 'Gemini CLI', 'cli', 'gemini', true),
  autoEntry('qwen-code', 'Qwen Code', 'cli', 'qwen', true),
  autoEntry('codebuddy', 'CodeBuddy', 'cli', 'codebuddy', true),
  autoEntry('cline', 'Cline', 'plugin', 'code', true),
  autoEntry('roo-code', 'Roo Code', 'plugin', 'code', true),
  autoEntry('kilo-code', 'Kilo Code', 'plugin', 'code', true),
  autoEntry('lm-studio', 'LM Studio', 'desktop', 'lms', true),
  remoteEntry(
    'openclaw',
    'OpenClaw',
    'openclaw',
    'OpenClaw usually runs on cloud Linux; use a remote MCP bridge to reach Windows GoNavi and do not copy database passwords.',
  ),
  remoteEntry(
    'hermans',
    'Hermans',
    'hermans',
    'Remote Agents such as Hermans should use a remote MCP bridge to reach Windows GoNavi and should not copy database passwords.',
  ),
  remoteEntry(
    'dify',
    'Dify',
    'dify',
    'Dify connects to GoNavi via Streamable HTTP MCP without storing database passwords.',
  ),
  remoteEntry(
    'n8n',
    'n8n',
    'n8n',
    'n8n workflows connect to GoNavi via Streamable HTTP MCP without storing database passwords.',
  ),
  remoteEntry(
    'coze',
    'Coze',
    'coze',
    'Coze bots connect to GoNavi via Streamable HTTP MCP without storing database passwords.',
  ),
  remoteEntry(
    'generic-http',
    'Streamable HTTP / .mcp.json',
    'mcp',
    'Universal Streamable HTTP & project-level .mcp.json snippet for cloud Agents and team workflows.',
  ),
];

export const MCP_CLIENT_ORDER: MCPClientKey[] = EMPTY_MCP_CLIENT_STATUSES.map(
  (item) => item.client as MCPClientKey,
);

export const MCP_CLIENT_KEY_SET = new Set<string>(MCP_CLIENT_ORDER);
