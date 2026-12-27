import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginStatus } from '../../plugins/types';
import type { InstalledPluginUpdate } from '../../pluginMarket/installedPluginUpdates';
import type { MarketSource } from '../../pluginMarket/types';

const apiMocks = vi.hoisted(() => ({
  inspect: vi.fn(),
  install: vi.fn(),
  replace: vi.fn(),
}));

vi.mock('../../plugins/api', () => ({
  pluginAPI: apiMocks,
}));

vi.mock('../../i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params && 'count' in params ? `${key}:${String(params.count)}` : key,
  }),
}));

vi.mock('./pluginPackagePicker', () => ({
  pickPluginPackageDirectory: vi.fn(),
  pickPluginPackageFile: vi.fn(),
}));

vi.mock('./PluginCommandsPanel', () => ({ PluginCommandsPanel: () => null }));
vi.mock('./PluginDataSourceSummary', () => ({ PluginDataSourceSummary: () => null }));
vi.mock('./PluginAIProviderSummary', () => ({ PluginAIProviderSummary: () => null }));
vi.mock('./PluginExporterSummary', () => ({ PluginExporterSummary: () => null }));
vi.mock('./PluginSkillSummary', () => ({ PluginSkillSummary: () => null }));
vi.mock('./PluginPageList', () => ({ PluginPageList: () => null }));
vi.mock('./PluginWindowAction', () => ({ PluginWindowAction: () => null }));

vi.mock('antd', () => {
  const element =
    (name: string) =>
    ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      React.createElement('div', { ...props, 'data-component': name }, children);
  return {
    Alert: element('alert'),
    Button: element('button'),
    Drawer: element('drawer'),
    Tag: element('tag'),
    Typography: {
      Title: element('title'),
      Paragraph: element('paragraph'),
      Text: element('text'),
    },
  };
});

import {
  computePluginFilterCounts,
  filterInstalledPlugins,
  findSafePluginUpdates,
  PluginFilterToolbar,
} from './PluginFilterToolbar';
import { PluginInspectorPane } from './PluginInspectorPane';
import { DEV_WATCH_POLL_MS, PluginDevWatchPanel } from './PluginDevWatchPanel';

const officialSource: MarketSource = {
  sourceId: 'a'.repeat(64),
  baseUrl: 'https://plugin.gonavi.org',
  trustedOfficial: true,
  enabled: true,
};

function makePlugin(overrides: Partial<PluginStatus> & { id: string; name: string }): PluginStatus {
  const { id, name, manifest, ...rest } = overrides;
  return {
    manifest: {
      schemaVersion: 1,
      apiVersion: 1,
      id,
      name,
      version: '1.0.0',
      permissions: ['host.log'],
      ...manifest,
    },
    digest: 'd'.repeat(64),
    state: 'running',
    desiredEnabled: true,
    generation: 3,
    installedAt: '2026-01-01T00:00:00Z',
    ...rest,
  };
}

