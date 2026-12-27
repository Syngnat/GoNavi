import React, { useEffect, useRef, useState } from 'react';
import { Button, Input, Modal, Select, Tooltip } from 'antd';
import { ApiOutlined, CheckOutlined, CopyOutlined } from '@ant-design/icons';
import { t as globalTranslate } from '../../../i18n';
import { useOptionalI18n } from '../../../i18n/provider';
import { splitCellKey } from '../core/dataGridCellKeys';
import {
  normalizeDecodedCellOutput,
  usePluginCellRenderers,
  type CellRendererPluginBridge,
  type NormalizedDecodedCellOutput,
  type ResolvedPluginCellRenderer,
} from './usePluginCellRenderers';
import './pluginCellRenderers.css';

const DEFAULT_FORMAT_HINTS = ['auto', 'json', 'base64', 'hex', 'protobuf', 'msgpack', 'jwt'] as const;

function hintsForRenderer(entry: ResolvedPluginCellRenderer | undefined): readonly string[] {
  return entry?.renderer.formatHints?.length ? entry.renderer.formatHints : DEFAULT_FORMAT_HINTS;
}

export function deriveInitialCellSeed(options: {
  selectedCells?: ReadonlySet<string>;
  copiedCellPatch?: { values: Record<string, unknown> } | null;
  displayColumnNames?: readonly string[];
}): { columnName: string; rawValue: string; formatHint: string } {
  let columnName = '';
  if (options.selectedCells && options.selectedCells.size > 0) {
    const firstKey = options.selectedCells.values().next().value;
    if (typeof firstKey === 'string') {
      const parsed = splitCellKey(firstKey);
      if (parsed?.colName) columnName = parsed.colName;
    }
  }
  const patchValues = options.copiedCellPatch?.values;
  let rawValue = '';
  if (patchValues) {
    if (columnName && columnName in patchValues) {
      const val = patchValues[columnName];
      rawValue = val === null || val === undefined ? '' : typeof val === 'string' ? val : JSON.stringify(val);
    } else {
      const firstEntry = Object.entries(patchValues)[0];
      if (firstEntry) {
        if (!columnName) columnName = firstEntry[0];
        const val = firstEntry[1];
        rawValue = val === null || val === undefined ? '' : typeof val === 'string' ? val : JSON.stringify(val);
      }
    }
  }
  if (!columnName && options.displayColumnNames && options.displayColumnNames.length > 0) {
    columnName = options.displayColumnNames[0] ?? '';
  }
  return { columnName, rawValue, formatHint: 'auto' };
}

function DecodedOutputSection({
  decoded,
  t,
}: {
  decoded: NormalizedDecodedCellOutput;
  t: (key: string, params?: Record<string, string | number>) => string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopyOutput = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(decoded.formattedText);
        setCopied(true);
      }
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="plugin-cell-renderer-output" data-testid="plugin-cell-renderer-output">
      <div className="plugin-cell-renderer-output-head">
        <span>{t('plugin.datagrid_renderer.decoded_output', { defaultValue: 'Decoded Output' })}</span>
        <Button size="small" icon={copied ? <CheckOutlined /> : <CopyOutlined />} onClick={() => void handleCopyOutput()}>
          {copied
            ? t('plugin.datagrid_renderer.copied', { defaultValue: 'Copied' })
            : t('plugin.datagrid_renderer.copy', { defaultValue: 'Copy' })}
        </Button>
      </div>
      {decoded.kind === 'key-value' ? (
        <dl className="plugin-cell-renderer-kv" data-testid="plugin-cell-renderer-kv">
          {decoded.entries.map((entry) => (
            <React.Fragment key={entry.key}>
              <dt>{entry.key}</dt>
              <dd>{entry.value}</dd>
            </React.Fragment>
          ))}
        </dl>
      ) : (
        <pre className="plugin-cell-renderer-pre"><code>{decoded.formattedText}</code></pre>
      )}
    </section>
  );
}

