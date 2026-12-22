import React, { useState } from 'react';
import { DataSyncRunHistoryTable } from './DataSyncRunHistoryTable';

import {
  formatDataSyncCdcAdapterLabel,
  formatDataSyncCdcReason,
} from './dataSyncCdcDiagnostics';
import { DataSyncRunDetailsModal } from './DataSyncRunDetailsModal';
import type { DataSyncRunHistoryProps } from './dataSyncRunHistoryTypes';
import type {
  DataSyncCdcSourceStatus,
  DataSyncRunRecord
} from './model';
import type { DataSyncWorkbenchTranslate } from './text';
export { formatDataSyncTime } from './dataSyncRunTime';

export const EmptyState: React.FC<{
  title: string;
  description: string;
}> = ({ title, description }) => (
  <div className="gn-data-sync-empty">
    <span className="gn-data-sync-empty__mark" aria-hidden="true">∅</span>
    <strong>{title}</strong>
    <p>{description}</p>
  </div>
);

const formatCdcLag = (
  lagMs: number | null,
  t: DataSyncWorkbenchTranslate,
): string =>
  lagMs === null
    ? t('cdc.lag_unknown')
    : `${Math.max(0, lagMs).toLocaleString()} ms`;

const canDeleteRunHistory = (status: DataSyncRunRecord['status']): boolean =>
  ['succeeded', 'partial', 'failed', 'canceled', 'cancelled', 'interrupted'].includes(
    status,
  );

export const DataSyncRunHistory: React.FC<DataSyncRunHistoryProps> = (props) => {
  const { runs, runTotal, family, busyAction, t, onRefresh, onClearTerminalRuns } = props;
  const isCompareWorkbench = family === 'compare';
  const totalCount = Math.max(runTotal, runs.length);
  const succeededCount = runs.filter((run) => run.status === 'succeeded').length;
  const successRate = runs.length > 0 ? Math.round((succeededCount / runs.length) * 100) : 0;
  const rowsWritten = runs.reduce((sum, run) => sum + (run.rowsWritten || 0), 0);
  const rowsFailed = runs.reduce((sum, run) => sum + (run.rowsFailed || 0), 0);

  return (
    <section className="gn-data-sync-operational-view" data-data-sync-run-history="true">
      <header className="gn-data-sync-view-heading">
        <h1>{t('runs.title')}</h1>
        <div>
          <p>{t(isCompareWorkbench ? 'runs.subtitle_compare' : 'runs.subtitle')}</p>
          <button
            type="button"
            className="gn-data-sync-button"
            disabled={busyAction === 'refresh-runs'}
            onClick={onRefresh}
          >
            {t('common.refresh')}
          </button>
          <button
            type="button"
            className="gn-data-sync-button gn-data-sync-button--danger"
            disabled={
              !runs.some((run) => canDeleteRunHistory(run.status)) ||
              busyAction === 'clear-runs'
            }
            onClick={onClearTerminalRuns}
          >
            {t('runs.clear_terminal')}
          </button>
        </div>
      </header>
      {runs.length > 0 && !isCompareWorkbench ? (
        <div className="gn-ds-kpi-strip gn-ds-kpi-strip--compact" data-studio-runs-kpis="true">
          <div className="gn-ds-kpi-card">
            <span>{t('studio.runs.kpi_total')}</span>
            <strong className="gn-ds-mono">{totalCount.toLocaleString()}</strong>
          </div>
          <div className="gn-ds-kpi-card">
            <span>{t('studio.runs.kpi_success_rate')}</span>
            <strong className="gn-ds-mono">{successRate}%</strong>
          </div>
          <div className="gn-ds-kpi-card">
            <span>{t('studio.runs.kpi_rows')}</span>
            <strong className="gn-ds-mono">{rowsWritten.toLocaleString()}</strong>
          </div>
          <div className="gn-ds-kpi-card" data-alert={rowsFailed > 0 ? 'true' : 'false'}>
            <span>{t('studio.runs.kpi_failed_rows')}</span>
            <strong className="gn-ds-mono">{rowsFailed.toLocaleString()}</strong>
          </div>
        </div>
      ) : null}
      {runs.length === 0 ? (
        <EmptyState
          title={t('runs.empty_title')}
          description={t(isCompareWorkbench ? 'runs.empty_desc_compare' : 'runs.empty_desc')}
        />
      ) : (
        <DataSyncRunHistoryTable {...props} />
      )}

      <DataSyncRunDetailsModal {...props} />
    </section>
  );
};

