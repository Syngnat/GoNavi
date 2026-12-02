import React from 'react';
import { Modal } from 'antd';
import type { WorkbenchMessage } from './messageQueueWorkbenchModel';
import { MessageQueueTimelinePanel } from './MessageQueueTimelinePanel';

type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface MessageQueueTimelineModalProps {
  messages: WorkbenchMessage[];
  scopeLabel: string;
  t: Translate;
  onClose: () => void;
}

export const MessageQueueTimelineModal = ({
  messages,
  scopeLabel,
  t,
  onClose,
}: MessageQueueTimelineModalProps) => (
  <Modal
    open
    footer={null}
    title={t('message_queue_workbench.timeline.title')}
    width="min(96vw, 1480px)"
    style={{ top: 24 }}
    styles={{ body: { padding: 0 } }}
    rootClassName="gn-mq-timeline-modal"
    onCancel={onClose}
  >
    <MessageQueueTimelinePanel
      messages={messages}
      scopeLabel={scopeLabel}
      t={t}
    />
  </Modal>
);
