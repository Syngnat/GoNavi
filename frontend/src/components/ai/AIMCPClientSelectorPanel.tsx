import React, { useMemo, useState } from 'react';
import { Input } from 'antd';
import type { AIMCPClientInstallStatus } from '../../types';
import {
  isMCPClientKey,
  isRemoteMCPClientStatus,
  type MCPClientKey,
} from '../../utils/mcpClientInstallStatus';
import { useOptionalI18n } from '../../i18n/provider';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import AIMCPClientOptionCard from './AIMCPClientOptionCard';
import {
  isFeaturedLocalMCPClient,
  partitionMCPClientsForCockpit,
} from './mcpClientCockpitHelpers';
import { translateMCPClientInstallCopy } from './mcpClientInstallPanelState';

type MCPClientFilterTab = 'all' | 'detected' | 'ide' | 'cli' | 'plugin' | 'desktop' | 'remote';
type CopyFn = (
  key: string,
  fallback: string,
  params?: Record<string, string | number | boolean | null | undefined>,
) => string;

interface AIMCPClientSelectorPanelProps {
  statuses: AIMCPClientInstallStatus[];
  selectedClient: MCPClientKey;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  cardBorder: string;
  statusLoading: boolean;
  headerExtra?: React.ReactNode;
  onSelectClient: (client: MCPClientKey) => void;
}

const FILTER_TABS: Array<{ key: MCPClientFilterTab; labelKey: string; fallback: string }> = [
  { key: 'all', labelKey: 'ai_chat.mcp_client.install.filter.all', fallback: 'All' },
  { key: 'detected', labelKey: 'ai_chat.mcp_client.install.filter.detected', fallback: 'Detected' },
  { key: 'ide', labelKey: 'ai_chat.mcp_client.install.filter.ide', fallback: 'IDE' },
  { key: 'cli', labelKey: 'ai_chat.mcp_client.install.filter.cli', fallback: 'CLI' },
  { key: 'plugin', labelKey: 'ai_chat.mcp_client.install.filter.plugin', fallback: 'Plugins' },
  { key: 'desktop', labelKey: 'ai_chat.mcp_client.install.filter.desktop', fallback: 'Desktop' },
  { key: 'remote', labelKey: 'ai_chat.mcp_client.install.filter.remote', fallback: 'Remote' },
];

const MCP_CLIENT_INSTALL_STEPS = [
  {
    step: '1',
    titleKey: 'ai_chat.mcp_client.install.selector.step.target.title',
    titleFallback: 'Choose target client',
    detailKey: 'ai_chat.mcp_client.install.selector.step.target.detail',
    detailFallback: 'Detected local IDEs, CLIs, VS Code plugins, and desktop clients can be configured automatically. Cloud and workflow Agents use remote Streamable HTTP guidance.',
  },
  {
    step: '2',
    titleKey: 'ai_chat.mcp_client.install.selector.step.write.title',
    titleFallback: 'Write or copy config',
    detailKey: 'ai_chat.mcp_client.install.selector.step.write.detail',
    detailFallback: 'After local CLI detection, automatic install only changes user-level MCP config. Remote Agents copy bridge guidance.',
  },
  {
    step: '3',
    titleKey: 'ai_chat.mcp_client.install.selector.step.restart.title',
    titleFallback: 'Restart or configure target',
    detailKey: 'ai_chat.mcp_client.install.selector.step.restart.detail',
    detailFallback: 'Restart the local CLI to verify. Cloud Agents verify after configuring the remote MCP URL.',
  },
];

const matchesFilterTab = (status: AIMCPClientInstallStatus, filter: MCPClientFilterTab): boolean => {
  if (filter === 'all') return true;
  if (filter === 'detected') return isFeaturedLocalMCPClient(status);
  if (filter === 'remote') return isRemoteMCPClientStatus(status) || status.category === 'remote';
  return status.category === filter;
};

const renderMCPClientFilterControls = ({
  statuses,
  activeFilter,
  searchText,
  showFilterControls,
  overlayTheme,
  copy,
  onSearchChange,
  onFilterChange,
}: {
  statuses: AIMCPClientInstallStatus[];
  activeFilter: MCPClientFilterTab;
  searchText: string;
  showFilterControls: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  copy: CopyFn;
  onSearchChange: (text: string) => void;
  onFilterChange: (tab: MCPClientFilterTab) => void;
}) => (
  <>
    <div className="gonavi-ai-mcp-search-bar">
      <span style={{ fontWeight: 700, fontSize: 12, color: overlayTheme.titleText }}>
        {copy('ai_chat.mcp_client.install.selector.choice_title', 'Select external client')}
      </span>
      {showFilterControls && (
        <Input
          size="small"
          allowClear
          value={searchText}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={copy('ai_chat.mcp_client.install.search.placeholder', 'Search clients or commands...')}
          style={{ width: 210, fontSize: 12 }}
        />
      )}
    </div>
    {showFilterControls && (
      <div className="gonavi-ai-mcp-filter-pills">
        {FILTER_TABS.map((tab) => {
          const active = activeFilter === tab.key;
          const count = statuses.filter((status) => matchesFilterTab(status, tab.key)).length;
          return (
            <button
              key={tab.key}
              type="button"
              className={`gonavi-ai-mcp-filter-pill${active ? ' is-active' : ''}`}
              onClick={() => onFilterChange(tab.key)}
              style={{ color: active ? overlayTheme.selectedText : overlayTheme.mutedText }}
            >
              {copy(tab.labelKey, tab.fallback)} ({count})
            </button>
          );
        })}
      </div>
    )}
  </>
);

