import React, { useEffect, useMemo, useRef, useState } from 'react';

import { DataSyncEventErrorDetails } from '../DataSyncEventErrorDetails';
import { hasRunEventError } from '../dataSyncEventErrors';
import type { DataSyncRunHistoryProps } from '../dataSyncRunHistoryTypes';
import { formatDataSyncTime } from '../dataSyncRunTime';
import { describeRunEvent, uniqueRunEvents } from '../dataSyncRunTimeline';
import type { DataSyncRunEvent } from '../model';
import type { DataSyncWorkbenchTranslate } from '../text';
import './DataSyncStudioVirtualLogTable.css';

const VIRTUAL_ROW_HEIGHT = 40;
const VIRTUAL_OVERSCAN = 10;
const DEFAULT_VIEWPORT_HEIGHT = 560;

export interface DataSyncStudioVirtualLogTableProps {
  events: DataSyncRunEvent[];
  t: DataSyncWorkbenchTranslate;
  history?: DataSyncRunHistoryProps;
  defaultOrder?: 'asc' | 'desc';
}

// Element Plus TableV2-inspired virtualized log table: smooth continuous scrolling over thousands
// of sync events with constant O(1) DOM rows, sticky header, quick filter, and bottom-docked bar.
export const DataSyncStudioVirtualLogTable: React.FC<DataSyncStudioVirtualLogTableProps> = ({
  events,
  t,
  history,
  defaultOrder = 'desc',
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);
  const [order, setOrder] = useState<'asc' | 'desc'>(defaultOrder);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const syncHeight = () => {
      if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
    };
    syncHeight();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(syncHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const prepared = useMemo(() => {
    const unique = uniqueRunEvents(events);
    const list = order === 'desc' ? [...unique].reverse() : unique;
    return list.map((event) => {
      const description = describeRunEvent(event, t);
      const isError = hasRunEventError(event);
      const title = isError ? t(`events.type.${event.type}`) : description.title;
      const meta = [description.scope, description.count].filter(Boolean).join(' · ');
      return {
        event,
        description,
        isError,
        title,
        meta,
        identity: `${event.runId}:${event.sequence}`,
        searchText: `#${event.sequence} ${title} ${description.type} ${meta} ${event.message}`.toLowerCase(),
      };
    });
  }, [events, order, t]);

  const errorCount = useMemo(
    () => prepared.reduce((sum, item) => sum + (item.isError ? 1 : 0), 0),
    [prepared],
  );

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    if (!errorsOnly && !needle) return prepared;
    return prepared.filter((item) => {
      if (errorsOnly && !item.isError) return false;
      if (needle && !item.searchText.includes(needle)) return false;
      return true;
    });
  }, [errorsOnly, keyword, prepared]);

  const totalCount = filtered.length;
  const visibleCount = Math.max(1, Math.ceil(viewportHeight / VIRTUAL_ROW_HEIGHT));
  const rawStart = Math.floor(scrollTop / VIRTUAL_ROW_HEIGHT) - VIRTUAL_OVERSCAN;
  const startIndex = Math.max(0, Math.min(rawStart, Math.max(0, totalCount - 1)));
  const endIndex = Math.min(totalCount, Math.max(0, Math.floor(scrollTop / VIRTUAL_ROW_HEIGHT)) + visibleCount + VIRTUAL_OVERSCAN);
  const topSpacerHeight = startIndex * VIRTUAL_ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalCount - endIndex) * VIRTUAL_ROW_HEIGHT);
  const visibleRows = filtered.slice(startIndex, endIndex);

  const scrollToTop = () => {
    setScrollTop(0);
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
  };

  const scrollToBottom = () => {
    const targetTop = Math.max(0, totalCount * VIRTUAL_ROW_HEIGHT - viewportHeight);
    setScrollTop(targetTop);
    if (viewportRef.current) viewportRef.current.scrollTop = targetTop;
  };

  const isFiltered = errorsOnly || keyword.trim().length > 0;

  return (
    <div className="gn-ds-vlog" data-studio-virtual-logs="true">
      <div className="gn-ds-vlog__header" role="row">
        <span>{t('studio.exec.col_seq')}</span>
        <span>{t('studio.exec.col_type')}</span>
        <span>{t('studio.exec.col_message')}</span>
        <span className="gn-ds-vlog__col-time">{t('studio.exec.col_time')}</span>
      </div>

      <div
        ref={viewportRef}
        className="gn-ds-vlog__viewport"
        data-studio-virtual-viewport="true"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        {totalCount === 0 ? (
          <div className="gn-ds-vlog__empty">
            {isFiltered ? t('studio.exec.empty_filtered') : t('events.empty')}
          </div>
        ) : (
          <div className="gn-ds-vlog__list" role="rowgroup">
            {topSpacerHeight > 0 ? (
              <div
                className="gn-ds-vlog__spacer"
                aria-hidden="true"
                style={{ height: `${topSpacerHeight}px` }}
              />
            ) : null}
            {visibleRows.map(({ event, description, isError, title, meta, identity }) => {
              const open = expanded === identity;
              return (
                <div
                  key={identity}
                  className="gn-ds-vlog__row-wrap"
                  data-event-sequence={event.sequence}
                  data-error={isError ? 'true' : 'false'}
                >
                  <div className="gn-ds-vlog__row" role="row">
                    <span className="gn-ds-vlog__seq gn-ds-mono">#{event.sequence}</span>
                    <span className="gn-ds-vlog__type">
                      <span className={`gn-ds-vlog__dot${isError ? ' gn-ds-vlog__dot--error' : ''}`} />
                      <span>{description.type}</span>
                    </span>
                    <div className="gn-ds-vlog__msg">
                      <strong className="gn-ds-vlog__title" title={title}>
                        {title}
                      </strong>
                      {meta ? (
                        <span className="gn-ds-vlog__meta gn-ds-mono" title={meta}>
                          {meta}
                        </span>
                      ) : null}
                      {isError && history ? (
                        <button
                          type="button"
                          className="gn-data-sync-link-button gn-ds-vlog__err-btn"
                          data-view-event-error={event.sequence}
                          aria-expanded={open}
                          onClick={() => setExpanded(open ? null : identity)}
                        >
                          {t(open ? 'event_errors.hide' : 'event_errors.view')}
                        </button>
                      ) : null}
                    </div>
                    <time className="gn-ds-vlog__time gn-ds-mono">
                      {formatDataSyncTime(event.createdAt)}
                    </time>
                  </div>
                  {open && isError && history ? (
                    <div className="gn-ds-vlog__error-expand">
                      <DataSyncEventErrorDetails event={event} history={history} />
                    </div>
                  ) : null}
                </div>
              );
            })}
            {bottomSpacerHeight > 0 ? (
              <div
                className="gn-ds-vlog__spacer"
                aria-hidden="true"
                style={{ height: `${bottomSpacerHeight}px` }}
              />
            ) : null}
          </div>
        )}
      </div>

      <div className="gn-ds-vlog__footer" data-studio-virtual-footer="true">
        <div className="gn-ds-vlog__footer-left">
          <button
            type="button"
            className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
            data-vlog-order={order}
            onClick={() => {
              setOrder((current) => (current === 'desc' ? 'asc' : 'desc'));
              scrollToTop();
            }}
          >
            {order === 'desc' ? t('studio.exec.order_desc') : t('studio.exec.order_asc')}
          </button>
          <button
            type="button"
            className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
            data-vlog-errors-only={errorsOnly ? 'true' : 'false'}
            data-active={errorsOnly ? 'true' : 'false'}
            onClick={() => {
              setErrorsOnly((current) => !current);
              scrollToTop();
            }}
          >
            {t('studio.exec.errors_only')}
            {errorCount > 0 ? (
              <span className="gn-ds-badge gn-ds-badge--danger">{errorCount}</span>
            ) : null}
          </button>
          <input
            type="search"
            className="gn-ds-input gn-ds-vlog__search"
            data-vlog-search="true"
            value={keyword}
            placeholder={t('studio.exec.filter_placeholder')}
            onChange={(event) => {
              setKeyword(event.target.value);
              scrollToTop();
            }}
          />
        </div>
        <div className="gn-ds-vlog__footer-right">
          <span className="gn-ds-vlog__count gn-ds-mono" data-vlog-count="true">
            {isFiltered
              ? t('studio.exec.count_filtered', {
                  shown: totalCount.toLocaleString(),
                  total: prepared.length.toLocaleString(),
                })
              : t('runs.total', { total: prepared.length.toLocaleString() })}
          </span>
          <button
            type="button"
            className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
            data-vlog-top="true"
            disabled={totalCount === 0}
            onClick={scrollToTop}
          >
            ↑ {t('studio.exec.scroll_top')}
          </button>
          <button
            type="button"
            className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
            data-vlog-bottom="true"
            disabled={totalCount === 0}
            onClick={scrollToBottom}
          >
            ↓ {t('studio.exec.scroll_bottom')}
          </button>
        </div>
      </div>
    </div>
  );
};
