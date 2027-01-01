import { fetchPluginDataSources } from './api';
import { PluginAPIError } from '../apiResult';
import { PLUGIN_LIFECYCLE_EVENT } from '../events';
import {
  getPluginDataSourceSnapshot,
  invalidatePluginDataSources,
  replacePluginDataSources,
  setPluginDataSourcesLoading,
  revokePluginDataSources,
} from './snapshot';
import {
  isDocumentHidden,
  isUserIdle,
  markUserActivity,
  subscribeDocumentVisibility,
  subscribeUserActivity,
} from '../../utils/documentVisibilityPause';

const ACTIVE_POLL_INTERVAL_MS = 5_000;
const EMPTY_CATALOG_POLL_INTERVAL_MS = 30_000;
const DISCOVERY_IDLE_SUSPEND_MS = 120_000;

let users = 0;
let epoch = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let transport: Promise<void> | null = null;
let pending: Promise<void> | null = null;
let cancelPending: (() => void) | undefined;
let suspendedWhileIdle = false;
let cleanupHooks: (() => void) | null = null;

const clearPollTimer = () => {
  if (timer !== undefined) {
    clearTimeout(timer);
    timer = undefined;
  }
};

const nextPollDelayMs = (): number => {
  const current = getPluginDataSourceSnapshot();
  if (current.loaded && current.items.length === 0 && !current.error) {
    return EMPTY_CATALOG_POLL_INTERVAL_MS;
  }
  return ACTIVE_POLL_INTERVAL_MS;
};

const scheduleNextPoll = () => {
  clearPollTimer();
  if (users <= 0 || isDocumentHidden()) {
    return;
  }
  if (isUserIdle(DISCOVERY_IDLE_SUSPEND_MS)) {
    suspendedWhileIdle = true;
    return;
  }
  suspendedWhileIdle = false;
  timer = setTimeout(() => {
    timer = undefined;
    if (users <= 0 || isDocumentHidden()) {
      return;
    }
    if (isUserIdle(DISCOVERY_IDLE_SUSPEND_MS)) {
      suspendedWhileIdle = true;
      return;
    }
    void refreshPluginDataSources({ background: true }).finally(scheduleNextPoll);
  }, nextPollDelayMs());
};

export function refreshPluginDataSources(options: { background?: boolean } = {}): Promise<void> {
  // A timed-out bridge call is fenced, not duplicated by subsequent polls.
  if (transport) return pending ?? Promise.resolve();
  const ticket = epoch;
  const current = getPluginDataSourceSnapshot();
  if (!options.background || !current.loaded || Boolean(current.error)) {
    setPluginDataSourcesLoading();
  }
  let deadline: ReturnType<typeof setTimeout>;
  const cancellation = new Promise<void>((resolve) => {
    cancelPending = resolve;
    deadline = setTimeout(() => {
      if (epoch === ticket) { epoch++; invalidatePluginDataSources('plugin.datasource.error.catalog_unavailable'); }
      resolve();
    }, 10000);
  });
  transport = (async () => {
    try {
      const items = await fetchPluginDataSources();
      if (epoch === ticket) replacePluginDataSources({ items });
    } catch (cause) {
      if (epoch === ticket) invalidatePluginDataSources(cause instanceof PluginAPIError ? cause.key : 'plugin.datasource.error.catalog_unavailable');
    } finally { transport = null; }
  })();
  const completion = Promise.race([transport, cancellation]).finally(() => {
    clearTimeout(deadline);
    if (pending === completion) { pending = null; cancelPending = undefined; }
  });
  pending = completion;
  return completion;
}
export function revokePluginDataSourceAvailability(pluginId: string): void {
  epoch++; cancelPending?.(); revokePluginDataSources(pluginId);
}
export function retainPluginDataSourceDiscovery(): () => void {
  if (users++ === 0) {
    markUserActivity();
    suspendedWhileIdle = false;
    void refreshPluginDataSources().finally(scheduleNextPoll);
    const unsubscribeVisibility = subscribeDocumentVisibility((hidden) => {
      if (hidden) {
        clearPollTimer();
        return;
      }
      suspendedWhileIdle = false;
      void refreshPluginDataSources({ background: true }).finally(scheduleNextPoll);
    });
    const unsubscribeActivity = subscribeUserActivity(() => {
      if (!suspendedWhileIdle || isDocumentHidden() || users <= 0) return;
      suspendedWhileIdle = false;
      void refreshPluginDataSources({ background: true }).finally(scheduleNextPoll);
    });
    const onLifecycle = () => {
      if (users <= 0) return;
      suspendedWhileIdle = false;
      void refreshPluginDataSources({ background: true }).finally(scheduleNextPoll);
    };
    const browserWindow = typeof window === 'undefined' ? undefined : window;
    browserWindow?.addEventListener?.(PLUGIN_LIFECYCLE_EVENT, onLifecycle);
    cleanupHooks = () => {
      unsubscribeVisibility();
      unsubscribeActivity();
      browserWindow?.removeEventListener?.(PLUGIN_LIFECYCLE_EVENT, onLifecycle);
    };
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--users === 0) {
      epoch++;
      clearPollTimer();
      suspendedWhileIdle = false;
      cleanupHooks?.();
      cleanupHooks = null;
      cancelPending?.();
      invalidatePluginDataSources('plugin.datasource.error.catalog_unavailable');
    }
  };
}
