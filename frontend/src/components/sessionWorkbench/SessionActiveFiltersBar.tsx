import { Button, Tag, Typography } from 'antd';
import { useI18n } from '../../i18n/provider';
import {
  describeSessionColumnFilter,
  type SessionColumnFilterCondition,
  type SessionColumnKey,
} from './sessionColumnFilter';

export interface SessionActiveFiltersBarProps {
  columnFilters: readonly SessionColumnFilterCondition[];
  onRemoveColumnFilter: (column: SessionColumnKey) => void;
  onClearAll: () => void;
}

const COLUMN_LABEL_KEY: Readonly<Record<SessionColumnKey, string>> = {
  databaseOrTenant: 'session_workbench.table.database',
  sessionId: 'session_workbench.table.session_id',
  queryId: 'session_workbench.table.query_id',
  statement: 'session_workbench.table.statement',
  state: 'session_workbench.table.state',
  detailState: 'session_workbench.table.detail_state',
  durationMs: 'session_workbench.table.duration',
  user: 'session_workbench.table.user',
  clientHost: 'session_workbench.table.client_host',
};

export default function SessionActiveFiltersBar({
  columnFilters,
  onRemoveColumnFilter,
  onClearAll,
}: SessionActiveFiltersBarProps) {
  const { t } = useI18n();
  if (columnFilters.length === 0) return null;

  return (
    <div className="gn-session-workbench-active-filters" role="region" aria-label={t('session_workbench.filter.active_label')}>
      <Typography.Text type="secondary" className="gn-session-workbench-active-filters-label">
        {t('session_workbench.filter.active_label')}
      </Typography.Text>
      {columnFilters.map((condition) => {
        const columnLabel = t(COLUMN_LABEL_KEY[condition.column]);
        const summary = describeSessionColumnFilter(condition, columnLabel, t);
        return (
          <Tag
            key={condition.column}
            closable
            className="gn-session-workbench-filter-chip"
            onClose={(event) => {
              event.preventDefault();
              onRemoveColumnFilter(condition.column);
            }}
          >
            {summary}
          </Tag>
        );
      })}
      <Button
        type="link"
        size="small"
        className="gn-session-workbench-clear-filters-btn"
        onClick={onClearAll}
      >
        {t('session_workbench.filter.clear_all')}
      </Button>
    </div>
  );
}