function CellRendererFormFields({
  renderers,
  activeEntry,
  columnName,
  formatHint,
  hintOptions,
  rawValue,
  displayColumnNames,
  t,
  onSelectPlugin,
  onColumnChange,
  onFormatHintChange,
  onRawValueChange,
  onPasteClipboard,
}: {
  renderers: readonly ResolvedPluginCellRenderer[];
  activeEntry: ResolvedPluginCellRenderer | undefined;
  columnName: string;
  formatHint: string;
  hintOptions: readonly string[];
  rawValue: string;
  displayColumnNames: readonly string[];
  t: (key: string, params?: Record<string, string | number>) => string;
  onSelectPlugin: (nextKey: string) => void;
  onColumnChange: (nextCol: string) => void;
  onFormatHintChange: (nextHint: string) => void;
  onRawValueChange: (nextVal: string) => void;
  onPasteClipboard: () => void;
}) {
  return (
    <>
      <div className="plugin-cell-renderer-field">
        <label>{t('plugin.datagrid_renderer.renderer_label', { defaultValue: 'Decoder Plugin' })}</label>
        <Select
          aria-label={t('plugin.datagrid_renderer.renderer_label', { defaultValue: 'Decoder Plugin' })}
          value={activeEntry?.key}
          onChange={onSelectPlugin}
          options={renderers.map((entry) => ({ value: entry.key, label: `${entry.renderer.title} (${entry.pluginName})` }))}
        />
      </div>
      <div className="plugin-cell-renderer-grid">
        <div className="plugin-cell-renderer-field">
          <label>{t('plugin.datagrid_renderer.column_label', { defaultValue: 'Column Name' })}</label>
          {displayColumnNames.length > 0 ? (
            <Select
              showSearch
              aria-label={t('plugin.datagrid_renderer.column_label', { defaultValue: 'Column Name' })}
              value={columnName || undefined}
              onChange={onColumnChange}
              options={displayColumnNames.map((col) => ({ value: col, label: col }))}
            />
          ) : (
            <Input aria-label={t('plugin.datagrid_renderer.column_label', { defaultValue: 'Column Name' })} value={columnName} onChange={(event) => onColumnChange(event.target.value)} />
          )}
        </div>
        <div className="plugin-cell-renderer-field">
          <label>{t('plugin.datagrid_renderer.format_hint_label', { defaultValue: 'Format Hint' })}</label>
          <Select
            aria-label={t('plugin.datagrid_renderer.format_hint_label', { defaultValue: 'Format Hint' })}
            value={formatHint}
            onChange={onFormatHintChange}
            options={hintOptions.map((hint) => ({ value: hint, label: hint }))}
          />
        </div>
      </div>
      <div className="plugin-cell-renderer-field">
        <div className="plugin-cell-renderer-actions-row">
          <label>{t('plugin.datagrid_renderer.raw_value_label', { defaultValue: 'Cell Raw Value' })}</label>
          <Button size="small" onClick={onPasteClipboard}>
            {t('plugin.datagrid_renderer.paste_clipboard', { defaultValue: 'Paste Clipboard' })}
          </Button>
        </div>
        <Input.TextArea
          rows={4}
          aria-label={t('plugin.datagrid_renderer.raw_value_label', { defaultValue: 'Cell Raw Value' })}
          placeholder={t('plugin.datagrid_renderer.raw_value_placeholder', { defaultValue: 'Paste or inspect raw cell payload...' })}
          value={rawValue}
          onChange={(event) => onRawValueChange(event.target.value)}
        />
      </div>
    </>
  );
}

export interface PluginCellRendererModalProps {
  open: boolean;
  renderers: readonly ResolvedPluginCellRenderer[];
  initialColumnName?: string;
  initialRawValue?: string;
  initialFormatHint?: string;
  displayColumnNames?: readonly string[];
  dbType?: string;
  tableName?: string;
  onInvoke: (
    entry: ResolvedPluginCellRenderer,
    payload: { columnName: string; rawValue: string; formatHint: string; dbType?: string; tableName?: string },
  ) => Promise<NormalizedDecodedCellOutput>;
  onClose: () => void;
}

