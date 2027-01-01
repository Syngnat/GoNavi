import React, { useEffect, useMemo, useState } from 'react';

import type { DataSyncWorkbenchGateway } from '../gateway';
import type {
  DataSyncErrorRow,
  DataSyncFieldMetadata,
  DataSyncRunEvent,
  DataSyncRunRecord,
  DataSyncTaskDefinition,
} from '../model';
import { normalizeName } from '../mappingTable/dataSyncMappingStatus';
import type { DataSyncRunHistoryProps } from '../dataSyncRunHistoryTypes';
import type { DataSyncWorkbenchTranslate } from '../text';
import { useDataSyncObjects } from '../useDataSyncMetadata';
import { DataSyncErrorGuidanceCard } from './DataSyncErrorGuidanceCard';
import { DataSyncMonacoSqlViewer } from './DataSyncMonacoSqlViewer';
import { DataSyncStudioVirtualLogTable } from './DataSyncStudioVirtualLogTable';
import {
  buildStudioTableDdlPreview,
  effectiveEndpointNamespace,
  formatEngineBadge,
} from './studioDialectHelpers';

type ExecTab = 'sql' | 'logs';

export interface DataSyncStudioExecutionViewProps {
  task: DataSyncTaskDefinition;
  gateway: DataSyncWorkbenchGateway;
  activeRun: DataSyncRunRecord | null;
  runEvents: DataSyncRunEvent[];
  errorRows: DataSyncErrorRow[];
  runHistoryProps: DataSyncRunHistoryProps;
  busyAction: string;
  starting: boolean;
  t: DataSyncWorkbenchTranslate;
  onBackToConfig: () => void;
  onStartSync: () => void;
  onRefreshProgress?: () => void;
  onCancelRun?: (runId: string) => void;
  onRetryRun?: (runId: string) => void;
  onCopySql?: (sql: string) => Promise<boolean> | void;
}

const ACTIVE_STATUSES = new Set<DataSyncRunRecord['status']>([
  'queued',
  'running',
  'cancelling',
  'preflighting',
  'snapshotting',
  'catching_up',
  'streaming',
]);

