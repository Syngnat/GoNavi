import React from 'react';
import { Button, Input, Switch, Tag } from 'antd';
import { CopyOutlined } from '@ant-design/icons';

import { t as catalogTranslate } from '../../i18n/catalog';
import { useOptionalI18n } from '../../i18n/provider';
import type { AIMCPHTTPServerStatus, AISafetyLevel } from '../../types';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import {
  MCP_HTTP_SAFETY_LABEL_KEY,
  MCP_HTTP_SAFETY_TAG_COLOR,
  MCP_HTTP_SURFACE_MODE_KEY,
  normalizeMcpHttpSafetyLevel,
  resolveMcpHttpSurfaceMode,
} from './mcpHttpPanelMode';

export interface AIMCPHTTPServerDraft {
  addr: string;
  path: string;
  authorizationHeader: string;
  // 设置页始终开放全部数据库内置工具；仅 CLI --schema-only 会为 true
  schemaOnly: boolean;
  accessMode?: string;
  allowedConnectionIds?: string[];
  exposeWorkspaceContext?: boolean;
  exposePluginTools?: boolean;
}

export interface AIMCPHTTPServerPanelProps {
  status: AIMCPHTTPServerStatus;
  draft: AIMCPHTTPServerDraft;
  safetyLevel?: AISafetyLevel | string;
  loading: boolean;
  cardBg: string;
  cardBorder: string;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  onDraftChange: (patch: Partial<AIMCPHTTPServerDraft>) => void;
  onToggle: (checked: boolean) => void;
  onCopyURL: () => void;
  onCopyAuthorization: () => void;
}

const AIMCPHTTPGatewaySwitches: React.FC<{
  draft: AIMCPHTTPServerDraft;
  disabled: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  copy: (key: string) => string;
  onDraftChange: (patch: Partial<AIMCPHTTPServerDraft>) => void;
}> = ({ draft, disabled, overlayTheme, copy, onDraftChange }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4 }}>
    <span style={{ fontSize: 'var(--gn-font-size-sm, 12px)', fontWeight: 700, color: overlayTheme.mutedText }}>
      {copy('ai_settings.mcp_http.panel.gateway_title')}
    </span>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: overlayTheme.titleText }}>
          {copy('ai_settings.mcp_http.panel.expose_workspace.label')}
        </span>
        <span style={{ fontSize: 11, color: overlayTheme.mutedText }}>
          {copy('ai_settings.mcp_http.panel.expose_workspace.hint')}
        </span>
      </div>
      <Switch
        size="small"
        disabled={disabled}
        checked={draft.exposeWorkspaceContext === true}
        aria-label={copy('ai_settings.mcp_http.panel.expose_workspace.label')}
        onChange={(checked) => onDraftChange({ exposeWorkspaceContext: checked })}
      />
    </div>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: overlayTheme.titleText }}>
          {copy('ai_settings.mcp_http.panel.expose_plugins.label')}
        </span>
        <span style={{ fontSize: 11, color: overlayTheme.mutedText }}>
          {copy('ai_settings.mcp_http.panel.expose_plugins.hint')}
        </span>
      </div>
      <Switch
        size="small"
        disabled={disabled}
        checked={draft.exposePluginTools === true}
        aria-label={copy('ai_settings.mcp_http.panel.expose_plugins.label')}
        onChange={(checked) => onDraftChange({ exposePluginTools: checked })}
      />
    </div>
  </div>
);

