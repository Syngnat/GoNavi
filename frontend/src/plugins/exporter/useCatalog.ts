import { useCallback, useEffect, useRef, useState } from 'react';
import { PluginAPIError } from '../apiResult';
import { PLUGIN_LIFECYCLE_EVENT } from '../events';
import { subscribePluginContributionInvalidation } from '../invalidation';
import { isWebRuntime } from '../../utils/browserFileTransfer';
import { fetchPluginExporters } from './api';
import { exporterSnapshotKey } from './decode';
import type { PluginExporterCatalog } from './types';
import { startVisibilityAndIdlePolling } from '../../utils/documentVisibilityPause';
const EMPTY: PluginExporterCatalog = Object.freeze({ items: Object.freeze([]), truncated: false });
export interface ExporterChoice { readonly format: string; readonly snapshotKey: string; readonly epoch: number }
interface InFlightExporterCatalog { ticket: number; promise: Promise<void> }
export function usePluginExporterCatalog(enabled: boolean) {
  const active = enabled && !isWebRuntime(); const [catalog, setCatalog] = useState(EMPTY); const [loading, setLoading] = useState(false);
  const [error, setError] = useState(''); const [loaded, setLoaded] = useState(false); const [epochValue, setEpoch] = useState(0);
  const current = useRef({ active, catalog: EMPTY, epoch: 0, loaded: false, fingerprint: JSON.stringify(EMPTY) }); current.current.active = active;
  const mounted = useRef(false);
  const pendingLifecycleRefresh = useRef(false);
  const inFlight = useRef<InFlightExporterCatalog | null>(null); const cancelWait = useRef<() => void>();
  const clearWait = useCallback(() => {
    const stopWait = cancelWait.current;
    cancelWait.current = undefined;
    stopWait?.();
  }, []);
  const commit = useCallback((next: PluginExporterCatalog) => {
    const fingerprint = JSON.stringify(next);
    if (fingerprint !== current.current.fingerprint) {
      current.current.fingerprint = fingerprint;
      current.current.catalog = next;
      setCatalog(next);
    }
  }, []);
  const invalidate = useCallback((pluginId?: string) => {
    current.current.epoch++; setEpoch(current.current.epoch); clearWait(); setLoading(false);
    commit(Object.freeze({ ...current.current.catalog, items: Object.freeze(current.current.catalog.items.map((item) => !pluginId || item.pluginId === pluginId ? Object.freeze({ ...item, available: false, reason: 'runtime_unavailable' }) : item)) }));
  }, [clearWait, commit]);
  const waitWithDeadline = useCallback((request: Promise<void>, ticket: number, background: boolean): Promise<void> => {
    if (!background || !current.current.loaded) setLoading(true);
    let waitCancelled = false;
    let resolveCancel: () => void = () => {};
    const cancellation = new Promise<void>((resolve) => { resolveCancel = resolve; });
    const stopWait = () => { waitCancelled = true; resolveCancel(); };
    cancelWait.current = stopWait;
    const deadline = setTimeout(() => { if (ticket === current.current.epoch && current.current.active && mounted.current) { invalidate(); setError('plugin.exporter.error.catalog_timeout'); } stopWait(); }, 10000);
    return Promise.race([request, cancellation]).finally(() => {
      clearTimeout(deadline); if (cancelWait.current === stopWait) cancelWait.current = undefined;
      if (!waitCancelled && ticket === current.current.epoch && current.current.active && mounted.current) setLoading(false);
    });
  }, [invalidate]);
  const refresh = useCallback((background = false): Promise<void> => {
    if (!current.current.active) return Promise.resolve();
    const activeRequest = inFlight.current;
    if (activeRequest) {
      if (activeRequest.ticket !== current.current.epoch || cancelWait.current) return Promise.resolve();
      return waitWithDeadline(activeRequest.promise, activeRequest.ticket, background);
    }
    const ticket = current.current.epoch;
    let entry!: InFlightExporterCatalog;
    const request = (async () => {
      try {
        const next = await fetchPluginExporters();
        if (ticket === current.current.epoch && current.current.active && mounted.current) { commit(next); setLoaded(true); current.current.loaded = true; setError(''); }
      } catch (cause) {
        if (ticket === current.current.epoch && current.current.active && mounted.current) { invalidate(); setError(cause instanceof PluginAPIError ? cause.key : 'plugin.exporter.error.catalog'); }
      } finally {
        if (inFlight.current === entry) {
          inFlight.current = null;
          if (pendingLifecycleRefresh.current && current.current.active && mounted.current) {
            pendingLifecycleRefresh.current = false;
            void refresh(true);
          }
        }
      }
    })();
    entry = { ticket, promise: request };
    inFlight.current = entry;
    return waitWithDeadline(request, ticket, background);
  }, [commit, invalidate, waitWithDeadline]);
  useEffect(() => {
    if (!active) {
      mounted.current = false; pendingLifecycleRefresh.current = false; current.current.epoch++; setEpoch(current.current.epoch);
      clearWait(); commit(EMPTY); setLoading(false); setLoaded(false); current.current.loaded = false;
      return;
    }
    mounted.current = true;
    void refresh();
    const stopPolling = startVisibilityAndIdlePolling({
      intervalMs: 5000,
      onTick: () => void refresh(true),
    });
    const unsubscribe = subscribePluginContributionInvalidation((event) => invalidate(event.reason === 'root' ? undefined : event.pluginId));
    const onPluginLifecycle = () => {
      if (inFlight.current && inFlight.current.ticket !== current.current.epoch) {
        pendingLifecycleRefresh.current = true;
        return;
      }
      void refresh(true);
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener(PLUGIN_LIFECYCLE_EVENT, onPluginLifecycle);
    }
    return () => {
      mounted.current = false; pendingLifecycleRefresh.current = false; clearWait(); stopPolling(); unsubscribe();
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener(PLUGIN_LIFECYCLE_EVENT, onPluginLifecycle);
      }
    };
  }, [active, clearWait, commit, invalidate, refresh]);
  const choose = useCallback((format: string): ExporterChoice | null => {
    const item = current.current.catalog.items.find((entry) => entry.format === format);
    return current.current.active && item?.available ? Object.freeze({ format, snapshotKey: exporterSnapshotKey(item), epoch: current.current.epoch }) : null;
  }, []);
  const isCurrent = useCallback((choice: ExporterChoice | null): boolean => {
    if (!choice || !current.current.active || current.current.epoch !== choice.epoch) return false;
    const item = current.current.catalog.items.find((entry) => entry.format === choice.format);
    return item?.available === true && choice.snapshotKey === exporterSnapshotKey(item);
  }, []);
  return { ...catalog, loading, loaded, error, epoch: epochValue, choose, isCurrent, refresh };
}
