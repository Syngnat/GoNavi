import {
  hasMessagePayload,
  rowPayload,
  rowTimestampMillis,
  type WorkbenchMessage,
} from './messageQueueWorkbenchModel';

export const MESSAGE_TIMELINE_MAX_FIELDS = 8;
export const MESSAGE_TIMELINE_DEFAULT_FIELDS = 2;

const MAX_PAYLOAD_CHARS = 512 << 10;
const MAX_DEPTH = 12;
const MAX_ARRAY_ITEMS = 64;
const MAX_OBJECT_KEYS = 4096;
const MAX_DISCOVERED_FIELDS = 512;
const MAX_NUMERIC_VALUES_PER_MESSAGE = MAX_DISCOVERED_FIELDS + 1;
const NUMERIC_STRING_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const ARRAY_INDEX_PATTERN = /^\d+$/;

const LIGHT_FIELD_COLORS = [
  '#2a78d6',
  '#eb6834',
  '#1baf7a',
  '#eda100',
  '#e87ba4',
  '#008300',
  '#4a3aa7',
  '#e34948',
];

const DARK_FIELD_COLORS = [
  '#3987e5',
  '#d95926',
  '#199e70',
  '#c98500',
  '#d55181',
  '#008300',
  '#9085e9',
  '#e66767',
];

export interface MessageTimelineField {
  id: string;
  path: string;
  label: string;
  sampleCount: number;
}

export interface MessageTimelinePoint {
  timestamp: number;
  order: number;
  values: Record<string, number>;
}

export interface MessageTimelineAnalysis {
  fields: MessageTimelineField[];
  points: MessageTimelinePoint[];
  totalMessages: number;
  messagesWithoutPayload: number;
  invalidPayloads: number;
  messagesWithoutNumbers: number;
  fieldsTruncated: boolean;
}

export type MessageTimelineParsedMessage =
  | { kind: 'missing' }
  | { kind: 'invalid' }
  | { kind: 'no_numbers' }
  | { kind: 'numbers'; timestamp: number; values: Record<string, number> };

export type MessageTimelineAnalysisCache = WeakMap<object, MessageTimelineParsedMessage>;

export interface MessageTimelineSeries {
  field: MessageTimelineField;
  points: Array<{ timestamp: number; value: number }>;
  min: number;
  max: number;
  current: number;
}

export interface MessageTimelineRange {
  start: number;
  end: number;
  pointCount: number;
}

const escapePointerSegment = (segment: string): string => (
  segment.replace(/~/g, '~0').replace(/\//g, '~1')
);

const fieldID = (segments: string[]): string => (
  segments.map((segment) => `/${escapePointerSegment(segment)}`).join('')
);

const displayPath = (segments: string[]): string => segments.reduce((path, segment) => {
  if (ARRAY_INDEX_PATTERN.test(segment)) return `${path}[${segment}]`;
  return path ? `${path}.${segment}` : segment;
}, '');

const fieldLabel = (segments: string[]): string => {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    if (!ARRAY_INDEX_PATTERN.test(segments[index])) return segments[index];
  }
  return segments[segments.length - 1] || '';
};

const numericValue = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!NUMERIC_STRING_PATTERN.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
};

const collectNumericValues = (
  value: unknown,
  segments: string[],
  output: Map<string, number>,
  seen: WeakSet<object>,
  depth: number,
): void => {
  if (output.size >= MAX_NUMERIC_VALUES_PER_MESSAGE) return;
  if (depth > MAX_DEPTH) return;
  const scalar = numericValue(value);
  if (scalar !== null && segments.length > 0) {
    const id = fieldID(segments);
    if (!output.has(id)) output.set(id, scalar);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);

  if (Array.isArray(value)) {
    value.slice(0, MAX_ARRAY_ITEMS).forEach((item, index) => {
      collectNumericValues(item, [...segments, String(index)], output, seen, depth + 1);
    });
    return;
  }

  Object.entries(value as Record<string, unknown>)
    .slice(0, MAX_OBJECT_KEYS)
    .forEach(([key, child]) => {
      collectNumericValues(child, [...segments, key], output, seen, depth + 1);
    });
};

const parsePayload = (
  row: Record<string, any>,
): { ok: true; value: unknown } | { ok: false; missing: boolean } => {
  if (!hasMessagePayload(row)) return { ok: false, missing: true };
  const payload = rowPayload(row);
  if (typeof payload !== 'string') {
    return payload === null || payload === undefined
      ? { ok: false, missing: false }
      : { ok: true, value: payload };
  }
  const text = payload.trim();
  if (!text || text.length > MAX_PAYLOAD_CHARS) return { ok: false, missing: false };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, missing: false };
  }
};

const parseMessageTimelineValues = (
  message: WorkbenchMessage,
): MessageTimelineParsedMessage => {
  const parsed = parsePayload(message.row);
  if (!parsed.ok) return { kind: parsed.missing ? 'missing' : 'invalid' };
  if (parsed.value === null || typeof parsed.value !== 'object') {
    return { kind: 'no_numbers' };
  }
  const values = new Map<string, number>();
  collectNumericValues(parsed.value, [], values, new WeakSet<object>(), 0);
  if (values.size === 0) return { kind: 'no_numbers' };
  return {
    kind: 'numbers',
    timestamp: rowTimestampMillis(message.row, message.receivedAt),
    values: Object.fromEntries(values),
  };
};

