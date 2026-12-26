import React from 'react';

import { t as catalogTranslate } from '../../i18n/catalog';
import { useOptionalI18n } from '../../i18n/provider';
import type { AIMCPClientInstallStatus, AIMCPHTTPServerStatus, AIMCPServerConfig, AIMCPToolDescriptor, AIMCPVerifyResult, AISafetyLevel } from '../../types';
import type { MCPClientKey } from '../../utils/mcpClientInstallStatus';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import type { MCPClientInstallOptionsValue, MCPConnectionOption } from './AIMCPClientInstallOptions';
import AIMCPClientInstallPanel from './AIMCPClientInstallPanel';
import AIMCPHTTPServerPanel, { type AIMCPHTTPServerDraft } from './AIMCPHTTPServerPanel';
import AIMCPOutboundToolsPanel from './AIMCPOutboundToolsPanel';
import AISettingsMCPTabs, { type AIMCPSettingsViewKey } from './AISettingsMCPTabs';
import './aiSettingsMcpCockpit.css';
import { countDetectedLocalMCPClients } from './mcpClientCockpitHelpers';

export type { MCPClientKey } from '../../utils/mcpClientInstallStatus';

export interface AISettingsMCPSectionProps {
  mcpClientStatuses: AIMCPClientInstallStatus[];
  selectedMCPClient: MCPClientKey;
  selectedMCPClientStatus?: AIMCPClientInstallStatus;
  selectedMCPClientCommandText: string;
  mcpClientInstallOptions?: MCPClientInstallOptionsValue;
  availableConnections?: MCPConnectionOption[];
  mcpVerifyResult?: AIMCPVerifyResult | null;
  mcpVerifyLoading?: boolean;
  mcpHTTPServerStatus: AIMCPHTTPServerStatus;
  mcpHTTPServerDraft: AIMCPHTTPServerDraft;
  safetyLevel?: AISafetyLevel | string;
  mcpServers: AIMCPServerConfig[];
  mcpTools: AIMCPToolDescriptor[];
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  cardBg: string;
  cardBorder: string;
  inputBg: string;
  loading: boolean;
  mcpClientStatusLoading: boolean;
  mcpHTTPServerLoading: boolean;
  onUpdateHTTPServerDraft: (patch: Partial<AIMCPHTTPServerDraft>) => void;
  onToggleHTTPServer: (checked: boolean) => void;
  onCopyHTTPServerURL: () => void;
  onCopyHTTPServerAuthorization: () => void;
  onSelectClient: (client: MCPClientKey) => void;
  onChangeMCPClientInstallOptions?: (patch: Partial<MCPClientInstallOptionsValue>) => void;
  onRefreshStatus: () => void;
  onCopyConfigPath: () => void;
  onCopyLaunchCommand: () => void;
  onInstallSelectedClient: () => void;
  onUninstallSelectedClient?: () => void;
  onInstallAllDetectedClients?: () => void;
  onUpdateStaleClients: () => void;
  onVerifyMCP?: () => void;
  onAddServer: (seed?: Partial<AIMCPServerConfig>) => void;
  onUpdateServerDraft: (id: string, patch: Partial<AIMCPServerConfig>) => void;
  onTestServer: (server: AIMCPServerConfig) => void;
  onSaveServer: (server: AIMCPServerConfig) => void;
  onDeleteServer: (id: string) => void;
  onImportedServers?: () => void | Promise<void>;
}

