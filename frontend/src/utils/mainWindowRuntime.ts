import { isWindowsUserAgent } from './bootSplash';

type WindowRuntimeMethod = (...args: unknown[]) => unknown;

type MainWindowRuntimeShim = {
  WindowGetSize?: WindowRuntimeMethod;
  WindowSetPosition?: WindowRuntimeMethod;
  WindowSetSize?: WindowRuntimeMethod;
  WindowShow?: WindowRuntimeMethod;
  WindowMaximise?: WindowRuntimeMethod;
  WindowUnmaximise?: WindowRuntimeMethod;
  WindowUnfullscreen?: WindowRuntimeMethod;
  WindowSetBackgroundColour?: WindowRuntimeMethod;
  WindowIsFullscreen?: WindowRuntimeMethod;
  WindowIsMaximised?: WindowRuntimeMethod;
};

const readRuntime = (): MainWindowRuntimeShim | undefined => {
  if (typeof window === 'undefined') return undefined;
  return (window as typeof window & { runtime?: unknown }).runtime as MainWindowRuntimeShim | undefined;
};

const callRuntime = (method: keyof MainWindowRuntimeShim, ...args: unknown[]): Promise<unknown> => {
  const runtime = readRuntime();
  const fn = runtime?.[method];
  if (typeof fn !== 'function') {
    return Promise.resolve(undefined);
  }
  try {
    return Promise.resolve(fn.apply(runtime, args));
  } catch (error) {
    return Promise.reject(error);
  }
};

export const setMainWindowPosition = (x: number, y: number): Promise<unknown> =>
  callRuntime('WindowSetPosition', x, y);

export const setMainWindowSize = (width: number, height: number): Promise<unknown> =>
  callRuntime('WindowSetSize', width, height);

export const showMainWindow = (): Promise<unknown> =>
  callRuntime('WindowShow');

export const maximiseMainWindow = (): Promise<unknown> =>
  callRuntime('WindowMaximise');

export const unmaximiseMainWindow = (): Promise<unknown> =>
  callRuntime('WindowUnmaximise');

export const unfullscreenMainWindow = (): Promise<unknown> =>
  callRuntime('WindowUnfullscreen');

export const getMainWindowSize = async (): Promise<{ width: number; height: number } | null> => {
  const raw = await callRuntime('WindowGetSize');
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as { w?: unknown; h?: unknown; width?: unknown; height?: unknown };
  const width = Math.trunc(Number(record.w ?? record.width ?? 0));
  const height = Math.trunc(Number(record.h ?? record.height ?? 0));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return { width, height };
};

export const setMainWindowBackgroundColour = (
  red: number,
  green: number,
  blue: number,
  alpha: number,
): Promise<unknown> => callRuntime('WindowSetBackgroundColour', red, green, blue, alpha);

export const isMainWindowFullscreen = async (): Promise<boolean> =>
  (await callRuntime('WindowIsFullscreen')) === true;

export const isMainWindowMaximised = async (): Promise<boolean> =>
  (await callRuntime('WindowIsMaximised')) === true;

/**
 * Match the native window surface to the boot splash before showing it so
 * WebView2 first-frame latency never exposes the default white HWND brush.
 */
export const setMainWindowSplashBackground = async (): Promise<void> => {
  if (!isWindowsUserAgent()) return;
  const dark = typeof document !== 'undefined'
    && document.documentElement?.getAttribute('data-theme') === 'dark';
  const [red, green, blue] = dark ? [20, 22, 26] : [244, 246, 248];
  try {
    await setMainWindowBackgroundColour(red, green, blue, 255);
  } catch {
    // Showing the window must never depend on a cosmetic background update.
  }
};
