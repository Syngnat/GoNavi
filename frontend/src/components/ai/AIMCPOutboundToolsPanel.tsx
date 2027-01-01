import React from 'react';
import { Button } from 'antd';
import { PlusOutlined } from '@ant-design/icons';

import { t as catalogTranslate } from '../../i18n/catalog';
import type { I18nParams } from '../../i18n';
import { useOptionalI18n } from '../../i18n/provider';
import type { AIMCPServerConfig, AIMCPToolDescriptor } from '../../types';
import { MCP_FIELD_GUIDES } from '../../utils/mcpServerGuidance';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import AIMCPFieldGuideCard from './AIMCPFieldGuideCard';
import AIMCPImportFromClientsPanel from './AIMCPImportFromClientsPanel';
import AIMCPQuickAddServerPanel from './AIMCPQuickAddServerPanel';
import AIMCPServerCard from './AIMCPServerCard';

const REFERENCE_GUIDE_KEYS = new Set(['command', 'args', 'env', 'timeout']);

export interface AIMCPOutboundToolsPanelProps {
  mcpServers: AIMCPServerConfig[];
  mcpTools: AIMCPToolDescriptor[];
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  cardBg: string;
  cardBorder: string;
  inputBg: string;
  loading: boolean;
  onAddServer: (seed?: Partial<AIMCPServerConfig>) => void;
  onUpdateServerDraft: (id: string, patch: Partial<AIMCPServerConfig>) => void;
  onTestServer: (server: AIMCPServerConfig) => void;
  onSaveServer: (server: AIMCPServerConfig) => void;
  onDeleteServer: (id: string) => void;
  onImportedServers?: () => void | Promise<void>;
}

const AIMCPOutboundToolsPanel: React.FC<AIMCPOutboundToolsPanelProps> = ({
  mcpServers,
  mcpTools,
  darkMode,
  overlayTheme,
  cardBg,
  cardBorder,
  inputBg,
  loading,
  onAddServer,
  onUpdateServerDraft,
  onTestServer,
  onSaveServer,
  onDeleteServer,
  onImportedServers,
}) => {
  const i18n = useOptionalI18n();
  const copy = (key: string, params?: I18nParams, fallback?: string) => {
    const translate = i18n?.t ?? ((catalogKey: string, catalogParams?: I18nParams) =>
      catalogTranslate('en-US', catalogKey, catalogParams));
    const translated = translate(key, params);
    return translated === key ? (fallback ?? key) : translated;
  };
  const enabledCount = mcpServers.filter((item) => item.enabled).length;

  return (
    <>
      <div className="gonavi-ai-mcp-outbound-toolbar">
        <span style={{ fontSize: 12, fontWeight: 600, color: overlayTheme.mutedText }}>
          {copy(
            'ai_settings.mcp_server.outbound.summary',
            { total: mcpServers.length, enabled: enabledCount, tools: mcpTools.length },
            `${mcpServers.length} services · ${enabledCount} enabled · ${mcpTools.length} tools mounted`,
          )}
        </span>
        <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => onAddServer()}>
          {copy('ai_settings.mcp_server.section.action.add_server')}
        </Button>
      </div>

      <AIMCPImportFromClientsPanel
        cardBorder={cardBorder}
        darkMode={darkMode}
        overlayTheme={overlayTheme}
        onImported={onImportedServers}
      />

      <details className="gonavi-ai-mcp-disclosure gonavi-ai-mcp-quick-add-disclosure">
        <summary>
          <span style={{ fontWeight: 700, color: overlayTheme.titleText }}>{copy('ai_settings.mcp_server.quick_add.title')}</span>
          <span className="gonavi-ai-mcp-summary-note" style={{ color: overlayTheme.mutedText }}>{copy('ai_settings.mcp_server.quick_add.description')}</span>
        </summary>
        <AIMCPQuickAddServerPanel cardBg={cardBg} cardBorder={cardBorder} inputBg={inputBg} darkMode={darkMode} overlayTheme={overlayTheme} hideHeading onAddServer={onAddServer} />
      </details>

      {mcpServers.length === 0 && (
        <div title={copy('ai_settings.mcp_server.section.empty')} style={{ padding: '14px 12px', borderRadius: 8, background: 'transparent', color: overlayTheme.mutedText, fontSize: 12 }}>
          {copy('ai_settings.mcp_server.section.empty_compact')}
        </div>
      )}
      {mcpServers.map((server) => (
        <AIMCPServerCard
          key={server.id}
          server={server}
          serverTools={mcpTools.filter((tool) => tool.serverId === server.id)}
          cardBg={cardBg}
          cardBorder={cardBorder}
          inputBg={inputBg}
          darkMode={darkMode}
          overlayTheme={overlayTheme}
          loading={loading}
          onChange={(patch) => onUpdateServerDraft(server.id, patch)}
          onTest={() => onTestServer(server)}
          onSave={() => onSaveServer(server)}
          onDelete={() => onDeleteServer(server.id)}
        />
      ))}

      <details className="gonavi-ai-mcp-disclosure gonavi-ai-mcp-reference-disclosure">
        <summary>
          <span style={{ fontWeight: 700, color: overlayTheme.titleText }}>{copy('ai_settings.mcp_server.section.quick_reference.title')}</span>
          <span className="gonavi-ai-mcp-summary-note" style={{ color: overlayTheme.mutedText }}>{copy('ai_settings.mcp_server.section.quick_reference.description')}</span>
        </summary>
        <div style={{ padding: '4px 0 16px', background: 'transparent', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
            {MCP_FIELD_GUIDES.filter((item) => REFERENCE_GUIDE_KEYS.has(item.key)).map((item) => (
              <AIMCPFieldGuideCard key={item.key} item={item} cardBorder={cardBorder} darkMode={darkMode} overlayTheme={overlayTheme} compact />
            ))}
          </div>
          <div style={{ fontSize: 12, color: overlayTheme.mutedText }}>{copy('ai_settings.mcp_server.section.quick_reference.footer')}</div>
        </div>
      </details>
    </>
  );
};

export default AIMCPOutboundToolsPanel;