describe('PluginFilterToolbar filtering, search, and safe batch updates', () => {
  const runningPlugin = makePlugin({ id: 'com.gonavi.pg-insights', name: 'PG Insights', state: 'running', desiredEnabled: true });
  const faultedPlugin = makePlugin({
    id: 'com.gonavi.broken',
    name: 'Broken Bridge',
    state: 'faulted',
    desiredEnabled: true,
    lastError: 'worker exit 2',
  });
  const disabledPlugin = makePlugin({ id: 'com.gonavi.theme', name: 'Theme Pack', state: 'disabled', desiredEnabled: false });

  const safeUpdate: InstalledPluginUpdate = {
    installedVersion: '1.0.0',
    source: officialSource,
    plugin: {
      id: runningPlugin.manifest.id,
      name: runningPlugin.manifest.name,
      version: '1.1.0',
      description: '',
      author: 'GoNavi',
      publisherId: 'com.gonavi',
      official: true,
      platforms: ['windows/amd64'],
      ratingAverage: 5,
      ratingCount: 1,
      downloadCount: 10,
      updatedAt: 'now',
      manifest: { ...runningPlugin.manifest, version: '1.1.0', permissions: ['host.log'] },
    },
  };

  const riskyUpdate: InstalledPluginUpdate = {
    ...safeUpdate,
    plugin: {
      ...safeUpdate.plugin,
      id: disabledPlugin.manifest.id,
      manifest: {
        ...disabledPlugin.manifest,
        version: '1.2.0',
        permissions: ['host.log', 'host.connections.credentials'],
      },
    },
  };

  const updates = new Map<string, InstalledPluginUpdate>([
    [runningPlugin.manifest.id, safeUpdate],
    [disabledPlugin.manifest.id, riskyUpdate],
  ]);

  it('computes accurate category counts and filters by pill and keyword', () => {
    const list = [runningPlugin, faultedPlugin, disabledPlugin];
    const revoked = new Set<string>();
    const counts = computePluginFilterCounts(list, updates, revoked);
    expect(counts).toEqual({
      all: 3,
      running: 1,
      updatable: 2,
      isolated: 1,
      disabled: 1,
    });
    expect(filterInstalledPlugins(list, 'running', '', updates, revoked).map((p) => p.manifest.id)).toEqual([
      'com.gonavi.pg-insights',
    ]);
    expect(filterInstalledPlugins(list, 'isolated', '', updates, revoked).map((p) => p.manifest.id)).toEqual([
      'com.gonavi.broken',
    ]);
    expect(filterInstalledPlugins(list, 'all', 'theme', updates, revoked).map((p) => p.manifest.id)).toEqual([
      'com.gonavi.theme',
    ]);
    expect(filterInstalledPlugins(list, 'all', 'pg-insights', updates, revoked).map((p) => p.manifest.id)).toEqual([
      'com.gonavi.pg-insights',
    ]);
  });

  it('excludes updates requesting new permissions or missing permission arrays (fail-closed) from batch safe updates', () => {
    const unknownManifestUpdate: InstalledPluginUpdate = {
      ...safeUpdate,
      plugin: {
        ...safeUpdate.plugin,
        id: faultedPlugin.manifest.id,
        manifest: undefined,
      },
    };
    const extendedUpdates = new Map<string, InstalledPluginUpdate>(updates);
    extendedUpdates.set(faultedPlugin.manifest.id, unknownManifestUpdate);

    const list = [runningPlugin, faultedPlugin, disabledPlugin];
    const safe = findSafePluginUpdates(list, extendedUpdates);
    expect(safe).toHaveLength(1);
    expect(safe[0].plugin.id).toBe(runningPlugin.manifest.id);

    const onBatch = vi.fn();
    const onFilter = vi.fn();
    const onKeyword = vi.fn();
    const view = create(
      <PluginFilterToolbar
        counts={{ all: 3, running: 1, updatable: 2, isolated: 1, disabled: 1 }}
        filter="all"
        keyword=""
        safeUpdateCount={safe.length}
        batchUpdateDisabled={false}
        onFilterChange={onFilter}
        onKeywordChange={onKeyword}
        onBatchSafeUpdate={onBatch}
      />,
    );
    const batchBtn = view.root.findByProps({ 'data-testid': 'plugin-batch-safe-update' });
    act(() => {
      batchBtn.props.onClick();
    });
    expect(onBatch).toHaveBeenCalledOnce();
    const runningPill = view.root.findByProps({ 'data-filter': 'running' });
    act(() => {
      runningPill.props.onClick();
    });
    expect(onFilter).toHaveBeenCalledWith('running');
    view.unmount();
  });
});

