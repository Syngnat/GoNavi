import React, { useEffect, useId, useRef, useState } from 'react';

import type { I18nParams } from '../../../i18n/types';
import {
  openQueryDraftTab,
  type AIDryRunToolPayload,
} from '../../../utils/aiWorkbenchActions';

interface AIToolDryRunCardProps {
  payload: AIDryRunToolPayload;
  darkMode: boolean;
  copy: (key: string, params?: I18nParams) => string;
}

interface FlatDryRunChange {
  rowIndex: number;
  identity: string;
  column: string;
  before: string;
  after: string;
}

const resolveSeverityStyle = (severity: string, darkMode: boolean): { color: string; bg: string } => {
  switch (severity.toLowerCase()) {
    case 'critical':
      return { color: darkMode ? '#fca5a5' : '#b91c1c', bg: darkMode ? 'rgba(239,68,68,0.18)' : 'rgba(239,68,68,0.10)' };
    case 'high':
      return { color: darkMode ? '#fdba74' : '#c2410c', bg: darkMode ? 'rgba(249,115,22,0.18)' : 'rgba(249,115,22,0.10)' };
    case 'medium':
      return { color: darkMode ? '#fde047' : '#a16207', bg: darkMode ? 'rgba(234,179,8,0.18)' : 'rgba(234,179,8,0.10)' };
    default:
      return { color: darkMode ? '#86efac' : '#15803d', bg: darkMode ? 'rgba(34,197,94,0.18)' : 'rgba(34,197,94,0.10)' };
  }
};

const formatCellVal = (val: unknown): string => {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
};

const renderDryRunDiffTable = (
  captionId: string,
  flatChanges: FlatDryRunChange[],
  copy: (key: string, params?: I18nParams) => string,
) => (
  <div
    tabIndex={0}
    role="region"
    aria-labelledby={captionId}
    style={{ overflowX: 'auto', maxBlockSize: 180, borderRadius: 6 }}
  >
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
      <caption id={captionId} style={{ textAlign: 'left', fontWeight: 600, marginBottom: 4 }}>
        {copy('ai_chat.phase6.dryrun.diff_caption')}
      </caption>
      <thead style={{ position: 'sticky', insetBlockStart: 0 }}>
        <tr style={{ textAlign: 'left', borderBottom: '1px solid rgba(128,128,128,0.25)' }}>
          <th style={{ padding: '4px 6px' }}>{copy('ai_chat.phase6.dryrun.col_identity')}</th>
          <th style={{ padding: '4px 6px' }}>{copy('ai_chat.phase6.dryrun.col_field')}</th>
          <th style={{ padding: '4px 6px' }}>{copy('ai_chat.phase6.dryrun.col_before')}</th>
          <th style={{ padding: '4px 6px' }}>{copy('ai_chat.phase6.dryrun.col_after')}</th>
        </tr>
      </thead>
      <tbody>
        {flatChanges.slice(0, 15).map((item, idx) => (
          <tr key={`${item.identity}-${item.column}-${idx}`} style={{ borderBottom: '1px solid rgba(128,128,128,0.12)' }}>
            <th style={{ padding: '4px 6px', fontWeight: 500, textAlign: 'left' }}>{item.identity}</th>
            <td style={{ padding: '4px 6px' }}>{item.column}</td>
            <td style={{ padding: '4px 6px', opacity: 0.78 }}>{item.before}</td>
            <td style={{ padding: '4px 6px', fontWeight: 600 }}>{item.after}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export const AIToolDryRunCard: React.FC<AIToolDryRunCardProps> = ({
  payload,
  darkMode,
  copy,
}) => {
  const captionId = useId();
  const [copiedUndo, setCopiedUndo] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const sevTone = resolveSeverityStyle(payload.severity, darkMode);
  const undoBlock = payload.undoSql.join('\n');

  useEffect(() => () => {
    if (copyTimerRef.current !== null) {
      globalThis.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const handleCopyUndo = () => {
    if (!undoBlock || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(undoBlock).then(() => {
      setCopiedUndo(true);
      if (copyTimerRef.current !== null) globalThis.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = globalThis.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedUndo(false);
      }, 1800) as unknown as number;
    }).catch(() => undefined);
  };

  const handleOpenUndoTab = () => {
    if (!undoBlock) return;
    openQueryDraftTab({
      title: `Undo ${payload.targetTable || payload.statementKind}`,
      sql: undoBlock,
      connectionId: payload.connectionId,
      dbName: payload.dbName,
    });
  };

  const flatChanges: FlatDryRunChange[] = payload.diffs.flatMap((row) =>
    (row.changes || []).map((chg) => ({
      rowIndex: row.rowIndex,
      identity: row.identity ? JSON.stringify(row.identity) : `#${row.rowIndex}`,
      column: chg.column,
      before: formatCellVal(chg.before),
      after: formatCellVal(chg.after),
    })),
  );

  return (
    <div
      data-testid="ai-dryrun-card"
      style={{
        margin: '8px 0',
        padding: '10px 12px',
        borderRadius: 8,
        border: `1px solid ${darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.10)'}`,
        background: darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(248,250,252,0.9)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 12 }}>
          {copy('ai_chat.phase6.dryrun.title', { kind: payload.statementKind, table: payload.targetTable || payload.dialect })}
        </strong>
        <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, color: sevTone.color, background: sevTone.bg }}>
          {payload.severity.toUpperCase()}
        </span>
      </div>

      {payload.kind === 'preview_mutation' && (
        <div style={{ fontSize: 12, opacity: 0.86 }}>
          {copy('ai_chat.phase6.dryrun.summary', { estimated: payload.estimatedRows, sampled: payload.sampledRows })}
        </div>
      )}

      {payload.findings.map((finding) => (
        <div key={`${finding.code}-${finding.title}`} style={{ fontSize: 12, lineHeight: 1.45 }}>
          <div style={{ fontWeight: 600 }}>{finding.title}</div>
          <div style={{ opacity: 0.82 }}>{finding.detail}</div>
          {finding.safeSuggestion && (
            <div style={{ opacity: 0.9, marginTop: 2 }}>
              {copy('ai_chat.phase6.dryrun.suggestion_prefix')}{finding.safeSuggestion}
            </div>
          )}
        </div>
      ))}

      {flatChanges.length > 0 && renderDryRunDiffTable(captionId, flatChanges, copy)}

      {undoBlock && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingTop: 2 }}>
          <button
            type="button"
            onClick={handleOpenUndoTab}
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              border: '1px solid rgba(22,119,255,0.45)',
              background: darkMode ? 'rgba(22,119,255,0.18)' : 'rgba(22,119,255,0.08)',
              color: 'inherit',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {copy('ai_chat.phase6.dryrun.open_undo_tab')}
          </button>
          <button
            type="button"
            onClick={handleCopyUndo}
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              border: '1px solid rgba(128,128,128,0.3)',
              background: 'transparent',
              color: 'inherit',
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            {copiedUndo ? copy('ai_chat.phase6.dryrun.undo_copied') : copy('ai_chat.phase6.dryrun.copy_undo')}
          </button>
        </div>
      )}
    </div>
  );
};

export default AIToolDryRunCard;
