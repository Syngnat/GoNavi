import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginStatus } from '../../plugins/types';
import type { PluginManagerState } from '../../plugins/usePluginManager';

const inspectorMocks = vi.hoisted(() => ({
  copyDiagnosticText: vi.fn<() => Promise<boolean>>(),
}));

const hostMocks = vi.hoisted(() => ({
  PluginList: vi.fn(),
  PluginInspect: vi.fn(),
  PluginInstall: vi.fn(),
  PluginReplace: vi.fn(),
  PluginSetEnabled: vi.fn(),
  PluginRemove: vi.fn(),
  PluginInvoke: vi.fn(),
  PluginOpenWindow: vi.fn(),
  PluginRuntimeInfo: vi.fn(),
  PluginRemoteInspect: vi.fn(),
  PluginRemoteInstall: vi.fn(),
  PluginRemoteCancelInspection: vi.fn(),
  PluginRunConnectionAction: vi.fn(),
  PluginUpdateWindowPreferences: vi.fn(),
}));

vi.mock('../../../wailsjs/go/app/App', () => hostMocks);
vi.mock('../../i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock('../../ui-kit/primitives/SlidingActivePill', () => ({
  GonaviSlidingActivePill: () => null,
}));
vi.mock('../pluginManager/PluginLogo', () => ({
  PluginLogo: ({ name }: { name: string }) => <span>{name}</span>,
}));
vi.mock('../pluginManager/PluginInspectorPane', () => ({
  copyDiagnosticText: inspectorMocks.copyDiagnosticText,
  SENSITIVE_HOST_PERMISSIONS: new Set<string>(),
}));
vi.mock('../pluginManager/PluginCommandsPanel', () => ({ PluginCommandsPanel: () => null }));
vi.mock('../pluginManager/PluginDataSourceSummary', () => ({ PluginDataSourceSummary: () => null }));
vi.mock('../pluginManager/PluginAIProviderSummary', () => ({ PluginAIProviderSummary: () => null }));
vi.mock('../pluginManager/PluginExporterSummary', () => ({ PluginExporterSummary: () => null }));
vi.mock('../pluginManager/PluginSkillSummary', () => ({ PluginSkillSummary: () => null }));
vi.mock('../pluginManager/PluginPageList', () => ({ PluginPageList: () => null }));
vi.mock('@ant-design/icons', () => {
  const Icon = () => <span />;
  return {
    CheckCircleFilled: Icon,
    CloudUploadOutlined: Icon,
    CopyOutlined: Icon,
    DeleteOutlined: Icon,
    PoweroffOutlined: Icon,
    ReloadOutlined: Icon,
  };
});
vi.mock('antd', () => {
  const element = (name: string) => ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
    React.createElement('div', { ...props, 'data-component': name }, children);
  return {
    Alert: ({ action, children, ...props }: React.PropsWithChildren<{ action?: React.ReactNode } & Record<string, unknown>>) =>
      React.createElement('div', { ...props, 'data-component': 'alert' }, children, action),
    Button: element('button'),
    Popconfirm: element('popconfirm'),
    Tag: element('tag'),
    Tooltip: element('tooltip'),
  };
});

import { usePluginManager } from '../../plugins/usePluginManager';
import { PluginHubInstalledDetail } from './PluginHubInstalledDetail';

function makePlugin(id: string, overrides: Partial<PluginStatus> = {}): PluginStatus {
  return {
    manifest: {
      schemaVersion: 1,
      apiVersion: 1,
      id,
      name: id,
      version: '1.0.0',
      permissions: [],
    },
    digest: 'a'.repeat(64),
    state: 'running',
    desiredEnabled: true,
    generation: 1,
    installedAt: '2026-12-31',
    ...overrides,
  };
}

function makeManager(plugins: PluginStatus[], overrides: Partial<PluginManagerState> = {}): PluginManagerState {
  return {
    plugins,
    runtime: { safeMode: false, managementAllowed: true, webRuntime: false },
    loading: false,
    error: '',
    busy: {},
    revoked: new Set<string>(),
    refresh: vi.fn(async () => undefined),
    setEnabled: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    ...overrides,
  };
}

function LiveManagerHarness({ selectedId }: { selectedId: string }) {
  const manager = usePluginManager();
  const plugin = manager.plugins.find((item) => item.manifest.id === selectedId);
  if (!plugin) return null;
  return (
    <PluginHubInstalledDetail
      plugin={plugin}
      manager={manager}
      updateDisabled={false}
      onStartUpgrade={vi.fn()}
    />
  );
}

let view: ReactTestRenderer | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  inspectorMocks.copyDiagnosticText.mockResolvedValue(true);
});

afterEach(() => {
  if (view) act(() => view!.unmount());
  view = undefined;
  vi.useRealTimers();
});

