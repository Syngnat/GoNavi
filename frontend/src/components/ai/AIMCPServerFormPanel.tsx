import React from 'react';
import { Button, Input, Popconfirm, Select } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';

import { t as catalogTranslate } from '../../i18n/catalog';
import { useOptionalI18n } from '../../i18n/provider';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import type { AIMCPServerConfig, AIMCPToolDescriptor } from '../../types';
import type { ParsedMCPEnvDraft } from '../../utils/mcpEnvDraft';
import type { ParsedMCPHeadersDraft } from '../../utils/mcpHeadersDraft';
import type { MCPServerDraftValidation } from '../../utils/mcpServerValidation';
import AIMCPHelpBlock, { buildMCPHintStyle, mcpLabelStyle } from './AIMCPHelpBlock';
import AIMCPArgumentHints from './AIMCPArgumentHints';
import AIMCPEnvHints from './AIMCPEnvHints';
import AIMCPRemoteTransportFields from './AIMCPRemoteTransportFields';
import AIMCPServerValidationPanel from './AIMCPServerValidationPanel';
import AIMCPTimeoutHelpField from './AIMCPTimeoutHelpField';
import AIMCPToolSchemaSummary from './AIMCPToolSchemaSummary';

interface AIMCPServerFormPanelProps {
  server: AIMCPServerConfig;
  serverTools: AIMCPToolDescriptor[];
  launchPreview: string;
  envDraft: string;
  parsedEnvDraft: ParsedMCPEnvDraft;
  headersDraft?: string;
  parsedHeadersDraft?: ParsedMCPHeadersDraft;
  validation: MCPServerDraftValidation;
  cardBorder: string;
  inputBg: string;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  loading: boolean;
  onChange: (patch: Partial<AIMCPServerConfig>) => void;
  onEnvDraftChange: (value: string) => void;
  onHeadersDraftChange?: (value: string) => void;
  onTest: () => void;
  onSave: () => void;
  onDelete: () => void;
}

const EMPTY_PARSED_HEADERS: ParsedMCPHeadersDraft = {
  headers: {},
  invalidLines: [],
  totalLines: 0,
  validLines: 0,
};

type MCPFormCopyFn = (
  key: string,
  params?: Record<string, string | number | boolean | null | undefined>,
) => string;

const buildEnvStatusText = (envDraft: string, parsedEnvDraft: ParsedMCPEnvDraft, copy: MCPFormCopyFn): string => {
  if (!envDraft.trim()) return copy('ai_settings.mcp_server.form.env_status.empty');
  if (parsedEnvDraft.invalidLines.length > 0) {
    return copy('ai_settings.mcp_server.form.env_status.invalid', {
      validCount: parsedEnvDraft.validLines,
      invalidCount: parsedEnvDraft.invalidLines.length,
      invalidLines: parsedEnvDraft.invalidLines.slice(0, 2).join(' / '),
    });
  }
  return copy('ai_settings.mcp_server.form.env_status.valid', { count: parsedEnvDraft.validLines });
};

const buildTimeoutFieldCopy = (copy: MCPFormCopyFn) => ({
  title: copy('ai_settings.mcp_server.form.timeout.title'),
  description: copy('ai_settings.mcp_server.form.timeout.description'),
  placeholder: copy('ai_settings.mcp_server.form.timeout.placeholder'),
  presetDefault: copy('ai_settings.mcp_server.form.timeout.preset.default'),
  presetRelaxed: copy('ai_settings.mcp_server.form.timeout.preset.relaxed'),
  presetSlow: copy('ai_settings.mcp_server.form.timeout.preset.slow'),
});

