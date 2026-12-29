import { DatabaseOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Segmented, Select, message } from 'antd';
import { useEffect, useMemo, useRef, useState, type Key } from 'react';
import type { TabData } from '../../types';
import { useI18n } from '../../i18n/provider';
import { resolveConnectionEnvironmentType } from '../../utils/connectionEnvironment';
import SessionAlertHistoryPanel from '../sessionAlerts/SessionAlertHistoryPanel';
import SessionAlertSettingsButton from '../sessionAlerts/SessionAlertSettingsButton';
import LockWaitPanel from './LockWaitPanel';
import SessionActionChooser from './SessionActionChooser';
import SessionBatchTerminateModal from './SessionBatchTerminateModal';
import SessionConfirmModal from './SessionConfirmModal';
import SessionConnectionSelect from './SessionConnectionSelect';
import SessionHeader from './SessionHeader';
import SessionListBody from './SessionListBody';
import SessionToolbar, { type SessionSliceCounts } from './SessionToolbar';
import {
  countSessionColumnValues,
  filterSessionsByColumnConditions,
  isSessionColumnFilterActive,
  type SessionColumnKey,
} from './sessionColumnFilter';
import { displaySessionState } from './sessionStateLabel';
import { filterSessionsByDatabase, sessionDatabaseOptions } from './sessionDatabaseFilter';
import {
  SLOW_SESSION_THRESHOLD_MS,
  canRunSessionAction,
  filterSessions,
  hasSessionStatement,
  isAbnormalSession,
  isExecutingSession,
  terminableSessions,
  type SessionActionRequest,
  type SessionQueryResult,
} from './sessionWorkbenchModel';
import { useLockWaits } from './useLockWaits';
import { useSessionWorkbenchDeepLink, type SessionWorkbenchView } from './useSessionWorkbenchDeepLink';
import {
  DEFAULT_SLOW_THRESHOLD_SECONDS,
  useSessionWorkbench,
  type SessionQuickSlice,
} from './useSessionWorkbench';
import { useSessionBatchTermination } from './useSessionBatchTermination';
import { useSessionWorkbenchDialogs } from './useSessionWorkbenchDialogs';
import './SessionWorkbench.css';
import './SessionWorkbenchToolbar.css';
import './SessionWorkbenchTable.css';
import './SessionWorkbenchPanels.css';
import './SessionWorkbenchLiquidGlass.css';

export interface SessionWorkbenchProps {
  tab: Pick<TabData, 'connectionId' | 'dbName' | 'sessionWorkbenchView' | 'sessionWorkbenchFilter' | 'sessionWorkbenchRequestKey'>;
  isActive?: boolean;
}

