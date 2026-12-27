// @vitest-environment jsdom
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginStatus } from '../../plugins/types';

const { mockList, mockRuntimeInfo, mockInvoke, mockOpenWindow, mockOpenPluginPageTab } = vi.hoisted(
  () => ({
    mockList: vi.fn(),
    mockRuntimeInfo: vi.fn(),
    mockInvoke: vi.fn(),
    mockOpenWindow: vi.fn(),
    mockOpenPluginPageTab: vi.fn(),
  }),
);

vi.mock('../../plugins/api', () => ({
  pluginAPI: {
    list: mockList,
    runtimeInfo: mockRuntimeInfo,
    invoke: mockInvoke,
    openWindow: mockOpenWindow,
  },
}));

vi.mock('../../pluginPages/openPluginPageTab', () => ({
  openPluginPageTab: mockOpenPluginPageTab,
}));

vi.mock('../../i18n/provider', () => ({
  useI18n: () => ({
    language: 'zh-CN',
    t: (key: string) => key,
  }),
}));

vi.mock('../../utils/browserFileTransfer', () => ({
  isWebRuntime: () => false,
}));

import {
  clampStatusBarWidgetRefreshSeconds,
  parseStatusBarWidgetPayload,
} from '../hooks/usePluginStatusBarEntries';
import { PluginStatusBarActions } from './PluginStatusBarActions';

const flushMicrotasks = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const createRunningPlugin = (contributes: Record<string, unknown>): PluginStatus => ({
  manifest: {
    schemaVersion: 1,
    apiVersion: 1,
    id: 'official.Telemetry',
    name: 'Telemetry',
    version: '1.0.0',
    permissions: [],
    window: { entry: 'index.html', title: 'Telemetry Window' },
    contributes: contributes as PluginStatus['manifest']['contributes'],
  },
  digest: 'sha256:telemetry',
  state: 'running',
  desiredEnabled: true,
  generation: 1,
  installedAt: '2026-12-26T00:00:00Z',
});