const AIMCPServerFormPanel: React.FC<AIMCPServerFormPanelProps> = (props) => {
  const {
    server, serverTools, launchPreview, envDraft, parsedEnvDraft,
    headersDraft = '', parsedHeadersDraft = EMPTY_PARSED_HEADERS, validation,
    cardBorder, inputBg, darkMode, overlayTheme, loading,
    onChange, onEnvDraftChange, onHeadersDraftChange, onTest, onSave, onDelete,
  } = props;
  const i18n = useOptionalI18n();
  const copy: MCPFormCopyFn = (key, params) =>
    (i18n?.t ?? ((catalogKey, catalogParams) => catalogTranslate('en-US', catalogKey, catalogParams)))(key, params);
  const isRemote = server.transport === 'streamable-http' || server.transport === 'sse';
  const inputStyle = { borderRadius: 10, background: inputBg, border: `1px solid ${cardBorder}` };

  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 132px', gap: 12 }}>
        <AIMCPHelpBlock title={copy('ai_settings.mcp_server.form.name.title')} description={copy('ai_settings.mcp_server.form.name.description')} overlayTheme={overlayTheme} darkMode={darkMode} fieldState="required" example="Filesystem / Browser / GitHub">
          <Input value={server.name} onChange={(e) => onChange({ name: e.target.value })} placeholder={copy('ai_settings.mcp_server.form.name.placeholder')} style={inputStyle} />
        </AIMCPHelpBlock>
        <AIMCPHelpBlock title={copy('ai_settings.mcp_server.form.enabled.title')} description={copy('ai_settings.mcp_server.form.enabled.description')} overlayTheme={overlayTheme} darkMode={darkMode} fieldState="optional">
          <Select value={server.enabled ? 'enabled' : 'disabled'} onChange={(v) => onChange({ enabled: v === 'enabled' })} options={[{ label: copy('ai_settings.mcp_server.form.enabled.option.enabled'), value: 'enabled' }, { label: copy('ai_settings.mcp_server.form.enabled.option.disabled'), value: 'disabled' }]} />
        </AIMCPHelpBlock>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: isRemote ? 'minmax(0,1fr) 160px' : '156px minmax(0,1fr) 132px', gap: 12 }}>
        <AIMCPHelpBlock title={copy('ai_settings.mcp_server.form.transport.title')} description={copy('ai_settings.mcp_server.form.transport.description')} overlayTheme={overlayTheme} darkMode={darkMode} fieldState="optional">
          <Select value={server.transport} onChange={(v) => onChange({ transport: v as AIMCPServerConfig['transport'] })} options={[{ label: 'stdio', value: 'stdio' }, { label: 'Streamable HTTP', value: 'streamable-http' }, { label: 'SSE', value: 'sse' }]} />
        </AIMCPHelpBlock>
        {!isRemote && (
          <AIMCPHelpBlock title={copy('ai_settings.mcp_server.form.command.title')} description={copy('ai_settings.mcp_server.form.command.description')} overlayTheme={overlayTheme} darkMode={darkMode} fieldState="required" example="npx / node / uvx / python / docker">
            <Input value={server.command} onChange={(e) => onChange({ command: e.target.value })} placeholder={copy('ai_settings.mcp_server.form.command.placeholder')} style={inputStyle} />
          </AIMCPHelpBlock>
        )}
        <AIMCPTimeoutHelpField server={server} cardBorder={cardBorder} inputBg={inputBg} darkMode={darkMode} overlayTheme={overlayTheme} timeoutCopy={buildTimeoutFieldCopy(copy)} onChange={onChange} />
      </div>

      {isRemote ? (
        <AIMCPRemoteTransportFields server={server} headersDraft={headersDraft} parsedHeadersDraft={parsedHeadersDraft} cardBorder={cardBorder} inputBg={inputBg} darkMode={darkMode} overlayTheme={overlayTheme} copy={copy} onChange={onChange} onHeadersDraftChange={(val) => onHeadersDraftChange?.(val)} />
      ) : (
        <>
          <AIMCPHelpBlock title={copy('ai_settings.mcp_server.form.args.title')} description={copy('ai_settings.mcp_server.form.args.description')} overlayTheme={overlayTheme} darkMode={darkMode} fieldState="optional" example="-y / @modelcontextprotocol/server-filesystem / --stdio / server.js / run / --rm / -i / image">
            <Select mode="tags" value={server.args || []} onChange={(value) => onChange({ args: value })} placeholder={copy('ai_settings.mcp_server.form.args.placeholder')} style={{ width: '100%' }} />
            <AIMCPArgumentHints command={server.command} args={server.args} onArgsChange={(args) => onChange({ args })} onCommandArgsChange={(command, args) => onChange({ command, args })} cardBorder={cardBorder} darkMode={darkMode} overlayTheme={overlayTheme} />
          </AIMCPHelpBlock>
          {launchPreview && (
            <div style={{ padding: '2px 0 2px 12px', borderLeft: `3px solid ${overlayTheme.selectedText}`, background: 'transparent' }}>
              <div style={{ ...mcpLabelStyle, color: overlayTheme.titleText }}>{copy('ai_settings.mcp_server.form.launch_preview.title')}</div>
              <div style={{ ...buildMCPHintStyle(overlayTheme.mutedText), marginTop: 4 }}>{copy('ai_settings.mcp_server.form.launch_preview.description')}</div>
              <code style={{ display: 'block', marginTop: 8, fontFamily: 'var(--gn-font-mono)', fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{launchPreview}</code>
            </div>
          )}
          <AIMCPHelpBlock title={copy('ai_settings.mcp_server.form.env.title')} description={copy('ai_settings.mcp_server.form.env.description')} overlayTheme={overlayTheme} darkMode={darkMode} fieldState="optional" example="OPENAI_API_KEY=...">
            <Input.TextArea rows={3} value={envDraft} onChange={(e) => onEnvDraftChange(e.target.value)} placeholder={copy('ai_settings.mcp_server.form.env.placeholder')} style={{ ...inputStyle, fontFamily: 'var(--gn-font-mono)' }} />
            <div style={buildMCPHintStyle(parsedEnvDraft.invalidLines.length > 0 ? '#d97706' : overlayTheme.mutedText)}>{buildEnvStatusText(envDraft, parsedEnvDraft, copy)}</div>
            <AIMCPEnvHints command={server.command} args={server.args} env={parsedEnvDraft.env} cardBorder={cardBorder} darkMode={darkMode} overlayTheme={overlayTheme} />
          </AIMCPHelpBlock>
        </>
      )}

      <AIMCPServerValidationPanel validation={validation} cardBorder={cardBorder} darkMode={darkMode} overlayTheme={overlayTheme} />
      <AIMCPToolSchemaSummary tools={serverTools} cardBorder={cardBorder} darkMode={darkMode} overlayTheme={overlayTheme} />

      <div style={{ padding: '10px 0', background: 'transparent' }}>
        <div style={{ ...mcpLabelStyle, color: overlayTheme.titleText }}>{copy('ai_settings.mcp_server.form.instructions.title')}</div>
        <div style={{ ...buildMCPHintStyle(overlayTheme.mutedText), marginTop: 4 }}>
          <strong>{copy('ai_settings.mcp_server.form.instructions.test_title')}</strong>{' '}{copy('ai_settings.mcp_server.form.instructions.test_description')}
          {' '}<strong>{copy('ai_settings.mcp_server.form.instructions.save_title')}</strong>{' '}{copy('ai_settings.mcp_server.form.instructions.save_description')}
          {serverTools.length > 0 ? ` ${copy('ai_settings.mcp_server.form.instructions.tools_found')}` : ` ${copy('ai_settings.mcp_server.form.instructions.test_first')}`}
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button onClick={onTest} loading={loading} disabled={!validation.canTest} style={{ borderRadius: 10 }}>{copy('ai_settings.mcp_server.form.action.test')}</Button>
        <Button type="primary" onClick={onSave} loading={loading} disabled={!validation.canSave} style={{ borderRadius: 10, fontWeight: 600 }}>{copy('ai_settings.mcp_server.form.action.save')}</Button>
        <Popconfirm title={copy('ai_settings.mcp_server.form.action.delete_confirm')} okText={copy('ai_settings.mcp_server.form.action.delete_ok')} cancelText={copy('ai_settings.mcp_server.form.action.delete_cancel')} onConfirm={onDelete}>
          <Button danger icon={<DeleteOutlined />} style={{ borderRadius: 10 }}>{copy('ai_settings.mcp_server.form.action.delete')}</Button>
        </Popconfirm>
      </div>
    </>
  );
};

export default AIMCPServerFormPanel;