describe('PluginHubInstalledDetail restart scoping and error-copy timer hygiene', () => {
  it('scopes smooth restart by plugin id with real usePluginManager and re-enables only after confirmed disable', async () => {
    const pluginA = makePlugin('com.gonavi.alpha');
    const pluginB = makePlugin('com.gonavi.beta');
    let finishDisableA!: (value: unknown) => void;
    hostMocks.PluginList.mockResolvedValue({ success: true, data: [pluginA, pluginB] });
    hostMocks.PluginRuntimeInfo.mockResolvedValue({ success: true, data: { safeMode: false, managementAllowed: true, webRuntime: false } });
    hostMocks.PluginSetEnabled.mockImplementation((id: string, enabled: boolean) => {
      if (id === 'com.gonavi.alpha' && !enabled) {
        return new Promise((resolve) => {
          finishDisableA = resolve;
        });
      }
      return Promise.resolve({ success: true, data: makePlugin(id, { state: 'running', desiredEnabled: true, generation: 2 }) });
    });

    await act(async () => {
      view = create(<LiveManagerHarness selectedId="com.gonavi.alpha" />);
    });

    await act(async () => {
      view!.root.findByProps({ 'data-testid': 'plugin-hub-installed-restart' }).props.onClick();
    });

    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-installed-restart' }).props.loading).toBe(true);
    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-installed-toggle' }).props.disabled).toBe(true);

    // Switch to plugin B while plugin A is still disabling: B's controls remain interactive and idle.
    await act(async () => {
      view!.update(<LiveManagerHarness selectedId="com.gonavi.beta" />);
    });

    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-installed-restart' }).props.loading).toBe(false);
    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-installed-restart' }).props.disabled).toBe(false);
    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-installed-toggle' }).props.disabled).toBe(false);

    // Complete disable of A: confirmed disabled status triggers re-enable for A only.
    await act(async () => {
      finishDisableA({ success: true, data: makePlugin('com.gonavi.alpha', { state: 'disabled', desiredEnabled: false }) });
    });

    expect(hostMocks.PluginSetEnabled.mock.calls).toEqual([
      ['com.gonavi.alpha', false],
      ['com.gonavi.alpha', true],
    ]);
  });

  it('does not re-enable when disable fails in real usePluginManager', async () => {
    const pluginA = makePlugin('com.gonavi.alpha');
    hostMocks.PluginList.mockResolvedValue({ success: true, data: [pluginA] });
    hostMocks.PluginRuntimeInfo.mockResolvedValue({ success: true, data: { safeMode: false, managementAllowed: true, webRuntime: false } });
    hostMocks.PluginSetEnabled.mockResolvedValue({ success: false, message: 'plugin busy' });

    await act(async () => {
      view = create(<LiveManagerHarness selectedId="com.gonavi.alpha" />);
    });

    await act(async () => {
      await view!.root.findByProps({ 'data-testid': 'plugin-hub-installed-restart' }).props.onClick();
    });

    expect(hostMocks.PluginSetEnabled.mock.calls).toEqual([['com.gonavi.alpha', false]]);
    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-installed-restart' }).props.loading).toBe(false);
  });

  it('clears the copiedError timeout before rescheduling, on plugin switch, and on unmount', async () => {
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const pluginA = makePlugin('com.gonavi.alpha', { lastError: 'boom A' });
    const pluginB = makePlugin('com.gonavi.beta', { lastError: 'boom B' });
    const manager = makeManager([pluginA, pluginB]);

    await act(async () => {
      view = create(
        <PluginHubInstalledDetail
          plugin={pluginA}
          manager={manager}
          updateDisabled={false}
          onStartUpgrade={vi.fn()}
        />,
      );
    });

    // Copy once, then copy again after 1000ms: previous timer must be cleared so label stays copied past 1800ms.
    await act(async () => {
      await view!.root.findByProps({ 'data-testid': 'plugin-hub-copy-error' }).props.onClick();
    });
    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-copy-error' }).props.children).toBe('plugin.inspector.error_copied');

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await view!.root.findByProps({ 'data-testid': 'plugin-hub-copy-error' }).props.onClick();
    });
    expect(clearSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-copy-error' }).props.children).toBe('plugin.inspector.error_copied');

    // Switching plugin clears active timer and resets copiedError immediately.
    await act(async () => {
      view!.update(
        <PluginHubInstalledDetail
          plugin={pluginB}
          manager={manager}
          updateDisabled={false}
          onStartUpgrade={vi.fn()}
        />,
      );
    });
    expect(clearSpy).toHaveBeenCalledTimes(2);
    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-copy-error' }).props.children).toBe('plugin.inspector.copy_error');

    // Copying on plugin B and unmounting clears the active timer cleanly.
    await act(async () => {
      await view!.root.findByProps({ 'data-testid': 'plugin-hub-copy-error' }).props.onClick();
    });
    await act(async () => {
      view!.unmount();
    });
    view = undefined;
    expect(clearSpy).toHaveBeenCalledTimes(3);
  });
});
