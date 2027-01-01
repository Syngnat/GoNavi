import { useMemo, type Key, type ReactNode } from 'react';
import { Button, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType, TableProps } from 'antd/es/table';
import { useI18n } from '../../i18n/provider';
import type { DataGridColumnValueCount } from '../../utils/dataGridClientFilter';
import DataGridColumnTitle, { type DataGridColumnFilterDraft } from '../DataGridColumnTitle';
import {
  buildSessionColumnFilterOperators,
  compareSessionColumnValues,
  defaultSessionColumnFilterOperator,
  isBetweenSessionFilterOp,
  isListSessionFilterOp,
  isNoValueSessionFilterOp,
  isSessionColumnFilterActive,
  type SessionColumnFilterCondition,
  type SessionColumnKey,
} from './sessionColumnFilter';
import { displaySessionState } from './sessionStateLabel';
import {
  SLOW_SESSION_THRESHOLD_MS,
  actionLabelKey,
  availableSessionActions,
  canRunSessionAction,
  displaySessionValue,
  formatSessionDuration,
  getSessionAnomalyKind,
  isAbnormalSession,
  isExecutingSession,
  isServerInternalSession,
  sessionStateTone,
  type DatabaseSession,
  type SessionAction,
  type SessionCapability,
} from './sessionWorkbenchModel';

const actionButtonClass = (kind: 'choose' | 'cancel' | 'terminate'): string => (
  `gn-session-action-btn is-${kind}`
);

const durationToneClass = (
  session: DatabaseSession,
  slowThresholdMs: number,
): string => {
  const anomaly = getSessionAnomalyKind(session, slowThresholdMs);
  if (anomaly === 'lock_wait') return ' is-danger';
  if (anomaly === 'uncommitted_tx') return ' is-warn';
  if (!isExecutingSession(session)) {
    return isServerInternalSession(session) ? ' is-muted' : '';
  }
  const durationMs = session.durationMs ?? 0;
  const criticalThresholdMs = Math.max(60_000, slowThresholdMs * 6);
  if (durationMs >= criticalThresholdMs) return ' is-danger';
  if (durationMs >= slowThresholdMs) return ' is-warn';
  return '';
};

const isInteractiveRowTarget = (target: EventTarget | null): boolean => {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  return Boolean((target as Element).closest('button, a, input, label, .ant-checkbox-wrapper'));
};

export function SessionActions({
  session,
  capability,
  onAction,
  label,
}: {
  session: DatabaseSession;
  capability: SessionCapability;
  onAction: (session: DatabaseSession, action: SessionAction) => void;
  label: (key: string) => string;
}) {
  const actions = availableSessionActions(capability, session);
  if (actions.length > 1) {
    // Dual-capability engines must enter the dedicated action chooser
    // instead of presenting two immediate-looking danger buttons.
    return (
      <Button
        size="small"
        className={actionButtonClass('choose')}
        onClick={(event) => {
          event?.stopPropagation?.();
          onAction(session, actions[0]);
        }}
        title={label('session_workbench.action.manage')}
      >
        {label('session_workbench.action.manage')}
      </Button>
    );
  }
  if (actions.length === 0) {
    return (
      <Typography.Text type="secondary" className="gn-session-empty-value">
        {label('session_workbench.value.empty')}
      </Typography.Text>
    );
  }
  return (
    <>
      {actions.map((action) => (
        <Button
          key={action}
          size="small"
          className={actionButtonClass(action === 'terminateSession' ? 'terminate' : 'cancel')}
          onClick={(event) => {
            event?.stopPropagation?.();
            onAction(session, action);
          }}
          title={label(actionLabelKey(action))}
        >
          {label(actionLabelKey(action))}
        </Button>
      ))}
    </>
  );
}

