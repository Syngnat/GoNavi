import { useEffect, useMemo, useRef } from 'react';
import { shallow } from 'zustand/shallow';

import { useStore } from '../../store';
import { createWorkspaceSnapshotProjection, workspaceText as text, truncateWorkspaceText as truncate } from './aiWorkspaceSnapshotProjection';
import type { TabData } from '../../types';
import { resolveLiveQueryTabs } from '../../utils/liveQueryTabs';
import {
  getAIRunHarnessService,
  updateWorkspaceSnapshot,
  type WorkspaceSnapshotRequest,
} from './aiRunHarnessClient';
import {
  buildSqlDialectConstraint,
  ensureDatabaseServerVersionById,
  peekDatabaseServerVersion,
} from '../queryEditor/queryEditorServerVersion';
import {
  DEFAULT_AI_RUN_RUNTIME_CONFIG,
  normalizeAIRunPolicySnapshot,
} from './aiRunPolicy';
import { recordPublishedWorkspaceSnapshot } from './aiWorkspaceSnapshotMeasure';
import { hasActiveProjectedAIRun } from './runEvents/aiRunProjectionState';
import {
  isDocumentHidden,
  isUserIdle,
  markUserActivity,
  subscribeDocumentVisibility,
  subscribeUserActivity,
} from '../../utils/documentVisibilityPause';

const SNAPSHOT_SCHEMA_VERSION = 1;
// Suspend periodic lease heartbeats after extended user inactivity when no AI
// panel/window is open and no AI run is active. Any user interaction, panel
// open, or chat submission immediately publishes a fresh snapshot.
const AI_SNAPSHOT_IDLE_SUSPEND_MS = 120_000;

