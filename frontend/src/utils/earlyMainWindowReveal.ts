import { isWindowsUserAgent } from './bootSplash';
import { PERSIST_STORAGE_KEY, unwrapPersistedStateRecord } from '../store/persistIdentity';
import { isMacLikePlatform, isWindowsPlatform } from './appearance';
import {
  applyRuntimeWindowPlacementAsync,
  loadMainWindowDisplayLayout,
  resolveCurrentWindowDisplay,
  resolveDisplayAwareLayout,
  resolveRuntimeWindowPlacement,
} from './mainWindowDisplayPlacement';
import {
  getMainWindowSize,
  isMainWindowFullscreen,
  isMainWindowMaximised,
  maximiseMainWindow,
  setMainWindowPosition,
  setMainWindowSize,
  setMainWindowSplashBackground,
  showMainWindow,
  unfullscreenMainWindow,
  unmaximiseMainWindow,
} from './mainWindowRuntime';
import { markStartupWindowGeometrySettled } from './mainWindowStartup';
import { isNativeDetachedWindowRoute } from './nativeDetachedWindowRoute';
import { resolveWailsWindowVisibleViewport } from './wailsWindowViewport';
import { MIN_MAIN_WINDOW_HEIGHT, MIN_MAIN_WINDOW_WIDTH } from './windowMinSize';
import {
  isStartupMaximisedWindowSettled,
  resolveDefaultStartupWindowBounds,
  resolveStartupWindowRestoreMode,
  type PersistedMainWindowState,
} from './windowStartupLayout';

type PersistedWindowBounds = {
  width: number;
  height: number;
  x: number;
  y: number;
  dpi?: number;
};

type PersistedStartupState = {
  windowBounds: PersistedWindowBounds | null;
  windowState: PersistedMainWindowState;
  startupMaximised: boolean;
};

let revealPromise: Promise<boolean> | null = null;
let earlyWindowRevealed = false;
let earlyAppliedBounds: PersistedWindowBounds | null = null;
let earlyResolvedWindowState: PersistedMainWindowState | null = null;

const isDocumentReloadNavigation = (): boolean => {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return false;
  }
  const entries = performance.getEntriesByType('navigation') as Array<{ type?: string }>;
  return entries?.[0]?.type === 'reload';
};

const readFiniteInteger = (value: unknown): number | null => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
};

const readPersistedBounds = (value: unknown): PersistedWindowBounds | null => {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const width = readFiniteInteger(raw.width);
  const height = readFiniteInteger(raw.height);
  const x = readFiniteInteger(raw.x);
  const y = readFiniteInteger(raw.y);
  if (
    width === null
    || height === null
    || x === null
    || y === null
    || width < MIN_MAIN_WINDOW_WIDTH
    || height < MIN_MAIN_WINDOW_HEIGHT
  ) {
    return null;
  }
  const dpi = readFiniteInteger(raw.dpi);
  return {
    width,
    height,
    x,
    y,
    ...(dpi !== null && dpi > 0 ? { dpi } : {}),
  };
};

const readPersistedStartupState = (): PersistedStartupState => {
  const fallback: PersistedStartupState = {
    windowBounds: null,
    windowState: 'normal',
    startupMaximised: false,
  };
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(PERSIST_STORAGE_KEY);
    if (!raw) return fallback;
    const state = unwrapPersistedStateRecord(JSON.parse(raw));
    if (!state) return fallback;
    return {
      windowBounds: readPersistedBounds(state.windowBounds),
      windowState: state.windowState === 'maximized' || state.windowState === 'fullscreen'
        ? state.windowState
        : 'normal',
      startupMaximised: state.startupFullscreen === true,
    };
  } catch {
    return fallback;
  }
};

const readVisibleViewport = () => resolveWailsWindowVisibleViewport(
  (typeof window !== 'undefined' ? window.screen : null) as Screen & {
    availLeft?: number;
    availTop?: number;
  },
  {
    innerWidth: typeof window !== 'undefined' ? window.innerWidth : 0,
    innerHeight: typeof window !== 'undefined' ? window.innerHeight : 0,
  },
  { useMonitorLocalOrigin: isMacLikePlatform() },
);

const canRevealMainWindowEarly = (): boolean => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (!isWindowsUserAgent()) return false;
  if (isNativeDetachedWindowRoute()) return false;
  if (window.location.pathname.startsWith('/plugin-pages/')) return false;
  return (window as typeof window & { __GONAVI_V3_BRIDGE__?: unknown }).__GONAVI_V3_BRIDGE__ === true;
};

