import { useStore } from '../store';
import { normalizedDateTimeCache } from '../components/dataGrid/core/dataGridCellKeys';
import { sharedQueryEditorHoverDdlCache } from '../components/queryEditor/queryEditorHoverDdl';
import { pruneTerminalProjectedAIRuns } from '../components/ai/runEvents/aiRunProjectionState';
import { pruneQueryEditorSessionMetadataOnIdle } from '../components/queryEditor/metadata/queryEditorSessionMetadataStore';
import {
  queryEditorColumnsCache,
  queryEditorLazyTablesCache,
} from '../components/queryEditor/queryEditorMetadataCaches';
import { clearQueryEditorColumnMetaBackfillCache } from '../components/queryEditor/queryEditorColumnMetaBackfill';
import { hasQueryEditorPendingResultChanges } from '../components/queryEditor/queryEditorPendingResultChanges';
import { isQueryEditorTabExecuting } from '../components/queryEditor/queryEditorTabExecutionState';
import { clearPluginIconCache } from '../components/pluginManager/PluginLogo';
import { clearRedisValueFormatCache } from '../components/redisViewer/redisValueFormatter';
import { pruneRedisSidebarOverviewCache } from '../components/sidebar/redisSidebarOverviewCache';
import { clearLocatorMetaCache } from './queryLocatorMetaCache';
import { pruneExpiredTableMetadataRequests } from './tableMetadataRequestCache';
import {
  reclaimLiveQueryEditorResultSessionsOnIdle,
  trimQueryEditorResultSessionsOnIdle,
} from './queryEditorResultSessionCache';
import { isNativeDetachedWindowRoute } from './nativeDetachedWindowRoute';
import {
  isDocumentHidden,
  isUserIdle,
  markUserActivity,
  subscribeDocumentVisibility,
  subscribeUserActivity,
} from './documentVisibilityPause';

export const FRONTEND_IDLE_STATE_EVENT = 'gonavi:frontend-idle-state';
export const HIDDEN_MEMORY_RECLAIM_DELAY_MS = 60_000;
export const HIDDEN_DEEP_MEMORY_RECLAIM_DELAY_MS = 10 * 60 * 1_000;
export const IDLE_MEMORY_RECLAIM_THRESHOLD_MS = 5 * 60 * 1_000;
export const IDLE_DEEP_MEMORY_RECLAIM_THRESHOLD_MS = 15 * 60 * 1_000;
export const IDLE_MEMORY_RECLAIM_CHECK_INTERVAL_MS = 60_000;

export interface FrontendMemoryReclaimStats {
  dateTimeEntries: number;
  hoverDdlEntries: number;
  projectedRunsEvicted: number;
  sessionMetadataEvicted: number;
  metadataCacheEvicted: number;
  expiredTableRequestsRemoved: number;
  reclaimedResultRows: number;
  reclaimedLiveResultRows: number;
  deepTrim: boolean;
}

type IdleEventRuntime = {
  EventsEmit?: (eventName: string, ...args: unknown[]) => unknown;
};

const emitFrontendIdleState = (idle: boolean): void => {
  if (typeof window === 'undefined' || isNativeDetachedWindowRoute()) {
    return;
  }
  const runtime = (window as typeof window & { runtime?: IdleEventRuntime }).runtime;
  try {
    const result = runtime?.EventsEmit?.(FRONTEND_IDLE_STATE_EVENT, { idle });
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      void Promise.resolve(result).catch(() => undefined);
    }
  } catch {
    // Browser mocks and web-server mode omit the Wails event bus.
  }
};

