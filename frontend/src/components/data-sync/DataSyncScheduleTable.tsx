import React, { useState } from 'react';

import type { DataSyncScheduleSummary } from './model';
import type { DataSyncWorkbenchTranslate } from './text';
import { EmptyState, formatDataSyncTime } from './DataSyncOperationalViews';
import './DataSyncScheduleTable.css';

// Dual-pane schedule management view: schedule list table + right-hand schedule inspector.
export const DataSyncScheduleTable: React.FC<{
  schedules: DataSyncScheduleSummary[];
  t: DataSyncWorkbenchTranslate;
  refreshing: boolean;
  busyAction: string;
  onRefresh: () => void;
  onToggle?: (schedule: DataSyncScheduleSummary) => void;
  onRunNow?: (schedule: DataSyncScheduleSummary) => void;
  onViewRun?: (runId: string) => void;
}> = ({
  schedules,
  t,
  refreshing,
  busyAction,
  onRefresh,
  onToggle,
  onRunNow,
  onViewRun,
}) => {
  const frozen = Boolean(busyAction);
  const [selectedScheduleId, setSelectedScheduleId] = useState('');
  const selectedSchedule =
    schedules.find((item) => item.id === selectedScheduleId) || schedules[0] || null;

  return (
    <section className="gn-data-sync-operational-view" data-data-sync-schedules="true">
      <header className="gn-data-sync-view-heading">
        <h1>{t('schedules.title')}</h1>
        <div>
          <p>{t('schedules.subtitle')}</p>
          <button
            type="button"
            className="gn-data-sync-button"
            disabled={frozen || refreshing}
            onClick={onRefresh}
          >
            {t('common.refresh')}
          </button>
        </div>
      </header>
      {schedules.length === 0 ? (
        <EmptyState
          title={t('schedules.empty_title')}
          description={t('schedules.empty_desc')}
        />
      ) : (
        <div className="gn-ds-schedule-split">
          <div
            className="gn-data-sync-schedule-table"
            role="table"
            aria-label={t('schedules.title')}
          >
            <div className="gn-data-sync-schedule-table__head" role="row">
              <span role="columnheader">{t('schedules.task')}</span>
              <span role="columnheader">{t('schedules.status')}</span>
              <span role="columnheader">{t('schedules.trigger')}</span>
              <span role="columnheader">{t('schedules.next_run')}</span>
              <span role="columnheader">{t('schedules.latest_run')}</span>
              <span role="columnheader">{t('schedules.actions')}</span>
            </div>
            {schedules.map((schedule) => {
              const latest = schedule.latestRun;
              const isSelected = selectedSchedule?.id === schedule.id;
              return (
                <div
                  key={schedule.id}
                  className="gn-data-sync-schedule-table__row"
                  role="row"
                  data-task-id={schedule.taskId}
                  data-enabled={schedule.enabled ? 'true' : 'false'}
                  data-selected={isSelected ? 'true' : 'false'}
                  onClick={() => setSelectedScheduleId(schedule.id)}
                >
                  <div role="cell" className="gn-data-sync-schedule-table__task">
                    <span
                      className="gn-data-sync-summary-list__signal"
                      data-active={schedule.enabled}
                      aria-hidden="true"
                    />
                    <strong>{schedule.taskName}</strong>
                  </div>
                  <div role="cell">
                    <span
                      className="gn-data-sync-schedule-table__state"
                      data-enabled={schedule.enabled ? 'true' : 'false'}
                    >
                      {schedule.enabled ? t('schedules.enabled') : t('schedules.disabled')}
                    </span>
                  </div>
                  <div role="cell">
                    <code>{schedule.expression}</code>
                    <small>{schedule.timezone}</small>
                  </div>
                  <div role="cell">
                    <time>
                      {schedule.nextRunAt
                        ? formatDataSyncTime(schedule.nextRunAt)
                        : '—'}
                    </time>
                  </div>
                  <div role="cell" className="gn-data-sync-schedule-table__latest">
                    {latest ? (
                      <>
                        <span
                          className="gn-data-sync-state-label"
                          data-state={latest.status}
                        >
                          {t(`status.${latest.status}`)}
                        </span>
                        <small>
                          {formatDataSyncTime(latest.startedAt)}
                          {' → '}
                          {formatDataSyncTime(latest.finishedAt)}
                        </small>
                        {latest.errorSummary ? (
                          <span
                            className="gn-data-sync-schedule-table__error"
                            title={latest.errorSummary}
                          >
                            {latest.errorSummary}
                          </span>
                        ) : null}
                        {onViewRun ? (
                          <button
                            type="button"
                            className="gn-data-sync-link-button"
                            onClick={(event) => {
                              event?.stopPropagation?.();
                              onViewRun(latest.id);
                            }}
                          >
                            {t('schedules.view_run')}
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <small>{t('schedules.no_runs')}</small>
                    )}
                  </div>
                  <div role="cell" className="gn-data-sync-schedule-table__actions">
                    {onToggle ? (
                      <button
                        type="button"
                        className="gn-data-sync-button"
                        disabled={frozen}
                        onClick={(event) => {
                          event?.stopPropagation?.();
                          onToggle(schedule);
                        }}
                      >
                        {schedule.enabled ? t('schedules.disable') : t('schedules.enable')}
                      </button>
                    ) : null}
                    {onRunNow ? (
                      <button
                        type="button"
                        className="gn-data-sync-button gn-data-sync-button--primary"
                        disabled={frozen || schedule.lifecycle === 'paused'}
                        title={
                          schedule.lifecycle === 'paused'
                            ? t('schedules.disabled')
                            : undefined
                        }
                        onClick={(event) => {
                          event?.stopPropagation?.();
                          onRunNow(schedule);
                        }}
                      >
                        {t('schedules.run_now')}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
          {selectedSchedule ? (
            <aside className="gn-ds-side-inspector" data-studio-schedule-inspector="true">
              <div className="gn-ds-side-inspector__head">
                <strong>{t('studio.schedules.inspector_title')}</strong>
                <span className={`gn-ds-badge gn-ds-badge--${selectedSchedule.enabled ? 'success' : 'neutral'}`}>
                  {selectedSchedule.enabled ? t('schedules.enabled') : t('schedules.disabled')}
                </span>
              </div>
              <dl className="gn-ds-kv-list">
                <div>
                  <dt>{t('schedules.task')}</dt>
                  <dd>{selectedSchedule.taskName}</dd>
                </div>
                <div>
                  <dt>{t('studio.schedules.expression')}</dt>
                  <dd className="gn-ds-mono">{selectedSchedule.expression}</dd>
                </div>
                <div>
                  <dt>{t('studio.schedules.timezone')}</dt>
                  <dd className="gn-ds-mono">{selectedSchedule.timezone || 'UTC'}</dd>
                </div>
                <div>
                  <dt>{t('schedules.next_run')}</dt>
                  <dd className="gn-ds-mono">
                    {selectedSchedule.nextRunAt
                      ? formatDataSyncTime(selectedSchedule.nextRunAt)
                      : '—'}
                  </dd>
                </div>
                <div>
                  <dt>{t('studio.schedules.latest_status')}</dt>
                  <dd>
                    {selectedSchedule.latestRun
                      ? t(`status.${selectedSchedule.latestRun.status}`)
                      : t('schedules.no_runs')}
                  </dd>
                </div>
              </dl>
              {selectedSchedule.latestRun?.errorSummary ? (
                <p className="gn-ds-side-inspector__note">
                  {selectedSchedule.latestRun.errorSummary}
                </p>
              ) : null}
            </aside>
          ) : null}
        </div>
      )}
    </section>
  );
};