// Page 2: In-tab SQL Preview & Live Execution Monitor (replaces the old preflight ceremony).
export const DataSyncStudioExecutionView: React.FC<DataSyncStudioExecutionViewProps> = ({
  task,
  gateway,
  activeRun,
  runEvents,
  errorRows,
  runHistoryProps,
  busyAction,
  starting,
  t,
  onBackToConfig,
  onStartSync,
  onRefreshProgress,
  onCancelRun,
  onRetryRun,
  onCopySql,
}) => {
  const [selectedMappingId, setSelectedMappingId] = useState<string>('__all__');
  const [activeTab, setActiveTab] = useState<ExecTab>(activeRun ? 'logs' : 'sql');
  const [fieldsCache, setFieldsCache] = useState<
    Record<string, { source: DataSyncFieldMetadata[]; target: DataSyncFieldMetadata[] }>
  >({});

  const sourceObjects = useDataSyncObjects(
    gateway,
    task.source,
    task.source.type.trim().toLowerCase() === 'tdengine',
  );
  const targetObjects = useDataSyncObjects(gateway, task.target, true);
  const enabledMappings = useMemo(
    () => task.mappings.filter((mapping) => mapping.enabled),
    [task.mappings],
  );
  const sourceObjectByName = useMemo(
    () =>
      new Map(
        sourceObjects.items.map((item) => [normalizeName(item.name), item] as const),
      ),
    [sourceObjects.items],
  );
  const targetNameBySource = useMemo(
    () =>
      new Map(
        enabledMappings.map((item) => [
          normalizeName(item.sourceObject),
          (item.targetObject || item.sourceObject).trim(),
        ] as const),
      ),
    [enabledMappings],
  );
  const targetObjectSet = useMemo(
    () => new Set(targetObjects.items.map((item) => normalizeName(item.name))),
    [targetObjects.items],
  );

  // Switch to live logs automatically when a run starts.
  useEffect(() => {
    if (activeRun) setActiveTab('logs');
  }, [activeRun?.id]);

  // Lazily fetch column metadata ONLY when the SQL preview tab is open,
  // with bounded concurrency (4) and AbortController cancellation so starting a sync
  // never fires an unbounded metadata storm against source/target databases.
  useEffect(() => {
    if (activeTab !== 'sql') return undefined;
    const previewMappings = enabledMappings.slice(0, 20);
    if (previewMappings.length === 0) return undefined;
    const controller = new AbortController();
    let cancelled = false;

    const loadFields = async () => {
      const next: Record<string, { source: DataSyncFieldMetadata[]; target: DataSyncFieldMetadata[] }> = {};
      let cursor = 0;
      const workerCount = Math.min(4, previewMappings.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < previewMappings.length && !cancelled && !controller.signal.aborted) {
          const mapping = previewMappings[cursor]!;
          cursor += 1;
          const [source, target] = await Promise.all([
            gateway
              .listFields(task.source, mapping.sourceObject, { signal: controller.signal })
              .catch(() => [] as DataSyncFieldMetadata[]),
            mapping.targetObject
              ? gateway
                  .listFields(task.target, mapping.targetObject, { signal: controller.signal })
                  .catch(() => [] as DataSyncFieldMetadata[])
              : Promise.resolve([] as DataSyncFieldMetadata[]),
          ]);
          if (!cancelled && !controller.signal.aborted) {
            next[mapping.id] = { source, target };
          }
        }
      });
      await Promise.all(workers);
      if (!cancelled && !controller.signal.aborted) {
        setFieldsCache(next);
      }
    };
    void loadFields();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeTab, enabledMappings, gateway, task.source, task.target]);

  const targetNamespace = effectiveEndpointNamespace(task.target);
  const ddlByMappingId = useMemo(() => {
    const map = new Map<string, string>();
    enabledMappings.forEach((mapping) => {
      const meta = fieldsCache[mapping.id];
      const targetExists = targetObjectSet.has(normalizeName(mapping.targetObject));
      const sourceObjectMeta = sourceObjectByName.get(normalizeName(mapping.sourceObject));
      const parentStableOverride = sourceObjectMeta?.parentStable
        ? targetNameBySource.get(normalizeName(sourceObjectMeta.parentStable))
        : undefined;
      map.set(
        mapping.id,
        buildStudioTableDdlPreview({
          mapping,
          sourceType: task.source.type,
          targetType: task.target.type,
          targetSchema: targetNamespace,
          targetExists,
          sourceFields: meta?.source || [],
          targetFields: meta?.target || [],
          sourceObjectMeta,
          parentStableOverride,
          autoAddColumns: Boolean(task.delivery.autoAddColumns),
          createIndexes: Boolean(task.delivery.createIndexes),
        }),
      );
    });
    return map;
  }, [
    enabledMappings,
    fieldsCache,
    sourceObjectByName,
    targetNameBySource,
    targetNamespace,
    targetObjectSet,
    task.delivery.autoAddColumns,
    task.delivery.createIndexes,
    task.source.type,
    task.target.type,
  ]);

  const fullSql = useMemo(
    () =>
      enabledMappings
        .map((mapping) => ddlByMappingId.get(mapping.id) || '')
        .filter(Boolean)
        .join('\n\n'),
    [ddlByMappingId, enabledMappings],
  );

  const displayedSql =
    selectedMappingId === '__all__'
      ? fullSql
      : ddlByMappingId.get(selectedMappingId) || fullSql;

  const isRunning = Boolean(activeRun && ACTIVE_STATUSES.has(activeRun.status));
  const isFailed = Boolean(
    activeRun && ['failed', 'partial', 'interrupted'].includes(activeRun.status),
  );
  const statusBadgeTone = !activeRun
    ? 'accent'
    : isRunning
      ? 'accent'
      : isFailed
        ? 'danger'
        : 'success';
  const statusBadgeLabel = !activeRun
    ? t('studio.exec.preview_badge')
    : isRunning
      ? t('studio.exec.running_badge')
      : isFailed
        ? t('studio.exec.failed_badge')
        : t('studio.exec.done_badge');

  const ddlChangedCount = enabledMappings.filter((mapping) => {
    const exists = targetObjectSet.has(normalizeName(mapping.targetObject));
    return !exists || Boolean(task.delivery.autoAddColumns);
  }).length;

  const selectedMapping =
    selectedMappingId === '__all__'
      ? null
      : enabledMappings.find((mapping) => mapping.id === selectedMappingId) || null;
  const visibleRunEvents = useMemo(() => {
    if (!activeRun) return [];
    const scoped = runEvents.filter((event) => event.runId === activeRun.id);
    if (!selectedMapping) return scoped;
    const srcNeedle = normalizeName(selectedMapping.sourceObject);
    const tgtNeedle = normalizeName(selectedMapping.targetObject);
    return scoped.filter((event) => {
      const payloadObj =
        event.payload && typeof event.payload === 'object'
          ? (event.payload as Record<string, unknown>)
          : null;
      const payloadTable = normalizeName(
        String(payloadObj?.table || payloadObj?.sourceObject || payloadObj?.targetObject || ''),
      );
      if (payloadTable) {
        return payloadTable === srcNeedle || payloadTable === tgtNeedle;
      }
      const messageLower = String(event.message || '').toLowerCase();
      return Boolean(
        (srcNeedle && messageLower.includes(srcNeedle)) ||
          (tgtNeedle && messageLower.includes(tgtNeedle)),
      );
    });
  }, [activeRun, runEvents, selectedMapping]);

  const srcSummary = `${task.source.connectionName || task.source.connectionId || '?'} (${formatEngineBadge(task.source.type) || 'SQL'})`;
  const tgtSummary = `${task.target.connectionName || task.target.connectionId || '?'} (${formatEngineBadge(task.target.type) || 'SQL'})`;

  return (
    <div className="gn-ds-exec-view" data-studio-execution-view="true">
      <div className="gn-ds-exec-view__top">
        <div className="gn-ds-exec-view__left">
          <button
            type="button"
            className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
            data-studio-back-config="true"
            onClick={onBackToConfig}
          >
            ← {t('studio.action.back_to_config')}
          </button>
          <span className="gn-ds-exec-view__route gn-ds-mono">
            {srcSummary} ━━━▶ {tgtSummary}
          </span>
          <span className={`gn-ds-badge gn-ds-badge--${statusBadgeTone}`}>
            {statusBadgeLabel}
          </span>
        </div>
        <div className="gn-ds-exec-view__actions">
          {activeRun && onRefreshProgress ? (
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
              data-studio-refresh-progress="true"
              disabled={busyAction === 'refresh-runs'}
              onClick={onRefreshProgress}
            >
              ↻ {t('studio.action.refresh_progress')}
            </button>
          ) : null}
          {fullSql ? (
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
              onClick={() => void onCopySql?.(fullSql)}
            >
              {t('studio.action.export_sql')}
            </button>
          ) : null}
          {activeRun && isRunning && onCancelRun ? (
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--danger-ghost gn-ds-btn--sm"
              disabled={busyAction === `cancel:${activeRun.id}`}
              onClick={() => onCancelRun(activeRun.id)}
            >
              {t('studio.action.stop_run')}
            </button>
          ) : activeRun && isFailed && onRetryRun ? (
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--primary gn-ds-btn--sm"
              disabled={busyAction === `retry:${activeRun.id}`}
              onClick={() => onRetryRun(activeRun.id)}
            >
              {t('studio.action.retry_run')}
            </button>
          ) : !activeRun ? (
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--primary gn-ds-btn--sm"
              disabled={starting}
              onClick={onStartSync}
            >
              {starting ? t('studio.action.syncing') : t('studio.action.sync_now')}
            </button>
          ) : null}
        </div>
      </div>

      <div className="gn-ds-kpi-strip">
        <div className="gn-ds-kpi-card">
          <span>{t('studio.exec.kpi_rows')}</span>
          <strong className="gn-ds-mono">
            {(activeRun?.rowsWritten ?? 0).toLocaleString()}
          </strong>
        </div>
        <div className="gn-ds-kpi-card">
          <span>{t('studio.exec.kpi_tables')}</span>
          <strong className="gn-ds-mono">{enabledMappings.length}</strong>
        </div>
        <div className="gn-ds-kpi-card">
          <span>{t('studio.exec.kpi_ddl')}</span>
          <strong className="gn-ds-mono">{ddlChangedCount}</strong>
        </div>
        <div className="gn-ds-kpi-card" data-alert={(activeRun?.rowsFailed ?? errorRows.length) > 0 ? 'true' : 'false'}>
          <span>{t('studio.exec.kpi_errors')}</span>
          <strong className="gn-ds-mono">
            {(activeRun?.rowsFailed ?? errorRows.length).toLocaleString()}
          </strong>
        </div>
      </div>

      {isFailed && activeRun?.message ? (
        <DataSyncErrorGuidanceCard
          message={activeRun.message}
          t={t}
          onBackToConfig={onBackToConfig}
          onRetryRun={onRetryRun ? () => onRetryRun(activeRun.id) : undefined}
          retrying={busyAction === `retry:${activeRun.id}`}
        />
      ) : null}

      <div className="gn-ds-exec-split">
        <aside className="gn-ds-exec-tables">
          <div className="gn-ds-exec-tables__head">
            <strong>{t('studio.exec.table_list')}</strong>
            <span className="gn-ds-badge gn-ds-badge--neutral">{enabledMappings.length}</span>
          </div>
          <div className="gn-ds-exec-tables__list">
            <button
              type="button"
              className="gn-ds-exec-table-row"
              data-active={selectedMappingId === '__all__' ? 'true' : 'false'}
              onClick={() => setSelectedMappingId('__all__')}
            >
              <strong>{t('studio.exec.all_tables', { count: enabledMappings.length })}</strong>
            </button>
            {enabledMappings.map((mapping) => {
              const targetExists = targetObjectSet.has(normalizeName(mapping.targetObject));
              const runSucceeded = activeRun?.status === 'succeeded';
              const rowBadgeTone = runSucceeded
                ? 'success'
                : targetExists
                  ? 'success'
                  : 'accent';
              const rowBadgeLabel = runSucceeded
                ? t('studio.exec.done_badge')
                : targetExists
                  ? t('studio.objects.badge_existing')
                  : t('studio.objects.badge_create');
              return (
                <button
                  key={mapping.id}
                  type="button"
                  className="gn-ds-exec-table-row"
                  data-active={selectedMappingId === mapping.id ? 'true' : 'false'}
                  onClick={() => setSelectedMappingId(mapping.id)}
                >
                  <span className="gn-ds-mono">{mapping.sourceObject} → {mapping.targetObject}</span>
                  <span className={`gn-ds-badge gn-ds-badge--${rowBadgeTone}`}>
                    {rowBadgeLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="gn-ds-exec-inspector">
          <div className="gn-ds-inspector__tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'sql'}
              className="gn-ds-inspector__tab"
              data-active={activeTab === 'sql' ? 'true' : 'false'}
              onClick={() => setActiveTab('sql')}
            >
              {t('studio.exec.tab_sql')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'logs'}
              className="gn-ds-inspector__tab"
              data-active={activeTab === 'logs' ? 'true' : 'false'}
              onClick={() => setActiveTab('logs')}
            >
              {t('studio.exec.tab_logs')}
              {errorRows.length > 0 ? (
                <span className="gn-ds-badge gn-ds-badge--danger">{errorRows.length}</span>
              ) : null}
            </button>
          </div>
          <div
            className={`gn-ds-exec-inspector__body${
              activeTab === 'logs' && activeRun ? ' gn-ds-exec-inspector__body--logs' : ''
            }`}
          >
            {activeTab === 'sql' ? (
              <DataSyncMonacoSqlViewer
                sql={displayedSql}
                dialect={task.target.type || task.source.type}
                height="100%"
                title={
                  selectedMappingId === '__all__'
                    ? t('studio.exec.all_tables', { count: enabledMappings.length })
                    : enabledMappings.find((m) => m.id === selectedMappingId)?.targetObject
                }
                t={t}
                onCopy={onCopySql}
              />
            ) : !activeRun ? (
              <div className="gn-ds-pane-empty">{t('studio.exec.no_run_yet')}</div>
            ) : (
              <div className="gn-ds-exec-logs">
                <DataSyncStudioVirtualLogTable
                  key={`${activeRun.id}:${selectedMappingId}`}
                  events={visibleRunEvents}
                  t={t}
                  history={runHistoryProps}
                  defaultOrder="desc"
                />
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
