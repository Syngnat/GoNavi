import { useCallback, useMemo, useRef, useState } from 'react';

import type {
  AIMCPClientInstallStatus,
  AIMCPVerifyResult,
} from '../../types';
import {
  buildRemoteMCPClientQuickStart,
  EMPTY_MCP_CLIENT_STATUSES,
  formatMCPLaunchCommand,
  isMCPClientKey,
  isRemoteMCPClientStatus,
  listMCPClientsNeedingUpdate,
  listMCPClientsReadyToInstall,
  normalizeMCPClientStatuses,
  pickPreferredMCPClient,
  type MCPClientKey,
} from '../../utils/mcpClientInstallStatus';
import type { MCPClientInstallOptionsValue } from './AIMCPClientInstallOptions';
import {
  summarizeDetectedMCPClientInstalls,
  summarizeStaleMCPClientUpdates,
} from './mcpClientInstallActions';
import {
  executeBatchMCPClientInstalls,
  getUnknownErrorMessage,
  hasMCPInstallOptionsDrift,
  optionsFromMCPClientStatus,
  resolveEffectiveInstallOptions,
} from './mcpClientInstallerHelpers';
import {
  translateMCPClientInstallCopy,
  type MCPClientInstallTranslator,
} from './mcpClientInstallPanelState';
import {
  useMCPClientSelectedActions,
  type AIMCPClientInstallerService,
  type MCPClientMessageApi,
  type MCPInstallerCopyFn,
} from './useMCPClientSelectedActions';

export { hasMCPInstallOptionsDrift };

interface UseAIMCPClientInstallerOptions {
  copyTextToClipboard: (text: string, successMessage: string) => Promise<void>;
  messageApi: MCPClientMessageApi;
  onAfterInstall?: () => void;
  onBeforeInstall?: () => void | Promise<void>;
  onConfigChanged?: () => void;
  resolveAIService: () => Promise<AIMCPClientInstallerService | null>;
  translate?: MCPClientInstallTranslator;
}

const useMCPClientBatchActions = ({
  copy,
  loadMCPClientStatuses,
  mcpClientStatuses,
  messageApi,
  onAfterInstall,
  onBeforeInstall,
  onConfigChanged,
  optionsForStatus,
  resolveAIService,
}: {
  copy: MCPInstallerCopyFn;
  loadMCPClientStatuses: (options?: { silent?: boolean }) => Promise<void>;
  mcpClientStatuses: AIMCPClientInstallStatus[];
  messageApi: MCPClientMessageApi;
  onAfterInstall?: () => void;
  onBeforeInstall?: () => void | Promise<void>;
  onConfigChanged?: () => void;
  optionsForStatus: (status: AIMCPClientInstallStatus) => MCPClientInstallOptionsValue;
  resolveAIService: () => Promise<AIMCPClientInstallerService | null>;
}) => {
  const runBatch = useCallback(async (
    targets: AIMCPClientInstallStatus[],
    emptyKey: string,
    emptyFallback: string,
    failedKey: string,
    failedFallback: string,
    summarize: typeof summarizeDetectedMCPClientInstalls,
    logLabel: string,
  ) => {
    if (targets.length === 0) {
      void messageApi.warning(copy(emptyKey, emptyFallback));
      return;
    }
    try {
      await onBeforeInstall?.();
      const service = await resolveAIService();
      const { succeeded, summary } = await executeBatchMCPClientInstalls({
        targets,
        service,
        copy,
        optionsFor: optionsForStatus,
        summarize,
        logLabel,
      });
      await loadMCPClientStatuses({ silent: true });
      if (succeeded.length > 0) {
        onConfigChanged?.();
      }
      if (summary.type === 'success') {
        void messageApi.success(summary.message);
      } else if (summary.type === 'warning') {
        void messageApi.warning(summary.message);
      } else {
        void messageApi.error(summary.message);
      }
    } catch (error: unknown) {
      void messageApi.error(getUnknownErrorMessage(error, copy(failedKey, failedFallback, { failedLabels: '' })));
    } finally {
      onAfterInstall?.();
    }
  }, [copy, loadMCPClientStatuses, messageApi, onAfterInstall, onBeforeInstall, onConfigChanged, optionsForStatus, resolveAIService]);

  const handleInstallAllDetectedMCPClients = useCallback(() => runBatch(
    listMCPClientsReadyToInstall(mcpClientStatuses),
    'ai_chat.mcp_client.install.message.install_all_none',
    'No detected clients need installation right now',
    'ai_chat.mcp_client.install.message.install_all_failed',
    'Batch install failed: {{failedLabels}}',
    summarizeDetectedMCPClientInstalls,
    'batch install detected mcp client',
  ), [mcpClientStatuses, runBatch]);

  const handleUpdateStaleMCPClients = useCallback(() => runBatch(
    listMCPClientsNeedingUpdate(mcpClientStatuses),
    'ai_chat.mcp_client.install.message.update_all_none',
    'No clients currently need updating',
    'ai_chat.mcp_client.install.message.update_all_failed',
    'Batch update failed: {{failedLabels}}',
    summarizeStaleMCPClientUpdates,
    'update stale mcp client',
  ), [mcpClientStatuses, runBatch]);

  return { handleInstallAllDetectedMCPClients, handleUpdateStaleMCPClients };
};