const AISettingsMCPSection: React.FC<AISettingsMCPSectionProps> = (props) => {
  const {
    mcpClientStatuses, selectedMCPClient, selectedMCPClientStatus, selectedMCPClientCommandText,
    mcpClientInstallOptions, availableConnections, mcpVerifyResult, mcpVerifyLoading,
    mcpHTTPServerStatus, mcpHTTPServerDraft, safetyLevel, mcpServers, mcpTools,
    darkMode, overlayTheme, cardBg, cardBorder, inputBg,
    loading, mcpClientStatusLoading, mcpHTTPServerLoading,
    onUpdateHTTPServerDraft, onToggleHTTPServer, onCopyHTTPServerURL, onCopyHTTPServerAuthorization,
    onSelectClient, onChangeMCPClientInstallOptions, onRefreshStatus, onCopyConfigPath, onCopyLaunchCommand,
    onInstallSelectedClient, onUninstallSelectedClient, onInstallAllDetectedClients, onUpdateStaleClients, onVerifyMCP,
    onAddServer, onUpdateServerDraft, onTestServer, onSaveServer, onDeleteServer, onImportedServers,
  } = props;
  const i18n = useOptionalI18n();
  const copy = (key: string) => (i18n?.t ?? ((catalogKey) => catalogTranslate('en-US', catalogKey)))(key);
  const [activeView, setActiveView] = React.useState<AIMCPSettingsViewKey>('external-clients');
  const detectedClientsCount = countDetectedLocalMCPClients(mcpClientStatuses);
  const externalBadge = mcpClientStatuses.length > 0 ? `${detectedClientsCount}/${mcpClientStatuses.length}` : undefined;
  const outboundBadge = String(mcpServers.length);

  return (
    <div
      className="gonavi-ai-mcp-section"
      style={{ display: 'flex', flexDirection: 'column', '--gn-mcp-accent': overlayTheme.selectedText, '--gn-mcp-accent-bg': overlayTheme.selectedBg } as React.CSSProperties}
    >
      <div className="gonavi-ai-mcp-cockpit-topbar">
        <AISettingsMCPTabs
          activeView={activeView}
          navAriaLabel={copy('ai_settings.nav.mcp.title')}
          externalClientsLabel={copy('ai_settings.mcp_section.tab.external_clients')}
          toolSourcesLabel={copy('ai_settings.mcp_section.tab.tool_sources')}
          externalClientsBadge={externalBadge}
          toolSourcesBadge={outboundBadge}
          overlayTheme={overlayTheme}
          onSelectView={setActiveView}
        />
      </div>

      <div id="gonavi-ai-mcp-panel-external-clients" role="tabpanel" aria-labelledby="gonavi-ai-mcp-tab-external-clients" hidden={activeView !== 'external-clients'} className="gonavi-ai-mcp-panel" style={{ display: activeView === 'external-clients' ? 'flex' : 'none' }}>
        <AIMCPHTTPServerPanel status={mcpHTTPServerStatus} draft={mcpHTTPServerDraft} safetyLevel={safetyLevel} loading={mcpHTTPServerLoading} cardBg={cardBg} cardBorder={cardBorder} darkMode={darkMode} overlayTheme={overlayTheme} onDraftChange={onUpdateHTTPServerDraft} onToggle={onToggleHTTPServer} onCopyURL={onCopyHTTPServerURL} onCopyAuthorization={onCopyHTTPServerAuthorization} />
        <AIMCPClientInstallPanel statuses={mcpClientStatuses} selectedClient={selectedMCPClient} selectedStatus={selectedMCPClientStatus} selectedCommandText={selectedMCPClientCommandText} installOptions={mcpClientInstallOptions} availableConnections={availableConnections} httpServerRunning={mcpHTTPServerStatus?.running === true} verifyResult={mcpVerifyResult} verifyLoading={mcpVerifyLoading} darkMode={darkMode} overlayTheme={overlayTheme} cardBg={cardBg} cardBorder={cardBorder} loading={loading} statusLoading={mcpClientStatusLoading} onSelectClient={onSelectClient} onInstallOptionsChange={onChangeMCPClientInstallOptions} onRefreshStatus={onRefreshStatus} onCopyConfigPath={onCopyConfigPath} onCopyLaunchCommand={onCopyLaunchCommand} onInstall={onInstallSelectedClient} onUninstall={onUninstallSelectedClient} onInstallAllDetected={onInstallAllDetectedClients} onUpdateStaleClients={onUpdateStaleClients} onVerifyMCP={onVerifyMCP} />
      </div>

      <div id="gonavi-ai-mcp-panel-tool-sources" role="tabpanel" aria-labelledby="gonavi-ai-mcp-tab-tool-sources" hidden={activeView !== 'tool-sources'} className="gonavi-ai-mcp-panel" style={{ display: activeView === 'tool-sources' ? 'flex' : 'none' }}>
        <AIMCPOutboundToolsPanel mcpServers={mcpServers} mcpTools={mcpTools} darkMode={darkMode} overlayTheme={overlayTheme} cardBg={cardBg} cardBorder={cardBorder} inputBg={inputBg} loading={loading} onAddServer={onAddServer} onUpdateServerDraft={onUpdateServerDraft} onTestServer={onTestServer} onSaveServer={onSaveServer} onDeleteServer={onDeleteServer} onImportedServers={onImportedServers} />
      </div>
    </div>
  );
};

export default AISettingsMCPSection;
