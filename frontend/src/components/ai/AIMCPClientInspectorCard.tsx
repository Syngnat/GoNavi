import React from 'react';
import { Button } from 'antd';
import { CopyOutlined, ReloadOutlined } from '@ant-design/icons';

import type { AIMCPClientInstallStatus, AIMCPVerifyResult } from '../../types';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import AIMCPClientInstallOptions, {
  type MCPClientInstallOptionsValue,
  type MCPConnectionOption,
} from './AIMCPClientInstallOptions';
import AIMCPClientStatusPanel from './AIMCPClientStatusPanel';
import {
  resolveMCPClientCategoryKey,
} from './mcpClientCockpitHelpers';
import {
  getMCPClientDetectionSummary,
  getMCPClientStatusTone,
  resolveMCPClientInstallActionLabel,
  translateMCPClientInstallCopy,
  type MCPClientInstallTranslator,
} from './mcpClientInstallPanelState';

type CopyFn = (
  key: string,
  fallback: string,
  params?: Record<string, string | number | boolean | null | undefined>,
) => string;

interface AIMCPClientInspectorCardProps {
  selectedStatus?: AIMCPClientInstallStatus;
  selectedCommandText?: string;
  selectedIsRemoteClient: boolean;
  selectedLocalClientUnavailable: boolean;
  showConnectedBadge: boolean;
  optionsDrift: boolean;
  installOptions?: MCPClientInstallOptionsValue;
  availableConnections?: MCPConnectionOption[];
  httpServerRunning?: boolean;
  verifyResult?: AIMCPVerifyResult | null;
  verifyLoading?: boolean;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  cardBorder: string;
  loading: boolean;
  statusLoading?: boolean;
  t?: MCPClientInstallTranslator;
  onInstallOptionsChange?: (patch: Partial<MCPClientInstallOptionsValue>) => void;
  onRefreshStatus: () => void;
  onCopyConfigPath: () => void;
  onCopyLaunchCommand: () => void;
  onInstall: () => void;
  onUninstall?: () => void;
  onVerifyMCP?: () => void;
}

const renderInspectorHeader = ({
  selectedStatus,
  tone,
  category,
  overlayTheme,
  statusLoading,
  copy,
  onRefreshStatus,
}: {
  selectedStatus?: AIMCPClientInstallStatus;
  tone: { label: string; color: string; bg: string };
  category: { key: string; fallback: string };
  overlayTheme: OverlayWorkbenchTheme;
  statusLoading?: boolean;
  copy: CopyFn;
  onRefreshStatus: () => void;
}) => (
  <div className="gonavi-ai-mcp-inspector-header">
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 15, fontWeight: 800, color: overlayTheme.titleText }}>
            {selectedStatus?.displayName || copy('ai_chat.mcp_client.install.status.no_client', 'No client selected')}
          </span>
          <span className="gonavi-ai-mcp-state-pill" style={{ color: tone.color, background: tone.bg }}>
            {tone.label}
          </span>
        </div>
        <div style={{ marginTop: 2, fontSize: 12, color: overlayTheme.mutedText }}>
          {copy(category.key, category.fallback)}
          {selectedStatus?.clientCommand ? ` · ${selectedStatus.clientCommand}` : ''}
        </div>
      </div>
    </div>
    <Button
      size="small"
      type="text"
      icon={<ReloadOutlined />}
      loading={statusLoading}
      title={copy('ai_chat.mcp_client.install.status.refresh', 'Refresh status')}
      aria-label={copy('ai_chat.mcp_client.install.status.refresh', 'Refresh status')}
      onClick={onRefreshStatus}
    />
  </div>
);

const renderInspectorFooter = ({
  selectedStatus,
  selectedIsRemoteClient,
  selectedLocalClientUnavailable,
  showConnectedBadge,
  optionsDrift,
  summary,
  repeatNote,
  overlayTheme,
  loading,
  verifyLoading,
  t,
  copy,
  onInstall,
  onUninstall,
  onVerifyMCP,
}: {
  selectedStatus?: AIMCPClientInstallStatus;
  selectedIsRemoteClient: boolean;
  selectedLocalClientUnavailable: boolean;
  showConnectedBadge: boolean;
  optionsDrift: boolean;
  summary: string;
  repeatNote: string;
  overlayTheme: OverlayWorkbenchTheme;
  loading: boolean;
  verifyLoading?: boolean;
  t?: MCPClientInstallTranslator;
  copy: CopyFn;
  onInstall: () => void;
  onUninstall?: () => void;
  onVerifyMCP?: () => void;
}) => (
  <div className="gonavi-ai-mcp-inspector-footer" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
    <div className="gonavi-ai-mcp-line-clamp" title={`${summary}${repeatNote}`} style={{ fontSize: 12, color: overlayTheme.mutedText, lineHeight: 1.5 }}>
      {summary}{repeatNote}
    </div>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
      {!selectedIsRemoteClient && selectedStatus?.installed && onUninstall && (
        <Button danger size="middle" onClick={onUninstall} disabled={loading || verifyLoading} style={{ marginInlineEnd: 'auto' }}>
          {copy('ai_chat.mcp_client.install.action.uninstall', 'Uninstall')}
        </Button>
      )}
      {!selectedIsRemoteClient && onVerifyMCP && (
        <Button size="middle" onClick={onVerifyMCP} loading={verifyLoading} disabled={loading}>
          {copy('ai_chat.mcp_client.install.action.verify', 'Verify handshake')}
        </Button>
      )}
      {showConnectedBadge ? (
        <span
          role="status"
          style={{
            padding: '4px 10px',
            borderRadius: 999,
            color: overlayTheme.selectedText,
            background: overlayTheme.selectedBg,
            fontSize: 12,
            fontWeight: 700,
            lineHeight: 1.5,
            whiteSpace: 'nowrap',
          }}
        >
          {resolveMCPClientInstallActionLabel(selectedStatus, t)}
        </span>
      ) : (
        <Button
          type="primary"
          onClick={onInstall}
          disabled={selectedLocalClientUnavailable}
          loading={loading}
          title={selectedLocalClientUnavailable ? summary : undefined}
          style={{ fontWeight: 600 }}
        >
          {optionsDrift
            ? copy('ai_chat.mcp_client.install.action.reapply', 'Apply options')
            : resolveMCPClientInstallActionLabel(selectedStatus, t)}
        </Button>
      )}
    </div>
  </div>
);

