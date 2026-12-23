import { CloseOutlined, CopyOutlined } from '@ant-design/icons';
import { Button, Typography } from 'antd';
import { useMemo } from 'react';
import { useI18n } from '../../i18n/provider';
import { tokenizeSqlForHighlight } from './sessionSqlHighlight';
import {
  canRunSessionAction,
  formatSessionDuration,
  getSessionAnomalyKind,
  type DatabaseSession,
  type SessionAction,
  type SessionCapability,
} from './sessionWorkbenchModel';

export interface SessionSqlInspectorProps {
  session: DatabaseSession | null;
  capability: SessionCapability;
  slowThresholdMs: number;
  onDirectAction: (session: DatabaseSession, action: SessionAction) => void;
  onCopySuccess?: () => void;
  onCopyError?: () => void;
  onClose: () => void;
}

export default function SessionSqlInspector({
  session,
  capability,
  slowThresholdMs,
  onDirectAction,
  onCopySuccess,
  onCopyError,
  onClose,
}: SessionSqlInspectorProps) {
  const { t } = useI18n();
  const statement = String(session?.statement ?? '').trim();
  const highlightedTokens = useMemo(
    () => (statement ? tokenizeSqlForHighlight(statement) : []),
    [statement],
  );

  if (!session) return null;

  const displayId = session.sessionId || session.queryId || session.key;
  const anomalyKind = getSessionAnomalyKind(session, slowThresholdMs);
  const canCancel = canRunSessionAction(capability, 'cancelQuery', session);
  const canTerminate = canRunSessionAction(capability, 'terminateSession', session);
  const durationLabel = session.durationMs !== undefined && Number.isFinite(session.durationMs)
    ? formatSessionDuration(session.durationMs, t)
    : '';

  const handleCopySql = async () => {
    if (!statement) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(statement);
        onCopySuccess?.();
        return;
      }
      onCopyError?.();
    } catch {
      onCopyError?.();
    }
  };

  return (
    <section
      className="gn-session-inspector"
      aria-label={t('session_workbench.inspector.session_prefix', { id: displayId })}
    >
      <div className="gn-session-inspector-header">
        <div className="gn-session-inspector-meta">
          <span className="gn-session-inspector-id">
            {t('session_workbench.inspector.session_prefix', { id: displayId })}
          </span>
          {session.databaseOrTenant ? (
            <>
              <span className="gn-session-inspector-sep" aria-hidden="true">·</span>
              <span className="gn-session-inspector-token">{session.databaseOrTenant}</span>
            </>
          ) : null}
          {session.user ? (
            <>
              <span className="gn-session-inspector-sep" aria-hidden="true">·</span>
              <span className="gn-session-inspector-token">{session.user}</span>
            </>
          ) : null}
          {session.clientHost ? (
            <>
              <span className="gn-session-inspector-sep" aria-hidden="true">·</span>
              <span className="gn-session-inspector-token is-mono">{session.clientHost}</span>
            </>
          ) : null}
          {session.detailState ? (
            <>
              <span className="gn-session-inspector-sep" aria-hidden="true">·</span>
              <span
                className={`gn-session-inspector-token${anomalyKind === 'lock_wait' ? ' is-warn' : ''}`}
              >
                {session.detailState}
              </span>
            </>
          ) : null}
          {durationLabel ? (
            <>
              <span className="gn-session-inspector-sep" aria-hidden="true">·</span>
              <span
                className={`gn-session-inspector-token is-mono${anomalyKind === 'slow_sql' || anomalyKind === 'lock_wait' ? ' is-warn' : ''}`}
              >
                {durationLabel}
              </span>
            </>
          ) : null}
        </div>
        <div className="gn-session-inspector-actions">
          <Button
            size="small"
            className="gn-session-inspector-btn"
            icon={<CopyOutlined />}
            disabled={!statement}
            onClick={() => { void handleCopySql(); }}
          >
            {t('session_workbench.inspector.copy_sql')}
          </Button>
          {canCancel ? (
            <Button
              size="small"
              className="gn-session-inspector-btn gn-session-inspector-cancel-btn"
              onClick={() => onDirectAction(session, 'cancelQuery')}
            >
              {t('session_workbench.confirm.submit_cancel')}
            </Button>
          ) : null}
          {canTerminate ? (
            <Button
              size="small"
              danger
              className="gn-session-inspector-btn gn-session-inspector-terminate-btn"
              onClick={() => onDirectAction(session, 'terminateSession')}
            >
              {t('session_workbench.confirm.submit_terminate')}
            </Button>
          ) : null}
          <Button
            size="small"
            type="text"
            icon={<CloseOutlined />}
            className="gn-session-inspector-close-btn"
            aria-label={t('session_workbench.inspector.close')}
            title={t('session_workbench.inspector.close')}
            onClick={onClose}
          />
        </div>
      </div>
      <div className="gn-session-inspector-body">
        <div className="gn-session-inspector-code-box">
          {statement ? (
            <pre className="gn-session-inspector-code">
              {highlightedTokens.map((token, index) => (
                token.kind === 'plain'
                  ? token.text
                  : (
                    <span
                      key={index}
                      className={`gn-session-sql-token is-${token.kind}`}
                    >
                      {token.text}
                    </span>
                  )
              ))}
            </pre>
          ) : (
            <Typography.Text type="secondary" className="gn-session-inspector-empty">
              {t('session_workbench.inspector.empty_sql')}
            </Typography.Text>
          )}
        </div>
      </div>
    </section>
  );
}
