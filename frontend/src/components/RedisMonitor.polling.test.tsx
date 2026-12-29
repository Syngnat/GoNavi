import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import RedisMonitor from './RedisMonitor';

const redisApi = vi.hoisted(() => ({
  RedisGetServerInfo: vi.fn(),
  RedisExecuteCommand: vi.fn(),
}));

const connection = {
  id: 'redis-connection',
  name: 'Redis',
  config: {},
};

const serverInfoResponse = (connectedClients = '2') => ({
  success: true,
  data: {
    redis_version: '7.2.4',
    role: 'master',
    instantaneous_ops_per_sec: '12',
    used_memory: '2097152',
    used_memory_rss: '4194304',
    used_memory_peak: '3145728',
    connected_clients: connectedClients,
    blocked_clients: '0',
    used_cpu_user: '10.5',
    used_cpu_sys: '4.2',
    keyspace_hits: '90',
    keyspace_misses: '10',
    instantaneous_input_kbps: '8.5',
    instantaneous_output_kbps: '24.2',
    db0: 'keys=42,expires=10,avg_ttl=60000',
  },
});

const createDeferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

vi.mock('../../wailsjs/go/app/App', () => redisApi);

vi.mock('../store', () => ({
  useStore: (selector: (state: unknown) => unknown) => selector({
    connections: [connection],
    theme: 'light',
  }),
}));

vi.mock('../utils/connectionRpcConfig', () => ({
  buildRpcConnectionConfig: (config: unknown, options: unknown) => ({ config, options }),
}));

vi.mock('../i18n', () => ({
  t: (key: string) => key,
}));

vi.mock('../i18n/provider', () => ({
  useOptionalI18n: () => undefined,
}));

vi.mock('antd', async () => {
  const React = await import('react');
  const passthrough = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    Button: ({ children, onClick, ...rest }: { children?: React.ReactNode; onClick?: () => void; [key: string]: unknown }) => (
      React.createElement('button', { ...rest, onClick }, children)
    ),
    Input: ({ ...props }: Record<string, unknown>) => React.createElement('input', props),
    Spin: passthrough,
    Tag: passthrough,
    Tooltip: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    message: {
      success: vi.fn(),
      error: vi.fn(),
      warning: vi.fn(),
    },
  };
});

vi.mock('recharts', async () => {
  const React = await import('react');
  const passthrough = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    Area: passthrough,
    AreaChart: passthrough,
    CartesianGrid: passthrough,
    Legend: passthrough,
    Line: passthrough,
    LineChart: passthrough,
    ResponsiveContainer: passthrough,
    Tooltip: passthrough,
    XAxis: passthrough,
    YAxis: passthrough,
  };
});

vi.mock('@ant-design/icons', async () => {
  const React = await import('react');
  const Icon = () => React.createElement('span');
  return {
    ApiOutlined: Icon,
    CheckCircleOutlined: Icon,
    ClockCircleOutlined: Icon,
    CloudSyncOutlined: Icon,
    CopyOutlined: Icon,
    DashboardOutlined: Icon,
    DatabaseOutlined: Icon,
    DeleteOutlined: Icon,
    DesktopOutlined: Icon,
    HddOutlined: Icon,
    PauseCircleOutlined: Icon,
    PlayCircleOutlined: Icon,
    ReloadOutlined: Icon,
    SafetyCertificateOutlined: Icon,
    SearchOutlined: Icon,
    ThunderboltOutlined: Icon,
  };
});

const renderMonitor = (isActive: boolean) => (
  <RedisMonitor connectionId={connection.id} redisDB={0} isActive={isActive} />
);

const findToggleRunButton = (renderer: ReactTestRenderer) => (
  renderer.root.findByProps({ 'data-redis-monitor-action': 'toggle-run' })
);

const findRefreshButton = (renderer: ReactTestRenderer) => (
  renderer.root.findByProps({ 'data-redis-monitor-action': 'refresh' })
);

