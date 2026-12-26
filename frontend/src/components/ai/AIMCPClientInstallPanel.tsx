import React from 'react';

import type { AIMCPClientInstallStatus, AIMCPVerifyResult } from '../../types';
import {
  isLocalMCPClientUnavailable,
  isMCPClientConnected,
  isRemoteMCPClientStatus,
  type MCPClientKey,
} from '../../utils/mcpClientInstallStatus';
import { useOptionalI18n } from '../../i18n/provider';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import type {
  MCPClientInstallOptionsValue,
  MCPConnectionOption,
} from './AIMCPClientInstallOptions';
import AIMCPClientInspectorCard from './AIMCPClientInspectorCard';
import AIMCPClientSelectorPanel from './AIMCPClientSelectorPanel';
import AIMCPClientUpdateAllButton from './AIMCPClientUpdateAllButton';
import { hasMCPInstallOptionsDrift } from './useAIMCPClientInstaller';

interface AIMCPClientInstallPanelProps {
  statuses: AIMCPClientInstallStatus[];
  selectedClient: MCPClientKey;
  selectedStatus?: AIMCPClientInstallStatus;
  selectedCommandText: string;
  installOptions?: MCPClientInstallOptionsValue;
  availableConnections?: MCPConnectionOption[];
  httpServerRunning?: boolean;
  verifyResult?: AIMCPVerifyResult | null;
  verifyLoading?: boolean;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  cardBg: string;
  cardBorder: string;
  loading: boolean;
  statusLoading: boolean;
  onSelectClient: (client: MCPClientKey) => void;
  onInstallOptionsChange?: (patch: Partial<MCPClientInstallOptionsValue>) => void;
  onRefreshStatus: () => void;
  onCopyConfigPath: () => void;
  onCopyLaunchCommand: () => void;
  onInstall: () => void;
  onUninstall?: () => void;
  onInstallAllDetected?: () => void;
  onUpdateStaleClients?: () => void;
  onVerifyMCP?: () => void;
}

const AIMCPClientInstallPanel: React.FC<AIMCPClientInstallPanelProps> = ({
  statuses,
  selectedClient,
  selectedStatus,
  selectedCommandText,
  installOptions,
  availableConnections = [],
  httpServerRunning = false,
  verifyResult,
  verifyLoading = false,
  darkMode,
  overlayTheme,
  cardBorder,
  loading,
  statusLoading,
  onSelectClient,
  onInstallOptionsChange,
  onRefreshStatus,
  onCopyConfigPath,
  onCopyLaunchCommand,
  onInstall,
  onUninstall,
  onInstallAllDetected,
  onUpdateStaleClients,
  onVerifyMCP,
}) => {
  const i18n = useOptionalI18n();
  const selectedIsRemoteClient = isRemoteMCPClientStatus(selectedStatus);
  const selectedLocalClientUnavailable = isLocalMCPClientUnavailable(selectedStatus);
  const optionsDrift = installOptions ? hasMCPInstallOptionsDrift(selectedStatus, installOptions) : false;
  const showConnectedBadge = isMCPClientConnected(selectedStatus) && !optionsDrift;

  const batchButton = (onUpdateStaleClients || onInstallAllDetected) ? (
    <AIMCPClientUpdateAllButton
      statuses={statuses}
      loading={loading}
      onUpdate={onUpdateStaleClients || (() => {})}
      onInstallAllDetected={onInstallAllDetected}
    />
  ) : null;

  return (
    <div className="gonavi-ai-mcp-client-panel" style={{ padding: '4px 0 8px', display: 'flex', flexDirection: 'column' }}>
      <div className="gonavi-ai-mcp-cockpit-grid">
        <AIMCPClientSelectorPanel
          statuses={statuses}
          selectedClient={selectedClient}
          darkMode={darkMode}
          overlayTheme={overlayTheme}
          cardBorder={cardBorder}
          statusLoading={statusLoading}
          headerExtra={batchButton}
          onSelectClient={onSelectClient}
        />
        <AIMCPClientInspectorCard
          selectedStatus={selectedStatus}
          selectedCommandText={selectedCommandText}
          selectedIsRemoteClient={selectedIsRemoteClient}
          selectedLocalClientUnavailable={selectedLocalClientUnavailable}
          showConnectedBadge={showConnectedBadge}
          optionsDrift={optionsDrift}
          installOptions={installOptions}
          availableConnections={availableConnections}
          httpServerRunning={httpServerRunning}
          verifyResult={verifyResult}
          verifyLoading={verifyLoading}
          darkMode={darkMode}
          overlayTheme={overlayTheme}
          cardBorder={cardBorder}
          loading={loading}
          statusLoading={statusLoading}
          t={i18n?.t}
          onInstallOptionsChange={onInstallOptionsChange}
          onRefreshStatus={onRefreshStatus}
          onCopyConfigPath={onCopyConfigPath}
          onCopyLaunchCommand={onCopyLaunchCommand}
          onInstall={onInstall}
          onUninstall={onUninstall}
          onVerifyMCP={onVerifyMCP}
        />
      </div>
    </div>
  );
};

export default AIMCPClientInstallPanel;
