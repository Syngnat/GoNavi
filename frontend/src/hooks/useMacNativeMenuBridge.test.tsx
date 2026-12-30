import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
const emitted: Array<[string, unknown[]]> = [];

vi.mock('../../wailsjs/runtime', () => ({
  EventsOn: (name: string, callback: (...args: unknown[]) => void) => {
    const set = listeners.get(name) ?? new Set();
    set.add(callback);
    listeners.set(name, set);
    return () => set.delete(callback);
  },
  EventsEmit: (name: string, ...args: unknown[]) => {
    emitted.push([name, args]);
  },
}));

import { MAC_NATIVE_MENU_EVENTS, useMacNativeMenuBridge, type MacNativeMenuBridgeOptions } from './useMacNativeMenuBridge';

const fire = (name: string) => listeners.get(name)?.forEach((callback) => callback());
const listenerCount = () => Array.from(listeners.values()).reduce((sum, set) => sum + set.size, 0);

function Harness(props: MacNativeMenuBridgeOptions) {
  useMacNativeMenuBridge(props);
  return null;
}

afterEach(() => {
  listeners.clear();
  emitted.length = 0;
});

describe('useMacNativeMenuBridge', () => {
  it('coalesces initial and simultaneous language+theme syncs and routes native clicks to the latest handlers', () => {
    const first = { onOpenPreferences: vi.fn(), onToggleTheme: vi.fn(), onOpenThemeSettings: vi.fn(), onOpenDrivers: vi.fn(), onCheckUpdate: vi.fn(), onOpenAbout: vi.fn() };
    const second = { onOpenPreferences: vi.fn(), onToggleTheme: vi.fn(), onOpenThemeSettings: vi.fn(), onOpenDrivers: vi.fn(), onCheckUpdate: vi.fn(), onOpenAbout: vi.fn() };
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(<Harness enabled language="zh-CN" themeMode="dark" {...first} />);
    });
    // Initial mount emits a single coalesced sync event instead of back-to-back language + theme events.
    expect(emitted).toEqual([
      [MAC_NATIVE_MENU_EVENTS.sync, [{ language: 'zh-CN', theme: 'dark' }]],
    ]);
    expect(listenerCount()).toBe(6);

    // Parent re-render with new callbacks and both language + theme updated: keeps listeners and coalesces sync.
    act(() => {
      renderer.update(<Harness enabled language="en-US" themeMode="light" {...second} />);
    });
    expect(listenerCount()).toBe(6);
    expect(emitted).toEqual([
      [MAC_NATIVE_MENU_EVENTS.sync, [{ language: 'zh-CN', theme: 'dark' }]],
      [MAC_NATIVE_MENU_EVENTS.sync, [{ language: 'en-US', theme: 'light' }]],
    ]);

    fire(MAC_NATIVE_MENU_EVENTS.openPreferences);
    fire(MAC_NATIVE_MENU_EVENTS.toggleTheme);
    fire(MAC_NATIVE_MENU_EVENTS.openThemeSettings);
    fire(MAC_NATIVE_MENU_EVENTS.openDrivers);
    fire(MAC_NATIVE_MENU_EVENTS.checkUpdate);
    fire(MAC_NATIVE_MENU_EVENTS.openAbout);
    expect(first.onOpenPreferences).not.toHaveBeenCalled();
    expect(first.onOpenDrivers).not.toHaveBeenCalled();
    expect(second.onOpenPreferences).toHaveBeenCalledTimes(1);
    expect(second.onToggleTheme).toHaveBeenCalledTimes(1);
    expect(first.onOpenThemeSettings).not.toHaveBeenCalled();
    expect(second.onOpenThemeSettings).toHaveBeenCalledTimes(1);
    expect(second.onOpenDrivers).toHaveBeenCalledTimes(1);
    expect(first.onCheckUpdate).not.toHaveBeenCalled();
    expect(second.onCheckUpdate).toHaveBeenCalledTimes(1);
    expect(second.onOpenAbout).toHaveBeenCalledTimes(1);

    act(() => renderer.unmount());
    expect(listenerCount()).toBe(0);
  });

  it('emits individual language or theme events when only one field changes and ignores unchanged rerenders', () => {
    const handlers = { onOpenPreferences: vi.fn(), onToggleTheme: vi.fn(), onOpenThemeSettings: vi.fn(), onOpenDrivers: vi.fn(), onCheckUpdate: vi.fn(), onOpenAbout: vi.fn() };
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(<Harness enabled language="zh-CN" themeMode="light" {...handlers} />);
    });
    expect(emitted).toEqual([
      [MAC_NATIVE_MENU_EVENTS.sync, [{ language: 'zh-CN', theme: 'light' }]],
    ]);

    // Unchanged rerender (including surrounding whitespace on language) must not re-emit.
    act(() => {
      renderer.update(<Harness enabled language=" zh-CN " themeMode="light" {...handlers} />);
    });
    expect(emitted).toHaveLength(1);

    // Theme-only change emits only the lightweight theme event.
    act(() => {
      renderer.update(<Harness enabled language="zh-CN" themeMode="dark" {...handlers} />);
    });
    expect(emitted).toEqual([
      [MAC_NATIVE_MENU_EVENTS.sync, [{ language: 'zh-CN', theme: 'light' }]],
      [MAC_NATIVE_MENU_EVENTS.theme, ['dark']],
    ]);

    // Language-only change emits only the language event.
    act(() => {
      renderer.update(<Harness enabled language="ja-JP" themeMode="dark" {...handlers} />);
    });
    expect(emitted).toEqual([
      [MAC_NATIVE_MENU_EVENTS.sync, [{ language: 'zh-CN', theme: 'light' }]],
      [MAC_NATIVE_MENU_EVENTS.theme, ['dark']],
      [MAC_NATIVE_MENU_EVENTS.language, ['ja-JP']],
    ]);
  });

  it('handles empty initial language and re-syncs when re-enabled', () => {
    const handlers = { onOpenPreferences: vi.fn(), onToggleTheme: vi.fn(), onOpenThemeSettings: vi.fn(), onOpenDrivers: vi.fn(), onCheckUpdate: vi.fn(), onOpenAbout: vi.fn() };
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(<Harness enabled language="" themeMode="dark" {...handlers} />);
    });
    expect(emitted).toEqual([
      [MAC_NATIVE_MENU_EVENTS.theme, ['dark']],
    ]);

    act(() => {
      renderer.update(<Harness enabled language="zh-CN" themeMode="dark" {...handlers} />);
    });
    expect(emitted).toEqual([
      [MAC_NATIVE_MENU_EVENTS.theme, ['dark']],
      [MAC_NATIVE_MENU_EVENTS.language, ['zh-CN']],
    ]);

    // Toggling enabled off then on clears cached state and re-emits a coalesced sync.
    act(() => {
      renderer.update(<Harness enabled={false} language="zh-CN" themeMode="dark" {...handlers} />);
    });
    expect(listenerCount()).toBe(0);
    act(() => {
      renderer.update(<Harness enabled language="zh-CN" themeMode="dark" {...handlers} />);
    });
    expect(listenerCount()).toBe(6);
    expect(emitted).toEqual([
      [MAC_NATIVE_MENU_EVENTS.theme, ['dark']],
      [MAC_NATIVE_MENU_EVENTS.language, ['zh-CN']],
      [MAC_NATIVE_MENU_EVENTS.sync, [{ language: 'zh-CN', theme: 'dark' }]],
    ]);
  });

  it('does nothing outside the macOS desktop runtime', () => {
    act(() => {
      create(<Harness enabled={false} language="zh-CN" themeMode="light" onOpenThemeSettings={vi.fn()} onOpenPreferences={vi.fn()} onToggleTheme={vi.fn()} onOpenDrivers={vi.fn()} onCheckUpdate={vi.fn()} onOpenAbout={vi.fn()} />);
    });
    expect(listenerCount()).toBe(0);
    expect(emitted).toEqual([]);
  });
});