describe('PluginInspectorPane runtime restart, capability matrix, security matrix, and error copy', () => {
  const originalClipboard = navigator.clipboard;

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    });
  });

  it('renders capability & security matrices, copies diagnostics, and runs smooth restart disable->enable', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const calls: Array<[string, boolean]> = [];
    const setEnabled = vi.fn(async (id: string, enabled: boolean) => {
      calls.push([id, enabled]);
    });
    const richPlugin = makePlugin({
      id: 'com.gonavi.cockpit',
      name: 'Cockpit Pro',
      generation: 5,
      lastError: 'connection timeout after 3000ms',
      manifest: {
        schemaVersion: 1,
        apiVersion: 1,
        id: 'com.gonavi.cockpit',
        name: 'Cockpit Pro',
        version: '2.1.0',
        permissions: ['host.log', 'ui.html-panel', 'ui.editor-actions'],
        contributes: {
          dataSources: [{ id: 'ds1', name: 'ClickHouse+', dialect: 'clickhouse', command: 'ds', readOnly: true }],
          skills: [{ id: 'sk1', name: 'SQL Tuner', description: 'Tune SQL', entry: 'SKILL.md' }],
          commands: [{ id: 'explain.deep', title: 'Deep Explain' }],
          ...({
            queryEditorActions: [{ id: 'rewrite', title: 'Rewrite SQL', command: 'explain.deep' }],
            dataGridCellRenderers: [{ id: 'proto', title: 'Protobuf Decoder', command: 'decode.proto' }],
          } as Record<string, unknown>),
        },
      },
    });
    const manager = {
      plugins: [richPlugin],
      runtime: { safeMode: false, managementAllowed: true, webRuntime: false },
      loading: false,
      error: '',
      busy: {},
      revoked: new Set<string>(),
      refresh: vi.fn(),
      setEnabled,
      remove: vi.fn(),
    };

    const view = create(
      <PluginInspectorPane
        plugin={richPlugin}
        manager={manager}
        active
        webRuntime={false}
        onOpenWindow={vi.fn()}
      />,
    );

    expect(view.root.findByProps({ 'data-testid': 'plugin-generation-badge' })).toBeTruthy();
    const matrix = view.root.findByProps({ 'data-testid': 'plugin-capability-matrix' });
    const workbenchCell = matrix.findByProps({ 'data-capability': 'workbenchSlots' });
    expect(workbenchCell.props['data-active']).toBe('true');

    const security = view.root.findByProps({ 'data-testid': 'plugin-security-matrix' });
    const isolatedBox = security.findByProps({ 'data-scope': 'isolated' });
    const isolatedCodes = isolatedBox.findAllByType('code').map((node) => node.children.join(''));
    expect(isolatedCodes).toContain('host.connections.credentials');

    const copyBtn = view.root.findByProps({ 'data-testid': 'plugin-inspector-copy-error' });
    await act(async () => {
      await copyBtn.props.onClick();
    });
    expect(writeText).toHaveBeenCalledOnce();
    expect(writeText.mock.calls[0][0]).toContain('connection timeout after 3000ms');

    const restartBtn = view.root
      .findAllByProps({ 'data-component': 'button' })
      .find((btn) => btn.children.includes('plugin.action.smooth_restart'))!;
    await act(async () => {
      await restartBtn.props.onClick();
    });
    expect(calls).toEqual([
      ['com.gonavi.cockpit', false],
      ['com.gonavi.cockpit', true],
    ]);
    view.unmount();

    // Quarantined plugin hides granted permission tags while keeping count at 0
    const quarantinedView = create(
      <PluginInspectorPane
        plugin={{ ...richPlugin, state: 'blocked' }}
        manager={manager}
        active={false}
        webRuntime={false}
        onOpenWindow={vi.fn()}
      />,
    );
    expect(quarantinedView.root.findAllByProps({ className: 'plugin-permissions' })).toHaveLength(0);
    quarantinedView.unmount();
  });
});

