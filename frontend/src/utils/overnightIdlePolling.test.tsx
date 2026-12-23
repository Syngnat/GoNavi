/** @vitest-environment jsdom */
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pluginHost = vi.hoisted(() => ({
  PluginDataSources: vi.fn(),
  PluginSetEnabled: vi.fn(),
  PluginInvoke: vi.fn(),
}));
vi.mock('../../wailsjs/go/app/App', () => pluginHost);

import { useStore } from '../store';
import type { ConnectionSidebarLayoutInput } from '../types';
import { createConnectionSidebarLayoutCoordinator } from './connectionSidebarLayoutCoordinator';
import { resetUserActivityTrackerForTests } from './documentVisibilityPause';
import {
  resetAIWorkspaceSnapshotCursor,
  useAIWorkspaceSnapshot,
} from '../components/ai/useAIWorkspaceSnapshot';
import {
  projectedRuns,
  createProjectedRun,
  resetAIChatRunEventProjection,
} from '../components/ai/runEvents/aiRunProjectionState';
import { retainPluginDataSourceDiscovery } from '../plugins/dataSource/discovery';
import {
  getPluginDataSourceSnapshot,
  subscribePluginDataSources,
} from '../plugins/dataSource/snapshot';

const SnapshotHarness: React.FC = () => {
  useAIWorkspaceSnapshot({ enabled: true });
  return null;
};