export default function SessionWorkbench({ tab, isActive }: SessionWorkbenchProps) {
  const { t } = useI18n();
  const [messageApi, messageContextHolder] = message.useMessage();
  const [view, setView] = useState<SessionWorkbenchView>('sessions');
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
  const [focusedSessionKey, setFocusedSessionKey] = useState<string | null>(null);
  const [inspectorDismissed, setInspectorDismissed] = useState(false);
  const workbench = useSessionWorkbench({
    initialConnectionId: tab.connectionId,
    initialDbName: tab.dbName,
  });
  useSessionWorkbenchDeepLink({ tab, workbench, setView });
  const lockWaits = useLockWaits({
    connection: workbench.selectedConnection,
    databaseName: workbench.databaseName,
    enabled: view === 'lockWaits',
    active: isActive !== false,
  });

  useEffect(() => {
    setSelectedRowKeys([]);
    setFocusedSessionKey(null);
    setInspectorDismissed(false);
  }, [workbench.selectedConnectionId, workbench.databaseName, workbench.scopeRevision]);

  const slowThresholdSeconds = workbench.slowThresholdSeconds ?? DEFAULT_SLOW_THRESHOLD_SECONDS;
  const slowThresholdMs = Math.max(100, Math.round(slowThresholdSeconds * 1000)) || SLOW_SESSION_THRESHOLD_MS;

  const activeQuickSlice: SessionQuickSlice = workbench.quickSlice
    ?? (workbench.runningOnly ? 'running' : workbench.hideEmptyStatement ? 'hasSql' : 'all');

  const allSessions = workbench.payload?.sessions || [];
  const databaseOptions = useMemo(
    () => sessionDatabaseOptions(allSessions, workbench.databases),
    [allSessions, workbench.databases],
  );
  const databaseScopedSessions = useMemo(() => {
    const databaseFilter = databaseOptions.includes(workbench.databaseName)
      ? workbench.databaseName
      : '';
    return databaseFilter
      ? filterSessionsByDatabase(allSessions, databaseFilter)
      : allSessions;
  }, [allSessions, databaseOptions, workbench.databaseName]);

  const sliceCounts = useMemo<SessionSliceCounts>(() => {
    let abnormal = 0;
    let running = 0;
    let hasSql = 0;
    for (const session of databaseScopedSessions) {
      if (isAbnormalSession(session, slowThresholdMs)) abnormal += 1;
      if (isExecutingSession(session)) running += 1;
      if (hasSessionStatement(session)) hasSql += 1;
    }
    return {
      all: databaseScopedSessions.length,
      abnormal,
      running,
      hasSql,
    };
  }, [databaseScopedSessions, slowThresholdMs]);

  const baseScopedSessions = useMemo(() => {
    let scoped = databaseScopedSessions;
    if (activeQuickSlice === 'abnormal') {
      scoped = scoped.filter((session) => isAbnormalSession(session, slowThresholdMs));
    } else if (activeQuickSlice === 'running' || workbench.runningOnly) {
      scoped = scoped.filter(isExecutingSession);
    } else if (activeQuickSlice === 'hasSql' || workbench.hideEmptyStatement) {
      scoped = scoped.filter(hasSessionStatement);
    }
    return filterSessions(
      scoped,
      workbench.filter,
      (state) => displaySessionState(state, t),
    );
  }, [
    activeQuickSlice,
    databaseScopedSessions,
    slowThresholdMs,
    t,
    workbench.filter,
    workbench.hideEmptyStatement,
    workbench.runningOnly,
  ]);

  const activeColumnFilters = useMemo(
    () => (workbench.columnFilters || []).filter(isSessionColumnFilterActive),
    [workbench.columnFilters],
  );
  const filteredSessions = useMemo(
    () => filterSessionsByColumnConditions(baseScopedSessions, activeColumnFilters, t),
    [activeColumnFilters, baseScopedSessions, t],
  );
  const getColumnValueCounts = useMemo(() => {
    const cache = new Map<SessionColumnKey, ReturnType<typeof countSessionColumnValues>>();
    return (column: SessionColumnKey) => {
      const cached = cache.get(column);
      if (cached) return cached;
      // 计算单列结果值统计时排除该列自身条件，保持与 DataGrid 查询结果页一致，
      // 便于在已筛选状态下继续查看被过滤掉的 (NULL) 等分布并随时调整。
      const otherConditions = activeColumnFilters.filter((item) => item.column !== column);
      const rowsForCounts = otherConditions.length > 0
        ? filterSessionsByColumnConditions(baseScopedSessions, otherConditions, t)
        : baseScopedSessions;
      const counts = countSessionColumnValues(rowsForCounts, column, t);
      cache.set(column, counts);
      return counts;
    };
  }, [activeColumnFilters, baseScopedSessions, t]);

  const inspectedSession = useMemo(() => {
    if (inspectorDismissed || filteredSessions.length === 0) return null;
    if (focusedSessionKey) {
      const explicit = filteredSessions.find((session) => session.key === focusedSessionKey);
      if (explicit) return explicit;
    }
    // 优先聚焦异常会话，其次聚焦首条含 SQL 的会话，保证底部 SQL 检视器与当前焦点行始终联动。
    return (
      filteredSessions.find((session) => isAbnormalSession(session, slowThresholdMs))
      || filteredSessions.find(hasSessionStatement)
      || filteredSessions[0]
      || null
    );
  }, [filteredSessions, focusedSessionKey, inspectorDismissed, slowThresholdMs]);

  const capability = workbench.payload?.capability || {
    supported: false,
    canCancelQuery: false,
    canTerminateSession: false,
  };
  const terminableFilteredSessions = useMemo(
    () => terminableSessions(capability, filteredSessions),
    [capability, filteredSessions],
  );
  const nonTerminableFilteredCount = useMemo(
    () => filteredSessions.reduce(
      (count, session) => count + (canRunSessionAction(capability, 'terminateSession', session) ? 0 : 1),
      0,
    ),
    [capability, filteredSessions],
  );
  const visibleTerminableKeys = useMemo(
    () => new Set(
      filteredSessions
        .filter((session) => canRunSessionAction(capability, 'terminateSession', session))
        .map((session) => session.key),
    ),
    [capability, filteredSessions],
  );
  const activeSelectedRowKeys = useMemo(
    () => selectedRowKeys.filter((key) => visibleTerminableKeys.has(String(key))),
    [selectedRowKeys, visibleTerminableKeys],
  );
  const selectedTerminableSessions = useMemo(() => {
    if (activeSelectedRowKeys.length === 0) return [];
    const selectedSet = new Set(activeSelectedRowKeys.map(String));
    return terminableSessions(
      capability,
      filteredSessions.filter((session) => selectedSet.has(session.key)),
    );
  }, [activeSelectedRowKeys, capability, filteredSessions]);

  const hasSelectedRows = selectedTerminableSessions.length > 0;
  const hasActiveSessionFilter = Boolean(workbench.filter.trim())
    || activeQuickSlice !== 'all'
    || workbench.runningOnly
    || Boolean(workbench.hideEmptyStatement)
    || activeColumnFilters.length > 0;
  const batchTargetCount = hasSelectedRows
    ? selectedTerminableSessions.length
    : terminableFilteredSessions.length;
  const batchTerminateDisabled = workbench.loading
    || batchTargetCount === 0
    || (!hasSelectedRows && !hasActiveSessionFilter);
  const batchTerminateLabel = hasSelectedRows
    ? t('session_workbench.batch.selected_button', { count: batchTargetCount })
    : undefined;
  const batchTerminateHint = hasSelectedRows
    ? t('session_workbench.batch.selected_hint', { count: batchTargetCount })
    : !hasActiveSessionFilter
      ? t('session_workbench.batch.requires_filter')
      : terminableFilteredSessions.length === 0
        ? t('session_workbench.batch.no_targets')
        : t('session_workbench.batch.hint', { count: terminableFilteredSessions.length });

  const selectedConnectionName = workbench.selectedConnection?.name || '';
  const isProduction = resolveConnectionEnvironmentType(workbench.selectedConnection) === 'production';

  // Ending a blocker releases the sessions queued behind it, so an action
  // taken from the lock view re-reads the chains as well as the session list.
  const viewRef = useRef(view);
  viewRef.current = view;
  const refreshLockWaitsRef = useRef(lockWaits.refresh);
  refreshLockWaitsRef.current = lockWaits.refresh;
  const { executeAction } = workbench;
  const actionRunner = useMemo(() => ({
    executeAction: async (request: SessionActionRequest): Promise<SessionQueryResult> => {
      const result = await executeAction(request);
      if (result.success === true && !result.stale && viewRef.current === 'lockWaits') {
        void refreshLockWaitsRef.current();
      }
      return result;
    },
  }), [executeAction]);
  const dialogs = useSessionWorkbenchDialogs({
    capability,
    workbench: actionRunner,
    contextKey: `${workbench.selectedConnectionId}\u0000${workbench.databaseName}\u0000${workbench.scopeRevision}`,
    t,
    messageApi,
  });
  const batchContextKey = useMemo(
    () => [
      workbench.selectedConnectionId,
      workbench.databaseName,
      workbench.scopeRevision,
      workbench.filter,
      activeQuickSlice,
      slowThresholdMs,
      JSON.stringify(activeColumnFilters),
      activeSelectedRowKeys.map(String).join(','),
    ].join('\u0000'),
    [
      activeColumnFilters,
      activeQuickSlice,
      activeSelectedRowKeys,
      slowThresholdMs,
      workbench.databaseName,
      workbench.filter,
      workbench.scopeRevision,
      workbench.selectedConnectionId,
    ],
  );
  const batchTermination = useSessionBatchTermination({
    capability,
    workbench,
    contextKey: batchContextKey,
    t,
    messageApi,
  });

  const showingLockWaits = view === 'lockWaits';
  const showingAlertHistory = view === 'alertHistory';
  const waitingCount = lockWaits.payload?.waits.length
    ? new Set(lockWaits.payload.waits.map((wait) => `${wait.waitingInstanceId ?? ''}:${wait.waitingSessionId}`)).size
    : 0;
  const activeLoading = showingLockWaits ? lockWaits.loading : workbench.loading;
  const handleRefresh = () => {
    void (showingLockWaits ? lockWaits.refresh() : workbench.refresh());
  };

  return (
    <div className="gn-session-workbench-shell">
      <div className="gn-session-workbench">
      {messageContextHolder}
      <SessionHeader
        engine={!workbench.selectedConnection
          ? ((showingLockWaits ? lockWaits.payload?.engine : undefined) || workbench.payload?.engine)
          : undefined}
        leftExtra={(
          <>
            <SessionConnectionSelect
              connections={workbench.connections}
              value={workbench.selectedConnectionId}
              onChange={workbench.setSelectedConnectionId}
            />
            <span className="gn-session-database-select-wrap">
              <DatabaseOutlined className="gn-session-database-select-icon" aria-hidden="true" />
              <Select
                allowClear
                showSearch
                size="middle"
                className="gn-session-workbench-database-select"
                classNames={{ popup: { root: 'gn-workbench-database-select-popup' } }}
                popupMatchSelectWidth={false}
                aria-label={t('session_workbench.database.label')}
                value={workbench.databaseName || undefined}
                placeholder={workbench.databasesLoading
                  ? t('session_workbench.loading')
                  : t('session_workbench.database.placeholder')}
                loading={workbench.databasesLoading}
                options={databaseOptions.map((name) => ({ value: name, label: name }))}
                onChange={(next) => workbench.selectDatabase(next ?? '')}
              />
            </span>
            {workbench.payload?.capability.supported ? (
              <span
                className={`gn-session-telemetry-pill${sliceCounts.abnormal > 0 ? ' is-abnormal' : sliceCounts.running > 0 ? ' is-active' : ''}`}
              >
                <span className="gn-session-telemetry-dot" aria-hidden="true" />
                <span>
                  {t('session_workbench.summary', {
                    total: sliceCounts.all,
                    active: sliceCounts.running,
                  })}
                </span>
                {sliceCounts.abnormal > 0 ? (
                  <>
                    <span className="gn-session-telemetry-sep" aria-hidden="true">·</span>
                    <span className="gn-session-telemetry-abnormal">
                      {t('session_workbench.summary.abnormal_badge', { count: sliceCounts.abnormal })}
                    </span>
                  </>
                ) : null}
              </span>
            ) : null}
          </>
        )}
        extra={(
          <>
            <Segmented<SessionWorkbenchView>
              className="gn-session-workbench-view-switch"
              value={view}
              onChange={setView}
              options={[
                { value: 'sessions', label: t('session_workbench.view.sessions') },
                {
                  value: 'lockWaits',
                  label: waitingCount > 0
                    ? `${t('session_workbench.view.lock_waits')} · ${waitingCount}`
                    : t('session_workbench.view.lock_waits'),
                },
                { value: 'alertHistory', label: t('session_alerts.history.view') },
              ]}
            />
            <SessionAlertSettingsButton connection={workbench.selectedConnection} />
            <Button
              className="gn-session-workbench-refresh-btn"
              type="primary"
              icon={<ReloadOutlined />}
              loading={activeLoading}
              onClick={handleRefresh}
              aria-label={t('session_workbench.refresh')}
            >
              {t('session_workbench.refresh')}
            </Button>
          </>
        )}
      />
      <SessionToolbar
        compactScopeInHeader
        connections={workbench.connections}
        selectedConnectionId={workbench.selectedConnectionId}
        databaseOptions={databaseOptions}
        databaseName={workbench.databaseName}
        filter={workbench.filter}
        runningOnly={workbench.runningOnly}
        quickSlice={activeQuickSlice}
        sliceCounts={sliceCounts}
        slowThresholdSeconds={slowThresholdSeconds}
        hideEmptyStatement={Boolean(workbench.hideEmptyStatement)}
        hasActiveFilters={hasActiveSessionFilter}
        columnFilters={activeColumnFilters}
        showSessionFilters={!showingLockWaits && !showingAlertHistory}
        loading={activeLoading}
        databaseLoading={workbench.databasesLoading}
        batchTerminateCount={batchTargetCount}
        batchTerminateLabel={batchTerminateLabel}
        batchTerminateDisabled={batchTerminateDisabled}
        batchTerminateHint={batchTerminateHint}
        onConnectionChange={workbench.setSelectedConnectionId}
        onDatabaseChange={workbench.selectDatabase}
        onFilterChange={workbench.setFilter}
        onRunningOnlyChange={workbench.setRunningOnly}
        onQuickSliceChange={workbench.setQuickSlice}
        onSlowThresholdSecondsChange={workbench.setSlowThresholdSeconds}
        onHideEmptyStatementChange={workbench.setHideEmptyStatement}
        onRemoveColumnFilter={workbench.clearColumnFilter}
        onClearAllFilters={workbench.clearAllFilters}
        onBatchTerminate={() => {
          if (hasSelectedRows) {
            batchTermination.open({
              sessions: selectedTerminableSessions,
              skippedCount: 0,
              totalVisible: selectedTerminableSessions.length,
            });
            return;
          }
          batchTermination.open({
            sessions: terminableFilteredSessions,
            skippedCount: nonTerminableFilteredCount,
            totalVisible: filteredSessions.length,
          });
        }}
        onRefresh={handleRefresh}
      />
      <div className="gn-session-workbench-body">
        {showingAlertHistory ? (
          <div className="gn-session-workbench-subview">
            <SessionAlertHistoryPanel connection={workbench.selectedConnection} />
          </div>
        ) : showingLockWaits ? (
          <div className="gn-session-workbench-subview">
            <LockWaitPanel
              hasConnection={Boolean(workbench.selectedConnection)}
              payload={lockWaits.payload}
              loading={lockWaits.loading}
              error={lockWaits.error}
              sessionCapability={capability}
              autoRefresh={lockWaits.autoRefresh}
              onAutoRefreshChange={lockWaits.setAutoRefresh}
              onAction={dialogs.handleRowAction}
              onRetry={() => { void lockWaits.refresh(); }}
            />
          </div>
        ) : (
          <SessionListBody
            workbench={workbench}
            sessions={filteredSessions}
            totalLoadedSessions={databaseScopedSessions.length}
            capability={capability}
            darkMode={Boolean(workbench.darkMode)}
            slowThresholdMs={slowThresholdMs}
            columnFilters={activeColumnFilters}
            getColumnValueCounts={getColumnValueCounts}
            onApplyColumnFilter={workbench.applyColumnFilter}
            onClearColumnFilter={workbench.clearColumnFilter}
            selectedRowKeys={activeSelectedRowKeys}
            onSelectedRowKeysChange={setSelectedRowKeys}
            inspectedSession={inspectedSession}
            onFocusRow={(session) => {
              setFocusedSessionKey(session.key);
              setInspectorDismissed(false);
            }}
            onCloseInspector={() => {
              setFocusedSessionKey(null);
              setInspectorDismissed(true);
            }}
            onCopySqlSuccess={() => {
              messageApi.success(t('session_workbench.inspector.copied'));
            }}
            onCopySqlError={() => {
              messageApi.error(t('session_workbench.inspector.copy_failed'));
            }}
            onAction={dialogs.handleRowAction}
            onDirectAction={dialogs.handleDirectAction}
          />
        )}
      </div>
      <SessionActionChooser
        open={Boolean(dialogs.chooserRow)}
        session={dialogs.chooserRow}
        capability={capability}
        onSelect={dialogs.selectAction}
        onCancel={dialogs.closeChooser}
      />
      <SessionBatchTerminateModal
        open={Boolean(batchTermination.target)}
        sessions={batchTermination.target?.sessions || []}
        skippedCount={batchTermination.target?.skippedCount || 0}
        totalVisible={batchTermination.target?.totalVisible || 0}
        capability={capability}
        connectionName={selectedConnectionName}
        databaseName={workbench.databaseName}
        production={isProduction}
        loading={batchTermination.loading}
        onCancel={batchTermination.close}
        onConfirm={() => { void batchTermination.confirm(); }}
      />
      <SessionConfirmModal
        open={Boolean(dialogs.confirmRow && dialogs.confirmAction)}
        action={dialogs.confirmAction}
        session={dialogs.confirmRow}
        capability={capability}
        connectionName={selectedConnectionName}
        production={isProduction}
        loading={workbench.loading || dialogs.confirmLoading}
        onCancel={dialogs.closeConfirmation}
        onConfirm={() => { void dialogs.handleConfirm(); }}
      />
      </div>
    </div>
  );
}
