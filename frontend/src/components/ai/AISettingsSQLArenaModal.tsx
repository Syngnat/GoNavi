import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Alert, Button, Input, Select, Switch } from 'antd';

import type { I18nParams } from '../../i18n/types';
import { useStore } from '../../store';
import type { AIProviderConfig } from '../../types';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import { openQueryDraftTab } from '../../utils/aiWorkbenchActions';
import {
  runSQLModelArena,
  type AISQLArenaCandidateResult,
  type AISQLArenaReport,
} from './aiPhase6Client';

interface AISettingsSQLArenaModalProps {
  open: boolean;
  providers: AIProviderConfig[];
  overlayTheme: OverlayWorkbenchTheme;
  cardBorder: string;
  copy: (key: string, params?: I18nParams) => string;
  onClose: () => void;
}

const renderArenaResultsTable = ({
  report,
  captionId,
  overlayTheme,
  cardBorder,
  copy,
  onOpenSQL,
}: {
  report: AISQLArenaReport;
  captionId: string;
  overlayTheme: OverlayWorkbenchTheme;
  cardBorder: string;
  copy: (key: string, params?: I18nParams) => string;
  onOpenSQL: (item: AISQLArenaCandidateResult) => void;
}) => (
  <div
    tabIndex={0}
    role="region"
    aria-labelledby={captionId}
    style={{ overflowX: 'auto', maxBlockSize: 280, border: `1px solid ${cardBorder}`, borderRadius: 8 }}
  >
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
      <caption id={captionId} style={{ textAlign: 'left', padding: '8px 10px', fontWeight: 600, color: overlayTheme.titleText }}>
        {copy('ai_settings.arena.results_caption')}
      </caption>
      <thead style={{ position: 'sticky', insetBlockStart: 0, background: overlayTheme.shellBg || '#fff' }}>
        <tr style={{ textAlign: 'left', borderBottom: `1px solid ${cardBorder}` }}>
          <th style={{ padding: '6px 10px' }}>{copy('ai_settings.arena.col_model')}</th>
          <th style={{ padding: '6px 10px' }}>{copy('ai_settings.arena.col_latency')}</th>
          <th style={{ padding: '6px 10px' }}>{copy('ai_settings.arena.col_tokens')}</th>
          <th style={{ padding: '6px 10px' }}>{copy('ai_settings.arena.col_verify')}</th>
          <th style={{ padding: '6px 10px' }}>{copy('ai_settings.arena.col_action')}</th>
        </tr>
      </thead>
      <tbody>
        {report.results.map((item) => {
          const isWinner = report.recommendedWinner === `${item.providerId}::${item.model}`;
          const verifyText =
            item.status !== 'succeeded'
              ? item.error || item.status
              : item.executionSucceeded
                ? copy('ai_settings.arena.verify_rows', { rows: item.rowsReturned })
                : item.executionError || (item.readOnlyVerified ? copy('ai_settings.arena.syntax_readonly_ok') : copy('ai_settings.arena.not_verified'));
          return (
            <tr key={`${item.providerId}-${item.model}`} style={{ borderBottom: `1px solid ${cardBorder}` }}>
              <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: isWinner ? 700 : 500 }}>
                <div>
                  {item.providerName || item.providerId} · {item.model}
                  {isWinner ? ` (${copy('ai_settings.arena.winner_badge')})` : ''}
                </div>
                {item.sql && (
                  <pre style={{ margin: '4px 0 0', fontSize: 11, whiteSpace: 'pre-wrap', maxWidth: 360, opacity: 0.85 }}>
                    {item.sql}
                  </pre>
                )}
              </th>
              <td style={{ padding: '8px 10px' }}>{item.latencyMs} ms</td>
              <td style={{ padding: '8px 10px' }}>{item.totalTokens}</td>
              <td style={{ padding: '8px 10px' }}>{verifyText}</td>
              <td style={{ padding: '8px 10px' }}>
                {item.sql ? (
                  <Button size="small" onClick={() => onOpenSQL(item)}>
                    {copy('ai_settings.arena.open_in_query')}
                  </Button>
                ) : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);

const useSQLArenaState = (open: boolean, providers: AIProviderConfig[]) => {
  const rawConnections = useStore((state) => state?.connections);
  const connections = useMemo(() => (Array.isArray(rawConnections) ? rawConnections : []), [rawConnections]);
  const [selectedProviders, setSelectedProviders] = useState<string[]>([]);
  const [connectionId, setConnectionId] = useState<string>('');
  const [question, setQuestion] = useState<string>('');
  const [executeReadOnly, setExecuteReadOnly] = useState<boolean>(true);
  const [running, setRunning] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string>('');
  const [report, setReport] = useState<AISQLArenaReport | null>(null);
  const mountedRef = useRef(true);
  const runSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      runSeqRef.current += 1;
      setRunning(false);
    }
  }, [open]);

  useEffect(() => {
    if (selectedProviders.length === 0 && providers.length > 0) {
      setSelectedProviders(providers.slice(0, Math.min(2, providers.length)).map((p) => p.id));
    }
  }, [providers, selectedProviders.length]);

  useEffect(() => {
    if (!connectionId && connections.length > 0) {
      setConnectionId(connections[0].id);
    }
  }, [connectionId, connections]);

  const handleRun = useCallback(async () => {
    if (!question.trim() || selectedProviders.length === 0) return;
    const mySeq = ++runSeqRef.current;
    setRunning(true);
    setErrorText('');
    try {
      const conn = connections.find((c) => c.id === connectionId);
      const candidates = selectedProviders.map((id) => {
        const found = providers.find((p) => p.id === id);
        return { providerId: id, model: found?.model || '' };
      });
      const res = await runSQLModelArena({
        connectionId: conn?.id || '',
        environmentType: conn?.environmentType || '',
        dbName: conn?.config?.database || '',
        dialect: conn?.config?.type || 'mysql',
        question: question.trim(),
        candidates,
        executeReadOnly,
      });
      if (mountedRef.current && runSeqRef.current === mySeq) {
        setReport(res);
      }
    } catch (err: unknown) {
      if (mountedRef.current && runSeqRef.current === mySeq) {
        setErrorText(err instanceof Error ? err.message : String(err || ''));
      }
    } finally {
      if (mountedRef.current && runSeqRef.current === mySeq) {
        setRunning(false);
      }
    }
  }, [connectionId, connections, executeReadOnly, providers, question, selectedProviders]);

  return {
    connections, selectedProviders, setSelectedProviders, connectionId, setConnectionId,
    question, setQuestion, executeReadOnly, setExecuteReadOnly, running, errorText, report, handleRun,
  };
};

