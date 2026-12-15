import React, { useEffect, useMemo, useState } from 'react';
import { formatDataSyncTime } from './dataSyncRunTime';
import { describeRunEvent, runEventPage, uniqueRunEvents } from './dataSyncRunTimeline';
import type { DataSyncRunEvent } from './model';
import type { DataSyncRunHistoryProps } from './dataSyncRunHistoryTypes';
import { hasRunEventError } from './dataSyncEventErrors';
import { DataSyncEventErrorDetails } from './DataSyncEventErrorDetails';
import type { DataSyncWorkbenchTranslate } from './text';

const TIMELINE_PAGE_SIZES = [20, 50, 100, 200, 500] as const;

export const RunEventTimeline: React.FC<{
  events: DataSyncRunEvent[];
  t: DataSyncWorkbenchTranslate;
  history?: DataSyncRunHistoryProps;
  defaultOrder?: 'asc' | 'desc';
  defaultPageSize?: number;
}> = ({ events, t, history, defaultOrder = 'asc', defaultPageSize = 20 }) => {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [order, setOrder] = useState<'asc' | 'desc'>(defaultOrder);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const unique = useMemo(() => uniqueRunEvents(events), [events]);
  const ordered = useMemo(
    () => (order === 'desc' ? [...unique].reverse() : unique),
    [order, unique],
  );
  const visible = runEventPage(ordered, page, pageSize);
  const [jumpInput, setJumpInput] = useState(String(visible.page));

  useEffect(() => {
    setJumpInput(String(visible.page));
  }, [visible.page]);

  const commitPageJump = () => {
    const parsed = Number.parseInt(jumpInput.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setJumpInput(String(visible.page));
      return;
    }
    const clamped = Math.min(Math.max(1, parsed), visible.pages);
    setPage(clamped);
    setJumpInput(String(clamped));
  };

  return <>
    <ol className="gn-data-sync-run-events__timeline">
      {visible.events.map((event) => {
        const description = describeRunEvent(event, t);
        const error = hasRunEventError(event);
        const identity = `${event.runId}:${event.sequence}`;
        const open = expanded === identity;
        return <li key={`${event.runId}:${event.sequence}`} data-event-sequence={event.sequence}>
          <div className="gn-data-sync-run-events__marker" aria-hidden="true" />
          <div className="gn-data-sync-run-events__content">
            <header><strong>{error ? t(`events.type.${event.type}`) : description.title}</strong><time>{formatDataSyncTime(event.createdAt)}</time></header>
            <p className="gn-data-sync-run-events__meta">
              {[`#${event.sequence}`, description.type, description.scope, description.count].filter(Boolean).join(' · ')}
            </p>
            {error && history ? <>
              <button type="button" className="gn-data-sync-link-button" data-view-event-error={event.sequence}
                aria-expanded={open} onClick={() => setExpanded(open ? null : identity)}>
                {t(open ? 'event_errors.hide' : 'event_errors.view')}
              </button>
              {open ? <DataSyncEventErrorDetails event={event} history={history} /> : null}
            </> : null}
          </div>
        </li>;
      })}
    </ol>
    <nav className="gn-data-sync-run-pagination" aria-label={t('events.title')}>
      <div className="gn-data-sync-run-pagination__summary">
        <button
          type="button"
          className="gn-data-sync-button"
          data-timeline-order={order}
          onClick={() => {
            setOrder((current) => (current === 'desc' ? 'asc' : 'desc'));
            setPage(1);
          }}
        >
          {order === 'desc' ? t('studio.exec.order_desc') : t('studio.exec.order_asc')}
        </button>
        <span>{t('studio.exec.page_of', { page: visible.page, pages: visible.pages })}</span>
        <span>{t('runs.total', { total: visible.total })}</span>
      </div>
      <label className="gn-data-sync-run-pagination__size">
        <span>{t('runs.page_size')}</span>
        <select className="gn-data-sync-control" value={pageSize} onChange={(event) => {
          setPageSize(Number(event.target.value));
          setPage(1);
        }}>
          {TIMELINE_PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
        </select>
      </label>
      <button type="button" className="gn-data-sync-button" data-timeline-first="true" disabled={visible.page === 1}
        onClick={() => setPage(1)}>{t('studio.exec.first_page')}</button>
      <button type="button" className="gn-data-sync-button" disabled={visible.page === 1}
        onClick={() => setPage(visible.page - 1)}>{t('runs.previous_page')}</button>
      <label className="gn-data-sync-run-pagination__jump">
        <span>{t('studio.exec.jump_to')}</span>
        <input
          type="number"
          min={1}
          max={visible.pages}
          className="gn-data-sync-control gn-data-sync-run-pagination__jump-input"
          data-timeline-jump-input="true"
          value={jumpInput}
          onChange={(event) => setJumpInput(event.target.value)}
          onBlur={commitPageJump}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitPageJump();
            }
          }}
        />
      </label>
      <button type="button" className="gn-data-sync-button" disabled={visible.page === visible.pages}
        onClick={() => setPage(visible.page + 1)}>{t('runs.next_page')}</button>
      <button type="button" className="gn-data-sync-button" data-timeline-last="true" disabled={visible.page === visible.pages}
        onClick={() => setPage(visible.pages)}>{t('studio.exec.last_page')}</button>
    </nav>
  </>;
};
