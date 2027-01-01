import { useCallback, useEffect, useRef, useState } from 'react';
import { pluginAPI } from './api';
import { PluginAPIError, pluginErrorText } from './apiResult';
import { notifyPluginLifecycle } from './events';
import type { PluginStatus } from './types';

export const PLUGIN_DEV_WATCH_STORAGE_KEY = 'gonavi.plugin.devWatchDirs.v1';
export const PLUGIN_DEV_RELOADED_EVENT = 'gonavi:plugin-dev-reloaded';
export const DEFAULT_PLUGIN_DEV_WATCH_INTERVAL_MS = 2500;

export type PluginDevWatchStatus = 'watching' | 'reloading' | 'error' | 'paused';

export interface PluginDevWatchEntry {
  path: string;
  pluginId?: string;
  pluginName?: string;
  lastDigest?: string;
  reloadCount: number;
  lastReloadAt?: string;
  status: PluginDevWatchStatus;
  lastError?: string;
}

export interface PluginDevReloadedDetail {
  path: string;
  pluginId: string;
  pluginName: string;
  digest: string;
  generation: number;
  reloadCount: number;
  reloadedAt: string;
}

export interface UsePluginDevWatchOptions {
  intervalMs?: number;
  enabled?: boolean;
}

interface PersistedWatchItem {
  path: string;
  paused?: boolean;
  pluginId?: string;
  pluginName?: string;
  lastDigest?: string;
}

function isDocHidden(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.hidden || document.visibilityState === 'hidden');
}

export function loadPersistedDevWatchEntries(): PluginDevWatchEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PLUGIN_DEV_WATCH_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const entries: PluginDevWatchEntry[] = [];
    for (const item of parsed) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        entries.push({ path: trimmed, reloadCount: 0, status: 'watching' });
      } else if (item && typeof item === 'object' && !Array.isArray(item)) {
        const rec = item as Partial<PersistedWatchItem>;
        const trimmed = typeof rec.path === 'string' ? rec.path.trim() : '';
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        entries.push({
          path: trimmed,
          pluginId: typeof rec.pluginId === 'string' ? rec.pluginId : undefined,
          pluginName: typeof rec.pluginName === 'string' ? rec.pluginName : undefined,
          lastDigest: typeof rec.lastDigest === 'string' ? rec.lastDigest : undefined,
          reloadCount: 0,
          status: rec.paused ? 'paused' : 'watching',
        });
      }
    }
    return entries;
  } catch {
    return [];
  }
}

function savePersistedDevWatchEntries(entries: readonly PluginDevWatchEntry[], pausedPaths: ReadonlySet<string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const payload: PersistedWatchItem[] = entries.map((entry) => ({
      path: entry.path,
      ...(pausedPaths.has(entry.path) || entry.status === 'paused' ? { paused: true } : {}),
      ...(entry.pluginId ? { pluginId: entry.pluginId } : {}),
      ...(entry.pluginName ? { pluginName: entry.pluginName } : {}),
      ...(entry.lastDigest ? { lastDigest: entry.lastDigest } : {}),
    }));
    localStorage.setItem(PLUGIN_DEV_WATCH_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function emitDevReloaded(detail: PluginDevReloadedDetail): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent<PluginDevReloadedDetail>(PLUGIN_DEV_RELOADED_EVENT, { detail }));
  }
  notifyPluginLifecycle();
}

