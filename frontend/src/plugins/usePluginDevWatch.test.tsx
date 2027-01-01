import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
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
vi.mock('../../wailsjs/go/app/App', () => host);

import { PLUGIN_LIFECYCLE_EVENT } from './events';
import {
  PLUGIN_DEV_RELOADED_EVENT,
  PLUGIN_DEV_WATCH_STORAGE_KEY,
  usePluginDevWatch,
  type PluginDevReloadedDetail,
  type PluginDevWatchState,
} from './usePluginDevWatch';

const DIGEST_V1 = '1'.repeat(64);
const DIGEST_V2 = '2'.repeat(64);
const DIGEST_V3 = '3'.repeat(64);

const manifest = (version = '1.0.0') => ({
  schemaVersion: 1,
  apiVersion: 1,
  id: 'com.gonavi.devplugin',
  name: 'Dev Plugin',
  version,
  permissions: [],
});

const statusPayload = (digest: string, generation: number, version = '1.0.0') => ({
  manifest: manifest(version),
  digest,
  state: 'running',
  desiredEnabled: true,
  generation,
  installedAt: '2026-12-26T00:00:00Z',
});

const ok = (data: unknown) => ({ success: true, data });

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => { store.delete(key); },
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
  };
}

describe('usePluginDevWatch', () => {
  let renderer: ReturnType<typeof create> | undefined;
  let watchState: PluginDevWatchState;
  let fakeWindow: EventTarget;
  let fakeDoc: EventTarget & { hidden: boolean; visibilityState: 'visible' | 'hidden' };
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalLocalStorage = globalThis.localStorage;

  function Harness() {
    watchState = usePluginDevWatch();
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    fakeWindow = new EventTarget();
    const docTarget = new EventTarget();
    fakeDoc = Object.assign(docTarget, {
      hidden: false,
      visibilityState: 'visible' as 'visible' | 'hidden',
      addEventListener: docTarget.addEventListener.bind(docTarget),
      removeEventListener: docTarget.removeEventListener.bind(docTarget),
      dispatchEvent: docTarget.dispatchEvent.bind(docTarget),
    });
    Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: createMemoryStorage(), configurable: true, writable: true });
  });

  afterEach(() => {
    if (renderer) {
      act(() => renderer!.unmount());
      renderer = undefined;
    }
    vi.useRealTimers();
    Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: originalLocalStorage, configurable: true, writable: true });
  });

  it('installs uninstalled dir, persists to localStorage, hot-reloads on 2500ms poll and emits events', async () => {
    let currentDigest = DIGEST_V1;
    let installedList: unknown[] = [];
    const reloadedEvents: PluginDevReloadedDetail[] = [];
    let lifecycleNotifications = 0;

    fakeWindow.addEventListener(PLUGIN_DEV_RELOADED_EVENT, (ev) => {
      reloadedEvents.push((ev as CustomEvent<PluginDevReloadedDetail>).detail);
    });
    fakeWindow.addEventListener(PLUGIN_LIFECYCLE_EVENT, () => {
      lifecycleNotifications += 1;
    });

    host.PluginInspect.mockImplementation(async (dirPath: string) => ok({
      manifest: manifest(currentDigest === DIGEST_V1 ? '1.0.0' : '1.1.0'),
      digest: currentDigest,
      sourcePath: dirPath,
      sizeBytes: 512,
    }));
    host.PluginList.mockImplementation(async () => ok(installedList));
    host.PluginInstall.mockImplementation(async (_path: string, digest: string) => {
      const next = statusPayload(digest, 1, '1.0.0');
      installedList = [next];
      return ok(next);
    });
    host.PluginReplace.mockImplementation(async (_path: string, digest: string) => {
      const next = statusPayload(digest, 2, '1.1.0');
      installedList = [next];
      return ok(next);
    });

    await act(async () => {
      renderer = create(<Harness />);
    });

    // Add directory -> initial install runs immediately and persists to localStorage.
    await act(async () => {
      await watchState.addDirectory('D:/plugins/my-dev-plugin');
    });

    expect(host.PluginInstall).toHaveBeenCalledWith('D:/plugins/my-dev-plugin', DIGEST_V1, true);
    expect(watchState.entries[0]).toMatchObject({
      path: 'D:/plugins/my-dev-plugin',
      pluginId: 'com.gonavi.devplugin',
      lastDigest: DIGEST_V1,
      reloadCount: 1,
      status: 'watching',
    });
    expect(localStorage.getItem(PLUGIN_DEV_WATCH_STORAGE_KEY)).toContain('D:/plugins/my-dev-plugin');
    expect(reloadedEvents).toHaveLength(1);
    expect(lifecycleNotifications).toBe(1);

    // Advance 2500ms with unchanged digest -> no duplicate replace call.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(host.PluginReplace).not.toHaveBeenCalled();
    expect(watchState.entries[0].reloadCount).toBe(1);

    // Change digest while document is hidden -> polling pauses automatically!
    fakeDoc.hidden = true;
    fakeDoc.visibilityState = 'hidden';
    fakeDoc.dispatchEvent(new Event('visibilitychange'));
    currentDigest = DIGEST_V2;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(host.PluginReplace).not.toHaveBeenCalled();

    // Document becomes visible again -> immediately polls and hot-reloads via replace!
    fakeDoc.hidden = false;
    fakeDoc.visibilityState = 'visible';
    await act(async () => {
      fakeDoc.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    expect(host.PluginReplace).toHaveBeenCalledWith('D:/plugins/my-dev-plugin', DIGEST_V2, true);
    expect(watchState.entries[0]).toMatchObject({
      lastDigest: DIGEST_V2,
      reloadCount: 2,
      status: 'watching',
    });
    expect(reloadedEvents).toHaveLength(2);
    expect(reloadedEvents[1].generation).toBe(2);
    expect(lifecycleNotifications).toBe(2);

    // Pause / resume and manual reloadNow trigger.
    act(() => {
      watchState.togglePause('D:/plugins/my-dev-plugin');
    });
    expect(watchState.entries[0].status).toBe('paused');
    currentDigest = DIGEST_V3;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(watchState.entries[0].lastDigest).toBe(DIGEST_V2);

    // Manual reloadNow forces immediate reload even while paused, preserving paused status afterwards.
    await act(async () => {
      await watchState.reloadNow('D:/plugins/my-dev-plugin');
    });
    expect(watchState.entries[0].lastDigest).toBe(DIGEST_V3);
    expect(watchState.entries[0].reloadCount).toBe(3);
    expect(watchState.entries[0].status).toBe('paused');

    // Remove directory clears entry and updates storage.
    act(() => {
      watchState.removeDirectory('D:/plugins/my-dev-plugin');
    });
    expect(watchState.entries).toHaveLength(0);
    expect(localStorage.getItem(PLUGIN_DEV_WATCH_STORAGE_KEY)).toBe('[]');
  });
});
