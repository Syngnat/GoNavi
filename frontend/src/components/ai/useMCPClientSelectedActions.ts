import { useCallback, type MutableRefObject } from 'react';

import type {
  AIMCPClientInstallStatus,
  AIMCPVerifyResult,
} from '../../types';
import {
  buildRemoteMCPClientGuide,
  isLocalMCPClientUnavailable,
  isMCPClientConnected,
  isMCPClientKey,
  isRemoteMCPClientStatus,
  type MCPClientKey,
} from '../../utils/mcpClientInstallStatus';
import type { MCPClientInstallOptionsValue } from './AIMCPClientInstallOptions';
import {
  installLocalMCPClient,
  uninstallLocalMCPClient,
  type MCPClientInstallService,
} from './mcpClientInstallActions';
import {
  getUnknownErrorMessage,
  hasMCPInstallOptionsDrift,
  MCP_CLIENT_DISPLAY_NAMES,
  resolveEffectiveInstallOptions,
} from './mcpClientInstallerHelpers';
import { resolveMCPClientCommandName } from './mcpClientInstallPanelState';

export interface MCPClientMessageApi {
  error: (content: string) => unknown;
  success: (content: string) => unknown;
  warning: (content: string) => unknown;
}

export interface AIMCPClientInstallerService extends MCPClientInstallService {
  AIGetMCPClientInstallStatuses?: () => Promise<AIMCPClientInstallStatus[]>;
}

export type MCPInstallerCopyFn = (
  key: string,
  fallback: string,
  params?: Record<string, string | number | boolean | null | undefined>,
) => string;

interface UseMCPClientSelectedActionsOptions {
  clearClientDraft: (client: MCPClientKey) => void;
  copy: MCPInstallerCopyFn;
  copyTextToClipboard: (text: string, successMessage: string) => Promise<void>;
  loadMCPClientStatuses: (options?: { silent?: boolean }) => Promise<void>;
  markSelectionTouched: () => void;
  mcpClientInstallOptions: MCPClientInstallOptionsValue;
  messageApi: MCPClientMessageApi;
  onAfterInstall?: () => void;
  onBeforeInstall?: () => void | Promise<void>;
  onConfigChanged?: () => void;
  resolveAIService: () => Promise<AIMCPClientInstallerService | null>;
  selectedMCPClientCommandText: string;
  selectedMCPClientStatus?: AIMCPClientInstallStatus;
  setMCPVerifyLoading: (loading: boolean) => void;
  setMCPVerifyResult: (result: AIMCPVerifyResult | null) => void;
  verifyRequestSeqRef: MutableRefObject<number>;
}

