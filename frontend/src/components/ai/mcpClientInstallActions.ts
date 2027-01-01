import type {
  AIMCPClientInstallRequest,
  AIMCPClientInstallStatus,
  AIMCPVerifyRequest,
  AIMCPVerifyResult,
} from '../../types';
import {
  isMCPClientKey,
  isRemoteMCPClientStatus,
  listMCPClientsNeedingUpdate,
  listMCPClientsReadyToInstall,
  type MCPClientKey,
} from '../../utils/mcpClientInstallStatus';
import type { MCPClientInstallCopyParams } from './mcpClientInstallPanelState';

export interface MCPClientInstallService {
  AIInstallMCPClient?: (req: AIMCPClientInstallRequest) => Promise<unknown>;
  AIUninstallMCPClient?: (client: string) => Promise<unknown>;
  AIVerifyLocalMCPServer?: (req: AIMCPVerifyRequest) => Promise<AIMCPVerifyResult>;
  AIInstallClaudeCodeMCP?: () => Promise<unknown>;
  AIInstallCodexMCP?: () => Promise<unknown>;
  AIInstallOpenCodeMCP?: () => Promise<unknown>;
  AIInstallCursorMCP?: () => Promise<unknown>;
  AIInstallAntigravityMCP?: () => Promise<unknown>;
  AIInstallWorkBuddyMCP?: () => Promise<unknown>;
  AIInstallQoderMCP?: () => Promise<unknown>;
  AIInstallZCodeMCP?: () => Promise<unknown>;
  AIInstallDeepSeekHarnessMCP?: () => Promise<unknown>;
  AIInstallKimiMCP?: () => Promise<unknown>;
  AIInstallGrokBuildMCP?: () => Promise<unknown>;
}

type MCPClientCopyFn = (
  key: string,
  fallback: string,
  params?: MCPClientInstallCopyParams,
) => string;

type LocalMCPClientKey = Exclude<MCPClientKey, 'openclaw' | 'hermans' | 'dify' | 'n8n' | 'coze' | 'generic-http'>;

const LEGACY_LOCAL_MCP_INSTALLERS: Partial<Record<LocalMCPClientKey, keyof MCPClientInstallService>> = {
  'claude-code': 'AIInstallClaudeCodeMCP',
  codex: 'AIInstallCodexMCP',
  opencode: 'AIInstallOpenCodeMCP',
  cursor: 'AIInstallCursorMCP',
  antigravity: 'AIInstallAntigravityMCP',
  workbuddy: 'AIInstallWorkBuddyMCP',
  qoder: 'AIInstallQoderMCP',
  zcode: 'AIInstallZCodeMCP',
  'deepseek-harness': 'AIInstallDeepSeekHarnessMCP',
  kimi: 'AIInstallKimiMCP',
  'grok-build': 'AIInstallGrokBuildMCP',
};

const unsupportedInstallMessage = (
  client: LocalMCPClientKey,
  targetLabel: string,
  copy: MCPClientCopyFn,
): string => {
  if (client === 'opencode') {
    return copy(
      'ai_chat.mcp_client.install.message.opencode_not_supported',
      'This version does not support automatic OpenCode MCP installation yet',
    );
  }
  if (client === 'codex') {
    return copy(
      'ai_chat.mcp_client.install.message.codex_not_supported',
      'This version does not support automatic Codex MCP installation yet',
    );
  }
  if (client === 'claude-code') {
    return copy(
      'ai_chat.mcp_client.install.message.claude_not_supported',
      'This version does not support automatic Claude Code MCP installation yet',
    );
  }
  return copy(
    'ai_chat.mcp_client.install.message.auto_install_not_supported',
    'This version does not support automatic {{label}} MCP installation yet',
    { label: targetLabel },
  );
};

export const resolveLocalMCPClientKey = (client?: string): LocalMCPClientKey | null => {
  const key = String(client || '').trim();
  if (!isMCPClientKey(key) || isRemoteMCPClientStatus({ client: key })) {
    return null;
  }
  return key as LocalMCPClientKey;
};

const hasCustomInstallOptions = (options?: Omit<AIMCPClientInstallRequest, 'client'>): boolean => Boolean(
  options && (
    (options.transport && options.transport !== 'stdio')
    || Boolean(options.accessMode)
    || (Array.isArray(options.allowedConnectionIds) && options.allowedConnectionIds.length > 0)
    || Boolean(options.injectGuideSkill)
  ),
);

