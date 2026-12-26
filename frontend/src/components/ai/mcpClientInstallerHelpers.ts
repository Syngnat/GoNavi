import type { AIMCPClientInstallStatus } from '../../types';
import {
  isMCPClientConnected,
  isMCPClientKey,
  type MCPClientKey,
} from '../../utils/mcpClientInstallStatus';
import type { MCPClientInstallOptionsValue } from './AIMCPClientInstallOptions';
import {
  installLocalMCPClient,
  type MCPClientInstallService,
  type StaleMCPClientUpdateSummary,
} from './mcpClientInstallActions';
import type { MCPClientInstallCopyParams } from './mcpClientInstallPanelState';

export const MCP_CLIENT_DISPLAY_NAMES: Record<MCPClientKey, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  antigravity: 'Antigravity',
  workbuddy: 'WorkBuddy',
  qoder: 'Qoder',
  zcode: 'ZCode',
  'deepseek-harness': 'DeepSeek Harness',
  kimi: 'Kimi Code',
  'grok-build': 'Grok Build',
  'claude-desktop': 'Claude Desktop',
  vscode: 'VS Code',
  'vscode-insiders': 'VS Code Insiders',
  windsurf: 'Windsurf',
  trae: 'Trae',
  'trae-cn': 'Trae CN',
  kiro: 'Kiro',
  zed: 'Zed',
  'gemini-cli': 'Gemini CLI',
  'qwen-code': 'Qwen Code',
  codebuddy: 'CodeBuddy',
  cline: 'Cline',
  'roo-code': 'Roo Code',
  'kilo-code': 'Kilo Code',
  'lm-studio': 'LM Studio',
  openclaw: 'OpenClaw',
  hermans: 'Hermans',
  dify: 'Dify',
  n8n: 'n8n',
  coze: 'Coze',
  'generic-http': 'Streamable HTTP / .mcp.json',
};

export const DEFAULT_MCP_INSTALL_OPTIONS: MCPClientInstallOptionsValue = {
  transport: 'stdio',
  accessMode: '',
  allowedConnectionIds: [],
  injectGuideSkill: false,
};

export const getUnknownErrorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const raw = (error as { message?: unknown }).message;
    if (typeof raw === 'string' && raw.trim()) {
      return raw;
    }
  }
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  return fallback;
};

const normalizeConnectionList = (ids?: string[] | null): string[] =>
  (Array.isArray(ids) ? ids : []).map((id) => String(id || '').trim()).filter(Boolean).sort();

export const optionsFromMCPClientStatus = (
  status?: AIMCPClientInstallStatus,
): MCPClientInstallOptionsValue => {
  if (!status || !status.installed) {
    return DEFAULT_MCP_INSTALL_OPTIONS;
  }
  const transport = status.transport === 'http' && status.supportsHttp ? 'http' : 'stdio';
  return {
    transport,
    accessMode: transport === 'stdio' ? (status.accessMode || '') : '',
    allowedConnectionIds: transport === 'stdio' && Array.isArray(status.allowedConnectionIds)
      ? status.allowedConnectionIds.filter(Boolean)
      : [],
    injectGuideSkill: false,
  };
};

export const resolveEffectiveInstallOptions = (
  status: AIMCPClientInstallStatus | undefined,
  options: MCPClientInstallOptionsValue,
): MCPClientInstallOptionsValue => ({
  transport: status?.supportsHttp ? options.transport : 'stdio',
  accessMode: options.accessMode,
  allowedConnectionIds: options.allowedConnectionIds,
  injectGuideSkill: options.injectGuideSkill === true,
});

export const hasMCPInstallOptionsDrift = (
  status: AIMCPClientInstallStatus | undefined,
  options: MCPClientInstallOptionsValue,
): boolean => {
  if (!status || !isMCPClientConnected(status)) {
    return false;
  }
  const effectiveTransport = status.supportsHttp ? options.transport : 'stdio';
  const currentTransport = status.transport || 'stdio';
  if (effectiveTransport !== currentTransport) {
    return true;
  }
  if (options.injectGuideSkill) {
    return true;
  }
  if (effectiveTransport === 'http') {
    return false;
  }
  if ((status.accessMode || '') !== (options.accessMode || '')) {
    return true;
  }
  const currentConns = normalizeConnectionList(status.allowedConnectionIds);
  const desiredConns = normalizeConnectionList(options.allowedConnectionIds);
  if (currentConns.length !== desiredConns.length) {
    return true;
  }
  return currentConns.some((id, index) => id !== desiredConns[index]);
};

type CopyFn = (
  key: string,
  fallback: string,
  params?: MCPClientInstallCopyParams,
) => string;

export interface BatchMCPClientRunParams {
  targets: AIMCPClientInstallStatus[];
  service: MCPClientInstallService | null;
  copy: CopyFn;
  optionsFor: (status: AIMCPClientInstallStatus) => MCPClientInstallOptionsValue;
  summarize: (succeeded: string[], failed: string[], copy: CopyFn) => StaleMCPClientUpdateSummary;
  logLabel: string;
}

export const executeBatchMCPClientInstalls = async ({
  targets,
  service,
  copy,
  optionsFor,
  summarize,
  logLabel,
}: BatchMCPClientRunParams): Promise<{ succeeded: string[]; summary: StaleMCPClientUpdateSummary }> => {
  const succeeded: string[] = [];
  const failed: string[] = [];
  for (const status of targets) {
    const label = status.displayName || status.client;
    const client = isMCPClientKey(status.client) ? status.client : null;
    if (!client) {
      failed.push(label);
      continue;
    }
    try {
      await installLocalMCPClient(service, client, copy, label, optionsFor(status));
      succeeded.push(label);
    } catch (error: unknown) {
      console.warn(`[AI] ${logLabel} failed`, status.client, error);
      failed.push(label);
    }
  }
  return { succeeded, summary: summarize(succeeded, failed, copy) };
};
