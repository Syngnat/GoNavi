import React from 'react';
import { Empty } from 'antd';
import type { WorkbenchMessage } from './messageQueueWorkbenchModel';
import {
  useMessageQueueTimelinePanelState,
  type MessageQueueTimelinePanelState,
} from './hooks/useMessageQueueTimelinePanelState';
import { MessageQueueTimelineFieldPane } from './MessageQueueTimelineFieldPane';
import { MessageQueueTimelineSummary } from './MessageQueueTimelineSummary';
import { MessageQueueTimelineCharts } from './MessageQueueTimelineCharts';
import '../../styles/message-queue-timeline.css';

type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface MessageQueueTimelinePanelProps {
  messages: WorkbenchMessage[];
  scopeLabel: string;
  t: Translate;
}

const EmptyState = ({ title, hint }: { title: string; hint: string }) => (
  <div className="gn-mq-timeline-empty">
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={title} />
    <p>{hint}</p>
  </div>
);

const TimelineBody = ({
  messages,
  state,
  t,
}: {
  messages: WorkbenchMessage[];
  state: MessageQueueTimelinePanelState;
  t: Translate;
}) => {
  if (messages.length === 0) {
    return (
      <EmptyState
        title={t('message_queue_workbench.timeline.empty.no_messages')}
        hint={t('message_queue_workbench.timeline.empty.no_messages_hint')}
      />
    );
  }
  if (state.analysis.fields.length === 0) {
    return (
      <EmptyState
        title={t('message_queue_workbench.timeline.empty.no_fields')}
        hint={t('message_queue_workbench.timeline.empty.no_fields_hint')}
      />
    );
  }
  if (state.series.length === 0 || !state.range) {
    return (
      <EmptyState
        title={t('message_queue_workbench.timeline.empty.no_selection')}
        hint={t('message_queue_workbench.timeline.empty.no_selection_hint')}
      />
    );
  }
  return (
    <MessageQueueTimelineCharts
      series={state.series}
      range={state.range}
      darkMode={state.darkMode}
      t={t}
    />
  );
};

const TimelineNotices = ({
  state,
  t,
}: {
  state: MessageQueueTimelinePanelState;
  t: Translate;
}) => (
  <>
    {state.analysis.messagesWithoutPayload > 0 ? (
      <div className="gn-mq-timeline-notice" role="status">
        {t('message_queue_workbench.timeline.notice.missing_payload', {
          count: state.analysis.messagesWithoutPayload,
        })}
      </div>
    ) : null}
    {state.analysis.invalidPayloads > 0 ? (
      <div className="gn-mq-timeline-notice" role="status">
        {t('message_queue_workbench.timeline.notice.invalid_payload', {
          count: state.analysis.invalidPayloads,
        })}
      </div>
    ) : null}
  </>
);

export const MessageQueueTimelinePanel = ({
  messages,
  scopeLabel,
  t,
}: MessageQueueTimelinePanelProps) => {
  const state = useMessageQueueTimelinePanelState({ messages });
  return (
    <div className="gn-mq-timeline">
      <MessageQueueTimelineFieldPane state={state} t={t} />
      <section className="gn-mq-timeline-main">
        <MessageQueueTimelineSummary state={state} scopeLabel={scopeLabel} t={t} />
        <TimelineNotices state={state} t={t} />
        <div className="gn-mq-timeline-body">
          <TimelineBody messages={messages} state={state} t={t} />
        </div>
      </section>
    </div>
  );
};