describe('RedisMonitor polling & diagnostics', () => {
  let renderer: ReactTestRenderer | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    redisApi.RedisGetServerInfo.mockReset().mockResolvedValue(serverInfoResponse());
    redisApi.RedisExecuteCommand.mockReset().mockResolvedValue({ success: true, data: '' });
  });

  afterEach(() => {
    act(() => {
      renderer?.unmount();
    });
    renderer = null;
    vi.useRealTimers();
  });

  it('starts immediately only when active and stops polling as soon as it becomes inactive', async () => {
    await act(async () => {
      renderer = create(renderMonitor(false));
    });
    expect(redisApi.RedisGetServerInfo).not.toHaveBeenCalled();

    await act(async () => {
      renderer!.update(renderMonitor(true));
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_999);
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(2);

    await act(async () => {
      renderer!.update(renderMonitor(false));
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(2);
  });

  it('keeps manual pause state across activity changes while allowing an explicit refresh', async () => {
    await act(async () => {
      renderer = create(renderMonitor(true));
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(1);

    await act(async () => {
      findToggleRunButton(renderer!).props.onClick();
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(1);

    await act(async () => {
      findRefreshButton(renderer!).props.onClick();
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(2);

    await act(async () => {
      renderer!.update(renderMonitor(false));
    });
    await act(async () => {
      renderer!.update(renderMonitor(true));
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(2);
  });

  it('uses unique chart x values when samples share the same second across minutes', async () => {
    vi.setSystemTime(new Date('2026-07-27T10:00:22'));

    await act(async () => {
      renderer = create(renderMonitor(true));
    });
    await act(async () => {
      findToggleRunButton(renderer!).props.onClick();
    });

    vi.setSystemTime(new Date('2026-07-27T10:01:22'));
    await act(async () => {
      findRefreshButton(renderer!).props.onClick();
    });

    const charts = renderer!.root.findAll((node) => Array.isArray(node.props.data));
    expect(charts).toHaveLength(6);

    const points = charts[0].props.data as Array<{ timestamp?: number }>;
    expect(points).toHaveLength(2);
    expect(new Set(points.map((point) => point.timestamp))).toHaveLength(2);

    const xAxes = renderer!.root.findAll((node) => node.props.dataKey === 'timestamp');
    expect(xAxes).toHaveLength(6);
    expect(xAxes.every((node) => node.props.type === 'number')).toBe(true);

    const labels = points.map((point) => xAxes[0].props.tickFormatter(point.timestamp));
    expect(labels[0]).not.toBe(labels[1]);

    const tooltips = renderer!.root.findAll((node) => typeof node.props.labelFormatter === 'function');
    expect(tooltips).toHaveLength(6);
    expect(tooltips[0].props.labelFormatter(points[1].timestamp)).toBe(labels[1]);
  });

  it('discards a pending manual refresh after deactivation and lets a new generation run', async () => {
    const staleRefresh = createDeferred<ReturnType<typeof serverInfoResponse>>();
    redisApi.RedisGetServerInfo
      .mockReset()
      .mockResolvedValueOnce(serverInfoResponse())
      .mockImplementationOnce(() => staleRefresh.promise)
      .mockResolvedValueOnce(serverInfoResponse());

    await act(async () => {
      renderer = create(renderMonitor(true));
    });
    await act(async () => {
      findToggleRunButton(renderer!).props.onClick();
    });
    await act(async () => {
      findRefreshButton(renderer!).props.onClick();
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(2);

    await act(async () => {
      renderer!.update(renderMonitor(false));
    });
    await act(async () => {
      renderer!.update(renderMonitor(true));
    });
    await act(async () => {
      findToggleRunButton(renderer!).props.onClick();
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(3);

    await act(async () => {
      staleRefresh.resolve(serverInfoResponse('99'));
      await staleRefresh.promise;
      await Promise.resolve();
    });
    expect(renderer!.root.findAllByProps({ 'data-statistic-value': '99' })).toHaveLength(0);
  });

  it('waits for a slow request to finish before scheduling the next poll', async () => {
    const firstRequest = createDeferred<ReturnType<typeof serverInfoResponse>>();
    redisApi.RedisGetServerInfo
      .mockReset()
      .mockImplementationOnce(() => firstRequest.promise)
      .mockResolvedValue(serverInfoResponse());

    await act(async () => {
      renderer = create(renderMonitor(true));
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(1);

    await act(async () => {
      findRefreshButton(renderer!).props.onClick();
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstRequest.resolve(serverInfoResponse());
      await firstRequest.promise;
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_999);
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(2);
  });

  it('supports switching polling intervals and loads diagnostic tabs on demand', async () => {
    redisApi.RedisExecuteCommand.mockImplementation(async (_cfg: unknown, cmd: string) => {
      if (cmd.startsWith('SLOWLOG GET')) {
        return { success: true, data: [[1, 1735450000, 12500, ['HGETALL', 'Dialog:L66666'], '127.0.0.1:42000', '']] };
      }
      if (cmd === 'INFO COMMANDSTATS') {
        return { success: true, data: 'cmdstat_get:calls=20,usec=400,usec_per_call=20.00' };
      }
      if (cmd === 'CLIENT LIST') {
        return { success: false, message: 'NOPERM' };
      }
      return { success: true, data: '' };
    });

    await act(async () => {
      renderer = create(renderMonitor(true));
    });
    expect(redisApi.RedisExecuteCommand).not.toHaveBeenCalled();

    // Switch polling interval to 5s.
    await act(async () => {
      renderer!.root.findByProps({ 'data-redis-monitor-interval': 5000 }).props.onClick();
    });
    const callsAfterIntervalSwitch = redisApi.RedisGetServerInfo.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_999);
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(callsAfterIntervalSwitch);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(callsAfterIntervalSwitch + 1);

    // Pause polling before checking diagnostic tabs.
    await act(async () => {
      findToggleRunButton(renderer!).props.onClick();
    });

    await act(async () => {
      renderer!.root.findByProps({ 'data-redis-monitor-tab': 'slowlog' }).props.onClick();
    });
    expect(redisApi.RedisExecuteCommand).toHaveBeenCalledWith(expect.any(Object), 'SLOWLOG GET 64');

    await act(async () => {
      renderer!.root.findByProps({ 'data-redis-monitor-tab': 'commandstats' }).props.onClick();
    });
    expect(redisApi.RedisExecuteCommand).toHaveBeenCalledWith(expect.any(Object), 'INFO COMMANDSTATS');

    await act(async () => {
      renderer!.root.findByProps({ 'data-redis-monitor-tab': 'clients' }).props.onClick();
    });
    expect(redisApi.RedisExecuteCommand).toHaveBeenCalledWith(expect.any(Object), 'CLIENT LIST');
  });

  it('pauses polling on window blur, resumes on focus, and only spins refresh button on manual refresh', async () => {
    const fakeWindow = new EventTarget();
    vi.stubGlobal('window', fakeWindow);
    try {
      const manualDeferred = createDeferred<ReturnType<typeof serverInfoResponse>>();
      redisApi.RedisGetServerInfo
        .mockReset()
        .mockResolvedValueOnce(serverInfoResponse())
        .mockResolvedValueOnce(serverInfoResponse())
        .mockImplementationOnce(() => manualDeferred.promise);

      await act(async () => {
        renderer = create(renderMonitor(true));
      });
      expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(1);
      expect(String(findRefreshButton(renderer!).props.className || '')).not.toContain('is-spinning');

      // Window blur pauses polling completely.
      await act(async () => {
        fakeWindow.dispatchEvent(new Event('blur'));
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(1);

      // Window focus resumes immediately.
      await act(async () => {
        fakeWindow.dispatchEvent(new Event('focus'));
      });
      expect(redisApi.RedisGetServerInfo).toHaveBeenCalledTimes(2);

      // Pause auto-refresh, then trigger manual refresh to verify spin class only on manual click.
      await act(async () => {
        findToggleRunButton(renderer!).props.onClick();
      });
      await act(async () => {
        findRefreshButton(renderer!).props.onClick();
      });
      expect(String(findRefreshButton(renderer!).props.className || '')).toContain('is-spinning');

      await act(async () => {
        manualDeferred.resolve(serverInfoResponse());
        await manualDeferred.promise;
        await Promise.resolve();
      });
      expect(String(findRefreshButton(renderer!).props.className || '')).not.toContain('is-spinning');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