const useVerifyAndCopyMCPActions = ({
  copy,
  copyTextToClipboard,
  mcpClientInstallOptions,
  messageApi,
  resolveAIService,
  selectedMCPClientCommandText,
  selectedMCPClientStatus,
  setMCPVerifyLoading,
  setMCPVerifyResult,
  verifyRequestSeqRef,
}: Pick<
  UseMCPClientSelectedActionsOptions,
  | 'copy'
  | 'copyTextToClipboard'
  | 'mcpClientInstallOptions'
  | 'messageApi'
  | 'resolveAIService'
  | 'selectedMCPClientCommandText'
  | 'selectedMCPClientStatus'
  | 'setMCPVerifyLoading'
  | 'setMCPVerifyResult'
  | 'verifyRequestSeqRef'
>) => {
  const handleVerifyLocalMCPServer = useCallback(async () => {
    const opts = resolveEffectiveInstallOptions(selectedMCPClientStatus, mcpClientInstallOptions);
    const requestSeq = ++verifyRequestSeqRef.current;
    setMCPVerifyLoading(true);
    try {
      const service = await resolveAIService();
      if (typeof service?.AIVerifyLocalMCPServer !== 'function') {
        throw new Error(copy('ai_chat.mcp_client.install.message.verify_failed', 'MCP handshake verification failed'));
      }
      const result = await service.AIVerifyLocalMCPServer({
        transport: opts.transport,
        accessMode: opts.accessMode,
        allowedConnectionIds: opts.allowedConnectionIds,
      });
      if (verifyRequestSeqRef.current !== requestSeq) {
        return;
      }
      setMCPVerifyResult(result);
      if (result?.success) {
        void messageApi.success(result.message);
      } else {
        void messageApi.error(result?.message || copy('ai_chat.mcp_client.install.message.verify_failed', 'MCP handshake verification failed'));
      }
    } catch (error: unknown) {
      if (verifyRequestSeqRef.current !== requestSeq) {
        return;
      }
      const fallbackMessage = getUnknownErrorMessage(error, copy('ai_chat.mcp_client.install.message.verify_failed', 'MCP handshake verification failed'));
      setMCPVerifyResult({ success: false, transport: opts.transport, latencyMs: 0, toolCount: 0, message: fallbackMessage });
      void messageApi.error(fallbackMessage);
    } finally {
      if (verifyRequestSeqRef.current === requestSeq) {
        setMCPVerifyLoading(false);
      }
    }
  }, [copy, mcpClientInstallOptions, messageApi, resolveAIService, selectedMCPClientStatus, setMCPVerifyLoading, setMCPVerifyResult, verifyRequestSeqRef]);

  const handleCopySelectedMCPConfigPath = useCallback(async () => {
    const configPath = String(selectedMCPClientStatus?.configPath || '').trim();
    if (!configPath) {
      void messageApi.warning(copy('ai_chat.mcp_client.install.message.config_path_missing', 'No config file path is available to copy'));
      return;
    }
    try {
      await copyTextToClipboard(configPath, copy('ai_chat.mcp_client.install.message.config_path_copied', 'Config file path copied'));
    } catch (error: unknown) {
      void messageApi.error(getUnknownErrorMessage(error, copy('ai_chat.mcp_client.install.message.config_path_copy_failed', 'Failed to copy config file path')));
    }
  }, [copy, copyTextToClipboard, messageApi, selectedMCPClientStatus]);

  const handleCopySelectedMCPLaunchCommand = useCallback(async () => {
    if (!selectedMCPClientCommandText) {
      void messageApi.warning(copy('ai_chat.mcp_client.install.message.launch_command_missing', 'No launch command is available to copy'));
      return;
    }
    try {
      await copyTextToClipboard(selectedMCPClientCommandText, copy('ai_chat.mcp_client.install.message.launch_command_copied', 'Launch command copied'));
    } catch (error: unknown) {
      void messageApi.error(getUnknownErrorMessage(error, copy('ai_chat.mcp_client.install.message.launch_command_copy_failed', 'Failed to copy launch command')));
    }
  }, [copy, copyTextToClipboard, messageApi, selectedMCPClientCommandText]);

  return {
    handleCopySelectedMCPConfigPath,
    handleCopySelectedMCPLaunchCommand,
    handleVerifyLocalMCPServer,
  };
};