const resolveActiveMemoryPins = (): {
  keepTabIds: Set<string>;
  keepConnectionIds: Set<string>;
} => {
  const state = useStore.getState();
  const keepTabIds = new Set<string>();
  const keepConnectionIds = new Set<string>();

  if (state.activeTabId) {
    keepTabIds.add(state.activeTabId);
    const activeTab = state.tabs.find((tab) => tab.id === state.activeTabId);
    if (activeTab?.connectionId) {
      keepConnectionIds.add(String(activeTab.connectionId).trim());
    }
  }
  // Never drop cached or live result sets for query tabs that still hold unsaved
  // result edits, are actively executing, or hold an uncommitted SQL transaction.
  for (const tab of state.tabs || []) {
    if (!tab?.id) continue;
    if (
      tab.type === 'query'
      && (
        hasQueryEditorPendingResultChanges(tab.id)
        || isQueryEditorTabExecuting(tab.id)
        || Boolean(state.sqlEditorPendingTransactions?.[tab.id])
      )
    ) {
      keepTabIds.add(tab.id);
      if (tab.connectionId) {
        keepConnectionIds.add(String(tab.connectionId).trim());
      }
    }
  }
  if (state.activeContext?.connectionId) {
    keepConnectionIds.add(String(state.activeContext.connectionId).trim());
  }
  for (const detached of state.detachedWorkbenchWindows || []) {
    if (detached?.tabId) keepTabIds.add(detached.tabId);
  }
  for (const detached of state.detachedQueryResultWindows || []) {
    if (detached?.sourceQueryTabId) keepTabIds.add(detached.sourceQueryTabId);
  }
  return { keepTabIds, keepConnectionIds };
};

export const reclaimFrontendMemoryOnIdle = (
  options: { deep?: boolean } = {},
): FrontendMemoryReclaimStats => {
  const deepTrim = options.deep === true;
  const { keepTabIds, keepConnectionIds } = resolveActiveMemoryPins();
  const connectionKeepSet = deepTrim ? undefined : keepConnectionIds;

  const dateTimeEntries = normalizedDateTimeCache.size;
  normalizedDateTimeCache.clear();

  const hoverDdlEntries = sharedQueryEditorHoverDdlCache.size;
  sharedQueryEditorHoverDdlCache.clear();
  clearRedisValueFormatCache();
  pruneRedisSidebarOverviewCache(connectionKeepSet);

  const projectedRunsEvicted = pruneTerminalProjectedAIRuns(deepTrim ? 4 : 8);
  const sessionMetadataEvicted = pruneQueryEditorSessionMetadataOnIdle(connectionKeepSet);
  const metadataCacheEvicted = (
    queryEditorLazyTablesCache.pruneInactiveConnections(connectionKeepSet)
    + queryEditorColumnsCache.pruneInactiveConnections(connectionKeepSet)
  );
  const expiredTableRequestsRemoved = pruneExpiredTableMetadataRequests();
  const cachedResultRows = trimQueryEditorResultSessionsOnIdle(keepTabIds);
  const reclaimedLiveResultRows = deepTrim
    ? reclaimLiveQueryEditorResultSessionsOnIdle(keepTabIds)
    : 0;
  const reclaimedResultRows = cachedResultRows + reclaimedLiveResultRows;

  if (deepTrim) {
    clearLocatorMetaCache();
    clearQueryEditorColumnMetaBackfillCache();
    clearPluginIconCache();
  }

  if (typeof performance !== 'undefined') {
    performance.clearResourceTimings?.();
    performance.clearMarks?.();
    performance.clearMeasures?.();
  }

  return {
    dateTimeEntries,
    hoverDdlEntries,
    projectedRunsEvicted,
    sessionMetadataEvicted,
    metadataCacheEvicted,
    expiredTableRequestsRemoved,
    reclaimedResultRows,
    reclaimedLiveResultRows,
    deepTrim,
  };
};