const AIMCPClientInspectorCard: React.FC<AIMCPClientInspectorCardProps> = ({
  selectedStatus,
  selectedCommandText,
  selectedIsRemoteClient,
  selectedLocalClientUnavailable,
  showConnectedBadge,
  optionsDrift,
  installOptions,
  availableConnections,
  httpServerRunning,
  verifyResult,
  verifyLoading,
  darkMode,
  overlayTheme,
  cardBorder,
  loading,
  statusLoading,
  t,
  onInstallOptionsChange,
  onRefreshStatus,
  onCopyConfigPath,
  onCopyLaunchCommand,
  onInstall,
  onUninstall,
  onVerifyMCP,
}) => {
  const copy: CopyFn = (key, fallback, params) => translateMCPClientInstallCopy(t, key, fallback, params);
  const tone = getMCPClientStatusTone(selectedStatus, darkMode, t);
  const category = resolveMCPClientCategoryKey(selectedStatus);
  const summary = getMCPClientDetectionSummary(selectedStatus, t);
  const repeatNote = !selectedIsRemoteClient && !selectedLocalClientUnavailable
    ? ` ${copy('ai_chat.mcp_client.install.repeat_avoidance', 'When already connected to this GoNavi, the main button is disabled to avoid repeated writes.')}`
    : '';

  return (
    <aside
      className="gonavi-ai-mcp-inspector-card"
      aria-label={selectedStatus?.displayName || copy('ai_chat.mcp_client.install.inspector_aria', 'MCP Inspector')}
    >
      {renderInspectorHeader({ selectedStatus, tone, category, overlayTheme, statusLoading, copy, onRefreshStatus })}

      {selectedStatus?.configPath && (
        <div className="gonavi-ai-mcp-inspector-path-box">
          <code className="gonavi-ai-mcp-line-clamp" title={selectedStatus.configPath} style={{ fontSize: 12, color: overlayTheme.titleText }}>
            {selectedStatus.configPath}
          </code>
          <Button size="small" icon={<CopyOutlined />} onClick={onCopyConfigPath}>
            {copy('ai_chat.mcp_client.install.status.copy_config', 'Copy config path')}
          </Button>
        </div>
      )}

      {!selectedIsRemoteClient && installOptions && onInstallOptionsChange && (
        <AIMCPClientInstallOptions
          selectedStatus={selectedStatus}
          options={installOptions}
          availableConnections={availableConnections ?? []}
          httpServerRunning={Boolean(httpServerRunning)}
          darkMode={darkMode}
          overlayTheme={overlayTheme}
          inline
          onChange={onInstallOptionsChange}
        />
      )}

      <AIMCPClientStatusPanel
        selectedStatus={selectedStatus}
        selectedCommandText={selectedCommandText ?? ''}
        darkMode={darkMode}
        overlayTheme={overlayTheme}
        cardBorder={cardBorder}
        statusLoading={Boolean(statusLoading)}
        onRefreshStatus={onRefreshStatus}
        onCopyConfigPath={onCopyConfigPath}
        onCopyLaunchCommand={onCopyLaunchCommand}
      />

      {verifyResult && (
        <div
          role="status"
          style={{
            fontSize: 12,
            lineHeight: 1.5,
            padding: '7px 10px',
            borderRadius: 6,
            color: verifyResult.success ? '#15803d' : '#dc2626',
            background: verifyResult.success
              ? (darkMode ? 'rgba(34,197,94,0.14)' : 'rgba(34,197,94,0.09)')
              : (darkMode ? 'rgba(239,68,68,0.14)' : 'rgba(239,68,68,0.09)'),
          }}
        >
          {verifyResult.message}
        </div>
      )}

      {renderInspectorFooter({
        selectedStatus, selectedIsRemoteClient, selectedLocalClientUnavailable, showConnectedBadge, optionsDrift,
        summary, repeatNote, overlayTheme, loading, verifyLoading, t, copy, onInstall, onUninstall, onVerifyMCP,
      })}
    </aside>
  );
};

export default AIMCPClientInspectorCard;
