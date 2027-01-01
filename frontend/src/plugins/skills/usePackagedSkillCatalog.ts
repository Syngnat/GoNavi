import { useCallback, useEffect, useRef, useState } from 'react';
import { PLUGIN_LIFECYCLE_EVENT } from '../events';
import { packagedSkillAPI } from './api';
import { packagedSkillErrorKey } from './errors';
import { subscribePackagedSkillInvalidation } from './invalidation';
import type { PackagedSkillDescriptor } from './types';
import { startVisibilityAndIdlePolling } from '../../utils/documentVisibilityPause';

export const SKILL_DISCOVERY_INTERVAL_MS = 5000;
export const SKILL_REQUEST_TIMEOUT_MS = 10000;
interface InFlightSkillCatalog { ticket: number; promise: Promise<void> }
export function usePackagedSkillCatalog(active: boolean) {
  const [items, setItems] = useState<PackagedSkillDescriptor[]>([]);
  const [loading, setLoading] = useState(false); const [loaded, setLoaded] = useState(false); const [error, setError] = useState('');
  const activeRef = useRef(active); activeRef.current = active;
  const mounted = useRef(false);
  const pendingLifecycleRefresh = useRef(false);
  const loadedRef = useRef(false);
  const lastItemsFingerprint = useRef('');
  const epoch = useRef(0); const inFlight = useRef<InFlightSkillCatalog | null>(null); const cancel = useRef<() => void>();
  const clearWait = useCallback(() => {
    const stopWait = cancel.current;
    cancel.current = undefined;
    stopWait?.();
  }, []);
  const invalidate = useCallback((reason: string, pluginId?: string) => {
    lastItemsFingerprint.current = '';
    setItems((current) => current.map((item) => !pluginId || item.pluginId === pluginId ? { ...item, available: false, reason } : item));
  }, []);
  const waitWithDeadline = useCallback((request: Promise<void>, ticket: number, background: boolean): Promise<void> => {
    if (!background || !loadedRef.current) setLoading(true);
    let waitCancelled = false;
    let resolveCancel: () => void = () => {};
    const cancellation = new Promise<void>((resolve) => { resolveCancel = resolve; });
    const stopWait = () => { waitCancelled = true; resolveCancel(); };
    cancel.current = stopWait;
    const deadline = setTimeout(() => {
      if (activeRef.current && mounted.current && ticket === epoch.current) {
        epoch.current++; setLoading(false); setError('plugin.skills.error.timeout'); invalidate('catalog_error');
      }
      stopWait();
    }, SKILL_REQUEST_TIMEOUT_MS);
    return Promise.race([request, cancellation]).finally(() => {
      clearTimeout(deadline); if (cancel.current === stopWait) cancel.current = undefined;
      if (!waitCancelled && activeRef.current && mounted.current && ticket === epoch.current) setLoading(false);
    });
  }, [invalidate]);
  const refresh = useCallback((background = false): Promise<void> => {
    if (!activeRef.current) return Promise.resolve();
    const activeRequest = inFlight.current;
    if (activeRequest) {
      if (activeRequest.ticket === epoch.current && !cancel.current) {
        return waitWithDeadline(activeRequest.promise, activeRequest.ticket, background);
      }
      if (!cancel.current) setError((current) => current || 'plugin.skills.error.pending');
      return Promise.resolve();
    }
    const ticket = epoch.current;
    setError((current) => (current === '' ? current : ''));
    let entry!: InFlightSkillCatalog;
    const request = (async () => {
      try {
        const next = await packagedSkillAPI.list();
        if (activeRef.current && mounted.current && ticket === epoch.current) {
          const fingerprint = JSON.stringify(next);
          if (fingerprint !== lastItemsFingerprint.current) {
            lastItemsFingerprint.current = fingerprint;
            setItems(next);
          }
          loadedRef.current = true;
          setLoaded(true);
        }
      } catch (cause) {
        if (activeRef.current && mounted.current && ticket === epoch.current) {
          setError(packagedSkillErrorKey(cause)); invalidate('catalog_error');
        }
      } finally {
        if (inFlight.current === entry) {
          inFlight.current = null;
          if (pendingLifecycleRefresh.current && activeRef.current && mounted.current) {
            pendingLifecycleRefresh.current = false;
            void refresh(true);
          }
        }
      }
    })();
    entry = { ticket, promise: request };
    inFlight.current = entry;
    return waitWithDeadline(request, ticket, background);
  }, [invalidate, waitWithDeadline]);
  useEffect(() => {
    if (!active) {
      mounted.current = false; pendingLifecycleRefresh.current = false; epoch.current++; clearWait();
      lastItemsFingerprint.current = ''; loadedRef.current = false; setItems([]); setLoaded(false); setError(''); setLoading(false);
      return;
    }
    mounted.current = true;
    void refresh();
    const stopPolling = startVisibilityAndIdlePolling({
      intervalMs: SKILL_DISCOVERY_INTERVAL_MS,
      onTick: () => void refresh(true),
    });
    const unsubscribe = subscribePackagedSkillInvalidation((pluginId) => {
      epoch.current++; clearWait(); setLoading(false); invalidate('disabled', pluginId);
    });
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
  }, [active, clearWait, invalidate, refresh]);
  return { items, loading, loaded, error, refresh };
}
