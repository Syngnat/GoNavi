import React from 'react';
import { Checkbox, Select } from 'antd';

import type {
  AIMCPAccessMode,
  AIMCPClientInstallStatus,
  AIMCPClientTransport,
} from '../../types';
import { useOptionalI18n } from '../../i18n/provider';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import { translateMCPClientInstallCopy } from './mcpClientInstallPanelState';

export interface MCPClientInstallOptionsValue {
  transport: AIMCPClientTransport;
  accessMode: AIMCPAccessMode;
  allowedConnectionIds: string[];
  injectGuideSkill?: boolean;
}

export interface MCPConnectionOption {
  id: string;
  name: string;
  type?: string;
}

interface AIMCPClientInstallOptionsProps {
  selectedStatus?: AIMCPClientInstallStatus;
  options: MCPClientInstallOptionsValue;
  availableConnections: MCPConnectionOption[];
  httpServerRunning: boolean;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  inline?: boolean;
  onChange: (patch: Partial<MCPClientInstallOptionsValue>) => void;
}

type CopyFn = (
  key: string,
  fallback: string,
  params?: Record<string, string | number | boolean | null | undefined>,
) => string;

const ACCESS_MODE_PILLS: Array<{ value: AIMCPAccessMode; shortKey: string; shortFallback: string; fullKey: string; fullFallback: string }> = [
  { value: '', shortKey: 'ai_chat.mcp_client.install.options.access_mode.short_inherit', shortFallback: 'Follow global', fullKey: 'ai_chat.mcp_client.install.options.access_mode.inherit', fullFallback: 'Follow GoNavi global safety' },
  { value: 'schema-only', shortKey: 'ai_chat.mcp_client.install.options.access_mode.short_schema', shortFallback: 'Schema only', fullKey: 'ai_chat.mcp_client.install.options.access_mode.schema_only', fullFallback: 'Schema only (no execute_sql or scripts)' },
  { value: 'readonly', shortKey: 'ai_chat.mcp_client.install.options.access_mode.short_readonly', shortFallback: 'Read-only', fullKey: 'ai_chat.mcp_client.install.options.access_mode.readonly', fullFallback: 'Read-only (capped at readonly)' },
  { value: 'readwrite', shortKey: 'ai_chat.mcp_client.install.options.access_mode.short_readwrite', shortFallback: 'Read & write', fullKey: 'ai_chat.mcp_client.install.options.access_mode.readwrite', fullFallback: 'Read & write (DML allowed, no DDL)' },
];

const MCPTransportSelector: React.FC<{
  effectiveTransport: AIMCPClientTransport;
  supportsHttp: boolean;
  httpServerRunning: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  copy: CopyFn;
  onChange: (patch: Partial<MCPClientInstallOptionsValue>) => void;
}> = ({ effectiveTransport, supportsHttp, httpServerRunning, overlayTheme, copy, onChange }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
    <span style={{ fontSize: 12, fontWeight: 700, color: overlayTheme.mutedText }}>
      {copy('ai_chat.mcp_client.install.options.transport.label', 'Transport')}
    </span>
    <div className="gonavi-ai-mcp-segmented-pills" role="group" aria-label={copy('ai_chat.mcp_client.install.options.transport.label', 'Transport')}>
      <button
        type="button"
        className={`gonavi-ai-mcp-segmented-pill${effectiveTransport === 'stdio' ? ' is-active' : ''}`}
        onClick={() => onChange({ transport: 'stdio' })}
        style={{ color: effectiveTransport === 'stdio' ? overlayTheme.selectedText : overlayTheme.titleText }}
      >
        {copy('ai_chat.mcp_client.install.options.transport.stdio', 'Local Stdio (Default)')}
      </button>
      <button
        type="button"
        disabled={!supportsHttp}
        className={`gonavi-ai-mcp-segmented-pill${effectiveTransport === 'http' ? ' is-active' : ''}`}
        title={!supportsHttp ? copy('ai_chat.mcp_client.install.options.transport.http_unsupported', 'This client only supports local Stdio setup') : undefined}
        onClick={() => onChange({ transport: 'http' })}
        style={{ color: effectiveTransport === 'http' ? overlayTheme.selectedText : overlayTheme.titleText }}
      >
        {copy('ai_chat.mcp_client.install.options.transport.http', 'Local Streamable HTTP')}
      </button>
    </div>
    {!supportsHttp && (
      <span style={{ fontSize: 11, color: overlayTheme.mutedText }}>
        {copy('ai_chat.mcp_client.install.options.transport.http_unsupported', 'This client only supports local Stdio setup')}
      </span>
    )}
    {effectiveTransport === 'http' && (
      <span style={{ fontSize: 11, color: httpServerRunning ? overlayTheme.mutedText : '#d97706' }}>
        {copy('ai_chat.mcp_client.install.options.transport.http_hint', 'Writes the local Streamable HTTP URL and Bearer token to reuse desktop connection pools (start the HTTP MCP server above first).')}
      </span>
    )}
  </div>
);

