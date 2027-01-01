import React from 'react';
import { Tag } from 'antd';

import type { I18nParams } from '../../i18n';
import type { AIImportableMCPServer } from '../../types';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';

export interface AIMCPImportItemRowProps {
  item: AIImportableMCPServer;
  checked: boolean;
  cardBorder: string;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  copy: (key: string, params?: I18nParams, fallback?: string) => string;
  onToggle: (fingerprint: string) => void;
}

const AIMCPImportItemRow: React.FC<AIMCPImportItemRowProps> = ({
  item,
  checked,
  cardBorder,
  darkMode,
  overlayTheme,
  copy,
  onToggle,
}) => (
  <label
    style={{
      display: 'flex',
      alignItems: 'flex-start',
      gap: 10,
      padding: '8px 10px',
      borderRadius: 8,
      border: `1px solid ${cardBorder}`,
      background: darkMode ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.65)',
      opacity: item.alreadyImported ? 0.65 : 1,
      cursor: item.alreadyImported ? 'default' : 'pointer',
    }}
  >
    <input
      type="checkbox"
      checked={checked}
      disabled={item.alreadyImported}
      onChange={() => onToggle(item.fingerprint)}
      style={{ marginTop: 3 }}
    />
    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 700, fontSize: 13, color: overlayTheme.titleText }}>
          {item.serverKey}
        </span>
        <Tag style={{ marginInlineEnd: 0 }}>{item.sourceName}</Tag>
        <Tag color={item.server.transport === 'stdio' ? 'default' : 'blue'} style={{ marginInlineEnd: 0 }}>
          {item.server.transport}
        </Tag>
        {item.hasSecrets && (
          <Tag color="gold" style={{ marginInlineEnd: 0 }}>
            {copy('ai_settings.mcp_server.import_clients.badge.has_secrets', undefined, 'Encrypted secret')}
          </Tag>
        )}
        {item.alreadyImported && (
          <Tag color="success" style={{ marginInlineEnd: 0 }}>
            {copy('ai_settings.mcp_server.import_clients.badge.already_imported', undefined, 'Already imported')}
          </Tag>
        )}
      </div>
      {item.maskedPreview && (
        <code style={{ fontSize: 11, color: overlayTheme.mutedText, fontFamily: 'var(--gn-font-mono)', overflowWrap: 'anywhere' }}>
          {item.maskedPreview}
        </code>
      )}
    </div>
  </label>
);

export default AIMCPImportItemRow;