export const installLocalMCPClient = async (
  service: MCPClientInstallService | null | undefined,
  client: MCPClientKey,
  copy: MCPClientCopyFn,
  targetLabel: string,
  options?: Omit<AIMCPClientInstallRequest, 'client'>,
): Promise<void> => {
  const localClient = resolveLocalMCPClientKey(client);
  if (!localClient) {
    throw new Error(unsupportedInstallMessage('cursor', targetLabel, copy));
  }
  const useCustomOptions = hasCustomInstallOptions(options);
  const legacyMethod = LEGACY_LOCAL_MCP_INSTALLERS[localClient];
  if (!useCustomOptions && legacyMethod && typeof service?.[legacyMethod] === 'function') {
    await (service[legacyMethod] as () => Promise<unknown>)();
    return;
  }
  if (typeof service?.AIInstallMCPClient === 'function') {
    await service.AIInstallMCPClient({
      client: localClient,
      transport: options?.transport || 'stdio',
      accessMode: options?.accessMode || '',
      allowedConnectionIds: options?.allowedConnectionIds || [],
      ...(options?.injectGuideSkill ? { injectGuideSkill: true } : {}),
    });
    return;
  }
  if (!useCustomOptions && legacyMethod) {
    throw new Error(unsupportedInstallMessage(localClient, targetLabel, copy));
  }
  throw new Error(unsupportedInstallMessage(localClient, targetLabel, copy));
};

export const uninstallLocalMCPClient = async (
  service: MCPClientInstallService | null | undefined,
  client: MCPClientKey,
  copy: MCPClientCopyFn,
  targetLabel: string,
): Promise<void> => {
  const localClient = resolveLocalMCPClientKey(client);
  if (!localClient || typeof service?.AIUninstallMCPClient !== 'function') {
    throw new Error(copy(
      'ai_chat.mcp_client.install.message.uninstall_failed',
      'Failed to uninstall {{label}} MCP',
      { label: targetLabel },
    ));
  }
  await service.AIUninstallMCPClient(localClient);
};

export const staleMCPClientLabels = (items?: AIMCPClientInstallStatus[] | null): string[] =>
  listMCPClientsNeedingUpdate(items).map((item) => item.displayName || item.client);

export const detectedUninstalledMCPClientLabels = (items?: AIMCPClientInstallStatus[] | null): string[] =>
  listMCPClientsReadyToInstall(items).map((item) => item.displayName || item.client);

export interface StaleMCPClientUpdateSummary {
  type: 'success' | 'warning' | 'error';
  message: string;
}

export const summarizeStaleMCPClientUpdates = (
  updatedLabels: string[],
  failedLabels: string[],
  copy: MCPClientCopyFn,
): StaleMCPClientUpdateSummary => {
  const updated = updatedLabels.length;
  const failed = failedLabels.length;
  if (updated > 0 && failed === 0) {
    return {
      type: 'success',
      message: copy(
        'ai_chat.mcp_client.install.message.update_all_success',
        'Updated {{count}} clients: {{labels}}',
        { count: updated, labels: updatedLabels.join(', ') },
      ),
    };
  }
  if (updated > 0) {
    return {
      type: 'warning',
      message: copy(
        'ai_chat.mcp_client.install.message.update_all_partial',
        'Updated {{updated}} ({{updatedLabels}}); failed {{failed}} ({{failedLabels}})',
        {
          updated,
          failed,
          updatedLabels: updatedLabels.join(', '),
          failedLabels: failedLabels.join(', '),
        },
      ),
    };
  }
  return {
    type: 'error',
    message: copy(
      'ai_chat.mcp_client.install.message.update_all_failed',
      'Batch update failed: {{failedLabels}}',
      { failedLabels: failedLabels.join(', ') },
    ),
  };
};

export const summarizeDetectedMCPClientInstalls = (
  installedLabels: string[],
  failedLabels: string[],
  copy: MCPClientCopyFn,
): StaleMCPClientUpdateSummary => {
  const installed = installedLabels.length;
  const failed = failedLabels.length;
  if (installed > 0 && failed === 0) {
    return {
      type: 'success',
      message: copy(
        'ai_chat.mcp_client.install.message.install_all_success',
        'Installed {{count}} clients: {{labels}}',
        { count: installed, labels: installedLabels.join(', ') },
      ),
    };
  }
  if (installed > 0) {
    return {
      type: 'warning',
      message: copy(
        'ai_chat.mcp_client.install.message.install_all_partial',
        'Installed {{installed}} ({{installedLabels}}); failed {{failed}} ({{failedLabels}})',
        {
          installed,
          failed,
          installedLabels: installedLabels.join(', '),
          failedLabels: failedLabels.join(', '),
        },
      ),
    };
  }
  return {
    type: 'error',
    message: copy(
      'ai_chat.mcp_client.install.message.install_all_failed',
      'Batch install failed: {{failedLabels}}',
      { failedLabels: failedLabels.join(', ') },
    ),
  };
};
