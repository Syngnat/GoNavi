import { useEffect, useMemo, useState, type Key } from 'react';
import { Alert, Empty, Pagination, Spin } from 'antd';
import { useI18n } from '../../i18n/provider';
import type { DataGridColumnValueCount } from '../../utils/dataGridClientFilter';
import type { DataGridColumnFilterDraft } from '../DataGridColumnTitle';
import SessionSqlInspector from './SessionSqlInspector';
import SessionTable from './SessionTable';
import type {
  SessionColumnFilterCondition,
  SessionColumnKey,
} from './sessionColumnFilter';
import {
  SLOW_SESSION_THRESHOLD_MS,
  type DatabaseSession,
  type SessionAction,
  type SessionCapability,
  type SessionTranslate,
} from './sessionWorkbenchModel';
import type { SessionWorkbenchState } from './useSessionWorkbench';

const errorText = (value: string, translate: SessionTranslate): string => {
  if (value === 'no_connection') return translate('session_workbench.error.no_connection');
  if (value === 'list_failed') return translate('session_workbench.error.list_failed', { detail: '' });
  if (value === 'session_workbench.error.rpc_unavailable') {
    return translate(value);
  }
  return value;
};

export interface SessionListBodyProps {
  workbench: Pick<SessionWorkbenchState, 'loading' | 'payload' | 'error' | 'selectedConnection' | 'refresh'>;
  sessions: DatabaseSession[];
  totalLoadedSessions?: number;
  capability: SessionCapability;
  darkMode?: boolean;
  slowThresholdMs?: number;
  columnFilters?: readonly SessionColumnFilterCondition[];
  getColumnValueCounts?: (column: SessionColumnKey) => DataGridColumnValueCount[];
  onApplyColumnFilter?: (column: SessionColumnKey, draft: DataGridColumnFilterDraft) => boolean | void;
  onClearColumnFilter?: (column: SessionColumnKey) => boolean | void;
  selectedRowKeys?: Key[];
  onSelectedRowKeysChange?: (keys: Key[]) => void;
  inspectedSession?: DatabaseSession | null;
  onFocusRow?: (session: DatabaseSession) => void;
  onCloseInspector?: () => void;
  onCopySqlSuccess?: () => void;
  onCopySqlError?: () => void;
  onAction: (session: DatabaseSession, action: SessionAction) => void;
  onDirectAction?: (session: DatabaseSession, action: SessionAction) => void;
}

const DEFAULT_PAGE_SIZE = 50;

/** The session list view: loading, error, capability and empty states, table, SQL inspector, and footer. */
export default function SessionListBody({
  workbench,
  sessions,
  totalLoadedSessions,
  capability,
  darkMode = false,
  slowThresholdMs = SLOW_SESSION_THRESHOLD_MS,
  columnFilters = [],
  getColumnValueCounts,
  onApplyColumnFilter,
  onClearColumnFilter,
  selectedRowKeys = [],
  onSelectedRowKeysChange,
  inspectedSession = null,
  onFocusRow,
  onCloseInspector,
  onCopySqlSuccess,
  onCopySqlError,
  onAction,
  onDirectAction,
}: SessionListBodyProps) {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const maxPage = Math.max(1, Math.ceil(sessions.length / pageSize));
  useEffect(() => {
    if (page > maxPage) setPage(maxPage);
  }, [maxPage, page]);

  const pagedSessions = useMemo(() => {
    const start = (Math.min(page, maxPage) - 1) * pageSize;
    return sessions.slice(start, start + pageSize);
  }, [maxPage, page, pageSize, sessions]);

  if (workbench.loading && !workbench.payload) {
    return <div className="gn-session-workbench-loading"><Spin tip={t('session_workbench.loading')} /></div>;
  }
  if (workbench.error) {
    return (
      <div className="gn-session-workbench-state-pad">
        <Alert
          type="error"
          showIcon
          message={errorText(workbench.error, t)}
          action={workbench.selectedConnection ? (
            <button type="button" onClick={() => { void workbench.refresh(); }}>
              {t('session_workbench.refresh')}
            </button>
          ) : undefined}
        />
      </div>
    );
  }
  if (!workbench.selectedConnection) {
    return (
      <div className="gn-session-workbench-empty-pane">
        <Empty description={t('session_workbench.empty.no_connection')} />
      </div>
    );
  }
  if (!workbench.payload?.capability.supported) {
    return (
      <div className="gn-session-workbench-empty-pane">
        <Empty description={t(
          workbench.payload?.capability.reasonCode === 'not_applicable'
            ? 'session_workbench.empty.not_applicable'
            : 'session_workbench.empty.unsupported',
        )} />
      </div>
    );
  }
  if (workbench.payload.sessions.length === 0) {
    return (
      <div className="gn-session-workbench-empty-pane">
        <Empty description={
          // PostgreSQL-lineage servers only report the connected database's
          // sessions, so name that database: an empty list then reads as
          // "nothing in this database" instead of "the server is idle".
          workbench.payload.scopedDatabase
            ? t('session_workbench.empty.no_sessions_in_database', {
              database: workbench.payload.scopedDatabase,
            })
            : t('session_workbench.empty.no_sessions')
        } />
      </div>
    );
  }

  const totalLoaded = totalLoadedSessions ?? workbench.payload.sessions.length;

  return (
    <div className="gn-session-workbench-workspace">
      <div className="gn-session-workbench-table-region">
        <SessionTable
          sessions={pagedSessions}
          allSessions={workbench.payload.sessions}
          capability={capability}
          loading={workbench.loading}
          darkMode={darkMode}
          slowThresholdMs={slowThresholdMs}
          columnFilters={columnFilters}
          getColumnValueCounts={getColumnValueCounts}
          onApplyColumnFilter={onApplyColumnFilter}
          onClearColumnFilter={onClearColumnFilter}
          selectedRowKeys={selectedRowKeys}
          onSelectedRowKeysChange={onSelectedRowKeysChange}
          focusedRowKey={inspectedSession?.key ?? null}
          onFocusRow={onFocusRow}
          pagination={false}
          emptyText={t('session_workbench.empty.no_match')}
          onAction={onAction}
        />
      </div>
      {inspectedSession && onCloseInspector ? (
        <SessionSqlInspector
          session={inspectedSession}
          capability={capability}
          slowThresholdMs={slowThresholdMs}
          onDirectAction={onDirectAction || onAction}
          onCopySuccess={onCopySqlSuccess}
          onCopyError={onCopySqlError}
          onClose={onCloseInspector}
        />
      ) : null}
      <footer className="gn-session-workbench-footer">
        <div className="gn-session-footer-status">
          <span className="gn-session-footer-text">
            {t('session_workbench.summary.filtered', {
              shown: sessions.length,
              total: totalLoaded,
            })}
          </span>
          {selectedRowKeys.length > 0 ? (
            <>
              <span className="gn-session-footer-sep" aria-hidden="true">·</span>
              <span className="gn-session-footer-selected">
                {t('session_workbench.summary.selected', { count: selectedRowKeys.length })}
              </span>
            </>
          ) : null}
        </div>
        <Pagination
          size="small"
          current={Math.min(page, maxPage)}
          pageSize={pageSize}
          total={sessions.length}
          showSizeChanger
          pageSizeOptions={[20, 50, 100, 200]}
          onChange={(nextPage, nextPageSize) => {
            setPage(nextPage);
            if (nextPageSize && nextPageSize !== pageSize) {
              setPageSize(nextPageSize);
              setPage(1);
            }
          }}
        />
      </footer>
    </div>
  );
}