describe('PluginDevWatchPanel hot-reload polling and visibility pause', () => {
  const originalDocument = globalThis.document;
  let visibilityTarget: EventTarget;
  let visibilityState: 'visible' | 'hidden';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    visibilityTarget = new EventTarget();
    visibilityState = 'visible';
    const docStub = {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: visibilityTarget.addEventListener.bind(visibilityTarget),
      removeEventListener: visibilityTarget.removeEventListener.bind(visibilityTarget),
      dispatchEvent: visibilityTarget.dispatchEvent.bind(visibilityTarget),
    } as unknown as Document;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: docStub,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: originalDocument,
    });
  });

  it('polls every 2.5s, pauses while document is hidden, and replaces when digest changes', async () => {
    let currentDigest = '1'.repeat(64);
    apiMocks.inspect.mockImplementation(async (dir: string) => ({
      manifest: {
        schemaVersion: 1,
        apiVersion: 1,
        id: 'com.gonavi.dev-plugin',
        name: 'Dev Plugin',
        version: '0.1.0',
        permissions: [],
      },
      digest: currentDigest,
      sourcePath: dir,
      sizeBytes: 64,
    }));
    apiMocks.replace.mockResolvedValue({});
    apiMocks.install.mockResolvedValue({});
    const onInstalled = vi.fn();

    let view: ReturnType<typeof create> | undefined;
    await act(async () => {
      view = create(
        <PluginDevWatchPanel
          allowed
          defaultPath="D:/plugins/dev-plugin"
          installedIds={new Set(['com.gonavi.dev-plugin'])}
          onInstalled={onInstalled}
        />,
      );
    });

    const buttons = () => view!.root.findAllByProps({ 'data-component': 'button' });
    const startBtn = buttons().find((b) => b.children.includes('plugin.dev_watch.start'))!;
    await act(async () => {
      startBtn.props.onClick();
    });
    expect(apiMocks.inspect).toHaveBeenCalledTimes(1);
    expect(apiMocks.replace).not.toHaveBeenCalled();

    // Unchanged digest on next 2.5s poll does not trigger replace.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEV_WATCH_POLL_MS);
    });
    expect(apiMocks.inspect).toHaveBeenCalledTimes(2);
    expect(apiMocks.replace).not.toHaveBeenCalled();

    // Digest change triggers automatic hot-reload via pluginAPI.replace.
    currentDigest = '2'.repeat(64);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEV_WATCH_POLL_MS);
    });
    expect(apiMocks.replace).toHaveBeenCalledWith('D:/plugins/dev-plugin', '2'.repeat(64), true);
    expect(onInstalled).toHaveBeenCalledTimes(1);

    // Document hidden pauses polling completely.
    visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    const inspectCountBeforeHidden = apiMocks.inspect.mock.calls.length;
    currentDigest = '3'.repeat(64);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEV_WATCH_POLL_MS * 3);
    });
    expect(apiMocks.inspect).toHaveBeenCalledTimes(inspectCountBeforeHidden);
    expect(apiMocks.replace).toHaveBeenCalledTimes(1);

    // Returning to visible resumes and catches the new digest immediately.
    visibilityState = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(apiMocks.replace).toHaveBeenCalledWith('D:/plugins/dev-plugin', '3'.repeat(64), true);
    expect(onInstalled).toHaveBeenCalledTimes(2);

    view!.unmount();
  });

  it('installs uninstalled plugins on manual Reload Now', async () => {
    apiMocks.inspect.mockResolvedValue({
      manifest: {
        schemaVersion: 1,
        apiVersion: 1,
        id: 'com.gonavi.brand-new',
        name: 'Brand New',
        version: '0.1.0',
        permissions: [],
      },
      digest: '9'.repeat(64),
      sourcePath: 'D:/plugins/brand-new',
      sizeBytes: 32,
    });
    apiMocks.install.mockResolvedValue({});
    const onInstalled = vi.fn();

    let view: ReturnType<typeof create> | undefined;
    await act(async () => {
      view = create(
        <PluginDevWatchPanel
          allowed
          defaultPath="D:/plugins/brand-new"
          installedIds={new Set()}
          onInstalled={onInstalled}
        />,
      );
    });

    const reloadBtn = view!.root
      .findAllByProps({ 'data-component': 'button' })
      .find((b) => b.children.includes('plugin.dev_watch.reload_now'))!;
    await act(async () => {
      await reloadBtn.props.onClick();
    });
    expect(apiMocks.install).toHaveBeenCalledWith('D:/plugins/brand-new', '9'.repeat(64), true);
    expect(onInstalled).toHaveBeenCalledOnce();

    // Falls back from replace() to install() if backend reports not_found after external uninstall
    apiMocks.replace.mockRejectedValueOnce(Object.assign(new Error('not found'), { key: 'plugin.backend.error.not_found' }));
    await act(async () => {
      await reloadBtn.props.onClick();
    });
    expect(apiMocks.replace).toHaveBeenCalledTimes(1);
    expect(apiMocks.install).toHaveBeenCalledTimes(2);
    view!.unmount();
  });
});
