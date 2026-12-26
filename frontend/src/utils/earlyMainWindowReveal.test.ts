/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type EarlyRevealModule = typeof import('./earlyMainWindowReveal');

const loadModule = async (): Promise<EarlyRevealModule> => {
  vi.resetModules();
  return import('./earlyMainWindowReveal');
};

const installWindowsEnvironment = () => {
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    platform: 'Win32',
    language: 'zh-CN',
    languages: ['zh-CN'],
  });
  const runtimeHost = window as unknown as Record<string, unknown>;
  runtimeHost.__GONAVI_V3_BRIDGE__ = true;
  runtimeHost._wails = {};
  runtimeHost.go = {
    app: {
      App: {
        GetMainWindowDisplayLayout: vi.fn(async () => ({
          success: true,
          data: {
            displays: [
              { x: 0, y: 0, width: 1920, height: 1040, primary: true, current: true },
            ],
            positionIsGlobal: true,
          },
        })),
      },
    },
  };
  const calls: string[] = [];
  const runtime = {
    WindowGetSize: vi.fn(async () => ({ w: 1920, h: 1040 })),
    WindowSetPosition: vi.fn(async (x: number, y: number) => { calls.push(`position:${x},${y}`); }),
    WindowSetSize: vi.fn(async (width: number, height: number) => { calls.push(`size:${width},${height}`); }),
    WindowSetBackgroundColour: vi.fn(async (r: number, g: number, b: number, a: number) => {
      calls.push(`background:${r},${g},${b},${a}`);
    }),
    WindowShow: vi.fn(async () => { calls.push('show'); }),
    WindowMaximise: vi.fn(async () => { calls.push('maximise'); }),
    WindowUnmaximise: vi.fn(async () => { calls.push('unmaximise'); }),
    WindowUnfullscreen: vi.fn(async () => { calls.push('unfullscreen'); }),
    WindowIsMaximised: vi.fn(async () => false),
    WindowIsFullscreen: vi.fn(async () => false),
  };
  runtimeHost.runtime = runtime;
  document.documentElement.setAttribute('data-theme', 'light');
  return { runtime, calls };
};

