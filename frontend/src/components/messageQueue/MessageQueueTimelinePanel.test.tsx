import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkbenchMessage } from './messageQueueWorkbenchModel';

const charts = vi.hoisted(() => ({
  props: null as any,
}));
const storeState = vi.hoisted(() => ({ theme: 'dark' }));

vi.mock('./MessageQueueTimelineCharts', () => ({
  MessageQueueTimelineCharts: (props: any) => {
    charts.props = props;
    return <div data-testid="timeline-charts" />;
  },
}));

vi.mock('../../store', () => ({
  useStore: (selector: (state: typeof storeState) => unknown) => selector(storeState),
}));

vi.mock('antd', async () => {
  const ReactModule = await import('react');
  const Input = Object.assign(
    (props: any) => ReactModule.createElement('input', props),
    { Search: (props: any) => ReactModule.createElement('input', props) },
  );
  const Empty = Object.assign(
    ({ description }: any) => ReactModule.createElement('div', null, description),
    { PRESENTED_IMAGE_SIMPLE: 'simple' },
  );
  return {
    Checkbox: ({ checked, disabled, onChange }: any) => (
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange?.({ target: { checked: event.currentTarget.checked } })}
      />
    ),
    Empty,
    Input,
    Typography: { Text: 'span' },
  };
});

import { MessageQueueTimelinePanel } from './MessageQueueTimelinePanel';

const t = (key: string, params?: Record<string, string | number>) => (
  params ? `${key}:${Object.values(params).join(',')}` : key
);

const message = (
  id: string,
  values: Record<string, number>,
  receivedAt: number,
): WorkbenchMessage => ({
  id,
  direction: 'received',
  destination: 'devices/telemetry',
  receivedAt,
  preview: '',
  row: {
    received_at: receivedAt,
    payload: JSON.stringify(values),
  },
});

const messages = [
  message('m1', Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`f${index}`, index])), 1_700_000_000_000),
  message('m2', Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`f${index}`, index + 1])), 1_700_000_001_000),
  message('m3', Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`f${index}`, index + 2])), 1_700_000_002_000),
];

const collectText = (value: any): string => {
  if (value == null || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(collectText).join(' ');
  if (React.isValidElement<{ children?: React.ReactNode }>(value)) {
    return collectText(value.props.children);
  }
  return collectText(value.children);
};

let renderer: ReactTestRenderer | undefined;

const renderPanel = (items: WorkbenchMessage[]) => {
  act(() => {
    if (renderer) {
      renderer.update(<MessageQueueTimelinePanel messages={items} scopeLabel="devices/telemetry" t={t} />);
    } else {
      renderer = create(<MessageQueueTimelinePanel messages={items} scopeLabel="devices/telemetry" t={t} />);
    }
  });
  return renderer!;
};

const checkboxInputs = (tree: ReactTestRenderer) => tree.root.findAllByType('input')
  .filter((node) => node.props.type === 'checkbox');

describe('MessageQueueTimelinePanel', () => {
  beforeEach(() => {
    renderer = undefined;
    charts.props = null;
  });

  it('auto-selects the first two numeric fields and renders independent series', () => {
    const tree = renderPanel(messages);

    expect(charts.props.series.map((series: any) => series.field.path)).toEqual(['f0', 'f1']);
    expect(charts.props.range).toMatchObject({
      start: 1_700_000_000_000,
      end: 1_700_000_002_000,
      pointCount: 3,
    });
    const text = collectText(tree.toJSON());
    expect(text).toContain('message_queue_workbench.timeline.field.count:2,8');
    expect(text).toContain('devices/telemetry');
    expect(text).toContain('message_queue_workbench.timeline.summary.points:3');
    act(() => { tree.unmount(); });
  });

  it('enforces the eight-field limit while keeping selection order', () => {
    const tree = renderPanel(messages);
    for (let index = 2; index < 8; index += 1) {
      act(() => {
        checkboxInputs(tree)[index].props.onChange({ currentTarget: { checked: true } });
      });
    }

    expect(charts.props.series.map((series: any) => series.field.path)).toEqual([
      'f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7',
    ]);
    expect(checkboxInputs(tree)).toHaveLength(10);
    expect(checkboxInputs(tree)[8].props.disabled).toBe(true);
    act(() => { tree.unmount(); });
  });

  it('filters the field list without dropping selected fields', () => {
    const tree = renderPanel(messages);
    const search = tree.root.findByProps({
      placeholder: 'message_queue_workbench.timeline.field.search_placeholder',
    });

    act(() => { search.props.onChange({ target: { value: 'f8' } }); });

    expect(checkboxInputs(tree)).toHaveLength(1);
    expect(charts.props.series.map((series: any) => series.field.path)).toEqual(['f0', 'f1']);
    act(() => { tree.unmount(); });
  });

  it('explains metadata-only and invalid payloads', () => {
    const tree = renderPanel([
      messages[0],
      {
        id: 'metadata',
        direction: 'received',
        destination: 'devices/telemetry',
        receivedAt: 1_700_000_003_000,
        preview: '',
        row: { timestamp: 1_700_000_003_000, offset: 7 },
      },
      {
        id: 'invalid',
        direction: 'received',
        destination: 'devices/telemetry',
        receivedAt: 1_700_000_004_000,
        preview: '',
        row: { timestamp: 1_700_000_004_000, payload: 'not-json' },
      },
    ]);

    const text = collectText(tree.toJSON());
    expect(text).toContain('message_queue_workbench.timeline.notice.missing_payload:1');
    expect(text).toContain('message_queue_workbench.timeline.notice.invalid_payload:1');
    act(() => { tree.unmount(); });
  });

  it('shows an explicit waiting state before messages arrive', () => {
    const tree = renderPanel([]);
    const text = collectText(tree.toJSON());
    expect(text).toContain('message_queue_workbench.timeline.empty.no_messages');
    expect(tree.root.findAllByProps({ 'data-testid': 'timeline-charts' })).toHaveLength(0);
    act(() => { tree.unmount(); });
  });
});
