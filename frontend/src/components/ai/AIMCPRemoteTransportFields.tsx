import React from 'react';
import { Input } from 'antd';

import type { AIMCPServerConfig } from '../../types';
import type { ParsedMCPHeadersDraft } from '../../utils/mcpHeadersDraft';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import AIMCPHelpBlock, { buildMCPHintStyle } from './AIMCPHelpBlock';

interface AIMCPRemoteTransportFieldsProps {
  server: AIMCPServerConfig;
  headersDraft: string;
  parsedHeadersDraft: ParsedMCPHeadersDraft;
  cardBorder: string;
  inputBg: string;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  copy: (key: string, params?: Record<string, string | number | boolean | null | undefined>) => string;
  onChange: (patch: Partial<AIMCPServerConfig>) => void;
  onHeadersDraftChange: (value: string) => void;
}

const AIMCPRemoteTransportFields: React.FC<AIMCPRemoteTransportFieldsProps> = ({
  server,
  headersDraft,
  parsedHeadersDraft,
  cardBorder,
  inputBg,
  darkMode,
  overlayTheme,
  copy,
  onChange,
  onHeadersDraftChange,
}) => {
  const headersStatusText = headersDraft.trim()
    ? parsedHeadersDraft.invalidLines.length > 0
      ? copy('ai_settings.mcp_server.form.headers_status.invalid', {
        validCount: parsedHeadersDraft.validLines,
        invalidCount: parsedHeadersDraft.invalidLines.length,
        invalidLines: parsedHeadersDraft.invalidLines.slice(0, 2).join(' / '),
      })
      : copy('ai_settings.mcp_server.form.headers_status.valid', { count: parsedHeadersDraft.validLines })
    : copy('ai_settings.mcp_server.form.headers_status.empty');

  const urlExample = server.transport === 'sse'
    ? 'https://example.com/sse'
    : 'https://mcp.context7.com/mcp';

  return (
    <>
      <AIMCPHelpBlock
        title={copy('ai_settings.mcp_server.form.url.title')}
        description={copy('ai_settings.mcp_server.form.url.description')}
        overlayTheme={overlayTheme}
        darkMode={darkMode}
        fieldState="required"
        example={urlExample}
      >
        <Input
          value={server.url || ''}
          onChange={(event) => onChange({ url: event.target.value })}
          placeholder={copy('ai_settings.mcp_server.form.url.placeholder')}
          style={{ borderRadius: 10, background: inputBg, border: `1px solid ${cardBorder}`, fontFamily: 'var(--gn-font-mono)' }}
        />
      </AIMCPHelpBlock>

      <AIMCPHelpBlock
        title={copy('ai_settings.mcp_server.form.headers.title')}
        description={copy('ai_settings.mcp_server.form.headers.description')}
        overlayTheme={overlayTheme}
        darkMode={darkMode}
        fieldState="optional"
        example="Authorization: Bearer ..."
      >
        <Input.TextArea
          rows={3}
          value={headersDraft}
          onChange={(event) => onHeadersDraftChange(event.target.value)}
          placeholder={copy('ai_settings.mcp_server.form.headers.placeholder')}
          style={{ borderRadius: 10, background: inputBg, border: `1px solid ${cardBorder}`, fontFamily: 'var(--gn-font-mono)' }}
        />
        <div style={{ ...buildMCPHintStyle(parsedHeadersDraft.invalidLines.length > 0 ? '#d97706' : overlayTheme.mutedText) }}>
          {headersStatusText}
        </div>
      </AIMCPHelpBlock>
    </>
  );
};

export default AIMCPRemoteTransportFields;