export const AISettingsSQLArenaModal: React.FC<AISettingsSQLArenaModalProps> = ({
  open,
  providers,
  overlayTheme,
  cardBorder,
  copy,
  onClose,
}) => {
  const titleId = useId();
  const captionId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const arena = useSQLArenaState(open, providers);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (typeof el.showModal === 'function' && !el.open) {
        try {
          el.showModal();
        } catch {
          // Fallback when jsdom or test renderer lacks top-layer showModal implementation.
        }
      }
      return;
    }
    if (el.open && typeof el.close === 'function') {
      try {
        el.close();
      } catch {
        // Ignore non-interactive test environments.
      }
    }
  }, [open]);

  if (!open) return null;

  const handleCloseClick = () => {
    const el = dialogRef.current;
    if (el?.open && typeof el.close === 'function') {
      try {
        el.close();
        return;
      } catch {
        // Fall through to direct callback when native dialog close is stubbed.
      }
    }
    onClose();
  };

  const resolvePopupContainer = () => dialogRef.current ?? document.body;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      style={{
        width: 'min(760px, 92vw)',
        border: `1px solid ${cardBorder}`,
        borderRadius: 12,
        padding: 18,
        background: overlayTheme.shellBg || '#ffffff',
        color: overlayTheme.titleText,
        overscrollBehavior: 'contain',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <h1 id={titleId} style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
            {copy('ai_settings.arena.title')}
          </h1>
          <Button size="small" onClick={handleCloseClick}>
            {copy('ai_settings.arena.close')}
          </Button>
        </div>

        <div style={{ fontSize: 12, color: overlayTheme.mutedText }}>{copy('ai_settings.arena.description')}</div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <Select
            mode="multiple"
            value={arena.selectedProviders}
            getPopupContainer={resolvePopupContainer}
            onChange={(vals: string[]) => arena.setSelectedProviders(vals.slice(0, 4))}
            options={providers.map((p) => ({ value: p.id, label: `${p.name || p.id}${p.model ? ` (${p.model})` : ''}` }))}
            placeholder={copy('ai_settings.arena.models_placeholder')}
          />
          <Select
            value={arena.connectionId}
            getPopupContainer={resolvePopupContainer}
            onChange={arena.setConnectionId}
            options={arena.connections.map((c) => ({ value: c.id, label: `${c.name} (${c.config?.type || 'db'})` }))}
            placeholder={copy('ai_settings.arena.connection_placeholder')}
          />
        </div>

        <Input.TextArea
          rows={2}
          value={arena.question}
          onChange={(e) => arena.setQuestion(e.target.value)}
          placeholder={copy('ai_settings.arena.question_placeholder')}
        />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Switch size="small" checked={arena.executeReadOnly} onChange={arena.setExecuteReadOnly} />
            <span style={{ fontSize: 12 }}>{copy('ai_settings.arena.execute_readonly')}</span>
          </div>
          <Button
            type="primary"
            loading={arena.running}
            disabled={!arena.question.trim() || arena.selectedProviders.length === 0}
            onClick={() => { void arena.handleRun(); }}
          >
            {copy('ai_settings.arena.run_button')}
          </Button>
        </div>

        {arena.errorText && <Alert type="error" showIcon message={arena.errorText} />}

        {arena.report &&
          renderArenaResultsTable({
            report: arena.report,
            captionId,
            overlayTheme,
            cardBorder,
            copy,
            onOpenSQL: (item) =>
              openQueryDraftTab({
                title: `Arena · ${item.model}`,
                sql: item.sql || '',
                connectionId: arena.report?.connectionId,
              }),
          })}
      </div>
    </dialog>
  );
};

export default AISettingsSQLArenaModal;
