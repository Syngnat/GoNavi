import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../../store';
import type { WorkbenchMessage } from '../messageQueueWorkbenchModel';
import {
  analyzeMessageTimeline,
  buildMessageTimelineSeries,
  MESSAGE_TIMELINE_DEFAULT_FIELDS,
  MESSAGE_TIMELINE_MAX_FIELDS,
  resolveMessageTimelineRange,
  type MessageTimelineAnalysisCache,
  type MessageTimelineField,
} from '../messageQueueTimelineModel';

export interface UseMessageQueueTimelinePanelStateInput {
  messages: WorkbenchMessage[];
}

export const useMessageQueueTimelinePanelState = ({
  messages,
}: UseMessageQueueTimelinePanelStateInput) => {
  const darkMode = useStore((state) => state.theme === 'dark');
  const [searchText, setSearchText] = useState('');
  const [selectedFieldIDs, setSelectedFieldIDs] = useState<string[]>([]);
  const autoSelectedRef = useRef(false);
  const analysisCacheRef = useRef<MessageTimelineAnalysisCache>(new WeakMap());
  const analysis = useMemo(
    () => analyzeMessageTimeline(messages, analysisCacheRef.current),
    [messages],
  );

  useEffect(() => {
    if (messages.length === 0) autoSelectedRef.current = false;
  }, [messages.length]);

  useEffect(() => {
    if (autoSelectedRef.current || analysis.fields.length === 0) return;
    autoSelectedRef.current = true;
    setSelectedFieldIDs(
      analysis.fields
        .slice(0, MESSAGE_TIMELINE_DEFAULT_FIELDS)
        .map((field) => field.id),
    );
  }, [analysis.fields]);

  useEffect(() => {
    const available = new Set(analysis.fields.map((field) => field.id));
    setSelectedFieldIDs((current) => {
      const next = current.filter((id) => available.has(id));
      return next.length === current.length ? current : next;
    });
  }, [analysis.fields]);

  const fieldByID = useMemo(
    () => new Map(analysis.fields.map((field) => [field.id, field])),
    [analysis.fields],
  );
  const selectedFields = selectedFieldIDs.flatMap((id) => {
    const field = fieldByID.get(id);
    return field ? [field] : [];
  });
  const series = useMemo(
    () => buildMessageTimelineSeries(analysis, selectedFieldIDs),
    [analysis, selectedFieldIDs],
  );
  const range = useMemo(
    () => resolveMessageTimelineRange(series, analysis.points),
    [analysis.points, series],
  );
  const visibleFields = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    if (!query) return analysis.fields;
    return analysis.fields.filter((field) => (
      field.label.toLowerCase().includes(query)
      || field.path.toLowerCase().includes(query)
    ));
  }, [analysis.fields, searchText]);

  const toggleField = (field: MessageTimelineField, checked: boolean) => {
    setSelectedFieldIDs((current) => {
      if (!checked) return current.filter((id) => id !== field.id);
      if (current.includes(field.id) || current.length >= MESSAGE_TIMELINE_MAX_FIELDS) {
        return current;
      }
      return [...current, field.id];
    });
  };

  return {
    darkMode,
    analysis,
    searchText,
    setSearchText,
    selectedFieldIDs,
    selectedFields,
    visibleFields,
    series,
    range,
    toggleField,
    clearSelection: () => setSelectedFieldIDs([]),
  };
};

export type MessageQueueTimelinePanelState = ReturnType<typeof useMessageQueueTimelinePanelState>;