const revealMainWindowSplash = async (): Promise<boolean> => {
  const persisted = readPersistedStartupState();
  const layout = await loadMainWindowDisplayLayout();
  const viewport = readVisibleViewport();
  const windows = isWindowsPlatform() || isWindowsUserAgent();
  const restoreMode = resolveStartupWindowRestoreMode(
    persisted.startupMaximised,
    persisted.windowState,
  );

  const persistedPlacement = persisted.windowBounds
    ? resolveRuntimeWindowPlacement(persisted.windowBounds, layout, viewport, windows, true)
    : null;
  const fallbackBounds = resolveDefaultStartupWindowBounds(viewport);
  const placement = persistedPlacement
    ?? resolveRuntimeWindowPlacement(fallbackBounds, layout, viewport, windows, true);
  if (!placement) return false;

  let appliedBounds: PersistedWindowBounds | null = null;
  let resolvedState: PersistedMainWindowState = restoreMode === 'maximised' ? 'maximized' : 'normal';
  const [maximised, fullscreen] = await Promise.all([
    isMainWindowMaximised(),
    isMainWindowFullscreen(),
  ]);

  // On frontend reload (Ctrl+R / F5 / HMR), the native HWND is already open in
  // the user's live state. Re-applying persisted normal bounds onto a live
  // window shrinks a maximised HWND without clearing WS_MAXIMIZE and clips the
  // WebView surface. Preserve the live native state and repair only if a prior
  // SetSize left WS_MAXIMIZE on a shrunken outer HWND.
  if (isDocumentReloadNavigation()) {
    await setMainWindowSplashBackground();
    if (fullscreen) {
      resolvedState = 'fullscreen';
    } else if (maximised) {
      const size = await getMainWindowSize();
      const awareLayout = resolveDisplayAwareLayout(layout);
      const currentDisplay = awareLayout ? resolveCurrentWindowDisplay(awareLayout) : null;
      const effectiveViewport = currentDisplay
        ? {
            availWidth: currentDisplay.width,
            availHeight: currentDisplay.height,
            availLeft: currentDisplay.x,
            availTop: currentDisplay.y,
          }
        : viewport;
      const settled = size
        ? isStartupMaximisedWindowSettled({
            isMaximised: true,
            isWindows: windows,
            windowWidth: size.width,
            windowHeight: size.height,
            surfaceWidth: typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : size.width,
            surfaceHeight: typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : size.height,
            viewport: effectiveViewport,
          })
        : true;
      if (!settled) {
        await unmaximiseMainWindow();
        await maximiseMainWindow();
      }
      resolvedState = 'maximized';
    } else {
      resolvedState = 'normal';
    }
    await showMainWindow();
    earlyAppliedBounds = null;
    earlyResolvedWindowState = resolvedState;
    earlyWindowRevealed = true;
    markStartupWindowGeometrySettled();
    return true;
  }

  if (restoreMode === 'maximised') {
    if (!maximised && !fullscreen) {
      await applyRuntimeWindowPlacementAsync(
        placement,
        windows,
        setMainWindowSize,
        setMainWindowPosition,
      );
      appliedBounds = placement.bounds;
    }
    await setMainWindowSplashBackground();
    await maximiseMainWindow();
    if (!await isMainWindowMaximised()) {
      return false;
    }
    resolvedState = 'maximized';
  } else {
    if (fullscreen) {
      await unfullscreenMainWindow();
    }
    if (maximised) {
      await unmaximiseMainWindow();
    }
    await Promise.all([
      applyRuntimeWindowPlacementAsync(
        placement,
        windows,
        setMainWindowSize,
        setMainWindowPosition,
      ),
      setMainWindowSplashBackground(),
    ]);
    appliedBounds = placement.bounds;
    resolvedState = 'normal';
  }

  await showMainWindow();
  earlyAppliedBounds = appliedBounds;
  earlyResolvedWindowState = resolvedState;
  earlyWindowRevealed = true;
  markStartupWindowGeometrySettled();
  return true;
};

export const startEarlyMainWindowReveal = (): Promise<boolean> => {
  if (revealPromise) return revealPromise;
  if (!canRevealMainWindowEarly()) {
    revealPromise = Promise.resolve(false);
    return revealPromise;
  }
  revealPromise = revealMainWindowSplash()
    .catch((error) => {
      console.warn('[GoNavi] Early window reveal failed:', error);
      return false;
    });
  return revealPromise;
};

export const waitForEarlyMainWindowReveal = async (): Promise<boolean> => {
  if (revealPromise) return revealPromise;
  return earlyWindowRevealed;
};

export const isEarlyMainWindowRevealed = (): boolean => earlyWindowRevealed;

export const getEarlyMainWindowAppliedBounds = (): PersistedWindowBounds | null => (
  earlyAppliedBounds ? { ...earlyAppliedBounds } : null
);

export const getEarlyMainWindowResolvedState = (): PersistedMainWindowState | null =>
  earlyResolvedWindowState;
