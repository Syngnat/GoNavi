import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageTimelineSeries } from './messageQueueTimelineModel';

const recharts = vi.hoisted(() => ({
  lineCharts: [] as any[],
  lines: [] as any[],
  xAxes: [] as any[],
  yAxes: [] as any[],
}));

vi.mock('recharts', async () => {
  const ReactModule = await import('react');
  const passthrough = (tag: string) => ({ children, ...props }: any) => (
    ReactModule.createElement(tag, props, children)
  );
  return {
    CartesianGrid: () => null,
    Line: (props: any) => {
      recharts.lines.push(props);
      return null;
    },
    LineChart: ({ children, ...props }: any) => {
      recharts.lineCharts.push(props);
      return ReactModule.createElement('div', { 'data-chart': 'line' }, children);
    },
    ResponsiveContainer: ({ children }: any) => ReactModule.createElement('div', null, children),
    Tooltip: () => null,
    XAxis: (props: any) => {
      recharts.xAxes.push(props);
      return null;
    },
    YAxis: (props: any) => {
      recharts.yAxes.push(props);
      return null;
    },
  };
});

import { MessageQueueTimelineCharts } from './MessageQueueTimelineCharts';

const series: MessageTimelineSeries[] = [
  {
    field: { id: '/weight', path: 'weight', label: 'weight', sampleCount: 2 },
    points: [{ timestamp: 1_000, value: 9.5 }, { timestamp: 2_000, value: 10.25 }],
    min: 9.5,
    max: 10.25,
    current: 10.25,
  },
  {
    field: { id: '/suction', path: 'suction', label: 'suction', sampleCount: 2 },
    points: [{ timestamp: 1_000, value: 0 }, { timestamp: 2_000, value: 1 }],
    min: 0,
    max: 1,
    current: 1,
  },
];

const t = (key: string, params?: Record<string, string | number>) => (
  params ? `${key}:${Object.values(params).join(',')}` : key
);

describe('MessageQueueTimelineCharts', () => {
  beforeEach(() => {
    recharts.lineCharts = [];
    recharts.lines = [];
    recharts.xAxes = [];
    recharts.yAxes = [];
  });

  it('draws one independent value axis per selected field on a shared time domain', () => {
    const markup = renderToStaticMarkup(
      <MessageQueueTimelineCharts
        series={series}
        range={{ start: 1_000, end: 2_000, pointCount: 2 }}
        darkMode
        t={t}
      />,
    );

    expect(recharts.lineCharts).toHaveLength(2);
    expect(recharts.lines).toHaveLength(2);
    expect(recharts.yAxes).toHaveLength(2);
    expect(recharts.xAxes.map((axis) => axis.hide)).toEqual([true, false]);
    expect(recharts.xAxes[1].domain).toEqual([1_000, 2_000]);
    expect(recharts.lineCharts.map((chart) => chart.data)).toEqual([
      series[0].points,
      series[1].points,
    ]);
    expect(markup).toContain('weight');
    expect(markup).toContain('9.5');
    expect(markup).toContain('10.25');
    expect(markup).toContain('message_queue_workbench.timeline.stats.min');
  });

  it('gives a constant zero series a visible value axis', () => {
    renderToStaticMarkup(
      <MessageQueueTimelineCharts
        series={[{
          field: { id: '/suction', path: 'suction', label: 'suction', sampleCount: 2 },
          points: [{ timestamp: 1_000, value: 0 }, { timestamp: 2_000, value: 0 }],
          min: 0,
          max: 0,
          current: 0,
        }]}
        range={{ start: 1_000, end: 2_000, pointCount: 2 }}
        darkMode={false}
        t={t}
      />,
    );

    expect(recharts.yAxes[0].domain).toEqual([0, 1]);
  });
});