const renderMCPClientGuideDisclosure = (overlayTheme: OverlayWorkbenchTheme, copy: CopyFn) => (
  <details className="gonavi-ai-mcp-disclosure gonavi-ai-mcp-client-guide-disclosure">
    <summary>
      <span style={{ fontWeight: 700, color: overlayTheme.titleText }}>
        {copy('ai_chat.mcp_client.install.guide_summary', 'Connection flow and safety notes')}
      </span>
      <span className="gonavi-ai-mcp-summary-note" style={{ color: overlayTheme.mutedText }}>
        {copy('ai_chat.mcp_client.install.intro.description', 'After their local command is detected, Claude Code, Codex, OpenCode, Cursor, Antigravity, WorkBuddy, Qoder, ZCode, DeepSeek Harness, Kimi Code, and Grok Build can receive a user-level MCP config. Cloud Agents such as OpenClaw and Hermans use remote connection guidance so database passwords are not copied to the cloud.')}
      </span>
    </summary>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '6px 0 10px' }}>
      <div style={{ fontWeight: 700, fontSize: 12, color: overlayTheme.titleText, lineHeight: 1.6 }}>
        {copy('ai_chat.mcp_client.install.intro.title', 'This connects GoNavi MCP to supported local clients or remote Agents for external tool calls. It is not installing a plugin into GoNavi itself.')}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
        {MCP_CLIENT_INSTALL_STEPS.map((item) => (
          <div key={item.step} style={{ display: 'flex', gap: 8, minWidth: 0 }}>
            <div style={{ width: 20, height: 20, borderRadius: 999, background: overlayTheme.selectedText, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
              {item.step}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 12, color: overlayTheme.titleText }}>{copy(item.titleKey, item.titleFallback)}</div>
              <div style={{ marginTop: 3, fontSize: 12, color: overlayTheme.mutedText, lineHeight: 1.55 }}>{copy(item.detailKey, item.detailFallback)}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  </details>
);

const AIMCPClientSelectorPanel: React.FC<AIMCPClientSelectorPanelProps> = ({
  statuses,
  selectedClient,
  darkMode,
  overlayTheme,
  statusLoading,
  headerExtra,
  onSelectClient,
}) => {
  const i18n = useOptionalI18n();
  const t = i18n?.t;
  const copy: CopyFn = (key, fallback, params) => translateMCPClientInstallCopy(t, key, fallback, params);
  const [activeFilter, setActiveFilter] = useState<MCPClientFilterTab>('all');
  const [searchText, setSearchText] = useState('');
  const [uninstalledOpen, setUninstalledOpen] = useState(false);
  const showFilterControls = statuses.length > 6;

  const filteredStatuses = useMemo(() => {
    if (!showFilterControls) return statuses;
    const query = searchText.trim().toLowerCase();
    return statuses.filter((status) => {
      if (!matchesFilterTab(status, activeFilter)) return false;
      if (!query) return true;
      return `${status.displayName} ${status.client} ${status.clientCommand || ''} ${status.configPath || ''}`.toLowerCase().includes(query);
    });
  }, [activeFilter, searchText, showFilterControls, statuses]);

  const useGroupedCockpit = showFilterControls && activeFilter === 'all' && !searchText.trim();
  const { featuredClients, secondaryClients } = useMemo(() => partitionMCPClientsForCockpit(filteredStatuses), [filteredStatuses]);
  const showSplitGroups = useGroupedCockpit && featuredClients.length > 0 && secondaryClients.length > 0;
  const orderedVisible = useMemo(
    () => (showSplitGroups ? [...featuredClients, ...secondaryClients] : filteredStatuses),
    [featuredClients, filteredStatuses, secondaryClients, showSplitGroups],
  );
  const navigableStatuses = showSplitGroups && !uninstalledOpen ? featuredClients : orderedVisible;

  const selectedVisibleIndex = orderedVisible.findIndex((status) => isMCPClientKey(status.client) && status.client === selectedClient);
  const selectedStatusIndex = Math.max(0, selectedVisibleIndex);
  const selectedStatusItem = statuses.find((status) => status.client === selectedClient);
  const selectedHiddenByFilter = showFilterControls && selectedVisibleIndex === -1 && Boolean(selectedStatusItem);

  const renderCard = (status: AIMCPClientInstallStatus, index: number, variant: 'featured' | 'compact') => (
    <AIMCPClientOptionCard
      key={status.client}
      status={status}
      statusIndex={index}
      selectedStatusIndex={selectedStatusIndex}
      visibleStatuses={navigableStatuses}
      selectedClient={selectedClient}
      variant={variant}
      darkMode={darkMode}
      overlayTheme={overlayTheme}
      statusLoading={statusLoading}
      t={t}
      copy={copy}
      onSelectClient={onSelectClient}
    />
  );

  return (
    <div className="gonavi-ai-mcp-master-pane">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <div style={{ fontWeight: 750, fontSize: 14, color: overlayTheme.titleText }}>
          {copy('ai_chat.mcp_client.install.selector.title', 'Connect external client')}
        </div>
        <div className="gonavi-ai-mcp-line-clamp" style={{ fontSize: 12, color: overlayTheme.mutedText, lineHeight: 1.55 }}>
          {copy('ai_chat.mcp_client.install.selector.description', 'Choose one target client first. GoNavi writes or updates a local MCP config only after it detects that client\'s CLI; remote Agents must access current GoNavi through an MCP bridge or tunnel and should not store database passwords.')}
        </div>
      </div>

      {renderMCPClientFilterControls({
        statuses, activeFilter, searchText, showFilterControls, overlayTheme, copy,
        onSearchChange: setSearchText, onFilterChange: setActiveFilter,
      })}

      {orderedVisible.length === 0 ? (
        <div role="radiogroup" aria-label={copy('ai_chat.mcp_client.install.selector.aria_label', 'Select the external client for GoNavi MCP')} className="gonavi-ai-mcp-client-options">
          <div style={{ fontSize: 12, color: overlayTheme.mutedText, padding: '8px 2px' }}>
            {copy('ai_chat.mcp_client.install.search.empty', 'No matching clients for the current filter')}
          </div>
        </div>
      ) : showSplitGroups ? (
        <div role="radiogroup" aria-label={copy('ai_chat.mcp_client.install.selector.aria_label', 'Select the external client for GoNavi MCP')} className="gonavi-ai-mcp-client-radiogroup">
          <div className="gonavi-ai-mcp-group-header">
            <span className="gonavi-ai-mcp-group-title" style={{ color: overlayTheme.titleText }}>
              {copy('ai_chat.mcp_client.install.group.detected_local', 'Detected on this machine ({{count}})', { count: featuredClients.length })}
            </span>
            {headerExtra}
          </div>
          <div className="gonavi-ai-mcp-client-featured-list">
            {featuredClients.map((status, idx) => renderCard(status, idx, 'featured'))}
          </div>
          <details
            className="gonavi-ai-mcp-uninstalled-group"
            open={uninstalledOpen}
            onToggle={(event) => setUninstalledOpen((event.currentTarget as HTMLDetailsElement).open)}
          >
            <summary style={{ color: overlayTheme.mutedText }}>
              <span>{copy('ai_chat.mcp_client.install.group.uninstalled_and_remote', 'Not installed & remote platforms ({{count}})', { count: secondaryClients.length })}</span>
              <span className="gonavi-ai-mcp-uninstalled-chevron" aria-hidden>▾</span>
            </summary>
            <div className="gonavi-ai-mcp-client-options">
              {secondaryClients.map((status, idx) => renderCard(status, featuredClients.length + idx, 'compact'))}
            </div>
          </details>
        </div>
      ) : (
        <>
          {headerExtra && <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{headerExtra}</div>}
          <div className="gonavi-ai-mcp-client-options" role="radiogroup" aria-label={copy('ai_chat.mcp_client.install.selector.aria_label', 'Select the external client for GoNavi MCP')}>
            {orderedVisible.map((status, idx) => renderCard(status, idx, isFeaturedLocalMCPClient(status) ? 'featured' : 'compact'))}
          </div>
        </>
      )}

      {selectedHiddenByFilter && selectedStatusItem && (
        <div style={{ fontSize: 11, color: overlayTheme.mutedText }}>
          {copy('ai_chat.mcp_client.install.search.selected_hidden', 'Selected {{label}} is hidden by the current filter; actions below still target it.', { label: selectedStatusItem.displayName || selectedStatusItem.client })}
        </div>
      )}

      {renderMCPClientGuideDisclosure(overlayTheme, copy)}
    </div>
  );
};

export default AIMCPClientSelectorPanel;
