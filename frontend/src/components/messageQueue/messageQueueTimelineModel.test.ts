import { describe, expect, it } from 'vitest';
import type { WorkbenchMessage } from './messageQueueWorkbenchModel';
import {
  analyzeMessageTimeline,
  buildMessageTimelineSeries,
  formatMessageTimelineAxisTime,
  formatMessageTimelineClock,
  messageTimelineDomain,
  messageTimelineRangeSpansDays,
  resolveMessageTimelineRange,
  type MessageTimelineAnalysisCache,
} from './messageQueueTimelineModel';

const message = (
  id: string,
  row: Record<string, unknown>,
  receivedAt = 1_700_000_000_000,
): WorkbenchMessage => ({
  id,
  direction: 'received',
  destination: 'devices/test',
  receivedAt,
  preview: '',
  row,
});

describe('message timeline analysis', () => {
  it('extracts nested numeric fields from JSON strings and decoded payloads', () => {
    const analysis = analyzeMessageTimeline([
      message('m1', {
        received_at: 1_700_000_000_000,
        payload: JSON.stringify({
          data: { value: { weight: 9.5, suction: 0, name: 'A' } },
        }),
      }),
      message('m2', {
        received_at: 1_700_000_001_000,
        payload: {
          data: { value: { weight: '10.25', suction: 1, enabled: true } },
        },
      }),
    ]);

    expect(analysis.totalMessages).toBe(2);
    expect(analysis.fields.map((field) => field.path)).toEqual([
      'data.value.suction',
      'data.value.weight',
    ]);
    expect(analysis.fields.map((field) => field.sampleCount)).toEqual([2, 2]);
    expect(analysis.messagesWithoutPayload).toBe(0);
    expect(analysis.invalidPayloads).toBe(0);

    const weight = analysis.fields.find((field) => field.path === 'data.value.weight');
    expect(weight).toBeTruthy();
    const [series] = buildMessageTimelineSeries(analysis, [weight!.id]);
    expect(series.points).toEqual([
      { timestamp: 1_700_000_000_000, value: 9.5 },
      { timestamp: 1_700_000_001_000, value: 10.25 },
    ]);
    expect(series).toMatchObject({ min: 9.5, max: 10.25, current: 10.25 });
  });

  it('sorts samples by message time and falls back to the local receive time', () => {
    const fallbackTimestamp = Date.UTC(2026, 10, 30, 10, 0, 1);
    const analysis = analyzeMessageTimeline([
      message('late', { timestamp: '2026-11-30T10:00:02Z', payload: '{"v":2}' }),
      message('fallback', { payload: '{"v":1}' }, fallbackTimestamp),
      message('early', { timestamp: '2026-11-30T10:00:00Z', payload: '{"v":0}' }),
    ]);
    const field = analysis.fields.find((candidate) => candidate.path === 'v');
    expect(field).toBeTruthy();
    const [series] = buildMessageTimelineSeries(analysis, [field!.id]);

    expect(series.points.map((point) => point.value)).toEqual([0, 1, 2]);
    expect(series.points[0].timestamp).toBeLessThan(series.points[1].timestamp);
    expect(series.points[1].timestamp).toBe(fallbackTimestamp);
  });

  it('keeps array indices distinct and preserves dots inside property names', () => {
    const analysis = analyzeMessageTimeline([
      message('m1', {
        payload: JSON.stringify({
          samples: [{ rpm: 100 }, { rpm: 120 }],
          'sensor.value': { temp: 21.5 },
        }),
      }),
    ]);

    expect(analysis.fields.map((field) => field.path)).toEqual([
      'samples[0].rpm',
      'samples[1].rpm',
      'sensor.value.temp',
    ]);
    expect(new Set(analysis.fields.map((field) => field.id)).size).toBe(3);
  });

  it('counts messages that cannot contribute payload values', () => {
    const analysis = analyzeMessageTimeline([
      message('metadata', { topic: 'devices/test', offset: 1 }),
      message('invalid', { payload: 'not-json' }),
      message('text', { payload: '{"name":"A"}' }),
    ]);

    expect(analysis.fields).toHaveLength(0);
    expect(analysis.messagesWithoutPayload).toBe(1);
    expect(analysis.invalidPayloads).toBe(1);
    expect(analysis.messagesWithoutNumbers).toBe(1);
  });

  it('caps discovered fields and reports truncation', () => {
    const payload = Object.fromEntries(
      Array.from({ length: 513 }, (_, index) => [`field${String(index).padStart(3, '0')}`, index]),
    );
    const analysis = analyzeMessageTimeline([
      message('wide', { payload: JSON.stringify(payload) }, 1_700_000_000_000),
    ]);

    expect(analysis.fields).toHaveLength(512);
    expect(analysis.fieldsTruncated).toBe(true);
    expect(analysis.fields.some((field) => field.path === 'field512')).toBe(false);
  });

  it('recomputes a message when its metadata-only row gains a payload', () => {
    const cache: MessageTimelineAnalysisCache = new WeakMap();
    const metadataOnly = message('kafka-row', {
      timestamp: '2026-11-30T10:00:00Z',
      partition: 0,
      offset: 7,
    });
    expect(analyzeMessageTimeline([metadataOnly], cache).fields).toHaveLength(0);

    const hydrated = {
      ...metadataOnly,
      row: {
        ...metadataOnly.row,
        value: { rpm: 1200 },
      },
    };
    const analysis = analyzeMessageTimeline([hydrated], cache);
    expect(analysis.fields.map((field) => field.path)).toEqual(['rpm']);
    const [series] = buildMessageTimelineSeries(analysis, [analysis.fields[0].id]);
    expect(series.points[0].value).toBe(1200);
  });
});

describe('message timeline presentation', () => {
  it('resolves the shared range from the selected series', () => {
    const start = 1_700_000_000_000;
    const end = start + 1_000;
    const analysis = analyzeMessageTimeline([
      message('m1', { received_at: start, payload: '{"a":1,"b":2}' }),
      message('m2', { received_at: end, payload: '{"a":3}' }),
    ]);
    const [a, b] = analysis.fields;
    const series = buildMessageTimelineSeries(analysis, [b.id, a.id]);
    expect(resolveMessageTimelineRange(series, analysis.points)).toEqual({
      start,
      end,
      pointCount: 2,
    });
    expect(messageTimelineDomain({ start, end, pointCount: 2 })).toEqual([start, end]);
    expect(messageTimelineDomain({ start: 1_000, end: 1_000, pointCount: 1 })).toEqual([500, 1_500]);
  });

  it('formats clocks with optional milliseconds', () => {
    const timestamp = new Date(2026, 10, 30, 9, 8, 7, 46).getTime();
    expect(formatMessageTimelineClock(timestamp)).toBe('09:08:07');
    expect(formatMessageTimelineClock(timestamp, true)).toBe('09:08:07.046');
  });

  it('adds the date to axis labels when samples cross a day boundary', () => {
    const start = new Date(2026, 10, 30, 23, 59, 58).getTime();
    const end = new Date(2026, 11, 1, 0, 0, 2).getTime();
    expect(messageTimelineRangeSpansDays({ start, end, pointCount: 2 })).toBe(true);
    expect(formatMessageTimelineAxisTime(start, true)).toBe('11-30 23:59:58');
    expect(formatMessageTimelineAxisTime(start, false)).toBe('23:59:58');
    expect(messageTimelineRangeSpansDays({ start, end: start + 1_000, pointCount: 2 })).toBe(false);
  });
});