const AIMCPHTTPDetailsBody: React.FC<{
  status: AIMCPHTTPServerStatus;
  draft: AIMCPHTTPServerDraft;
  enabled: boolean;
  running: boolean;
  loading: boolean;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  copy: (key: string) => string;
  onDraftChange: (patch: Partial<AIMCPHTTPServerDraft>) => void;
  onCopyURL: () => void;
  onCopyAuthorization: () => void;
}> = ({ status, draft, enabled, running, loading, darkMode, overlayTheme, copy, onDraftChange, onCopyURL, onCopyAuthorization }) => {
  const url = String(status?.url || '').trim();
  const authorizationHeader = String(status?.authorizationHeader || '').trim();
  const inputStyle: React.CSSProperties = {
    borderRadius: 8,
    background: darkMode ? 'rgba(15,23,42,0.82)' : '#fff',
    fontFamily: 'var(--gn-font-mono)',
  };
  return (
    <div style={{ background: 'transparent', padding: '6px 0 8px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 'var(--gn-font-size-sm, 12px)', fontWeight: 700, color: overlayTheme.mutedText }}>
            {copy('ai_settings.mcp_http.panel.addr_label')}
          </span>
          <Input
            size="small"
            value={draft.addr}
            disabled={running || loading}
            placeholder="127.0.0.1:8765"
            onChange={(event) => onDraftChange({ addr: event.target.value })}
            style={inputStyle}
          />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 'var(--gn-font-size-sm, 12px)', fontWeight: 700, color: overlayTheme.mutedText }}>Authorization</span>
          <Input.Password
            size="small"
            value={draft.authorizationHeader}
            disabled={loading}
            readOnly={running || loading}
            placeholder={copy('ai_settings.mcp_http.panel.authorization_placeholder')}
            autoComplete="off"
            onChange={(event) => onDraftChange({ authorizationHeader: event.target.value })}
            style={inputStyle}
          />
        </div>
      </div>
      <AIMCPHTTPGatewaySwitches
        draft={draft}
        disabled={running || loading}
        overlayTheme={overlayTheme}
        copy={copy}
        onDraftChange={onDraftChange}
      />
      {!(enabled && !running && status.message) && (
        <div style={{ fontSize: 12, color: overlayTheme.mutedText, lineHeight: 1.6 }}>
          {running
            ? status.message || copy('ai_settings.mcp_http.panel.running_hint')
            : copy('ai_settings.mcp_http.panel.stopped_hint')}
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Button size="small" icon={<CopyOutlined />} disabled={!running || !url} onClick={onCopyURL}>
          {copy('ai_settings.mcp_http.panel.copy_url')}
        </Button>
        <Button size="small" icon={<CopyOutlined />} disabled={!running || !authorizationHeader} onClick={onCopyAuthorization}>
          {copy('ai_settings.mcp_http.panel.copy_authorization')}
        </Button>
      </div>
    </div>
  );
};

const AIMCPHTTPServerPanel: React.FC<AIMCPHTTPServerPanelProps> = ({
  status,
  draft,
  safetyLevel,
  loading,
  darkMode,
  overlayTheme,
  onDraftChange,
  onToggle,
  onCopyURL,
  onCopyAuthorization,
}) => {
  const i18n = useOptionalI18n();
  const copy = (key: string) => (i18n?.t ?? ((catalogKey) => catalogTranslate('en-US', catalogKey)))(key);
  const enabled = status?.enabled === true;
  const running = status?.running === true;
  const url = String(status?.url || '').trim() || `http://${draft.addr || '127.0.0.1:8765'}${draft.path || '/mcp'}`;
  const surfaceMode = resolveMcpHttpSurfaceMode({
    draftSchemaOnly: draft.schemaOnly,
    running,
    statusSchemaOnly: status.schemaOnly,
  });
  const resolvedSafetyLevel = normalizeMcpHttpSafetyLevel(safetyLevel);

  return (
    <div className="gonavi-ai-mcp-http-panel" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="gonavi-ai-mcp-gateway-header">
        <div className="gonavi-ai-mcp-gateway-meta">
          <span className={`gonavi-ai-mcp-gateway-dot${running ? ' is-running' : ''}`} aria-hidden />
          <span style={{ fontWeight: 800, fontSize: 14, color: overlayTheme.titleText }}>
            {copy('ai_settings.mcp_http.panel.title')}
          </span>
          <Tag color={running ? 'success' : 'default'} style={{ marginInlineEnd: 0 }}>
            {copy(running ? 'ai_settings.mcp_http.panel.status.running' : 'ai_settings.mcp_http.panel.status.stopped')}
          </Tag>
          <span className="gonavi-ai-mcp-gateway-url-pill" style={{ color: overlayTheme.titleText }}>
            <span className="gonavi-ai-mcp-line-clamp">{url}</span>
            <Button
              size="small"
              type="text"
              icon={<CopyOutlined />}
              disabled={!running || !status?.url}
              title={copy('ai_settings.mcp_http.panel.copy_url')}
              aria-label={copy('ai_settings.mcp_http.panel.copy_url')}
              onClick={onCopyURL}
            />
          </span>
          <Tag color={surfaceMode === 'schema_only' ? 'blue' : 'green'} style={{ marginInlineEnd: 0 }}>
            {copy(MCP_HTTP_SURFACE_MODE_KEY[surfaceMode])}
          </Tag>
          <Tag color={MCP_HTTP_SAFETY_TAG_COLOR[resolvedSafetyLevel]} style={{ marginInlineEnd: 0 }}>
            {copy(MCP_HTTP_SAFETY_LABEL_KEY[resolvedSafetyLevel])}
          </Tag>
        </div>
        <Switch
          aria-label={`${copy('ai_settings.mcp_http.panel.title')}: ${copy(enabled ? 'ai_settings.mcp_http.panel.switch.on' : 'ai_settings.mcp_http.panel.switch.off')}`}
          checked={enabled}
          loading={loading}
          onChange={onToggle}
        />
      </div>
      {enabled && !running && status.message && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, color: '#dc2626', fontSize: 12 }}>
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{status.message}</span>
          <Button size="small" disabled={loading} onClick={() => onToggle(true)} style={{ flexShrink: 0 }}>
            {copy('ai_settings.mcp_http.panel.retry_start')}
          </Button>
        </div>
      )}
      <details className="gonavi-ai-mcp-disclosure gonavi-ai-mcp-http-disclosure">
        <summary>
          <span style={{ fontWeight: 700, color: overlayTheme.titleText }}>
            {copy('ai_settings.mcp_http.panel.details_summary')}
          </span>
          <span className="gonavi-ai-mcp-summary-note" style={{ color: overlayTheme.mutedText }}>
            {copy('ai_settings.mcp_http.panel.description')}
          </span>
        </summary>
        <AIMCPHTTPDetailsBody
          status={status}
          draft={draft}
          enabled={enabled}
          running={running}
          loading={loading}
          darkMode={darkMode}
          overlayTheme={overlayTheme}
          copy={copy}
          onDraftChange={onDraftChange}
          onCopyURL={onCopyURL}
          onCopyAuthorization={onCopyAuthorization}
        />
      </details>
    </div>
  );
};

export default AIMCPHTTPServerPanel;