const useMCPClientInstallerState = (translate?: MCPClientInstallTranslator) => {
  const [mcpClientStatuses, setMCPClientStatuses] = useState<AIMCPClientInstallStatus[]>(EMPTY_MCP_CLIENT_STATUSES);
  const [selectedMCPClient, setSelectedMCPClient] = useState<MCPClientKey>('claude-code');
  const [mcpClientStatusLoading, setMCPClientStatusLoading] = useState(false);
  const [draftOptionsByClient, setDraftOptionsByClient] = useState<Partial<Record<MCPClientKey, MCPClientInstallOptionsValue>>>({});
  const [mcpVerifyResult, setMCPVerifyResult] = useState<AIMCPVerifyResult | null>(null);
  const [mcpVerifyLoading, setMCPVerifyLoading] = useState(false);
  const selectionTouchedRef = useRef(false);
  const verifyRequestSeqRef = useRef(0);

  const selectedMCPClientStatus = useMemo(
    () => mcpClientStatuses.find((item) => item.client === selectedMCPClient) || mcpClientStatuses[0],
    [mcpClientStatuses, selectedMCPClient],
  );
  const mcpClientInstallOptions = useMemo(
    () => draftOptionsByClient[selectedMCPClient] ?? optionsFromMCPClientStatus(selectedMCPClientStatus),
    [draftOptionsByClient, selectedMCPClient, selectedMCPClientStatus],
  );
  const selectedMCPClientCommandText = useMemo(() => {
    if (isRemoteMCPClientStatus(selectedMCPClientStatus)) {
      return buildRemoteMCPClientQuickStart(selectedMCPClientStatus).launchCommand;
    }
    if (selectedMCPClientStatus?.transport === 'http' && selectedMCPClientStatus?.endpointUrl) {
      return selectedMCPClientStatus.endpointUrl;
    }
    return formatMCPLaunchCommand(selectedMCPClientStatus);
  }, [selectedMCPClientStatus]);

  const copy = useCallback((
    key: string,
    fallback: string,
    params?: Record<string, string | number | boolean | null | undefined>,
  ) => translateMCPClientInstallCopy(translate, key, fallback, params), [translate]);

  const syncMCPClientStatuses = useCallback((items?: AIMCPClientInstallStatus[]) => {
    const normalizedStatuses = normalizeMCPClientStatuses(items);
    setMCPClientStatuses(normalizedStatuses);
    setSelectedMCPClient((prev) => pickPreferredMCPClient(normalizedStatuses, selectionTouchedRef.current ? prev : undefined));
  }, []);

  const markSelectionTouched = useCallback(() => {
    selectionTouchedRef.current = true;
  }, []);

  const resetMCPClientSelectionTouched = useCallback(() => {
    selectionTouchedRef.current = false;
  }, []);

  const handleSelectMCPClient = useCallback((client: MCPClientKey) => {
    selectionTouchedRef.current = true;
    verifyRequestSeqRef.current += 1;
    setMCPVerifyLoading(false);
    setMCPVerifyResult(null);
    setSelectedMCPClient(client);
  }, []);

  const handleChangeMCPClientInstallOptions = useCallback((patch: Partial<MCPClientInstallOptionsValue>) => {
    verifyRequestSeqRef.current += 1;
    setMCPVerifyLoading(false);
    setMCPVerifyResult(null);
    setDraftOptionsByClient((prev) => {
      const base = prev[selectedMCPClient] ?? optionsFromMCPClientStatus(selectedMCPClientStatus);
      return { ...prev, [selectedMCPClient]: { ...base, ...patch } };
    });
  }, [selectedMCPClient, selectedMCPClientStatus]);

  const clearClientDraft = useCallback((client: MCPClientKey) => {
    setDraftOptionsByClient((prev) => {
      if (!(client in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[client];
      return next;
    });
  }, []);

  const optionsForStatus = useCallback((status: AIMCPClientInstallStatus) => {
    const client = isMCPClientKey(status.client) ? status.client : null;
    const base = (client && draftOptionsByClient[client]) || optionsFromMCPClientStatus(status);
    return resolveEffectiveInstallOptions(status, base);
  }, [draftOptionsByClient]);

  return {
    clearClientDraft,
    copy,
    handleChangeMCPClientInstallOptions,
    handleSelectMCPClient,
    markSelectionTouched,
    mcpClientInstallOptions,
    mcpClientStatusLoading,
    mcpClientStatuses,
    mcpVerifyLoading,
    mcpVerifyResult,
    optionsForStatus,
    resetMCPClientSelectionTouched,
    selectedMCPClient,
    selectedMCPClientCommandText,
    selectedMCPClientStatus,
    setMCPClientStatusLoading,
    setMCPVerifyLoading,
    setMCPVerifyResult,
    syncMCPClientStatuses,
    verifyRequestSeqRef,
  };
};

export const useAIMCPClientInstaller = ({
  copyTextToClipboard,
  messageApi,
  onAfterInstall,
  onBeforeInstall,
  onConfigChanged,
  resolveAIService,
  translate,
}: UseAIMCPClientInstallerOptions) => {
  const state = useMCPClientInstallerState(translate);
  const {
    copy, mcpClientStatuses, optionsForStatus, setMCPClientStatusLoading, syncMCPClientStatuses,
  } = state;

  const loadMCPClientStatuses = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent === true;
    if (!silent) {
      setMCPClientStatusLoading(true);
    }
    try {
      const service = await resolveAIService();
      if (typeof service?.AIGetMCPClientInstallStatuses !== 'function') {
        return;
      }
      const result = await service.AIGetMCPClientInstallStatuses();
      if (Array.isArray(result)) {
        syncMCPClientStatuses(result);
      }
    } catch (error: unknown) {
      if (silent) {
        console.warn('[AI] refresh mcp client statuses failed', error);
      } else {
        void messageApi.error(getUnknownErrorMessage(error, copy('ai_chat.mcp_client.install.message.refresh_failed', 'Failed to refresh client installation status')));
      }
    } finally {
      if (!silent) {
        setMCPClientStatusLoading(false);
      }
    }
  }, [copy, messageApi, resolveAIService, setMCPClientStatusLoading, syncMCPClientStatuses]);

  const selectedActions = useMCPClientSelectedActions({
    clearClientDraft: state.clearClientDraft,
    copy,
    copyTextToClipboard,
    loadMCPClientStatuses,
    markSelectionTouched: state.markSelectionTouched,
    mcpClientInstallOptions: state.mcpClientInstallOptions,
    messageApi,
    onAfterInstall,
    onBeforeInstall,
    onConfigChanged,
    resolveAIService,
    selectedMCPClientCommandText: state.selectedMCPClientCommandText,
    selectedMCPClientStatus: state.selectedMCPClientStatus,
    setMCPVerifyLoading: state.setMCPVerifyLoading,
    setMCPVerifyResult: state.setMCPVerifyResult,
    verifyRequestSeqRef: state.verifyRequestSeqRef,
  });

  const batchActions = useMCPClientBatchActions({
    copy,
    loadMCPClientStatuses,
    mcpClientStatuses,
    messageApi,
    onAfterInstall,
    onBeforeInstall,
    onConfigChanged,
    optionsForStatus,
    resolveAIService,
  });

  return {
    ...selectedActions,
    ...batchActions,
    handleChangeMCPClientInstallOptions: state.handleChangeMCPClientInstallOptions,
    handleSelectMCPClient: state.handleSelectMCPClient,
    loadMCPClientStatuses,
    mcpClientInstallOptions: state.mcpClientInstallOptions,
    mcpClientStatusLoading: state.mcpClientStatusLoading,
    mcpClientStatuses,
    mcpVerifyLoading: state.mcpVerifyLoading,
    mcpVerifyResult: state.mcpVerifyResult,
    resetMCPClientSelectionTouched: state.resetMCPClientSelectionTouched,
    selectedMCPClient: state.selectedMCPClient,
    selectedMCPClientCommandText: state.selectedMCPClientCommandText,
    selectedMCPClientStatus: state.selectedMCPClientStatus,
    syncMCPClientStatuses,
  };
};
