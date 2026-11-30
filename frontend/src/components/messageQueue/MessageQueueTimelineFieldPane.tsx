import React from 'react';
import { Checkbox, Input } from 'antd';
import {
  MESSAGE_TIMELINE_MAX_FIELDS,
  messageTimelineFieldColor,
  type MessageTimelineField,
} from './messageQueueTimelineModel';
import type { MessageQueueTimelinePanelState } from './hooks/useMessageQueueTimelinePanelState';

type Translate = (key: string, params?: Record<string, string | number>) => string;

interface FieldRowProps {
  field: MessageTimelineField;
  selectedIndex: number;
  atLimit: boolean;
  darkMode: boolean;
  t: Translate;
  onToggle: (field: MessageTimelineField, checked: boolean) => void;
}

const FieldRow = ({
  field,
  selectedIndex,
  atLimit,
  darkMode,
  t,
  onToggle,
}: FieldRowProps) => {
  const selected = selectedIndex >= 0;
  return (
    <label
      className={`gn-mq-timeline-field${selected ? ' is-selected' : ''}${atLimit ? ' is-disabled' : ''}`}
    >
      <Checkbox
        checked={selected}
        disabled={atLimit}
        onChange={(event) => onToggle(field, event.target.checked)}
      />
      <span
        className="gn-mq-timeline-field-color"
        style={{
          background: selected
            ? messageTimelineFieldColor(selectedIndex, darkMode)
            : 'transparent',
        }}
      />
      <span className="gn-mq-timeline-field-copy">
        <strong>{field.label}</strong>
        <code title={field.path}>{field.path}</code>
      </span>
      <span className="gn-mq-timeline-field-count">
        {t('message_queue_workbench.timeline.field.sample_count', { count: field.sampleCount })}
      </span>
    </label>
  );
};

interface SelectedChipsProps {
  fields: MessageTimelineField[];
  selectedFieldIDs: string[];
  darkMode: boolean;
  t: Translate;
  onToggle: (field: MessageTimelineField, checked: boolean) => void;
  onClear: () => void;
}

const SelectedChips = ({
  fields,
  selectedFieldIDs,
  darkMode,
  t,
  onToggle,
  onClear,
}: SelectedChipsProps) => (
  <div className="gn-mq-timeline-chips">
    {fields.length === 0 ? (
      <span className="gn-mq-timeline-chips-empty">
        {t('message_queue_workbench.timeline.field.none_selected')}
      </span>
    ) : fields.map((field) => {
      const index = selectedFieldIDs.indexOf(field.id);
      return (
        <span
          key={field.id}
          className="gn-mq-timeline-chip"
          style={{
            '--gn-mq-timeline-field-color': messageTimelineFieldColor(index, darkMode),
          } as React.CSSProperties}
        >
          <i />
          <span title={field.path}>{field.label}</span>
          <button
            type="button"
            aria-label={t('message_queue_workbench.timeline.field.remove', { field: field.label })}
            onClick={() => onToggle(field, false)}
          >
            ×
          </button>
        </span>
      );
    })}
    {fields.length > 0 ? (
      <button type="button" className="gn-mq-timeline-clear" onClick={onClear}>
        {t('message_queue_workbench.timeline.field.clear')}
      </button>
    ) : null}
  </div>
);

export interface MessageQueueTimelineFieldPaneProps {
  state: MessageQueueTimelinePanelState;
  t: Translate;
}

export const MessageQueueTimelineFieldPane = ({
  state,
  t,
}: MessageQueueTimelineFieldPaneProps) => {
  const {
    analysis,
    searchText,
    setSearchText,
    selectedFieldIDs,
    selectedFields,
    visibleFields,
    darkMode,
    toggleField,
    clearSelection,
  } = state;

  return (
    <aside className="gn-mq-timeline-fields-pane">
      <div className="gn-mq-timeline-fields-head">
        <strong>{t('message_queue_workbench.timeline.field.title')}</strong>
        <span>
          {t('message_queue_workbench.timeline.field.count', {
            selected: selectedFieldIDs.length,
            max: MESSAGE_TIMELINE_MAX_FIELDS,
          })}
        </span>
      </div>
      <p className="gn-mq-timeline-fields-hint">
        {t('message_queue_workbench.timeline.field.hint')}
      </p>
      <p className="gn-mq-timeline-fields-limit">
        {t('message_queue_workbench.timeline.field.limit', { max: MESSAGE_TIMELINE_MAX_FIELDS })}
        {analysis.fieldsTruncated ? ` ${t('message_queue_workbench.timeline.field.truncated')}` : ''}
      </p>
      <Input.Search
        allowClear
        size="small"
        value={searchText}
        onChange={(event) => setSearchText(event.target.value)}
        placeholder={t('message_queue_workbench.timeline.field.search_placeholder')}
      />
      <SelectedChips
        fields={selectedFields}
        selectedFieldIDs={selectedFieldIDs}
        darkMode={darkMode}
        t={t}
        onToggle={toggleField}
        onClear={clearSelection}
      />
      <div className="gn-mq-timeline-field-list">
        {visibleFields.length === 0 ? (
          <p className="gn-mq-timeline-fields-empty">
            {t('message_queue_workbench.timeline.field.no_match')}
          </p>
        ) : visibleFields.map((field) => (
          <FieldRow
            key={field.id}
            field={field}
            selectedIndex={selectedFieldIDs.indexOf(field.id)}
            atLimit={!selectedFieldIDs.includes(field.id)
              && selectedFieldIDs.length >= MESSAGE_TIMELINE_MAX_FIELDS}
            darkMode={darkMode}
            t={t}
            onToggle={toggleField}
          />
        ))}
      </div>
    </aside>
  );
};