const MCPScopeControls: React.FC<{
  options: MCPClientInstallOptionsValue;
  availableConnections: MCPConnectionOption[];
  overlayTheme: OverlayWorkbenchTheme;
  copy: CopyFn;
  onChange: (patch: Partial<MCPClientInstallOptionsValue>) => void;
}> = ({ options, availableConnections, overlayTheme, copy, onChange }) => (
  <>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: overlayTheme.mutedText }}>
        {copy('ai_chat.mcp_client.install.options.access_mode.label', 'Access scope')}
      </span>
      <div className="gonavi-ai-mcp-segmented-pills" role="group" aria-label={copy('ai_chat.mcp_client.install.options.access_mode.label', 'Access scope')}>
        {ACCESS_MODE_PILLS.map((item) => {
          const active = options.accessMode === item.value;
          return (
            <button
              key={item.value || 'inherit'}
              type="button"
              className={`gonavi-ai-mcp-segmented-pill${active ? ' is-active' : ''}`}
              title={copy(item.fullKey, item.fullFallback)}
              onClick={() => onChange({ accessMode: item.value })}
              style={{ color: active ? overlayTheme.selectedText : overlayTheme.titleText }}
            >
              {copy(item.shortKey, item.shortFallback)}
            </button>
          );
        })}
      </div>
    </div>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: overlayTheme.mutedText }}>
        {copy('ai_chat.mcp_client.install.options.connections.label', 'Connection allowlist (optional)')}
      </span>
      <Select
        size="small"
        mode="multiple"
        allowClear
        value={options.allowedConnectionIds}
        placeholder={copy('ai_chat.mcp_client.install.options.connections.placeholder', 'Leave empty to expose all saved connections, or choose specific ones')}
        onChange={(values) => onChange({ allowedConnectionIds: values })}
        options={availableConnections.map((conn) => ({
          value: conn.id,
          label: conn.type ? `${conn.name} (${conn.type})` : conn.name,
        }))}
      />
    </div>
  </>
);

const AIMCPClientInstallOptions: React.FC<AIMCPClientInstallOptionsProps> = ({
  selectedStatus,
  options,
  availableConnections,
  httpServerRunning,
  overlayTheme,
  inline = false,
  onChange,
}) => {
  const i18n = useOptionalI18n();
  const copy: CopyFn = (key, fallback, params) => translateMCPClientInstallCopy(i18n?.t, key, fallback, params);
  const supportsHttp = selectedStatus?.supportsHttp === true;
  const effectiveTransport: AIMCPClientTransport = supportsHttp ? options.transport : 'stdio';
  const showScopeControls = effectiveTransport === 'stdio';

  const body = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <MCPTransportSelector
        effectiveTransport={effectiveTransport}
        supportsHttp={supportsHttp}
        httpServerRunning={httpServerRunning}
        overlayTheme={overlayTheme}
        copy={copy}
        onChange={onChange}
      />
      {showScopeControls && (
        <MCPScopeControls
          options={options}
          availableConnections={availableConnections}
          overlayTheme={overlayTheme}
          copy={copy}
          onChange={onChange}
        />
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Checkbox
          checked={options.injectGuideSkill === true}
          onChange={(event) => onChange({ injectGuideSkill: event.target.checked })}
        >
          <span style={{ fontSize: 12, fontWeight: 600, color: overlayTheme.titleText }}>
            {copy('ai_chat.mcp_client.install.options.guide_skill.label', 'Also inject GoNavi best-practice Skill / Rule (Recommended)')}
          </span>
        </Checkbox>
        <span style={{ fontSize: 11, color: overlayTheme.mutedText, paddingLeft: 24 }}>
          {copy('ai_chat.mcp_client.install.options.guide_skill.hint', 'Guides external Agents to check server versions first, search schemas before dumping, and use export or Script Workbench for large jobs.')}
        </span>
      </div>
    </div>
  );

  if (inline) {
    return body;
  }

  return (
    <details className="gonavi-ai-mcp-disclosure gonavi-ai-mcp-options-disclosure" open>
      <summary>
        <span style={{ fontWeight: 700, color: overlayTheme.titleText }}>
          {copy('ai_chat.mcp_client.install.options.title', 'Connection options & scope')}
        </span>
      </summary>
      <div style={{ padding: '6px 0 8px' }}>{body}</div>
    </details>
  );
};

export default AIMCPClientInstallOptions;
