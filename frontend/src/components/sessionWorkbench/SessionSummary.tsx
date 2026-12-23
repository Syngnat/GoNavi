import { useMemo } from 'react';
import { Typography } from 'antd';
import { useI18n } from '../../i18n/provider';
import { isExecutingSession, type DatabaseSession } from './sessionWorkbenchModel';

export interface SessionSummaryProps {
  /** Sessions currently shown in the table (after filtering). */
  sessions: DatabaseSession[];
}

export default function SessionSummary({ sessions }: SessionSummaryProps) {
  const { t } = useI18n();
  const active = useMemo(
    () => sessions.reduce((count, session) => count + (isExecutingSession(session) ? 1 : 0), 0),
    [sessions],
  );
  return (
    <span className="gn-session-workbench-summary-wrap">
      <span
        className={`gn-session-summary-dot${active > 0 ? ' is-active' : ''}`}
        aria-hidden="true"
      />
      <Typography.Text type="secondary" className="gn-session-workbench-summary">
        {t('session_workbench.summary', { total: sessions.length, active })}
      </Typography.Text>
    </span>
  );
}
