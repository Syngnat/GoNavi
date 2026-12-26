import React from 'react';
import { Button } from 'antd';
import { ImportOutlined, ReloadOutlined } from '@ant-design/icons';

import { t as catalogTranslate } from '../../i18n/catalog';
import type { I18nParams } from '../../i18n';
import { useOptionalI18n } from '../../i18n/provider';
import type { AIImportableMCPServer, AIMCPImportRequest, AIMCPImportResult } from '../../types';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import { waitForAIService } from './aiSettingsModalConfig';
import { buildMCPHintStyle, mcpLabelStyle } from './AIMCPHelpBlock';
import AIMCPImportItemRow from './AIMCPImportItemRow';

interface MCPImportAIService {
  AIScanImportableMCPServers?: () => Promise<AIImportableMCPServer[]>;
  AIImportExternalMCPServers?: (req: AIMCPImportRequest) => Promise<AIMCPImportResult>;
}

export interface AIMCPImportFromClientsPanelProps {
  cardBorder: string;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  resolveService?: () => Promise<MCPImportAIService | null | undefined>;
  onImported?: () => void | Promise<void>;
}

const AIMCPImportFromClientsPanel: React.FC<AIMCPImportFromClientsPanelProps> = ({
  cardBorder,
  darkMode,
  overlayTheme,
  resolveService,
  onImported,
}) => {
  const i18n = useOptionalI18n();
  const copy = (key: string, params?: I18nParams, fallback?: string) => {
    const translate = i18n?.t ?? ((catalogKey: string, catalogParams?: I18nParams) =>
      catalogTranslate('en-US', catalogKey, catalogParams));
    const translated = translate(key, params);
    return translated === key ? (fallback ?? key) : translated;
  };

  const [items, setItems] = React.useState<AIImportableMCPServer[]>([]);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [scanning, setScanning] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const [scannedOnce, setScannedOnce] = React.useState(false);
  const [statusMessage, setStatusMessage] = React.useState('');
  const scanSeqRef = React.useRef(0);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const getService = async (): Promise<MCPImportAIService | null | undefined> => (
    resolveService ? resolveService() : (waitForAIService() as Promise<MCPImportAIService | undefined>)
  );

  const handleScan = async (preserveStatus = false) => {
    const seq = ++scanSeqRef.current;
    setScanning(true);
    if (!preserveStatus) setStatusMessage('');
    try {
      const service = await getService();
      if (!mountedRef.current || seq !== scanSeqRef.current) return;
      if (typeof service?.AIScanImportableMCPServers !== 'function') {
        setStatusMessage(copy('ai_settings.mcp_server.import_clients.error.unavailable', undefined, 'Local MCP scan is unavailable in this runtime.'));
        return;
      }
      const list = (await service.AIScanImportableMCPServers()) || [];
      if (!mountedRef.current || seq !== scanSeqRef.current) return;
      setItems(list);
      setScannedOnce(true);
      setSelected(list.filter((entry) => !entry.alreadyImported).map((entry) => entry.fingerprint));
    } catch (err: unknown) {
      if (!mountedRef.current || seq !== scanSeqRef.current) return;
      setStatusMessage(err instanceof Error ? err.message : copy('ai_settings.mcp_server.import_clients.error.scan_failed', undefined, 'Failed to scan local MCP configs.'));
    } finally {
      if (mountedRef.current && seq === scanSeqRef.current) setScanning(false);
    }
  };

  const handleImportSelected = async () => {
    if (selected.length === 0 || importing) return;
    setImporting(true);
    setStatusMessage('');
    try {
      const service = await getService();
      if (typeof service?.AIImportExternalMCPServers !== 'function') return;
      const res = await service.AIImportExternalMCPServers({ fingerprints: selected, enableOnSave: true });
      if (!mountedRef.current) return;
      setStatusMessage(res?.message || '');
      await onImported?.();
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('gonavi:ai:config-changed'));
      }
      await handleScan(true);
    } catch (err: unknown) {
      if (mountedRef.current) {
        setStatusMessage(err instanceof Error ? err.message : copy('ai_settings.mcp_server.import_clients.error.import_failed', undefined, 'Failed to import selected MCP services.'));
      }
    } finally {
      if (mountedRef.current) setImporting(false);
    }
  };

  return (
    <details className="gonavi-ai-mcp-disclosure gonavi-ai-mcp-import-disclosure">
      <summary>
        <span style={{ fontWeight: 700, color: overlayTheme.titleText }}>
          {copy('ai_settings.mcp_server.import_clients.title', undefined, 'Import MCP from local clients')}
        </span>
        <span className="gonavi-ai-mcp-summary-note" style={{ color: overlayTheme.mutedText }}>
          {copy('ai_settings.mcp_server.import_clients.description', undefined, 'One-click scan Cursor, Claude Code, VS Code, Codex, Zed, OpenCode, and other local clients (GoNavi itself is skipped automatically).')}
        </span>
      </summary>
      <div style={{ padding: '6px 0 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ ...mcpLabelStyle, ...buildMCPHintStyle(overlayTheme.mutedText), fontWeight: 500 }}>
            {copy('ai_settings.mcp_server.import_clients.secret_hint', undefined, 'Preview masks secret tokens; importing saves credentials into private local 0600 storage.')}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button size="small" icon={<ReloadOutlined />} loading={scanning} onClick={() => void handleScan()}>
              {copy('ai_settings.mcp_server.import_clients.action.scan', undefined, 'Scan local clients')}
            </Button>
            {items.length > 0 && (
              <Button size="small" type="primary" icon={<ImportOutlined />} loading={importing} disabled={selected.length === 0} onClick={() => void handleImportSelected()}>
                {copy('ai_settings.mcp_server.import_clients.action.import_selected', { count: selected.length }, `Import selected (${selected.length})`)}
              </Button>
            )}
          </div>
        </div>
        {statusMessage && <div style={{ fontSize: 12, color: overlayTheme.selectedText }}>{statusMessage}</div>}
        {scannedOnce && items.length === 0 && !statusMessage && (
          <div style={{ fontSize: 12, color: overlayTheme.mutedText }}>
            {copy('ai_settings.mcp_server.import_clients.empty', undefined, 'No external MCP servers were found in local client configs.')}
          </div>
        )}
        {items.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 260, overflowY: 'auto' }}>
            {items.map((item) => (
              <AIMCPImportItemRow
                key={item.fingerprint}
                item={item}
                checked={selected.includes(item.fingerprint)}
                cardBorder={cardBorder}
                darkMode={darkMode}
                overlayTheme={overlayTheme}
                copy={copy}
                onToggle={(fp) => setSelected((prev) => (prev.includes(fp) ? prev.filter((id) => id !== fp) : [...prev, fp]))}
              />
            ))}
          </div>
        )}
      </div>
    </details>
  );
};

export default AIMCPImportFromClientsPanel;
