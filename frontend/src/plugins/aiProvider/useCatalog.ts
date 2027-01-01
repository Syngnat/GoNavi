import { useCallback, useEffect, useRef, useState } from 'react';
import { PluginAPIError } from '../apiResult';
import { PLUGIN_LIFECYCLE_EVENT } from '../events';
import { fetchPluginAIProviders } from './api';
import { pluginAIProviderSnapshotKey } from './decode';
import { subscribePluginAIInvalidation } from './invalidation';
import type { PluginAIProviderView } from './types';
import { startVisibilityAndIdlePolling } from '../../utils/documentVisibilityPause';

export interface PluginAIProviderPin { type: string; snapshot: string; epoch: number }
interface InFlightCatalogRequest { ticket: number; promise: Promise<void> }
const EMPTY: readonly PluginAIProviderView[] = Object.freeze([]);

function fingerprintAIProviderCatalog(items: readonly PluginAIProviderView[]): string {
  if (items.length === 0) return '[]';
  return JSON.stringify(
    items.map((item) => ({
      t: item.type,
      p: item.pluginId,
      i: item.id,
      n: item.name,
      u: item.defaultBaseUrl ?? '',
      v: item.version,
      d: item.digest,
      g: item.generation,
      a: item.available,
      s: item.state,
      r: item.reason ?? '',
      tt: item.supportsTools,
      ti: item.supportsImages,
      m: item.models,
      // Sample mid-body payload rather than PNG header/IEND magic while avoiding multi-MB stringify.
      ic: item.icon
        ? (() => {
            const mid = Math.max(0, Math.floor(item.icon.length / 2) - 12);
            return `${item.icon.length}:${item.icon.slice(mid, mid + 24)}`;
          })()
        : '',
    })),
  );
}

export function usePluginAIProviderCatalog(active: boolean) {
  const [items, setItems] = useState(EMPTY); const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false); const [error, setError] = useState(''); const [revision, setRevision] = useState(0);
  const latest = useRef({ active, items: EMPTY, loaded: false, fingerprint: '[]' }); latest.current.active = active;
  const mounted = useRef(false);
  const pendingLifecycleRefresh = useRef(false);
  const epoch = useRef(0); const inFlight = useRef<InFlightCatalogRequest | null>(null); const cancel = useRef<() => void>();
  const clearWait = useCallback(() => {
    const stopWait = cancel.current;
    cancel.current = undefined;
    stopWait?.();
  }, []);
  const commit = useCallback((next: readonly PluginAIProviderView[]) => {
    const nextFingerprint = fingerprintAIProviderCatalog(next);
    if (nextFingerprint !== latest.current.fingerprint) {
      latest.current.fingerprint = nextFingerprint;
      latest.current.items = next;
      setItems(next);
    }
  }, []);
  const revoke = useCallback((reason: string, pluginId?: string) => {
    epoch.current++; clearWait(); setLoading(false); setRevision((value) => value + 1);
    commit(latest.current.items.map((item) => !pluginId || item.pluginId === pluginId ? { ...item, available: false, reason } : item));
  }, [clearWait, commit]);
  const waitWithDeadline = useCallback((request: Promise<void>, ticket: number, background: boolean): Promise<void> => {
    if (!background || !latest.current.loaded) setLoading(true);
    let waitCancelled = false;
    let resolveCancel: () => void = () => {};
    const cancellation = new Promise<void>((resolve) => { resolveCancel = resolve; });
    const stopWait = () => { waitCancelled = true; resolveCancel(); };
    cancel.current = stopWait;
    const deadline = setTimeout(() => {
      if (ticket === epoch.current && latest.current.active && mounted.current) {
        revoke('runtime_unavailable');
        setError('plugin.ai_provider.error.timeout');
      }
      stopWait();
    }, 10000);
    return Promise.race([request, cancellation]).finally(() => {
      clearTimeout(deadline); if (cancel.current === stopWait) cancel.current = undefined;
      if (!waitCancelled && ticket === epoch.current && latest.current.active && mounted.current) setLoading(false);
    });
  }, [revoke]);
  const refresh = useCallback((background = false): Promise<void> => {
    if (!latest.current.active) return Promise.resolve();
    const activeRequest = inFlight.current;
    if (activeRequest) {
      if (activeRequest.ticket !== epoch.current || cancel.current) return Promise.resolve();
      // Adopt a valid in-flight fetch across React StrictMode remounts instead of stalling until the 5s poll.
      return waitWithDeadline(activeRequest.promise, activeRequest.ticket, background);
    }
    const ticket = epoch.current;
    let entry!: InFlightCatalogRequest;
    const request = (async () => {
      try {
        const next = await fetchPluginAIProviders();
        if (ticket === epoch.current && latest.current.active && mounted.current) {
          commit(next); latest.current.loaded = true; setLoaded(true); setError('');
        }
      } catch (cause) {
        if (ticket === epoch.current && latest.current.active && mounted.current) {
          revoke('runtime_unavailable');
          setError(cause instanceof PluginAPIError ? cause.key : 'plugin.ai_provider.error.catalog_unavailable');
        }
      } finally {
        if (inFlight.current === entry) {
          inFlight.current = null;
          if (pendingLifecycleRefresh.current && latest.current.active && mounted.current) {
            pendingLifecycleRefresh.current = false;
            void refresh(true);
          }
        }
      }
    })();
    entry = { ticket, promise: request };
    inFlight.current = entry;
    return waitWithDeadline(request, ticket, background);
  }, [commit, revoke, waitWithDeadline]);
  useEffect(() => {
    if (!active) {
      mounted.current = false; pendingLifecycleRefresh.current = false; epoch.current++; clearWait();
      commit(EMPTY); latest.current.loaded = false; setLoaded(false); setLoading(false); setError('');
      return;
    }
    mounted.current = true;
    void refresh();
    const stopPolling = startVisibilityAndIdlePolling({
      intervalMs: 5000,
      onTick: () => void refresh(true),
    });
    const unsubscribe = subscribePluginAIInvalidation((event) => { revoke(event.reason, event.pluginId); });
    const onPluginLifecycle = () => {
      if (inFlight.current && inFlight.current.ticket !== epoch.current) {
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
  }, [active, clearWait, commit, refresh, revoke]);
  const find = useCallback((type: string) => latest.current.items.find((item) => item.type === type), []);
  const capture = useCallback((type: string): PluginAIProviderPin | null => {
    const item = find(type); return item?.available && latest.current.active ? { type, epoch: epoch.current, snapshot: pluginAIProviderSnapshotKey(item) } : null;
  }, [find]);
  const isCurrent = useCallback((pin: PluginAIProviderPin | null) => Boolean(pin && pin.epoch === epoch.current && latest.current.active
    && find(pin.type)?.available && pin.snapshot === pluginAIProviderSnapshotKey(find(pin.type))), [find]);
  return { items, loading, loaded, error, revision, find, capture, isCurrent, refresh };
}
export type PluginAIProviderCatalog = ReturnType<typeof usePluginAIProviderCatalog>;