export const DataSyncCdcView: React.FC<{
  sources: DataSyncCdcSourceStatus[];
  t: DataSyncWorkbenchTranslate;
  refreshing: boolean;
  onRefresh: () => void;
}> = ({ sources, t, refreshing, onRefresh }) => {
  const [selectedKey, setSelectedKey] = useState('');
  const selectedSource =
    sources.find((item) => (item.taskId || item.connectionId) === selectedKey) ||
    sources[0] ||
    null;
  const healthyCount = sources.filter((item) => item.status === 'ready').length;
  const alertCount = sources.filter(
    (item) =>
      item.status === 'offline' ||
      item.status === 'unsupported' ||
      item.status === 'lagging',
  ).length;
  const lagValues = sources
    .map((item) => item.lagMs)
    .filter((value): value is number => value !== null && Number.isFinite(value));
  const avgLagMs =
    lagValues.length > 0
      ? Math.round(lagValues.reduce((sum, val) => sum + val, 0) / lagValues.length)
      : null;

  return (
    <section className="gn-data-sync-operational-view" data-data-sync-cdc="true">
      <header className="gn-data-sync-view-heading">
        <h1>{t('cdc.title')}</h1>
        <div>
          <p>{t('cdc.subtitle')}</p>
          <button type="button" className="gn-data-sync-button" disabled={refreshing} onClick={onRefresh}>
            {t('common.refresh')}
          </button>
        </div>
      </header>
      {sources.length > 0 ? (
        <div className="gn-ds-kpi-strip gn-ds-kpi-strip--compact" data-studio-cdc-kpis="true">
          <div className="gn-ds-kpi-card">
            <span>{t('studio.cdc.kpi_total')}</span>
            <strong className="gn-ds-mono">{sources.length}</strong>
          </div>
          <div className="gn-ds-kpi-card">
            <span>{t('studio.cdc.kpi_healthy')}</span>
            <strong className="gn-ds-mono">{healthyCount}</strong>
          </div>
          <div className="gn-ds-kpi-card">
            <span>{t('studio.cdc.kpi_avg_lag')}</span>
            <strong className="gn-ds-mono">{formatCdcLag(avgLagMs, t)}</strong>
          </div>
          <div className="gn-ds-kpi-card" data-alert={alertCount > 0 ? 'true' : 'false'}>
            <span>{t('studio.cdc.kpi_alerts')}</span>
            <strong className="gn-ds-mono">{alertCount}</strong>
          </div>
        </div>
      ) : null}
      {sources.length === 0 ? (
        <EmptyState
          title={t('cdc.empty_title')}
          description={t('cdc.empty_desc')}
        />
      ) : (
        <div className="gn-ds-cdc-split">
          <ul className="gn-data-sync-summary-list gn-ds-cdc-list">
            {sources.map((source) => {
              const key = source.taskId || source.connectionId;
              const active = selectedSource && (selectedSource.taskId || selectedSource.connectionId) === key;
              const adapterLabel = formatDataSyncCdcAdapterLabel(
                source.adapter,
                source.status,
                source.type,
                t,
              );
              const reasonText = formatDataSyncCdcReason(source.reason, source.type, t);
              return (
                <li
                  key={key}
                  className="gn-ds-cdc-item"
                  data-active={active ? 'true' : 'false'}
                  onClick={() => setSelectedKey(key)}
                >
                  <span className="gn-data-sync-summary-list__signal" data-state={source.status} />
                  <strong>{source.connectionName}</strong>
                  <code>{adapterLabel}</code>
                  <span>{formatCdcLag(source.lagMs, t)}</span>
                  <code>{source.checkpoint || '—'}</code>
                  <span>{reasonText || t(`cdc.status.${source.status}`)}</span>
                </li>
              );
            })}
          </ul>
          {selectedSource ? (
            <aside className="gn-ds-side-inspector" data-studio-cdc-inspector="true">
              <div className="gn-ds-side-inspector__head">
                <strong>{t('studio.cdc.inspector_title')}</strong>
                <span className={`gn-ds-badge gn-ds-badge--${selectedSource.status === 'ready' ? 'success' : 'warning'}`}>
                  {t(`cdc.status.${selectedSource.status}`)}
                </span>
              </div>
              <dl className="gn-ds-kv-list">
                <div>
                  <dt>{t('editor.connection')}</dt>
                  <dd>{selectedSource.connectionName}</dd>
                </div>
                <div>
                  <dt>{t('studio.cdc.adapter')}</dt>
                  <dd className="gn-ds-mono">
                    {formatDataSyncCdcAdapterLabel(
                      selectedSource.adapter,
                      selectedSource.status,
                      selectedSource.type,
                      t,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{t('studio.cdc.lag')}</dt>
                  <dd className="gn-ds-mono">{formatCdcLag(selectedSource.lagMs, t)}</dd>
                </div>
                <div>
                  <dt>{t('studio.cdc.checkpoint')}</dt>
                  <dd className="gn-ds-mono">{selectedSource.checkpoint || '—'}</dd>
                </div>
              </dl>
              {selectedSource.reason ? (
                <p className="gn-ds-side-inspector__note">
                  {formatDataSyncCdcReason(selectedSource.reason, selectedSource.type, t)}
                </p>
              ) : null}
            </aside>
          ) : null}
        </div>
      )}
    </section>
  );
};
