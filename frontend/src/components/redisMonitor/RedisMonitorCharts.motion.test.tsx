import React from 'react';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const capturedSeries = vi.hoisted(() => ({
  areas: [] as Array<Record<string, unknown>>,
  lines: [] as Array<Record<string, unknown>>,
}));

vi.mock('recharts', () => {
  const DivContainer = ({ children }: { children?: React.ReactNode }) => (
    <div data-recharts-container="true">{children}</div>
  );
  const SvgContainer = ({ children }: { children?: React.ReactNode }) => (
    <svg data-recharts-chart="true">{children}</svg>
  );
  return {
    ResponsiveContainer: DivContainer,
    AreaChart: SvgContainer,
    LineChart: SvgContainer,
    CartesianGrid: () => null,
    Legend: () => null,
    Tooltip: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Area: (props: Record<string, unknown>) => {
      capturedSeries.areas.push(props);
      return null;
    },
    Line: (props: Record<string, unknown>) => {
      capturedSeries.lines.push(props);
      return null;
    },
  };
});

import { RedisMonitorCharts } from './RedisMonitorCharts';
import type { RedisKeyspaceSummary, RedisMonitorMetricPoint } from './redisMonitorParsers';

describe('RedisMonitorCharts live motion configuration', () => {
  beforeEach(() => {
    capturedSeries.areas.length = 0;
    capturedSeries.lines.length = 0;
  });

  it('disables per-tick series re-animation and live pulse dots across all live monitor charts', () => {
    const history: RedisMonitorMetricPoint[] = [
      {
        timestamp: 1_700_000_000_000,
        qps: 120,
        memory: 48,
        memoryRss: 64,
        memoryPeak: 70,
        maxMemory: 512,
        clients: 14,
        blockedClients: 0,
        cpuSys: 10.1,
        cpuUser: 20.2,
        cpuSysPct: 1.2,
        cpuUserPct: 2.3,
        cpuTotalPct: 3.5,
        hasCpuDelta: true,
        hitRate: 98.4,
        keys: 10,
        netInputKbps: 12.5,
        netOutputKbps: 34.2,
        evictedKeys: 0,
        expiredKeys: 2,
        evictedDelta: 0,
        expiredDelta: 0,
      },
      {
        timestamp: 1_700_000_002_000,
        qps: 145,
        memory: 50,
        memoryRss: 66,
        memoryPeak: 70,
        maxMemory: 512,
        clients: 16,
        blockedClients: 1,
        cpuSys: 10.4,
        cpuUser: 20.6,
        cpuSysPct: 1.5,
        cpuUserPct: 2.8,
        cpuTotalPct: 4.3,
        hasCpuDelta: true,
        hitRate: 98.8,
        keys: 12,
        netInputKbps: 14.1,
        netOutputKbps: 38.9,
        evictedKeys: 0,
        expiredKeys: 3,
        evictedDelta: 0,
        expiredDelta: 1,
      },
    ];
    const keyspace: RedisKeyspaceSummary = {
      totalKeys: 10,
      totalExpires: 2,
      activeDbCount: 1,
      totalDbSlots: 16,
      rows: [
        {
          db: 'db0',
          dbIndex: 0,
          keys: 10,
          expires: 2,
          avgTtlMs: 0,
          sharePct: 100,
          expireRatioPct: 20,
        },
      ],
    };

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <RedisMonitorCharts
          history={history}
          currentInfo={{ mem_fragmentation_ratio: '1.12' }}
          keyspace={keyspace}
          darkMode={false}
          motionLevel="fluid"
          tr={(key) => key}
        />,
      );
    });
    renderer.unmount();

    const allSeries = [...capturedSeries.areas, ...capturedSeries.lines];
    expect(allSeries.length).toBeGreaterThan(0);
    for (const series of allSeries) {
      expect(series.isAnimationActive).toBe(false);
      expect(series.animationDuration).toBe(0);
      expect(series.dot).toBe(false);
    }
  });
});