describe('earlyMainWindowReveal', () => {
  beforeEach(() => {
    localStorage.clear();
    const host = window as unknown as Record<string, unknown>;
    delete host.__GONAVI_V3_BRIDGE__;
    delete host._wails;
    delete host.runtime;
    delete host.go;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    const host = window as unknown as Record<string, unknown>;
    delete host.__GONAVI_V3_BRIDGE__;
    delete host._wails;
    delete host.runtime;
    delete host.go;
    localStorage.clear();
  });

  it('restores persisted bounds, paints the splash background, and shows the window early', async () => {
    const { calls } = installWindowsEnvironment();
    localStorage.setItem('lite-db-storage', JSON.stringify({
      version: 22,
      state: {
        windowState: 'normal',
        startupFullscreen: false,
        windowBounds: { width: 1218, height: 692, x: 226, y: 82 },
      },
    }));
    const startup = await loadModule();
    const geometry = await import('./mainWindowStartup');

    await expect(startup.startEarlyMainWindowReveal()).resolves.toBe(true);
    expect(startup.isEarlyMainWindowRevealed()).toBe(true);
    expect(startup.getEarlyMainWindowAppliedBounds()).toEqual({ width: 1218, height: 692, x: 226, y: 82 });
    expect(calls).toHaveLength(4);
    expect(calls[0]).toBe('position:226,82');
    expect(calls.slice(1, 3)).toEqual(expect.arrayContaining([
      'size:1218,692',
      'background:244,246,248,255',
    ]));
    expect(calls[3]).toBe('show');
    await expect(geometry.waitForStartupWindowGeometrySettled(10_000)).resolves.toBeUndefined();
  });

  it('seeds normal bounds before maximising when the startup preference requests it', async () => {
    let maximised = false;
    const { runtime, calls } = installWindowsEnvironment();
    runtime.WindowIsMaximised.mockImplementation(async () => maximised);
    runtime.WindowMaximise.mockImplementation(async () => {
      calls.push('maximise');
      maximised = true;
    });
    localStorage.setItem('lite-db-storage', JSON.stringify({
      version: 22,
      state: {
        windowState: 'normal',
        startupFullscreen: true,
        windowBounds: { width: 1218, height: 692, x: 226, y: 82 },
      },
    }));
    const startup = await loadModule();

    await expect(startup.startEarlyMainWindowReveal()).resolves.toBe(true);
    expect(calls).toEqual([
      'position:226,82',
      'size:1218,692',
      'background:244,246,248,255',
      'maximise',
      'show',
    ]);
    expect(startup.isEarlyMainWindowRevealed()).toBe(true);
  });

  it('restores raw persisted state payloads without the Zustand wrapper', async () => {
    const { calls } = installWindowsEnvironment();
    localStorage.setItem('lite-db-storage', JSON.stringify({
      windowState: 'normal',
      startupFullscreen: false,
      windowBounds: { width: 1218, height: 692, x: 226, y: 82 },
    }));
    const startup = await loadModule();

    await expect(startup.startEarlyMainWindowReveal()).resolves.toBe(true);
    expect(calls[0]).toBe('position:226,82');
    expect(calls.slice(1, 3)).toEqual(expect.arrayContaining([
      'size:1218,692',
      'background:244,246,248,255',
    ]));
    expect(calls[3]).toBe('show');
    expect(startup.getEarlyMainWindowAppliedBounds()).toEqual({ width: 1218, height: 692, x: 226, y: 82 });
  });

  it('falls back to centered default bounds when no persisted window exists', async () => {
    const { calls } = installWindowsEnvironment();
    const startup = await loadModule();

    await expect(startup.startEarlyMainWindowReveal()).resolves.toBe(true);
    expect(calls[0]).toMatch(/^position:/);
    expect(calls.slice(1, 3)).toEqual(expect.arrayContaining([
      expect.stringMatching(/^size:/),
      'background:244,246,248,255',
    ]));
    expect(calls[3]).toBe('show');
    expect(startup.getEarlyMainWindowAppliedBounds()).not.toBeNull();
  });

  it('does not touch the window on non-Windows or non-Wails runtimes', async () => {
    const { runtime } = installWindowsEnvironment();
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)',
      platform: 'MacIntel',
      language: 'zh-CN',
      languages: ['zh-CN'],
    });
    const startup = await loadModule();

    await expect(startup.startEarlyMainWindowReveal()).resolves.toBe(false);
    expect(startup.isEarlyMainWindowRevealed()).toBe(false);
    expect(runtime.WindowShow).not.toHaveBeenCalled();
    expect(runtime.WindowSetPosition).not.toHaveBeenCalled();
  });

  it('unmaximises before applying normal bounds so SetSize never shrinks a WS_MAXIMIZE HWND', async () => {
    const { runtime, calls } = installWindowsEnvironment();
    runtime.WindowIsMaximised.mockResolvedValue(true);
    localStorage.setItem('lite-db-storage', JSON.stringify({
      state: {
        windowState: 'normal',
        startupFullscreen: false,
        windowBounds: { width: 1218, height: 692, x: 226, y: 82 },
      },
    }));
    const startup = await loadModule();

    await expect(startup.startEarlyMainWindowReveal()).resolves.toBe(true);
    expect(calls[0]).toBe('unmaximise');
    expect(calls).toContain('position:226,82');
    expect(calls).toContain('size:1218,692');
    expect(startup.getEarlyMainWindowResolvedState()).toBe('normal');
  });

  it('preserves live maximised geometry on frontend reload and repairs shrunken WS_MAXIMIZE windows', async () => {
    const { runtime, calls } = installWindowsEnvironment();
    runtime.WindowIsMaximised.mockResolvedValue(true);
    runtime.WindowGetSize.mockResolvedValue({ w: 960, h: 620 });
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'reload' } as unknown as PerformanceEntry]);
    localStorage.setItem('lite-db-storage', JSON.stringify({
      state: {
        windowState: 'normal',
        startupFullscreen: false,
        windowBounds: { width: 960, height: 620, x: 100, y: 80 },
      },
    }));
    const startup = await loadModule();

    await expect(startup.startEarlyMainWindowReveal()).resolves.toBe(true);
    expect(runtime.WindowSetSize).not.toHaveBeenCalled();
    expect(runtime.WindowSetPosition).not.toHaveBeenCalled();
    expect(calls).toContain('unmaximise');
    expect(calls).toContain('maximise');
    expect(startup.getEarlyMainWindowResolvedState()).toBe('maximized');
  });
});