// Install a single low-overhead controller that runs a two-stage memory
// reclaim: soft trim (preserving active connection metadata) after 60s hidden
// or 5 min idle, then deep trim after 10 min hidden or 15 min idle overnight.
// On deep idle it also notifies the desktop backend so visible+focused
// overnight idle windows trigger backend idle reclaim and WebView2 LOW target.
export const installFrontendIdleMemoryReclaim = (options: {
  hiddenDelayMs?: number;
  hiddenDeepDelayMs?: number;
  idleThresholdMs?: number;
  idleDeepThresholdMs?: number;
  idleCheckIntervalMs?: number;
  onReclaim?: (stats: FrontendMemoryReclaimStats) => void;
} = {}): (() => void) => {
  const hiddenDelayMs = options.hiddenDelayMs ?? HIDDEN_MEMORY_RECLAIM_DELAY_MS;
  const hiddenDeepDelayMs = Math.max(
    hiddenDelayMs,
    options.hiddenDeepDelayMs ?? HIDDEN_DEEP_MEMORY_RECLAIM_DELAY_MS,
  );
  const idleThresholdMs = options.idleThresholdMs ?? IDLE_MEMORY_RECLAIM_THRESHOLD_MS;
  const idleDeepThresholdMs = Math.max(
    idleThresholdMs,
    options.idleDeepThresholdMs ?? IDLE_DEEP_MEMORY_RECLAIM_THRESHOLD_MS,
  );
  const idleCheckIntervalMs = options.idleCheckIntervalMs ?? IDLE_MEMORY_RECLAIM_CHECK_INTERVAL_MS;

  markUserActivity();
  let hiddenSoftTimer: ReturnType<typeof setTimeout> | null = null;
  let hiddenDeepTimer: ReturnType<typeof setTimeout> | null = null;
  let idleCheckTimer: ReturnType<typeof setInterval> | null = null;
  let softReclaimedForIdleCycle = false;
  let deepReclaimedForIdleCycle = false;
  let backendNotifiedIdle = false;

  const notifyBackendIdle = (idle: boolean) => {
    if (idle === backendNotifiedIdle) return;
    backendNotifiedIdle = idle;
    emitFrontendIdleState(idle);
  };

  const clearHiddenTimers = () => {
    if (hiddenSoftTimer !== null) {
      clearTimeout(hiddenSoftTimer);
      hiddenSoftTimer = null;
    }
    if (hiddenDeepTimer !== null) {
      clearTimeout(hiddenDeepTimer);
      hiddenDeepTimer = null;
    }
  };

  const stopIdleCheck = () => {
    if (idleCheckTimer !== null) {
      clearInterval(idleCheckTimer);
      idleCheckTimer = null;
    }
  };

  const runReclaim = (deep: boolean) => {
    const stats = reclaimFrontendMemoryOnIdle({ deep });
    options.onReclaim?.(stats);
  };

  const startIdleCheck = () => {
    if (idleCheckTimer !== null || isDocumentHidden()) return;
    idleCheckTimer = setInterval(() => {
      if (isDocumentHidden() || deepReclaimedForIdleCycle) return;
      if (isUserIdle(idleDeepThresholdMs)) {
        softReclaimedForIdleCycle = true;
        deepReclaimedForIdleCycle = true;
        runReclaim(true);
        notifyBackendIdle(true);
        return;
      }
      if (!softReclaimedForIdleCycle && isUserIdle(idleThresholdMs)) {
        softReclaimedForIdleCycle = true;
        runReclaim(false);
      }
    }, idleCheckIntervalMs);
  };

  const scheduleHiddenTrim = () => {
    clearHiddenTimers();
    stopIdleCheck();
    if (hiddenDeepDelayMs <= hiddenDelayMs) {
      hiddenDeepTimer = setTimeout(() => {
        hiddenDeepTimer = null;
        if (!isDocumentHidden()) return;
        softReclaimedForIdleCycle = true;
        deepReclaimedForIdleCycle = true;
        runReclaim(true);
        notifyBackendIdle(true);
      }, hiddenDeepDelayMs);
      return;
    }
    hiddenSoftTimer = setTimeout(() => {
      hiddenSoftTimer = null;
      if (!isDocumentHidden()) return;
      softReclaimedForIdleCycle = true;
      runReclaim(false);
    }, hiddenDelayMs);
    hiddenDeepTimer = setTimeout(() => {
      hiddenDeepTimer = null;
      if (!isDocumentHidden()) return;
      softReclaimedForIdleCycle = true;
      deepReclaimedForIdleCycle = true;
      runReclaim(true);
      notifyBackendIdle(true);
    }, hiddenDeepDelayMs);
  };

  if (isDocumentHidden()) {
    scheduleHiddenTrim();
  } else {
    startIdleCheck();
  }

  const unsubscribeVisibility = subscribeDocumentVisibility((hidden) => {
    if (hidden) {
      scheduleHiddenTrim();
      return;
    }
    clearHiddenTimers();
    softReclaimedForIdleCycle = false;
    deepReclaimedForIdleCycle = false;
    notifyBackendIdle(false);
    startIdleCheck();
  });

  const unsubscribeActivity = subscribeUserActivity(() => {
    softReclaimedForIdleCycle = false;
    deepReclaimedForIdleCycle = false;
    notifyBackendIdle(false);
  });

  return () => {
    clearHiddenTimers();
    stopIdleCheck();
    unsubscribeVisibility();
    unsubscribeActivity();
    notifyBackendIdle(false);
  };
};