export interface SessionTableProps {
  sessions: DatabaseSession[];
  /** Unfiltered payload rows, used so optional columns stay stable while filtering. */
  allSessions?: DatabaseSession[];
  capability: SessionCapability;
  loading: boolean;
  darkMode?: boolean;
  slowThresholdMs?: number;
  columnFilters?: readonly SessionColumnFilterCondition[];
  getColumnValueCounts?: (column: SessionColumnKey) => DataGridColumnValueCount[];
  onApplyColumnFilter?: (column: SessionColumnKey, draft: DataGridColumnFilterDraft) => boolean | void;
  onClearColumnFilter?: (column: SessionColumnKey) => boolean | void;
  selectedRowKeys?: Key[];
  onSelectedRowKeysChange?: (keys: Key[]) => void;
  focusedRowKey?: string | null;
  onFocusRow?: (session: DatabaseSession) => void;
  pagination?: TableProps<DatabaseSession>['pagination'];
  emptyText?: string;
  onAction: (session: DatabaseSession, action: SessionAction) => void;
}

export default function SessionTable({
  sessions,
  allSessions,
  capability,
  loading,
  darkMode = false,
  slowThresholdMs = SLOW_SESSION_THRESHOLD_MS,
  columnFilters = [],
  getColumnValueCounts,
  onApplyColumnFilter,
  onClearColumnFilter,
  selectedRowKeys,
  onSelectedRowKeysChange,
  focusedRowKey,
  onFocusRow,
  pagination = { pageSize: 50, showSizeChanger: true },
  emptyText,
  onAction,
}: SessionTableProps) {
  const { t } = useI18n();
  const columnScope = allSessions && allSessions.length > 0 ? allSessions : sessions;
  const hasSessionId = columnScope.some((session) => Boolean(session.sessionId));
  const hasQueryId = columnScope.some((session) => Boolean(session.queryId));
  const hasDetailState = columnScope.some((session) => Boolean(session.detailState));
  const hasClientHost = columnScope.some((session) => Boolean(session.clientHost));

  const operatorOptions = useMemo(() => buildSessionColumnFilterOperators(t), [t]);
  const filterByColumn = useMemo(() => {
    const map = new Map<SessionColumnKey, SessionColumnFilterCondition>();
    for (const condition of columnFilters) {
      if (isSessionColumnFilterActive(condition)) {
        map.set(condition.column, condition);
      }
    }
    return map;
  }, [columnFilters]);

  const columnFilterEnabled = Boolean(onApplyColumnFilter && onClearColumnFilter);
  const metaHintColor = darkMode ? 'rgba(255,255,255,0.52)' : 'rgba(15, 23, 42, 0.5)';
  const metaTooltipColor = darkMode ? 'rgba(255,255,255,0.92)' : '#fff';

  const renderSingleLineCell = (
    value: string | undefined,
    extraClassName = '',
  ): ReactNode => {
    const raw = String(value ?? '').trim();
    if (!raw) {
      return <span className="gn-session-empty-value">{t('session_workbench.value.empty')}</span>;
    }
    return (
      <Tooltip title={raw}>
        <span className={`gn-session-cell-text${extraClassName ? ` ${extraClassName}` : ''}`}>
          {raw}
        </span>
      </Tooltip>
    );
  };

  const renderColumnTitle = (
    columnKey: SessionColumnKey,
    label: string,
    titleTooltip?: string,
  ): ReactNode => {
    if (!columnFilterEnabled) {
      return titleTooltip ? (
        <Tooltip title={titleTooltip}>
          <span className="gn-session-duration-header">{label}</span>
        </Tooltip>
      ) : label;
    }
    const condition = filterByColumn.get(columnKey);
    const defaultOperator = defaultSessionColumnFilterOperator(columnKey);
    const valuePlaceholder = columnKey === 'durationMs'
      ? t('session_workbench.filter.duration_placeholder')
      : t('data_grid.filter.start_value_placeholder');
    return (
      <DataGridColumnTitle
        columnName={label}
        titleTooltip={titleTooltip}
        showColumnType={false}
        showColumnComment={false}
        metaFontSize={11}
        columnMetaHintColor={metaHintColor}
        columnMetaTooltipColor={metaTooltipColor}
        darkMode={darkMode}
        translate={t}
        loadCurrentValueCounts={getColumnValueCounts ? () => getColumnValueCounts(columnKey) : undefined}
        columnFilter={{
          active: Boolean(condition),
          operatorOptions,
          defaultOperator,
          initialOperator: condition?.op || defaultOperator,
          initialValue: condition?.value || '',
          initialValue2: condition?.value2 || '',
          initialValueSelection: condition?.valueSelection,
          filterLabel: t('data_grid.toolbar.filter'),
          applyLabel: t('data_grid.filter.apply'),
          clearLabel: t('data_grid.filter.clear'),
          valuePlaceholder,
          secondValuePlaceholder: columnKey === 'durationMs'
            ? t('session_workbench.filter.duration_placeholder')
            : t('data_grid.filter.end_value_placeholder'),
          listValuePlaceholder: t('data_grid.filter.list_values_placeholder'),
          noValuePlaceholder: t('data_grid.filter.no_value_placeholder'),
          isNoValueOp: isNoValueSessionFilterOp,
          isBetweenOp: isBetweenSessionFilterOp,
          isListOp: isListSessionFilterOp,
          onApply: (draft) => onApplyColumnFilter?.(columnKey, draft),
          onClear: () => onClearColumnFilter?.(columnKey),
        }}
      />
    );
  };

  const sorterFor = (columnKey: SessionColumnKey) => (
    left: DatabaseSession,
    right: DatabaseSession,
  ) => compareSessionColumnValues(left, right, columnKey, t);

  const columns: ColumnsType<DatabaseSession> = [
    {
      title: renderColumnTitle('databaseOrTenant', t('session_workbench.table.database')),
      dataIndex: 'databaseOrTenant',
      key: 'databaseOrTenant',
      width: 140,
      sorter: sorterFor('databaseOrTenant'),
      showSorterTooltip: { target: 'sorter-icon' },
      render: (value: string) => renderSingleLineCell(value),
    },
    ...(hasSessionId ? [{
      title: renderColumnTitle('sessionId', t('session_workbench.table.session_id')),
      dataIndex: 'sessionId',
      key: 'sessionId',
      width: 118,
      sorter: sorterFor('sessionId'),
      showSorterTooltip: { target: 'sorter-icon' as const },
      render: (value: string) => renderSingleLineCell(value, 'is-mono'),
    }] : []),
    ...(hasQueryId ? [{
      title: renderColumnTitle('queryId', t('session_workbench.table.query_id')),
      dataIndex: 'queryId',
      key: 'queryId',
      width: 185,
      sorter: sorterFor('queryId'),
      showSorterTooltip: { target: 'sorter-icon' as const },
      render: (value: string) => renderSingleLineCell(value, 'is-mono'),
    }] : []),
    {
      title: renderColumnTitle('statement', t('session_workbench.table.statement')),
      dataIndex: 'statement',
      key: 'statement',
      width: 310,
      sorter: sorterFor('statement'),
      showSorterTooltip: { target: 'sorter-icon' },
      render: (value: string) => {
        const raw = String(value ?? '').trim();
        if (!raw) {
          return <span className="gn-session-empty-value">{displaySessionValue(value, t)}</span>;
        }
        return (
          <Tooltip
            title={<pre className="gn-session-statement-tooltip">{raw}</pre>}
            styles={{ root: { maxWidth: 640 } }}
          >
            <span className="gn-session-statement-cell is-mono">{raw}</span>
          </Tooltip>
        );
      },
    },
    {
      title: renderColumnTitle('state', t('session_workbench.table.state')),
      dataIndex: 'state',
      key: 'state',
      width: 112,
      sorter: sorterFor('state'),
      showSorterTooltip: { target: 'sorter-icon' },
      render: (value: string) => value
        ? (
          // The tooltip keeps the raw engine value (e.g. "Daemon") visible.
          <Tag
            className={`gn-session-state-tag is-${sessionStateTone(value)}`}
            title={value}
          >
            {displaySessionState(value, t)}
          </Tag>
        )
        : <span className="gn-session-empty-value">{t('session_workbench.value.empty')}</span>,
    },
    ...(hasDetailState ? [{
      title: renderColumnTitle('detailState', t('session_workbench.table.detail_state')),
      dataIndex: 'detailState',
      key: 'detailState',
      width: 185,
      sorter: sorterFor('detailState'),
      showSorterTooltip: { target: 'sorter-icon' as const },
      render: (value: string, session: DatabaseSession) => {
        const isLockWait = getSessionAnomalyKind(session, slowThresholdMs) === 'lock_wait';
        return renderSingleLineCell(value, isLockWait ? 'is-stage-warn' : 'is-muted');
      },
    }] : []),
    {
      // The two values this column can show mean different things, so the
      // header carries the distinction instead of a longer column name.
      title: renderColumnTitle(
        'durationMs',
        t('session_workbench.table.duration'),
        t('session_workbench.table.duration.hint'),
      ),
      dataIndex: 'durationMs',
      key: 'durationMs',
      width: 132,
      sorter: sorterFor('durationMs'),
      showSorterTooltip: { target: 'sorter-icon' },
      render: (value: number | undefined, session: DatabaseSession) => {
        if (value === undefined || !Number.isFinite(value) || value < 0) {
          return <span className="gn-session-empty-value">{t('session_workbench.value.empty')}</span>;
        }
        const formatted = formatSessionDuration(value, t);
        return (
          <Tooltip title={formatted}>
            <span className={`gn-session-cell-text gn-session-duration-cell${durationToneClass(session, slowThresholdMs)}`}>
              {formatted}
            </span>
          </Tooltip>
        );
      },
    },
    {
      title: renderColumnTitle('user', t('session_workbench.table.user')),
      dataIndex: 'user',
      key: 'user',
      width: 150,
      sorter: sorterFor('user'),
      showSorterTooltip: { target: 'sorter-icon' },
      render: (value: string) => renderSingleLineCell(value),
    },
    ...(hasClientHost ? [{
      title: renderColumnTitle('clientHost', t('session_workbench.table.client_host')),
      dataIndex: 'clientHost',
      key: 'clientHost',
      width: 175,
      sorter: sorterFor('clientHost'),
      showSorterTooltip: { target: 'sorter-icon' as const },
      render: (value: string) => renderSingleLineCell(value, 'is-mono is-muted'),
    }] : []),
    {
      title: t('session_workbench.table.actions'),
      key: 'actions',
      width: 126,
      // Pinned so the only interactive column stays reachable when the
      // tab is narrower than the summed column widths.
      fixed: 'right',
      render: (_value: unknown, session: DatabaseSession) => (
        <Space wrap size={4}>
          <SessionActions
            session={session}
            capability={capability}
            onAction={onAction}
            label={t}
          />
        </Space>
      ),
    },
  ];

  const rowSelection: TableProps<DatabaseSession>['rowSelection'] = (
    capability.canTerminateSession && onSelectedRowKeysChange
      ? {
        columnWidth: 40,
        selectedRowKeys: selectedRowKeys || [],
        onChange: onSelectedRowKeysChange,
        getCheckboxProps: (session) => ({
          disabled: !canRunSessionAction(capability, 'terminateSession', session),
        }),
      }
      : undefined
  );

  const scrollX = columns.reduce((sum, column) => sum + Number(column.width || 0), 0)
    + (rowSelection ? 40 : 0);

  return (
    <Table<DatabaseSession>
      className="gn-session-workbench-table"
      rowKey="key"
      loading={loading}
      columns={columns}
      dataSource={sessions}
      rowSelection={rowSelection}
      pagination={pagination}
      tableLayout="fixed"
      scroll={{ x: scrollX }}
      size="small"
      rowClassName={(session) => {
        const classes: string[] = [];
        if (focusedRowKey && session.key === focusedRowKey) classes.push('is-focused-row');
        if (isServerInternalSession(session)) classes.push('is-system-row');
        if (isAbnormalSession(session, slowThresholdMs)) classes.push('is-abnormal-row');
        return classes.join(' ');
      }}
      onRow={onFocusRow ? (session) => ({
        onClick: (event) => {
          if (isInteractiveRowTarget(event.target)) return;
          onFocusRow(session);
        },
      }) : undefined}
      locale={{
        emptyText: (
          <Typography.Text type="secondary">
            {emptyText || t('session_workbench.empty.no_sessions')}
          </Typography.Text>
        ),
      }}
    />
  );
}