export const useMCPClientSelectedActions = (options: UseMCPClientSelectedActionsOptions) => {
  const {
    clearClientDraft, copy, copyTextToClipboard, loadMCPClientStatuses, markSelectionTouched,
    mcpClientInstallOptions, messageApi, onAfterInstall, onBeforeInstall, onConfigChanged,
    resolveAIService, selectedMCPClientStatus, setMCPVerifyResult, verifyRequestSeqRef,
  } = options;

  const resolveTarget = useCallback(() => {
    const raw = String(selectedMCPClientStatus?.client || '').trim();
    const targetClient: MCPClientKey = isMCPClientKey(raw) ? raw : 'claude-code';
    return {
      targetClient,
      targetLabel: selectedMCPClientStatus?.displayName || MCP_CLIENT_DISPLAY_NAMES[targetClient],
    };
  }, [selectedMCPClientStatus]);

  const handleInstallSelectedMCPClient = useCallback(async () => {
    const { targetClient, targetLabel } = resolveTarget();
    if (isRemoteMCPClientStatus(selectedMCPClientStatus)) {
      try {
        await onBeforeInstall?.();
        markSelectionTouched();
        await copyTextToClipboard(
          buildRemoteMCPClientGuide(selectedMCPClientStatus),
          copy('ai_chat.mcp_client.install.message.remote_guide_copied', '{{label}} remote connection guide copied', { label: targetLabel }),
        );
      } catch (error: unknown) {
        void messageApi.error(getUnknownErrorMessage(error, copy('ai_chat.mcp_client.install.message.remote_guide_copy_failed', 'Failed to copy {{label}} remote connection guide', { label: targetLabel })));
      } finally {
        onAfterInstall?.();
      }
      return;
    }
    if (isLocalMCPClientUnavailable(selectedMCPClientStatus)) {
      void messageApi.warning(copy(
        'ai_chat.mcp_client.install.message.client_not_detected',
        '{{label}} was not detected locally. Install or enable it, add {{command}} to PATH, then refresh detection before writing MCP configuration.',
        { label: targetLabel, command: resolveMCPClientCommandName(selectedMCPClientStatus) },
      ));
      return;
    }
    if (isMCPClientConnected(selectedMCPClientStatus) && !hasMCPInstallOptionsDrift(selectedMCPClientStatus, mcpClientInstallOptions)) {
      try {
        await onBeforeInstall?.();
        void messageApi.success(copy('ai_chat.mcp_client.install.message.already_connected', '{{label}} is already connected to current GoNavi MCP. No repeated write is needed.', { label: targetLabel }));
      } catch (error: unknown) {
        void messageApi.error(getUnknownErrorMessage(error, copy('ai_chat.mcp_client.install.message.install_failed', 'Failed to install {{label}} MCP', { label: targetLabel })));
      } finally {
        onAfterInstall?.();
      }
      return;
    }
    try {
      await onBeforeInstall?.();
      markSelectionTouched();
      const service = await resolveAIService();
      const opts = resolveEffectiveInstallOptions(selectedMCPClientStatus, mcpClientInstallOptions);
      await installLocalMCPClient(service, targetClient, copy, targetLabel, opts);
      clearClientDraft(targetClient);
      await loadMCPClientStatuses({ silent: true });
      onConfigChanged?.();
      void messageApi.success(copy('ai_chat.mcp_client.install.message.install_success', 'Wrote {{label}} user-level MCP config', { label: targetLabel }));
    } catch (error: unknown) {
      void messageApi.error(getUnknownErrorMessage(error, copy('ai_chat.mcp_client.install.message.install_failed', 'Failed to install {{label}} MCP', { label: targetLabel })));
    } finally {
      onAfterInstall?.();
    }
  }, [clearClientDraft, copy, copyTextToClipboard, loadMCPClientStatuses, markSelectionTouched, mcpClientInstallOptions, messageApi, onAfterInstall, onBeforeInstall, onConfigChanged, resolveAIService, resolveTarget, selectedMCPClientStatus]);

  const handleUninstallSelectedMCPClient = useCallback(async () => {
    const { targetClient, targetLabel } = resolveTarget();
    if (isRemoteMCPClientStatus(selectedMCPClientStatus) || !selectedMCPClientStatus?.installed) {
      return;
    }
    try {
      await onBeforeInstall?.();
      const service = await resolveAIService();
      await uninstallLocalMCPClient(service, targetClient, copy, targetLabel);
      clearClientDraft(targetClient);
      verifyRequestSeqRef.current += 1;
      setMCPVerifyResult(null);
      await loadMCPClientStatuses({ silent: true });
      onConfigChanged?.();
      void messageApi.success(copy('ai_chat.mcp_client.install.message.uninstall_success', 'Removed GoNavi MCP from {{label}}', { label: targetLabel }));
    } catch (error: unknown) {
      void messageApi.error(getUnknownErrorMessage(error, copy('ai_chat.mcp_client.install.message.uninstall_failed', 'Failed to uninstall {{label}} MCP', { label: targetLabel })));
    } finally {
      onAfterInstall?.();
    }
  }, [clearClientDraft, copy, loadMCPClientStatuses, messageApi, onAfterInstall, onBeforeInstall, onConfigChanged, resolveAIService, resolveTarget, selectedMCPClientStatus, setMCPVerifyResult, verifyRequestSeqRef]);

  const verifyAndCopy = useVerifyAndCopyMCPActions(options);
  return {
    ...verifyAndCopy,
    handleInstallSelectedMCPClient,
    handleUninstallSelectedMCPClient,
  };
};