export const PluginCellRendererModal: React.FC<PluginCellRendererModalProps> = ({
  open,
  renderers,
  initialColumnName = '',
  initialRawValue = '',
  initialFormatHint = 'auto',
  displayColumnNames = [],
  dbType,
  tableName,
  onInvoke,
  onClose,
}) => {
  const i18n = useOptionalI18n();
  const t = i18n?.t ?? globalTranslate;

  const [selectedKey, setSelectedKey] = useState<string>(renderers[0]?.key ?? '');
  const [columnName, setColumnName] = useState(initialColumnName);
  const [rawValue, setRawValue] = useState(initialRawValue);
  const [formatHint, setFormatHint] = useState(initialFormatHint);
  const [decoding, setDecoding] = useState(false);
  const [decoded, setDecoded] = useState<NormalizedDecodedCellOutput | null>(null);
  const [decodeError, setDecodeError] = useState('');
  const wasOpenRef = useRef(false);
  const decodeSeqRef = useRef(0);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      decodeSeqRef.current += 1;
      setDecoding(false);
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      decodeSeqRef.current += 1;
      const firstEntry = renderers[0];
      const allowedHints = hintsForRenderer(firstEntry);
      const nextHint = initialFormatHint && allowedHints.includes(initialFormatHint)
        ? initialFormatHint
        : (allowedHints[0] ?? 'auto');
      setSelectedKey(firstEntry?.key ?? '');
      setColumnName(initialColumnName);
      setRawValue(initialRawValue);
      setFormatHint(nextHint);
      setDecoded(null);
      setDecodeError('');
      setDecoding(false);
    }
  }, [initialColumnName, initialFormatHint, initialRawValue, open, renderers]);

  const activeEntry = renderers.find((item) => item.key === selectedKey) ?? renderers[0];
  const hintOptions = hintsForRenderer(activeEntry);

  const handleSelectPlugin = (nextKey: string) => {
    decodeSeqRef.current += 1;
    setDecoding(false);
    setSelectedKey(nextKey);
    setDecoded(null);
    setDecodeError('');
    const nextEntry = renderers.find((item) => item.key === nextKey);
    const nextHints = hintsForRenderer(nextEntry);
    setFormatHint((current) => (nextHints.includes(current) ? current : (nextHints[0] ?? 'auto')));
  };

  const handleDecode = async () => {
    if (!activeEntry || decoding) return;
    const token = ++decodeSeqRef.current;
    setDecoding(true);
    setDecodeError('');
    try {
      const output = await onInvoke(activeEntry, {
        columnName: columnName.trim(),
        rawValue,
        formatHint: formatHint.trim() || 'auto',
        dbType,
        tableName,
      });
      if (token === decodeSeqRef.current) setDecoded(output);
    } catch (cause) {
      if (token === decodeSeqRef.current) {
        setDecoded(null);
        setDecodeError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (token === decodeSeqRef.current) setDecoding(false);
    }
  };

  const handlePasteClipboard = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        setRawValue(await navigator.clipboard.readText());
      }
    } catch {
      // Ignore clipboard permission rejections cleanly.
    }
  };

  return (
    <Modal
      open={open}
      title={t('plugin.datagrid_renderer.modal_title', { defaultValue: 'Plugin Cell Decode Preview' })}
      width={660}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={onClose}>{t('common.close')}</Button>
          <Button type="primary" loading={decoding} disabled={!activeEntry} onClick={() => void handleDecode()}>
            {t('plugin.datagrid_renderer.decode_action', { defaultValue: 'Decode Cell' })}
          </Button>
        </div>
      }
      onCancel={onClose}
    >
      <div className="plugin-cell-renderer-body" data-testid="plugin-cell-renderer-modal">
        <CellRendererFormFields renderers={renderers} activeEntry={activeEntry} columnName={columnName} formatHint={formatHint} hintOptions={hintOptions} rawValue={rawValue} displayColumnNames={displayColumnNames} t={t} onSelectPlugin={handleSelectPlugin} onColumnChange={setColumnName} onFormatHintChange={setFormatHint} onRawValueChange={setRawValue} onPasteClipboard={() => void handlePasteClipboard()} />
        {decodeError && <div className="plugin-cell-renderer-error" data-testid="plugin-cell-renderer-error">{decodeError}</div>}
        {decoded && <DecodedOutputSection key={decoded.formattedText} decoded={decoded} t={t} />}
      </div>
    </Modal>
  );
};

export interface PluginCellRendererToolbarTriggerProps {
  selectedCells?: ReadonlySet<string>;
  copiedCellPatch?: { values: Record<string, unknown> } | null;
  displayColumnNames?: readonly string[];
  dbType?: string;
  tableName?: string;
  bridge?: CellRendererPluginBridge;
}

export const PluginCellRendererToolbarTrigger: React.FC<PluginCellRendererToolbarTriggerProps> = ({
  selectedCells,
  copiedCellPatch,
  displayColumnNames,
  dbType,
  tableName,
  bridge,
}) => {
  const i18n = useOptionalI18n();
  const t = i18n?.t ?? globalTranslate;
  const { renderers, invokeRenderer } = usePluginCellRenderers(bridge);
  const [open, setOpen] = useState(false);

  if (renderers.length === 0) return null;

  const seed = deriveInitialCellSeed({ selectedCells, copiedCellPatch, displayColumnNames });
  const label = t('plugin.datagrid_renderer.trigger', { defaultValue: 'Plugin Decode Preview' });

  return (
    <>
      <Tooltip title={label}>
        <Button
          className="gn-v2-data-grid-toolbar-action plugin-cell-renderer-trigger"
          data-testid="plugin-cell-renderer-trigger"
          aria-label={label}
          icon={<ApiOutlined />}
          onClick={() => setOpen(true)}
        />
      </Tooltip>
      {open && (
        <PluginCellRendererModal
          open={open}
          renderers={renderers}
          initialColumnName={seed.columnName}
          initialRawValue={seed.rawValue}
          initialFormatHint={seed.formatHint}
          displayColumnNames={displayColumnNames}
          dbType={dbType}
          tableName={tableName}
          onInvoke={async (entry, payload) => normalizeDecodedCellOutput(await invokeRenderer(entry, payload))}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
};