export function usePluginDevWatch(options: UsePluginDevWatchOptions = {}) {
  const intervalMs = options.intervalMs ?? DEFAULT_PLUGIN_DEV_WATCH_INTERVAL_MS;
  const hookEnabled = options.enabled ?? true;
  const [entries, setEntries] = useState<PluginDevWatchEntry[]>(() => loadPersistedDevWatchEntries());
  const [paused, setPaused] = useState<boolean>(false);
  const entriesRef = useRef<PluginDevWatchEntry[]>(entries);
  const pausedRef = useRef<boolean>(paused);
  const pausedPathsRef = useRef<Set<string> | null>(null);
  if (pausedPathsRef.current === null) {
    pausedPathsRef.current = new Set(entries.filter((e) => e.status === 'paused').map((e) => e.path));
  }
  const inFlightRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef<boolean>(true);

  const isPathPaused = useCallback((normalizedPath: string): boolean => (
    pausedRef.current || Boolean(pausedPathsRef.current?.has(normalizedPath))
  ), []);

  const applyEntries = useCallback((next: PluginDevWatchEntry[]) => {
    entriesRef.current = next;
    savePersistedDevWatchEntries(next, pausedPathsRef.current ?? new Set());
    setEntries(next);
  }, []);

  const syncSingleDirectory = useCallback(async (dirPath: string, forceReload: boolean): Promise<void> => {
    const normalized = dirPath.trim();
    if (!normalized || inFlightRef.current.has(normalized)) return;
    const current = entriesRef.current.find((item) => item.path === normalized);
    if (!current) return;
    if (!forceReload && (isPathPaused(normalized) || current.status === 'paused')) return;

    inFlightRef.current.add(normalized);
    try {
      const inspection = await pluginAPI.inspect(normalized);
      if (!mountedRef.current) return;
      const afterInspect = entriesRef.current.find((item) => item.path === normalized);
      if (!afterInspect) return;
      if (!forceReload && (isPathPaused(normalized) || afterInspect.status === 'paused')) return;

      const pluginId = inspection.manifest.id;
      const pluginName = inspection.manifest.name;
      const digest = inspection.digest;

      let installedRecord: PluginStatus | undefined;
      let listKnown = false;
      try {
        const list = await pluginAPI.list();
        listKnown = true;
        installedRecord = list.find((item) => item.manifest.id === pluginId);
      } catch {
        listKnown = false;
      }
      if (!mountedRef.current) return;
      const latest = entriesRef.current.find((item) => item.path === normalized);
      if (!latest) return;
      if (!forceReload && (isPathPaused(normalized) || latest.status === 'paused')) return;

      const needsInitialInstall = listKnown && !installedRecord;
      const installedOutdated = Boolean(installedRecord && installedRecord.digest !== digest);
      const digestChanged = latest.lastDigest !== undefined && latest.lastDigest !== digest;
      const shouldReload = forceReload || needsInitialInstall || installedOutdated || digestChanged;

      if (!shouldReload) {
        const restingStatus: PluginDevWatchStatus = isPathPaused(normalized) ? 'paused' : 'watching';
        applyEntries(entriesRef.current.map((item) => (
          item.path === normalized
            ? { ...item, pluginId, pluginName, lastDigest: digest, status: restingStatus, lastError: undefined }
            : item
        )));
        return;
      }

      const wasPausedBeforeReload = isPathPaused(normalized) || latest.status === 'paused';
      applyEntries(entriesRef.current.map((item) => (
        item.path === normalized
          ? { ...item, pluginId, pluginName, status: 'reloading', lastError: undefined }
          : item
      )));

      let status: PluginStatus;
      if (needsInitialInstall) {
        status = await pluginAPI.install(normalized, digest, true);
      } else {
        try {
          status = await pluginAPI.replace(normalized, digest, true);
        } catch (replaceErr) {
          const notFound = replaceErr instanceof PluginAPIError && replaceErr.key === 'plugin.backend.error.plugin_not_found';
          if (!notFound) throw replaceErr;
          status = await pluginAPI.install(normalized, digest, true);
        }
      }
      if (!mountedRef.current) return;
      const postReloadEntry = entriesRef.current.find((item) => item.path === normalized);
      if (!postReloadEntry) return;

      const reloadedAt = new Date().toISOString();
      const nextCount = postReloadEntry.reloadCount + 1;
      const finalPaused = wasPausedBeforeReload || isPathPaused(normalized);
      applyEntries(entriesRef.current.map((item) => (
        item.path === normalized
          ? {
              ...item,
              pluginId: status.manifest.id,
              pluginName: status.manifest.name,
              lastDigest: status.digest,
              reloadCount: nextCount,
              lastReloadAt: reloadedAt,
              status: finalPaused ? 'paused' : 'watching',
              lastError: undefined,
            }
          : item
      )));

      emitDevReloaded({
        path: normalized,
        pluginId: status.manifest.id,
        pluginName: status.manifest.name,
        digest: status.digest,
        generation: status.generation,
        reloadCount: nextCount,
        reloadedAt,
      });
    } catch (cause) {
      if (!mountedRef.current) return;
      if (!entriesRef.current.some((item) => item.path === normalized)) return;
      const message = pluginErrorText(cause);
      const stillPaused = isPathPaused(normalized);
      applyEntries(entriesRef.current.map((item) => (
        item.path === normalized
          ? { ...item, status: stillPaused ? 'paused' : 'error', lastError: message }
          : item
      )));
    } finally {
      inFlightRef.current.delete(normalized);
    }
  }, [applyEntries, isPathPaused]);

  const pollActiveDirectories = useCallback(async () => {
    if (!hookEnabled || pausedRef.current || isDocHidden()) return;
    const snapshot = entriesRef.current.filter((entry) => entry.status !== 'paused' && !isPathPaused(entry.path));
    await Promise.all(snapshot.map((entry) => syncSingleDirectory(entry.path, false)));
  }, [hookEnabled, isPathPaused, syncSingleDirectory]);

  const addDirectory = useCallback(async (dirPath: string): Promise<void> => {
    const trimmed = dirPath.trim();
    if (!trimmed) return;
    const exists = entriesRef.current.some((item) => item.path === trimmed);
    if (!exists) {
      const initialStatus: PluginDevWatchStatus = isPathPaused(trimmed) ? 'paused' : 'watching';
      applyEntries([...entriesRef.current, { path: trimmed, reloadCount: 0, status: initialStatus }]);
    }
    if (!isPathPaused(trimmed)) {
      await syncSingleDirectory(trimmed, false);
    }
  }, [applyEntries, isPathPaused, syncSingleDirectory]);

  const removeDirectory = useCallback((dirPath: string): void => {
    const trimmed = dirPath.trim();
    pausedPathsRef.current?.delete(trimmed);
    applyEntries(entriesRef.current.filter((item) => item.path !== trimmed));
  }, [applyEntries]);

  const pauseDirectory = useCallback((dirPath: string): void => {
    const trimmed = dirPath.trim();
    pausedPathsRef.current?.add(trimmed);
    applyEntries(entriesRef.current.map((item) => (item.path === trimmed ? { ...item, status: 'paused' } : item)));
  }, [applyEntries]);

  const resumeDirectory = useCallback(async (dirPath: string): Promise<void> => {
    const trimmed = dirPath.trim();
    pausedPathsRef.current?.delete(trimmed);
    const nextStatus: PluginDevWatchStatus = pausedRef.current ? 'paused' : 'watching';
    applyEntries(entriesRef.current.map((item) => (
      item.path === trimmed ? { ...item, status: nextStatus, lastError: undefined } : item
    )));
    if (!pausedRef.current) {
      await syncSingleDirectory(trimmed, false);
    }
  }, [applyEntries, syncSingleDirectory]);

  const togglePause = useCallback((dirPath?: string): void => {
    if (dirPath !== undefined) {
      const trimmed = dirPath.trim();
      const target = entriesRef.current.find((item) => item.path === trimmed);
      if (!target) return;
      if (pausedPathsRef.current?.has(trimmed) || target.status === 'paused') {
        void resumeDirectory(trimmed);
      } else {
        pauseDirectory(trimmed);
      }
      return;
    }
    const nextPaused = !pausedRef.current;
    pausedRef.current = nextPaused;
    setPaused(nextPaused);
    applyEntries(entriesRef.current.map((item) => {
      if (nextPaused || pausedPathsRef.current?.has(item.path)) {
        return { ...item, status: 'paused' };
      }
      return { ...item, status: item.lastError ? 'error' : 'watching' };
    }));
    if (!nextPaused) {
      void pollActiveDirectories();
    }
  }, [applyEntries, pauseDirectory, pollActiveDirectories, resumeDirectory]);

  const reloadNow = useCallback(async (dirPath?: string): Promise<void> => {
    if (dirPath !== undefined) {
      await syncSingleDirectory(dirPath, true);
      return;
    }
    const targets = entriesRef.current.map((entry) => entry.path);
    await Promise.all(targets.map((path) => syncSingleDirectory(path, true)));
  }, [syncSingleDirectory]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const hasActiveEntries = entries.some((entry) => entry.status !== 'paused');

  useEffect(() => {
    if (!hookEnabled || paused || !hasActiveEntries) return undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stopTimer = () => {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const startTimer = () => {
      if (timer !== undefined || isDocHidden()) return;
      timer = setInterval(() => {
        if (isDocHidden()) {
          stopTimer();
          return;
        }
        void pollActiveDirectories();
      }, intervalMs);
    };

    if (!isDocHidden()) {
      void pollActiveDirectories();
      startTimer();
    }

    const onVisibilityChange = () => {
      if (isDocHidden()) {
        stopTimer();
      } else {
        void pollActiveDirectories();
        startTimer();
      }
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      stopTimer();
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [hasActiveEntries, hookEnabled, intervalMs, paused, pollActiveDirectories]);

  return {
    entries,
    paused,
    addDirectory,
    removeDirectory,
    pauseDirectory,
    resumeDirectory,
    togglePause,
    reloadNow,
  };
}

export type PluginDevWatchState = ReturnType<typeof usePluginDevWatch>;
