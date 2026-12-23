import { CodeOutlined } from '@ant-design/icons';
import { Tag, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useI18n } from '../../i18n/provider';

export interface SessionHeaderProps {
  /** Engine reported by the last successful list call, e.g. "mysql". */
  engine?: string;
  /** Inline scope controls placed beside the title (connection, database, status pill). */
  leftExtra?: ReactNode;
  /** Controls placed on the right (view switch, alerts, refresh). */
  extra?: ReactNode;
}

export default function SessionHeader({ engine, leftExtra, extra }: SessionHeaderProps) {
  const { t } = useI18n();
  return (
    <div className="gn-session-workbench-header">
      <div className="gn-session-workbench-header-left">
        <div className="gn-session-workbench-brand">
          <span className="gn-session-workbench-title-icon" aria-hidden="true">
            <CodeOutlined />
          </span>
          <Typography.Title level={5} className="gn-session-workbench-title">
            {t('session_workbench.title')}
          </Typography.Title>
          {engine ? <Tag className="gn-session-workbench-engine">{engine}</Tag> : null}
        </div>
        {leftExtra ? (
          <div className="gn-session-workbench-scope-controls">{leftExtra}</div>
        ) : null}
      </div>
      <div className="gn-session-workbench-header-extra">
        {extra}
      </div>
    </div>
  );
}
