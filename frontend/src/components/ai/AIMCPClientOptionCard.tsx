import React from 'react';
import { CheckCircleFilled } from '@ant-design/icons';

import type { AIMCPClientInstallStatus } from '../../types';
import {
  isLocalMCPClientUnavailable,
  isMCPClientKey,
  isRemoteMCPClientStatus,
  type MCPClientKey,
} from '../../utils/mcpClientInstallStatus';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import {
  resolveMCPClientCategoryKey,
  resolveMCPClientSubtitlePreview,
} from './mcpClientCockpitHelpers';
import {
  getMCPClientOptionSummary,
  getMCPClientStatusTone,
  type MCPClientInstallTranslator,
} from './mcpClientInstallPanelState';

export interface AIMCPClientOptionCardProps {
  status: AIMCPClientInstallStatus;
  statusIndex: number;
  selectedStatusIndex: number;
  visibleStatuses: AIMCPClientInstallStatus[];
  selectedClient: MCPClientKey;
  variant: 'featured' | 'compact';
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  statusLoading: boolean;
  t?: MCPClientInstallTranslator;
  copy: (
    key: string,
    fallback: string,
    params?: Record<string, string | number | boolean | null | undefined>,
  ) => string;
  onSelectClient: (client: MCPClientKey) => void;
}

const navigateMCPClientRadioOption = (
  event: React.KeyboardEvent<HTMLButtonElement>,
  statusIndex: number,
  visibleStatuses: AIMCPClientInstallStatus[],
  onSelectClient: (client: MCPClientKey) => void,
) => {
  if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(event.key) || visibleStatuses.length === 0) {
    return;
  }
  event.preventDefault();
  const safeIndex = Math.max(0, Math.min(statusIndex, visibleStatuses.length - 1));
  const nextIndex = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? visibleStatuses.length - 1
      : event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? (safeIndex + 1) % visibleStatuses.length
        : (safeIndex - 1 + visibleStatuses.length) % visibleStatuses.length;
  const nextStatus = visibleStatuses[nextIndex];
  if (nextStatus && isMCPClientKey(nextStatus.client)) {
    onSelectClient(nextStatus.client);
  }
  const radioRoot = event.currentTarget.closest?.('[role="radiogroup"]') ?? event.currentTarget.parentElement;
  const allRadios = Array.from(radioRoot?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []);
  const openRadios = allRadios.filter((el) => !el.closest?.('details:not([open])'));
  openRadios[nextIndex]?.focus({ preventScroll: true });
};

const AIMCPClientOptionCard: React.FC<AIMCPClientOptionCardProps> = ({
  status,
  statusIndex,
  selectedStatusIndex,
  visibleStatuses,
  selectedClient,
  variant,
  darkMode,
  overlayTheme,
  statusLoading,
  t,
  copy,
  onSelectClient,
}) => {
  const client = isMCPClientKey(status.client) ? status.client : null;
  const remoteClient = isRemoteMCPClientStatus(status);
  const localClientUnavailable = isLocalMCPClientUnavailable(status);
  const active = client !== null && selectedClient === client;
  const isConnected = Boolean(status.installed && status.matchesCurrent);
  const tone = getMCPClientStatusTone(status, darkMode, t);
  const optionSummary = getMCPClientOptionSummary(status, t);
  const categoryInfo = resolveMCPClientCategoryKey(status);
  const categoryLabel = copy(categoryInfo.key, categoryInfo.fallback);
  const subtitle = variant === 'featured' ? resolveMCPClientSubtitlePreview(status) : '';
  const optionHint = active
    ? (remoteClient
      ? copy('ai_chat.mcp_client.install.selector.hint.active_remote', 'Selected. The remote connection guide will be copied.')
      : localClientUnavailable
        ? copy('ai_chat.mcp_client.install.selector.hint.active_local_unavailable', 'Selected. Install or enable this client and refresh detection before GoNavi can write its MCP config.')
        : copy('ai_chat.mcp_client.install.selector.hint.active_local', 'Selected. Only this client will be written or updated.'))
    : (remoteClient
      ? copy('ai_chat.mcp_client.install.selector.hint.inactive_remote', 'Click to view the remote connection method.')
      : copy('ai_chat.mcp_client.install.selector.hint.inactive_local', 'Click to switch to this client.'));

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) =>
    navigateMCPClientRadioOption(event, statusIndex, visibleStatuses, onSelectClient);

  return (
    <button
      className={`gonavi-ai-mcp-client-option${active ? ' is-active' : ''}`}
      data-variant={variant}
      type="button"
      role="radio"
      aria-label={`${status.displayName}, ${tone.label}`}
      aria-description={`${optionSummary} ${optionHint}`}
      aria-checked={active}
      tabIndex={statusIndex === selectedStatusIndex ? 0 : -1}
      onClick={() => { if (client) onSelectClient(client); }}
      onKeyDown={handleKeyDown}
      style={{ opacity: statusLoading ? 0.72 : 1 }}
    >
      <span className="gonavi-ai-mcp-client-card-main">
        <span className="gonavi-ai-mcp-client-card-text">
          <span className="gonavi-ai-mcp-client-title-row">
            <span className="gonavi-ai-mcp-client-name" style={{ fontWeight: 700, fontSize: 12, color: overlayTheme.titleText }}>
              {status.displayName}
            </span>
            {variant === 'featured' && (
              <span className="gonavi-ai-mcp-client-category" style={{ color: overlayTheme.mutedText }}>
                · {categoryLabel}
              </span>
            )}
          </span>
          {subtitle && (
            <span className="gonavi-ai-mcp-client-subpath" title={subtitle} style={{ color: overlayTheme.mutedText }}>
              {subtitle}
            </span>
          )}
        </span>
      </span>
      <span className="gonavi-ai-mcp-client-option-state">
        {isConnected && (
          <CheckCircleFilled
            className="gonavi-ai-mcp-client-check"
            style={{ color: overlayTheme.selectedText }}
            aria-hidden
          />
        )}
        <span
          className="gonavi-ai-mcp-client-state"
          title={tone.label}
          style={{
            color: tone.color,
            background: tone.bg,
            padding: '2px 7px',
            borderRadius: 999,
            fontSize: 11,
            fontWeight: 700,
            lineHeight: 1.35,
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          {tone.label}
        </span>
      </span>
    </button>
  );
};

export default AIMCPClientOptionCard;
