import type { AIMCPClientInstallStatus } from '../../types';
import {
  isLocalMCPClientUnavailable,
  isMCPClientConnected,
  isRemoteMCPClientStatus,
} from '../../utils/mcpClientInstallStatus';

const CLIENT_MONOGRAM_OVERRIDES: Record<string, string> = {
  'claude-code': 'CC',
  'claude-desktop': 'CD',
  codex: 'CX',
  opencode: 'OC',
  cursor: 'CU',
  antigravity: 'AG',
  workbuddy: 'WB',
  qoder: 'QD',
  zcode: 'ZC',
  'deepseek-harness': 'DS',
  kimi: 'KM',
  'grok-build': 'GB',
  vscode: 'VS',
  'vscode-insiders': 'VI',
  windsurf: 'WS',
  trae: 'TR',
  'trae-cn': 'TC',
  kiro: 'KR',
  zed: 'ZD',
  'gemini-cli': 'GM',
  'qwen-code': 'QW',
  codebuddy: 'CB',
  cline: 'CL',
  'roo-code': 'RC',
  'kilo-code': 'KC',
  'lm-studio': 'LM',
  openclaw: 'OW',
  hermans: 'HM',
  dify: 'DF',
  n8n: 'N8',
  coze: 'CZ',
  'generic-http': 'HT',
};

export const resolveMCPClientMonogram = (status?: Pick<AIMCPClientInstallStatus, 'client' | 'displayName'>): string => {
  const clientKey = String(status?.client || '').trim().toLowerCase();
  if (clientKey && CLIENT_MONOGRAM_OVERRIDES[clientKey]) {
    return CLIENT_MONOGRAM_OVERRIDES[clientKey];
  }
  const displayName = String(status?.displayName || clientKey || 'MC').trim();
  const words = displayName.split(/[\s/-]+/u).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase().slice(0, 2);
  }
  return displayName.replace(/[^a-zA-Z0-9]/gu, '').toUpperCase().slice(0, 2) || 'MC';
};

export const resolveMCPClientCategoryKey = (
  status?: Pick<AIMCPClientInstallStatus, 'client' | 'category' | 'installMode'>,
): { key: string; fallback: string } => {
  if (isRemoteMCPClientStatus(status) || status?.category === 'remote') {
    return { key: 'ai_chat.mcp_client.install.category.remote', fallback: 'Remote' };
  }
  switch (status?.category) {
    case 'ide':
      return { key: 'ai_chat.mcp_client.install.category.ide', fallback: 'IDE' };
    case 'cli':
      return { key: 'ai_chat.mcp_client.install.category.cli', fallback: 'CLI' };
    case 'plugin':
      return { key: 'ai_chat.mcp_client.install.category.plugin', fallback: 'Plugin' };
    case 'desktop':
      return { key: 'ai_chat.mcp_client.install.category.desktop', fallback: 'Desktop' };
    default:
      return { key: 'ai_chat.mcp_client.install.category.local', fallback: 'Local' };
  }
};

export const isFeaturedLocalMCPClient = (status: AIMCPClientInstallStatus): boolean => {
  if (isRemoteMCPClientStatus(status)) {
    return false;
  }
  return (
    status.clientDetected === true
    || isMCPClientConnected(status)
    || (status.installed === true && !isLocalMCPClientUnavailable(status))
  );
};

export const resolveMCPClientSubtitlePreview = (status: AIMCPClientInstallStatus): string => {
  const configPath = String(status.configPath || '').trim();
  if (configPath) {
    return configPath;
  }
  const clientPath = String(status.clientPath || '').trim();
  if (clientPath) {
    return clientPath;
  }
  const cmd = String(status.clientCommand || '').trim();
  if (isRemoteMCPClientStatus(status)) {
    return 'Streamable HTTP / /mcp';
  }
  return cmd ? `${cmd}` : '';
};

export interface PartitionedMCPClients {
  featuredClients: AIMCPClientInstallStatus[];
  secondaryClients: AIMCPClientInstallStatus[];
}

export const partitionMCPClientsForCockpit = (
  items: AIMCPClientInstallStatus[],
): PartitionedMCPClients => {
  const featuredClients: AIMCPClientInstallStatus[] = [];
  const secondaryClients: AIMCPClientInstallStatus[] = [];
  for (const item of items) {
    if (isFeaturedLocalMCPClient(item)) {
      featuredClients.push(item);
    } else {
      secondaryClients.push(item);
    }
  }
  return { featuredClients, secondaryClients };
};

export const countDetectedLocalMCPClients = (items: AIMCPClientInstallStatus[]): number =>
  items.filter(isFeaturedLocalMCPClient).length;