/**
 * Extracts numeric leaves from message payloads. JSON strings and already
 * decoded objects share one path format, so the same field stays comparable
 * across transports.
 */
export const analyzeMessageTimeline = (
  messages: readonly WorkbenchMessage[],
  cache: MessageTimelineAnalysisCache = new WeakMap<object, MessageTimelineParsedMessage>(),
): MessageTimelineAnalysis => {
  const fieldMap = new Map<string, MessageTimelineField>();
  const points: MessageTimelinePoint[] = [];
  let messagesWithoutPayload = 0;
  let invalidPayloads = 0;
  let messagesWithoutNumbers = 0;
  let fieldsTruncated = false;

  // Walk newest to oldest so the field cap favors what the user just received.
  for (let order = messages.length - 1; order >= 0; order -= 1) {
    const message = messages[order];
    let parsed = cache.get(message);
    if (!parsed) {
      parsed = parseMessageTimelineValues(message);
      cache.set(message, parsed);
    }
    if (parsed.kind === 'missing') {
      messagesWithoutPayload += 1;
      continue;
    }
    if (parsed.kind === 'invalid') {
      invalidPayloads += 1;
      continue;
    }
    if (parsed.kind === 'no_numbers') {
      messagesWithoutNumbers += 1;
      continue;
    }

    const storedValues: Record<string, number> = {};
    Object.entries(parsed.values).forEach(([id, value]) => {
      const existing = fieldMap.get(id);
      if (!existing) {
        if (fieldMap.size >= MAX_DISCOVERED_FIELDS) {
          fieldsTruncated = true;
          return;
        }
        const segments = id
          .slice(1)
          .split('/')
          .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
        fieldMap.set(id, {
          id,
          path: displayPath(segments),
          label: fieldLabel(segments),
          sampleCount: 1,
        });
      } else {
        existing.sampleCount += 1;
      }
      storedValues[id] = value;
    });
    if (Object.keys(storedValues).length === 0) {
      messagesWithoutNumbers += 1;
      continue;
    }
    points.push({
      timestamp: parsed.timestamp,
      order,
      values: storedValues,
    });
  }

  points.sort((left, right) => left.timestamp - right.timestamp || left.order - right.order);
  const fields = Array.from(fieldMap.values()).sort((left, right) => (
    right.sampleCount - left.sampleCount || left.path.localeCompare(right.path)
  ));

  return {
    fields,
    points,
    totalMessages: messages.length,
    messagesWithoutPayload,
    invalidPayloads,
    messagesWithoutNumbers,
    fieldsTruncated,
  };
};

export const buildMessageTimelineSeries = (
  analysis: MessageTimelineAnalysis,
  selectedFieldIDs: readonly string[],
): MessageTimelineSeries[] => {
  const fieldByID = new Map(analysis.fields.map((field) => [field.id, field]));
  return selectedFieldIDs.flatMap((id) => {
    const field = fieldByID.get(id);
    if (!field) return [];
    const points: MessageTimelineSeries['points'] = [];
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    let current = 0;
    analysis.points.forEach((point) => {
      const value = point.values[field.id];
      if (typeof value !== 'number') return;
      points.push({ timestamp: point.timestamp, value });
      min = Math.min(min, value);
      max = Math.max(max, value);
      current = value;
    });
    if (points.length === 0) return [];
    return [{ field, points, min, max, current }];
  });
};

export const resolveMessageTimelineRange = (
  series: readonly MessageTimelineSeries[],
  fallbackPoints: readonly MessageTimelinePoint[],
): MessageTimelineRange | null => {
  const timestamps = new Set<number>();
  series.forEach((item) => item.points.forEach((point) => timestamps.add(point.timestamp)));
  if (timestamps.size === 0) {
    fallbackPoints.forEach((point) => timestamps.add(point.timestamp));
  }
  if (timestamps.size === 0) return null;
  const ordered = Array.from(timestamps).sort((left, right) => left - right);
  return {
    start: ordered[0],
    end: ordered[ordered.length - 1],
    pointCount: ordered.length,
  };
};

export const messageTimelineDomain = (
  range: MessageTimelineRange,
): [number, number] => {
  if (range.start !== range.end) return [range.start, range.end];
  return [range.start - 500, range.end + 500];
};

export const messageTimelineFieldColor = (index: number, darkMode: boolean): string => {
  const palette = darkMode ? DARK_FIELD_COLORS : LIGHT_FIELD_COLORS;
  return palette[index % palette.length];
};

const pad = (value: number): string => String(value).padStart(2, '0');

export const formatMessageTimelineClock = (
  timestamp: number,
  includeMilliseconds = false,
): string => {
  const date = new Date(timestamp);
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return includeMilliseconds ? `${clock}.${String(date.getMilliseconds()).padStart(3, '0')}` : clock;
};

export const messageTimelineRangeSpansDays = (range: MessageTimelineRange): boolean => {
  const start = new Date(range.start);
  const end = new Date(range.end);
  return start.getFullYear() !== end.getFullYear()
    || start.getMonth() !== end.getMonth()
    || start.getDate() !== end.getDate();
};

export const formatMessageTimelineAxisTime = (
  timestamp: number,
  includeDate: boolean,
): string => {
  const clock = formatMessageTimelineClock(timestamp);
  if (!includeDate) return clock;
  const date = new Date(timestamp);
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${clock}`;
};

export const formatMessageTimelineDateTime = (timestamp: number): string => {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    + `.${String(date.getMilliseconds()).padStart(3, '0')}`;
};
