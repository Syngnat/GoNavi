// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const runtimeMock = vi.hoisted(() => ({
  setPosition: vi.fn(async () => undefined),
  emit: vi.fn(async () => false),
}));

vi.mock('@wailsio/runtime', () => ({
  Window: {
    SetPosition: runtimeMock.setPosition,
  },
  Events: {
    Emit: runtimeMock.emit,
  },
}));

import { installWails3Bridge } from './wails3Bridge';

const runtimeWindow = window as unknown as Record<string, any>;

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  delete runtimeWindow.go;
  delete runtimeWindow.runtime;
  delete runtimeWindow._wails;
  delete runtimeWindow.__GONAVI_WAILS3__;
  delete runtimeWindow.__GONAVI_V3_BRIDGE__;
});

describe('installWails3Bridge runtime readiness', () => {
  it('wakes pending window calls as soon as _wails is assigned', async () => {
    vi.useFakeTimers();
    runtimeWindow.__GONAVI_WAILS3__ = true;
    installWails3Bridge();

    const pending = runtimeWindow.runtime.WindowSetPosition(12, 34);
    await Promise.resolve();
    runtimeWindow._wails = {};

    await expect(pending).resolves.toBeUndefined();
    expect(runtimeMock.setPosition).toHaveBeenCalledWith(12, 34);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('forwards single-object native menu sync payloads unwrapped to @wailsio/runtime Events.Emit', async () => {
    runtimeWindow.__GONAVI_WAILS3__ = true;
    runtimeWindow._wails = {};
    installWails3Bridge();

    const payload = { language: 'zh-CN', theme: 'dark' };
    await runtimeWindow.runtime.EventsEmit('gonavi:native-menu-sync', payload);

    expect(runtimeMock.emit).toHaveBeenCalledWith('gonavi:native-menu-sync', payload);
  });
});