const newInstanceID = (): string => {
  const cryptoObject = globalThis.crypto as Crypto | undefined;
  if (typeof cryptoObject?.randomUUID === 'function') return cryptoObject.randomUUID();
  return `desktop-${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

// A source instance owns one monotonically increasing cursor for its lifetime.
// Keeping it outside React prevents remounts (dock/detached transitions) from
// publishing a stale revision.
const sourceInstanceID = newInstanceID();
let nextRevision = 0;

export const getAIWorkspaceSourceInstanceID = (): string => sourceInstanceID;

type SnapshotPublisher = (contentChanged: boolean) => Promise<void>;

let snapshotPublisher: SnapshotPublisher | null = null;
let snapshotPublisherGeneration = 0;

const snapshotDatabaseVersion = (connectionId?: string | null) => {
  const databaseVersion = peekDatabaseServerVersion(connectionId);
  return {
    databaseVersion: databaseVersion || undefined,
    sqlDialectConstraint: buildSqlDialectConstraint(databaseVersion),
  };
};

export const publishAIWorkspaceSnapshotNow = async (): Promise<void> => {
  if (!snapshotPublisher) {
    return;
  }
  await snapshotPublisher(true);
};

export const prepareAIWorkspaceSnapshotForChat = async (): Promise<void> => {
  const connectionId = String(
    (useStore.getState().activeContext as { connectionId?: string } | null)?.connectionId || '',
  ).trim();
  if (connectionId) {
    await ensureDatabaseServerVersionById(connectionId);
  }
  await publishAIWorkspaceSnapshotNow();
};

const tabSnapshot = (tab: TabData) => ({
  id: text(tab.id),
  title: text(tab.title),
  kind: text(tab.type),
  connectionId: text(tab.connectionId),
  database: text(tab.dbName),
  object: text(tab.tableName || tab.viewName || tab.routineName || tab.sequenceName),
  draft: truncate(tab.query),
});

/** Build the complete desktop-owned context sent to the Go Harness. */
export const buildDesktopWorkspaceSnapshot = (
  state: Record<string, any>,
  revision: number,
  sourceID = 'desktop',
  instanceID = sourceInstanceID,
  projectCollections = createWorkspaceSnapshotProjection(),
): WorkspaceSnapshotRequest => {
  const tabs = resolveLiveQueryTabs(Array.isArray(state.tabs) ? state.tabs : []);
  const activeTabID = text(state.activeTabId);
  const activeContext = state.activeContext && typeof state.activeContext === 'object'
    ? { ...state.activeContext }
    : null;
  if (activeContext?.connectionId && !activeContext.environmentType) {
    const candidateConns = Array.isArray(state.connections)
      ? state.connections
      : useStore.getState()?.connections;
    if (Array.isArray(candidateConns)) {
      const matchedConn = candidateConns.find(
        (item: { id?: string; environmentType?: string }) => item?.id === activeContext.connectionId,
      );
      if (matchedConn?.environmentType) {
        activeContext.environmentType = matchedConn.environmentType;
      }
    }
  }
  const activeTab = tabs.find((tab) => tab.id === activeTabID);
  const contextKey = activeContext?.connectionId
    ? `${activeContext.connectionId}:${activeContext.dbName || ''}`
    : 'default';
  const attachedContext = state.aiContexts && typeof state.aiContexts === 'object'
    ? state.aiContexts[contextKey] || []
    : [];

  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    sourceKind: 'desktop',
    sourceId: sourceID,
    sourceInstanceId: instanceID,
    revision,
    capturedAt: new Date().toISOString(),
    activeContext: activeContext
      ? {
          ...activeContext,
          attachedItems: attachedContext,
          ...snapshotDatabaseVersion(activeContext.connectionId),
        }
      : { attachedItems: attachedContext },
    tabs: tabs.map(tabSnapshot),
    activeTabId: activeTabID || undefined,
    ...projectCollections(state),
    transactionState: {
      pending: state.sqlEditorPendingTransactions && typeof state.sqlEditorPendingTransactions === 'object'
        ? { ...state.sqlEditorPendingTransactions }
        : {},
      editor: state.sqlEditorTransactionOptions && typeof state.sqlEditorTransactionOptions === 'object'
        ? { ...state.sqlEditorTransactionOptions }
        : {},
      dataEdit: state.dataEditTransactionOptions && typeof state.dataEditTransactionOptions === 'object'
        ? { ...state.dataEditTransactionOptions }
        : {},
    },
    diagnostics: {
      activeTab: activeTab ? { id: activeTab.id, type: activeTab.type } : null,
      contextKey,
    },
    capabilities: {
      desktopTabs: true,
      sqlActivity: true,
      savedQueries: true,
      snippets: true,
      transactions: true,
    },
    availability: {
      source: 'online',
      desktopTabs: 'available',
    },
  };
};

export interface UseAIWorkspaceSnapshotOptions {
  enabled?: boolean;
  sourceId?: string;
}

/** Publish a full snapshot whenever the desktop context changes. */
export const useAIWorkspaceSnapshot = ({
  enabled = true,
  sourceId = 'desktop',
}: UseAIWorkspaceSnapshotOptions = {}): void => {
  const snapshotInputs = useStore((state) => ({
    activeContext: state.activeContext,
    tabs: state.tabs,
    activeTabId: state.activeTabId,
    aiContexts: state.aiContexts,
    savedQueries: state.savedQueries,
    sqlSnippets: state.sqlSnippets,
    externalSQLDirectories: state.externalSQLDirectories,
    shortcutOptions: state.shortcutOptions,
    sqlEditorPendingTransactions: state.sqlEditorPendingTransactions,
    sqlEditorTransactionOptions: state.sqlEditorTransactionOptions,
    dataEditTransactionOptions: state.dataEditTransactionOptions,
    sqlLogs: state.sqlLogs,
    connectionEnvSignature: Array.isArray(state.connections)
      ? state.connections.map((c) => `${c?.id || ''}:${c?.environmentType || ''}`).join('|')
      : '',
  }), shallow);
  const projectCollections = useMemo(createWorkspaceSnapshotProjection, []);

  // Keep the latest complete state available to the lease-renewal timer
  // without recreating the timer for every React render.
  const snapshotInputsRef = useRef(snapshotInputs);
  snapshotInputsRef.current = snapshotInputs;

  const publishRef = useRef<() => void>(() => undefined);
  const sourceIDRef = useRef(sourceId);
  sourceIDRef.current = sourceId;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  // A lease heartbeat must resend the exact same revision and payload. The
  // backend already treats that as an UPDATE of lease_expires_at; minting a
  // new revision here would append the complete workspace every five seconds.
  const latestSnapshotRef = useRef<WorkspaceSnapshotRequest | null>(null);
  const publishInFlightRef = useRef<Promise<void> | null>(null);
  const publishImplRef = useRef<(contentChanged: boolean) => Promise<void>>(async () => undefined);

  const shouldSuspendBackgroundRenewal = (): boolean => {
    if (hasActiveProjectedAIRun()) {
      return false;
    }
    if (isDocumentHidden()) {
      return true;
    }
    return isUserIdle(AI_SNAPSHOT_IDLE_SUSPEND_MS);
  };

  const publish = async (contentChanged: boolean): Promise<void> => {
    if (!enabledRef.current) return;
    if (contentChanged) {
      markUserActivity();
    } else if (publishInFlightRef.current) {
      // Never stack periodic lease renewals behind a slow bridge call.
      return;
    }
    const activeConnectionId = String(
      (snapshotInputsRef.current as { activeContext?: { connectionId?: string } } | null)
        ?.activeContext?.connectionId || '',
    ).trim();
    const service = getAIRunHarnessService();
    // Wails bindings can become available after the first React mount. The
    // scheduled renewal will retry publication without requiring a state edit.
    if (!service?.AIUpdateWorkspaceSnapshot) return;
    const previous = latestSnapshotRef.current;
    const needsNewRevision = contentChanged
      || !previous
      || previous.sourceId !== sourceIDRef.current
      || previous.sourceInstanceId !== sourceInstanceID;
    if (needsNewRevision) {
      nextRevision += 1;
      latestSnapshotRef.current = buildDesktopWorkspaceSnapshot(
        snapshotInputsRef.current as unknown as Record<string, any>,
        nextRevision,
        sourceIDRef.current,
        sourceInstanceID,
        projectCollections,
      );
      recordPublishedWorkspaceSnapshot(latestSnapshotRef.current);
    }
    const snapshot = latestSnapshotRef.current;
    if (!snapshot) return;
    const sendPromise = (async () => {
      try {
        await updateWorkspaceSnapshot(snapshot, service);
      } catch (error) {
        // Snapshot publication must never interrupt editor or chat input.
        console.warn('Failed to publish AI workspace snapshot', error);
      }
    })();
    publishInFlightRef.current = sendPromise;
    try {
      await sendPromise;
    } finally {
      if (publishInFlightRef.current === sendPromise) {
        publishInFlightRef.current = null;
      }
    }
    // 续租只延长租约。版本探测会打开数据库连接，失败又不进缓存，
    // 挂在默认 5 秒续租上就会每隔 5 秒打一次 DBGetServerVersion。
    if (!needsNewRevision) {
      return;
    }
    if (!activeConnectionId) {
      return;
    }
    const publishedVersion = String(
      (latestSnapshotRef.current?.activeContext as { databaseVersion?: string } | undefined)?.databaseVersion || '',
    );
    const version = await ensureDatabaseServerVersionById(activeConnectionId);
    if (!enabledRef.current || !version || version === publishedVersion) {
      return;
    }
    await publishImplRef.current(true);
  };
  publishImplRef.current = publish;
  publishRef.current = () => { void publish(false); };

  useEffect(() => {
    const generation = ++snapshotPublisherGeneration;
    snapshotPublisher = (contentChanged) => publishImplRef.current(contentChanged);
    return () => {
      if (generation === snapshotPublisherGeneration) {
        snapshotPublisher = null;
      }
    };
  }, []);

  // Context edits publish an updated full snapshot immediately. This effect
  // deliberately owns no timer: the lease cadence below remains stable while
  // the editor, tabs, or SQL log change.
  useEffect(() => {
    if (!enabled) return;
    void publish(true);
  }, [snapshotInputs, enabled, sourceId]);

  useEffect(() => {
    if (!enabled) return;
    markUserActivity();
    let disposed = false;
    let timer: ReturnType<typeof globalThis.setInterval> | undefined;
    let loadGeneration = 0;
    let policyRefreshInFlight = false;
    let policyRefreshQueued = false;
    let activeRenewIntervalNs = DEFAULT_AI_RUN_RUNTIME_CONFIG.workspaceSnapshotRenewInterval;
    let activeRefreshPolicyOnRenewal = false;
    let renewalSuspended = false;

    const stopTimer = () => {
      if (timer === undefined) return;
      globalThis.clearInterval(timer);
      timer = undefined;
    };

    const startTimer = (
      renewIntervalNanoseconds: number,
      refreshPolicyOnRenewal = false,
    ) => {
      activeRenewIntervalNs = renewIntervalNanoseconds;
      activeRefreshPolicyOnRenewal = refreshPolicyOnRenewal;
      stopTimer();
      if (isDocumentHidden() && !hasActiveProjectedAIRun()) {
        renewalSuspended = true;
        return;
      }
      const renewIntervalMilliseconds = Math.max(1, Math.round(renewIntervalNanoseconds / 1_000_000));
      timer = globalThis.setInterval(() => {
        if (shouldSuspendBackgroundRenewal()) {
          renewalSuspended = true;
          return;
        }
        renewalSuspended = false;
        publishRef.current();
        if (refreshPolicyOnRenewal) void refreshRuntime();
      }, renewIntervalMilliseconds);
    };

    const resumeIfSuspended = () => {
      if (disposed || !renewalSuspended || isDocumentHidden()) {
        return;
      }
      renewalSuspended = false;
      publishRef.current();
      if (timer === undefined) {
        startTimer(activeRenewIntervalNs, activeRefreshPolicyOnRenewal);
      }
    };

    const refreshRuntime = async () => {
      if (policyRefreshInFlight) {
        policyRefreshQueued = true;
        return;
      }
      policyRefreshInFlight = true;
      const generation = ++loadGeneration;
      const service = getAIRunHarnessService();
      if (!service?.AIGetRunPolicy) {
        if (!disposed && generation === loadGeneration) {
          // The binding can arrive after React has mounted. Keep publishing at
          // the safe default cadence and probe again on the next renewal so a
          // transient startup failure cannot pin this source to five seconds.
          startTimer(DEFAULT_AI_RUN_RUNTIME_CONFIG.workspaceSnapshotRenewInterval, true);
        }
        policyRefreshInFlight = false;
        if (policyRefreshQueued && !disposed) {
          policyRefreshQueued = false;
          void refreshRuntime();
        }
        return;
      }
      try {
        const snapshot = normalizeAIRunPolicySnapshot(await service.AIGetRunPolicy());
        if (!disposed && generation === loadGeneration) {
          startTimer(snapshot.runtime.workspaceSnapshotRenewInterval);
        }
      } catch (error) {
        // A policy read is advisory for desktop renewal. Preserve the default
        // cadence when the ledger/service is temporarily unavailable.
        console.warn('Failed to load AI workspace snapshot renewal policy', error);
        if (!disposed && generation === loadGeneration) {
          startTimer(DEFAULT_AI_RUN_RUNTIME_CONFIG.workspaceSnapshotRenewInterval, true);
        }
      } finally {
        policyRefreshInFlight = false;
        if (policyRefreshQueued && !disposed) {
          policyRefreshQueued = false;
          void refreshRuntime();
        }
      }
    };

    void refreshRuntime();
    const handleConfigChanged = () => { void refreshRuntime(); };
    // Native detached-window tests and server rendering do not provide a
    // browser global. Publishing remains harmless there, but subscribing to
    // a browser-only configuration event must be optional.
    const browserWindow = typeof window === 'undefined' ? undefined : window;
    browserWindow?.addEventListener?.('gonavi:ai:config-changed', handleConfigChanged);
    const unsubscribeVisibility = subscribeDocumentVisibility((hidden) => {
      if (disposed) return;
      if (hidden && !hasActiveProjectedAIRun()) {
        renewalSuspended = true;
        stopTimer();
        return;
      }
      if (!hidden) {
        resumeIfSuspended();
      }
    });
    const unsubscribeActivity = subscribeUserActivity(() => {
      resumeIfSuspended();
    });
    const unsubscribePanel = useStore.subscribe((state, previousState) => {
      const opened = (Boolean(state?.aiPanelVisible) && !previousState?.aiPanelVisible)
        || (Boolean(state?.detachedAIChatWindow) && !previousState?.detachedAIChatWindow);
      if (opened) {
        markUserActivity();
        resumeIfSuspended();
      }
    });
    return () => {
      disposed = true;
      loadGeneration += 1;
      stopTimer();
      unsubscribeVisibility();
      unsubscribeActivity();
      unsubscribePanel();
      browserWindow?.removeEventListener?.('gonavi:ai:config-changed', handleConfigChanged);
    };
  }, [enabled, sourceId]);
};

export const resetAIWorkspaceSnapshotCursor = (): void => {
  nextRevision = 0;
};