describe('PluginStatusBarActions & statusBarWidgets', () => {
  let visibilityState: DocumentVisibilityState = 'visible';

  beforeEach(() => {
    vi.useFakeTimers();
    visibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibilityState,
    });
    mockList.mockReset();
    mockRuntimeInfo.mockReset();
    mockInvoke.mockReset();
    mockOpenWindow.mockReset();
    mockOpenPluginPageTab.mockReset();
    mockRuntimeInfo.mockResolvedValue({ safeMode: false, managementAllowed: true });
    mockOpenWindow.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('clamps refreshSeconds to [5, 3600] with 30s default and parses bounded payloads', () => {
    expect(clampStatusBarWidgetRefreshSeconds(undefined)).toBe(30);
    expect(clampStatusBarWidgetRefreshSeconds(1)).toBe(5);
    expect(clampStatusBarWidgetRefreshSeconds(15)).toBe(15);
    expect(clampStatusBarWidgetRefreshSeconds(99999)).toBe(3600);

    expect(parseStatusBarWidgetPayload('CPU 12%')).toEqual({
      text: 'CPU 12%',
      tone: 'default',
    });

    expect(
      parseStatusBarWidgetPayload({
        text: 'Pool Healthy',
        badge: '4/10',
        tone: 'success',
        tooltip: 'Active DB pool connections',
      }),
    ).toEqual({
      text: 'Pool Healthy',
      badge: '4/10',
      tone: 'success',
      tooltip: 'Active DB pool connections',
    });

    expect(
      parseStatusBarWidgetPayload({
        text: 'Indexing',
        badge: 'SYNC',
        tone: 'info',
      }),
    ).toEqual({
      text: 'Indexing',
      badge: 'SYNC',
      tone: 'info',
      tooltip: undefined,
    });

    expect(
      parseStatusBarWidgetPayload({
        text: 'Fallback tone',
        tone: 'unexpected-tone',
      }),
    ).toEqual({
      text: 'Fallback tone',
      badge: undefined,
      tone: 'default',
      tooltip: undefined,
    });
  });

  it('preserves static navigation statusbar actions alongside live polled widgets and click targets', async () => {
    mockList.mockResolvedValue([
      createRunningPlugin({
        pages: [{ id: 'dashboard', title: 'Telemetry Dashboard' }],
        navigation: [
          {
            id: 'open-nav',
            title: 'Static Monitor',
            location: 'statusbar',
            target: 'page',
            page: 'dashboard',
          },
        ],
        statusBarWidgets: [
          {
            id: 'pool-widget',
            title: 'Pool',
            command: 'telemetry.status',
            refreshSeconds: 2, // Clamped to 5s (5000ms)
            target: { type: 'page', page: 'dashboard' },
          },
          {
            id: 'passive-widget',
            command: 'telemetry.passive',
            refreshSeconds: 10,
          },
        ],
      }),
    ]);

    let pollCount = 0;
    mockInvoke.mockImplementation((_pluginId: string, command: string) => {
      if (command === 'telemetry.status') {
        pollCount += 1;
        return Promise.resolve({
          text: `QPS ${pollCount * 100}`,
          badge: pollCount === 1 ? 'OK' : 'HIGH',
          tone: pollCount === 1 ? 'success' : 'warning',
          tooltip: 'Realtime QPS',
        });
      }
      return Promise.resolve('Idle');
    });

    let view!: ReactTestRenderer;
    act(() => {
      view = create(<PluginStatusBarActions />);
    });
    await flushMicrotasks();

    // Static navigation button still works
    const navButton = view.root.findByProps({
      'data-plugin-statusbar-entry': 'official.Telemetry:open-nav',
    });
    expect(navButton.findByType('span').children.join('')).toBe('Static Monitor');
    act(() => {
      navButton.props.onClick();
    });
    expect(mockOpenPluginPageTab).toHaveBeenCalledWith({
      pluginID: 'official.Telemetry',
      pageID: 'dashboard',
      title: 'Telemetry Dashboard',
    });

    // Live clickable widget rendered initial polled state
    const poolWidget = view.root.findByProps({
      'data-plugin-statusbar-widget': 'official.Telemetry:widget:pool-widget',
    });
    expect(poolWidget.type).toBe('button');
    expect(poolWidget.props['data-tone']).toBe('success');
    expect(poolWidget.props.title).toBe('Realtime QPS');

    // Passive widget without target renders as role="status" span
    const passiveWidget = view.root.findByProps({
      'data-plugin-statusbar-widget': 'official.Telemetry:widget:passive-widget',
    });
    expect(passiveWidget.type).toBe('span');
    expect(passiveWidget.props.role).toBe('status');

    // Advance 5000ms (clamped from 2s) and verify live update + is-updated feedback class
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
      await Promise.resolve();
    });

    const updatedPoolWidget = view.root.findByProps({
      'data-plugin-statusbar-widget': 'official.Telemetry:widget:pool-widget',
    });
    expect(updatedPoolWidget.props['data-tone']).toBe('warning');
    const valueSpan = updatedPoolWidget.findAll(
      (node) =>
        node.type === 'span' &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('gn-app-statusbar-widget-value'),
    )[0];
    expect(valueSpan.props.className).toContain('is-updated');

    // Clicking live widget opens its target page
    mockOpenPluginPageTab.mockClear();
    act(() => {
      updatedPoolWidget.props.onClick();
    });
    expect(mockOpenPluginPageTab).toHaveBeenCalledWith({
      pluginID: 'official.Telemetry',
      pageID: 'dashboard',
      title: 'Telemetry Dashboard',
    });

    // Pausing when document is hidden, resuming on visibilitychange
    const callsBeforeHidden = mockInvoke.mock.calls.length;
    visibilityState = 'hidden';
    await act(async () => {
      vi.advanceTimersByTime(10000);
      await Promise.resolve();
    });
    expect(mockInvoke.mock.calls.length).toBe(callsBeforeHidden);

    visibilityState = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockInvoke.mock.calls.length).toBeGreaterThan(callsBeforeHidden);

    // Window focus with identical descriptors preserves interval without extra poll burst
    const callsBeforeFocus = mockInvoke.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockInvoke.mock.calls.length).toBe(callsBeforeFocus);

    act(() => view.unmount());
  });

  it('supports 128-char widget IDs, info tone class, and hot-reload polling while prior generation is in flight', async () => {
    const longId = 'w'.repeat(128);
    let resolveGen1!: (value: unknown) => void;
    const gen1Promise = new Promise((resolve) => {
      resolveGen1 = resolve;
    });

    const basePlugin = createRunningPlugin({
      statusBarWidgets: [
        {
          id: longId,
          command: 'telemetry.long',
          refreshSeconds: 30,
        },
      ],
    });

    mockList.mockResolvedValueOnce([{ ...basePlugin, generation: 1 }]);
    mockInvoke
      .mockImplementationOnce(() => gen1Promise)
      .mockResolvedValueOnce({ text: 'Gen2 Live', badge: 'v2', tone: 'info' });

    let view!: ReactTestRenderer;
    act(() => {
      view = create(<PluginStatusBarActions />);
    });
    await flushMicrotasks();
    expect(mockInvoke).toHaveBeenCalledTimes(1);

    // Hot-reload plugin to generation 2 while generation 1 invoke is still pending
    mockList.mockResolvedValueOnce([{ ...basePlugin, generation: 2 }]);
    await act(async () => {
      window.dispatchEvent(new Event('gonavi:plugin-lifecycle'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledTimes(2);
    const widgetNode = view.root.findByProps({
      'data-plugin-statusbar-widget': `official.Telemetry:widget:${longId}`,
    });
    expect(widgetNode.props['data-tone']).toBe('info');
    expect(widgetNode.props.className).toContain('gn-app-statusbar-widget-info');

    // Stale generation 1 resolves late and must not overwrite generation 2 state
    await act(async () => {
      resolveGen1({ text: 'Stale Gen1', tone: 'danger' });
      await Promise.resolve();
      await Promise.resolve();
    });
    const afterStaleResolve = view.root.findByProps({
      'data-plugin-statusbar-widget': `official.Telemetry:widget:${longId}`,
    });
    expect(afterStaleResolve.props['data-tone']).toBe('info');

    act(() => view.unmount());
  });
});