describe('overnight idle and hidden polling suppression', () => {
  const originalStoreState = useStore.getState();
  let visibility: DocumentVisibilityState = 'visible';
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    resetUserActivityTrackerForTests();
    resetAIWorkspaceSnapshotCursor();
    resetAIChatRunEventProjection();
    pluginHost.PluginDataSources.mockReset();
    useStore.setState({
      aiPanelVisible: false,
      detachedAIChatWindow: null,
      activeContext: null,
      tabs: [],
      activeTabId: null,
      aiContexts: {},
      savedQueries: [],
      sqlSnippets: [],
      externalSQLDirectories: [],
      shortcutOptions: {} as any,
      sqlEditorPendingTransactions: {},
      sqlEditorTransactionOptions: {} as any,
      dataEditTransactionOptions: {} as any,
      sqlLogs: [],
    });
  });

  afterEach(async () => {
    await act(async () => {
      renderer?.unmount();
    });
    renderer = undefined;
    resetUserActivityTrackerForTests();
    resetAIChatRunEventProjection();
    useStore.setState(originalStoreState, true);
    delete (window as { go?: unknown }).go;
    delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
    vi.useRealTimers();
  });

  it('pauses sidebar layout polling while hidden and after extended idle, resuming on return', async () => {
    const emptyLayout: ConnectionSidebarLayoutInput = { connectionTags: [], sidebarRootOrder: [] };
    let current: ConnectionSidebarLayoutInput = emptyLayout;
    const backend = {
      BootstrapConnectionSidebarLayout: vi.fn(async () => ({
        initialized: true,
        revision: 1,
        ...emptyLayout,
      })),
      LoadConnectionSidebarLayout: vi.fn(async () => ({
        initialized: true,
        revision: 1,
        ...emptyLayout,
      })),
      SaveConnectionSidebarLayout: vi.fn(),
    };
    const coordinator = createConnectionSidebarLayoutCoordinator({
      backend,
      store: {
        getLayout: () => current,
        replaceLayout: (next) => { current = next; },
        subscribe: () => () => undefined,
      },
      refreshIntervalMs: 5_000,
    });

    await coordinator.bootstrap();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(backend.LoadConnectionSidebarLayout).toHaveBeenCalledTimes(1);

    // Hide the document: polling stops completely across hours.
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(60 * 60 * 1_000);
    expect(backend.LoadConnectionSidebarLayout).toHaveBeenCalledTimes(1);

    // Become visible again: polling resumes.
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(backend.LoadConnectionSidebarLayout).toHaveBeenCalledTimes(2);

    // Stay visible with zero user activity overnight: suspends after 120s idle.
    await vi.advanceTimersByTimeAsync(200_000);
    const countAfterIdleSuspend = backend.LoadConnectionSidebarLayout.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60 * 60 * 1_000);
    expect(backend.LoadConnectionSidebarLayout).toHaveBeenCalledTimes(countAfterIdleSuspend);

    // User interacts again: immediately refreshes and resumes schedule.
    document.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.LoadConnectionSidebarLayout).toHaveBeenCalledTimes(countAfterIdleSuspend + 1);
    coordinator.dispose();
  });

  it('pauses AI workspace snapshot renewals when hidden or idle overnight unless an AI run is active', async () => {
    const service = {
      AIGetRunPolicy: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        revision: 1,
        policy: {},
        runtime: {
          controlPollInterval: 100_000_000,
          workspaceSnapshotRenewInterval: 5_000_000_000,
          workspaceSnapshotLeaseDuration: 15_000_000_000,
          policyWatchInterval: 500_000_000,
        },
      }),
      AIUpdateWorkspaceSnapshot: vi.fn().mockResolvedValue({ accepted: true }),
    };
    (window as { go?: unknown }).go = { aiservice: { Service: service } };

    await act(async () => {
      renderer = create(<SnapshotHarness />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(service.AIUpdateWorkspaceSnapshot).toHaveBeenCalledTimes(1);

    // Hidden with no active run: 0 renewals over 1 hour.
    visibility = 'hidden';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(60 * 60 * 1_000);
    });
    expect(service.AIUpdateWorkspaceSnapshot).toHaveBeenCalledTimes(1);

    // Visible again: immediately renews once.
    visibility = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(service.AIUpdateWorkspaceSnapshot).toHaveBeenCalledTimes(2);

    // Untouched overnight while visible with AI panel closed: stops after 120s idle.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150_000);
    });
    const countAfterIdle = service.AIUpdateWorkspaceSnapshot.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60 * 1_000);
    });
    expect(service.AIUpdateWorkspaceSnapshot).toHaveBeenCalledTimes(countAfterIdle);

    // Active AI run overrides idle suspension so the run never sees an expired snapshot.
    projectedRuns.set('run-active', createProjectedRun());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(service.AIUpdateWorkspaceSnapshot.mock.calls.length).toBeGreaterThan(countAfterIdle);

    // Even when AI panel is left open overnight, idle suspension stops renewals once no run is active.
    projectedRuns.clear();
    useStore.setState({ aiPanelVisible: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150_000);
    });
    const countWithOpenPanelIdle = service.AIUpdateWorkspaceSnapshot.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60 * 1_000);
    });
    expect(service.AIUpdateWorkspaceSnapshot).toHaveBeenCalledTimes(countWithOpenPanelIdle);

    // Alt-Tabbing back (window focus) immediately resumes and publishes.
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    expect(service.AIUpdateWorkspaceSnapshot.mock.calls.length).toBeGreaterThan(countWithOpenPanelIdle);
  });

  it('backs off empty plugin datasource discovery, avoids no-op subscriber churn, and pauses when hidden/idle', async () => {
    pluginHost.PluginDataSources.mockResolvedValue({ success: true, data: { items: [] } });
    const listener = vi.fn();
    const unsubscribe = subscribePluginDataSources(listener);
    const release = retainPluginDataSourceDiscovery();

    await vi.advanceTimersByTimeAsync(0);
    expect(pluginHost.PluginDataSources).toHaveBeenCalledTimes(1);
    const initialRevision = getPluginDataSourceSnapshot().revision;
    listener.mockClear();

    // Empty catalog uses 30s backoff instead of 5s.
    await vi.advanceTimersByTimeAsync(29_000);
    expect(pluginHost.PluginDataSources).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(pluginHost.PluginDataSources).toHaveBeenCalledTimes(2);
    // Unchanged empty response triggers zero revision bumps or re-renders.
    expect(getPluginDataSourceSnapshot().revision).toBe(initialRevision);
    expect(listener).not.toHaveBeenCalled();

    // Hidden pauses polling completely.
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(60 * 60 * 1_000);
    expect(pluginHost.PluginDataSources).toHaveBeenCalledTimes(2);

    release();
    unsubscribe();
  });
});
