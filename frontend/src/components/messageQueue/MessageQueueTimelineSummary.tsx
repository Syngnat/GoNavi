import React from 'react';
import {
  formatMessageTimelineClock,
  formatMessageTimelineDateTime,
  messageTimelineFieldColor,
  messageTimelineRangeSpansDays,
} from './messageQueueTimelineModel';
import type { MessageQueueTimelinePanelState } from './hooks/useMessageQueueTimelinePanelState';

type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface MessageQueueTimelineSummaryProps {
  state: MessageQueueTimelinePanelState;
  scopeLabel: string;
  t: Translate;
}

const valueFormatter = new Intl.NumberFormat(undefined, {
  maximumSignificantDigits: 6,
});

export const MessageQueueTimelineSummary = ({
  state,
  scopeLabel,
  t,
}: MessageQueueTimelineSummaryProps) => {
  const { analysis, series, range, darkMode } = state;
  const rangeSpansDays = range ? messageTimelineRangeSpansDays(range) : false;
  const rangeEndpoint = (timestamp: number): string => (
    rangeSpansDays
      ? formatMessageTimelineDateTime(timestamp)
      : formatMessageTimelineClock(timestamp, true)
  );

  return (
    <header className="gn-mq-timeline-summary">
      <div className="gn-mq-timeline-summary-scope">
        <span className="gn-mq-timeline-scope-mark" aria-hidden="true" />
        <strong title={scopeLabel}>{scopeLabel}</strong>
        {range ? (
          <>
            <code>
              {t('message_queue_workbench.timeline.summary.range', {
                start: rangeEndpoint(range.start),
                end: rangeEndpoint(range.end),
              })}
            </code>
            <span>
              {t('message_queue_workbench.timeline.summary.points', {
                count: range.pointCount,
              })}
            </span>
          </>
        ) : (
          <span>
            {t('message_queue_workbench.timeline.summary.analyzed', {
              count: analysis.totalMessages,
            })}
          </span>
        )}
      </div>
      {series.length > 0 ? (
        <div className="gn-mq-timeline-legend">
          {series.map((item, index) => (
            <span key={item.field.id} title={item.field.path}>
              <i style={{ background: messageTimelineFieldColor(index, darkMode) }} />
              <strong>{item.field.label}</strong>
              <em>{valueFormatter.format(item.current)}</em>
            </span>
          ))}
        </div>
      ) : null}
    </header>
  );
};
