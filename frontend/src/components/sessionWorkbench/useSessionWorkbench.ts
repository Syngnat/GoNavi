import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../store';
import type { SavedConnection } from '../../types';
import type { DataGridColumnFilterDraft } from '../DataGridColumnTitle';
import {
  removeSessionColumnFilter,
  upsertSessionColumnFilter,
  type SessionColumnFilterCondition,
  type SessionColumnKey,
} from './sessionColumnFilter';
import {
  isSessionActionRejectedResult,
  normalizeSessionBatchActionResult,
  readSessionPayload,
  sessionConnections,
  type DatabaseSession,
  type SessionActionRequest,
  type SessionBatchActionResult,
  type SessionListPayload,
  type SessionQueryResult,
} from './sessionWorkbenchModel';
import {
  executeDatabaseSessionAction,
  executeDatabaseSessionActions,
  listDatabaseSessions,
  listSessionDatabases,
} from './sessionWorkbenchRpc';
import { useSessionWorkbenchScope } from './useSessionWorkbenchScope';

export type SessionQuickSlice = 'all' | 'abnormal' | 'running' | 'hasSql';

export interface UseSessionWorkbenchOptions {
  initialConnectionId?: string;
  initialDbName?: string;
}

export interface SessionWorkbenchState {
  connections: SavedConnection[];
  selectedConnection: SavedConnection | null;
  selectedConnectionId: string;
  setSelectedConnectionId: (connectionId: string) => void;
  /**
   * The selected database scope. Engines that need a database to connect use
   * it for the server request, and the session rows are also narrowed to it
   * when the value is present in the picker catalog.
   */
  databaseName: string;
  /**
   * Switch the server-side database scope. PostgreSQL-lineage servers only
   * expose the connected database's sessions, so this reconnects and reloads
   * instead of narrowing the rows already on screen. An empty name means "the
   * connection's own default database".
   */
  selectDatabase: (databaseName: string) => void;
  filter: string;
  setFilter: (filter: string) => void;
  /** Active 4-way quick slice over the loaded sessions. */
  quickSlice: SessionQuickSlice;
  setQuickSlice: (slice: SessionQuickSlice) => void;
  /** User-configurable threshold in seconds for slow SQL in the abnormal slice (default 5s). */
  slowThresholdSeconds: number;
  setSlowThresholdSeconds: (seconds: number) => void;
  /** Client-side "only executing sessions" shortcut over the loaded sessions. */
  runningOnly: boolean;
  setRunningOnly: (runningOnly: boolean) => void;
  /** Client-side "hide rows with empty/NULL SQL" shortcut over the loaded sessions. */
  hideEmptyStatement: boolean;
  setHideEmptyStatement: (hideEmptyStatement: boolean) => void;
  /** Per-column client filters mirroring the DataGrid column header filter popover. */
  columnFilters: SessionColumnFilterCondition[];
  applyColumnFilter: (column: SessionColumnKey, draft: DataGridColumnFilterDraft) => boolean;
  clearColumnFilter: (column: SessionColumnKey) => boolean;
  clearColumnFilters: () => void;
  clearAllFilters: () => void;
  darkMode: boolean;
  /**
   * Databases the connection can read sessions from. Loaded on demand, because
   * reading the catalog is a second server round trip that only the picker
   * needs. Empty until `loadDatabases` is called.
   */
  databases: string[];
  /** Fetch the catalog for the current scope. Safe to call repeatedly. */
  loadDatabases: () => Promise<void>;
  /** The catalog request for the current connection is still running. */
  databasesLoading: boolean;
  payload: SessionListPayload | null;
  loading: boolean;
  error: string;
  /** Monotonic context revision used to invalidate dialogs and old actions. */
  scopeRevision: number;
  refresh: (databaseOverride?: string) => Promise<boolean>;
  executeAction: (request: SessionActionRequest) => Promise<SessionQueryResult>;
  executeActionBatch: (requests: SessionActionRequest[]) => Promise<SessionBatchActionResult>;
}

interface SessionScopeSnapshot {
  connectionId: string;
  databaseName: string;
  revision: number;
}

const normalized = (value: unknown): string => String(value ?? '').trim();

const SLOW_THRESHOLD_STORAGE_KEY = 'gonavi.sessionWorkbench.slowThresholdSeconds';
export const DEFAULT_SLOW_THRESHOLD_SECONDS = 5;

const clampSlowThresholdSeconds = (value: unknown): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_SLOW_THRESHOLD_SECONDS;
  return Math.min(86_400, Math.max(0.1, Math.round(parsed * 10) / 10));
};

const readStoredSlowThresholdSeconds = (): number => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return DEFAULT_SLOW_THRESHOLD_SECONDS;
    }
    const raw = window.localStorage.getItem(SLOW_THRESHOLD_STORAGE_KEY);
    if (!raw) return DEFAULT_SLOW_THRESHOLD_SECONDS;
    return clampSlowThresholdSeconds(raw);
  } catch {
    return DEFAULT_SLOW_THRESHOLD_SECONDS;
  }
};

export const useSessionWorkbench = (
  options: UseSessionWorkbenchOptions = {},
): SessionWorkbenchState => {
  const allConnections = useStore((state) => state.connections);
  const darkMode = useStore((state) => state.theme === 'dark');
  const connections = useMemo(() => sessionConnections(allConnections), [allConnections]);
  const scope = useSessionWorkbenchScope(options, connections);
  const {
    selectedConnection,
    selectedConnectionId,
    setSelectedConnectionIdState,
    databaseName,
    setDatabaseName,
    selectDatabase: selectScopeDatabase,
    scopeRevision: renderedScopeRevision,
    autoRefreshRevision,
    invalidateScope: invalidateScopeState,
  } = scope;
  const [filter, setFilter] = useState('');
  const [quickSlice, setQuickSlice] = useState<SessionQuickSlice>('all');
  const [slowThresholdSeconds, setSlowThresholdSecondsState] = useState<number>(
    readStoredSlowThresholdSeconds,
  );
  const [columnFilters, setColumnFilters] = useState<SessionColumnFilterCondition[]>([]);
  const setSlowThresholdSeconds = useCallback((next: number) => {
    const clamped = clampSlowThresholdSeconds(next);
    setSlowThresholdSecondsState(clamped);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(SLOW_THRESHOLD_STORAGE_KEY, String(clamped));
      }
    } catch {
      // Ignore storage quota / sandbox write errors cleanly.
    }
  }, []);
  const runningOnly = quickSlice === 'running';
  const hideEmptyStatement = quickSlice === 'hasSql';
  const setRunningOnly = useCallback((next: boolean) => {
    setQuickSlice((current) => (next ? 'running' : (current === 'running' ? 'all' : current)));
  }, []);
  const setHideEmptyStatement = useCallback((next: boolean) => {
    setQuickSlice((current) => (next ? 'hasSql' : (current === 'hasSql' ? 'all' : current)));
  }, []);
  const [payload, setPayload] = useState<SessionListPayload | null>(null);
  const [databases, setDatabases] = useState<string[]>([]);
  const [databasesLoading, setDatabasesLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Refs make the response guard synchronous with a user selection. A
  // promise can settle before React has committed the next render, so relying
  // only on state captured by a callback is not enough here.
  const connectionsRef = useRef(connections);
  const selectedConnectionIdRef = useRef(selectedConnectionId);
  const appliedDatabaseNameRef = useRef(databaseName);
  const requestRevision = useRef(0);
  const databasesRequestRevision = useRef(0);
  const loadedDatabaseCatalogConnectionRef = useRef('');
  const loadDatabasesRef = useRef<() => Promise<void>>(async () => {});
  const scopeRevisionRef = useRef(renderedScopeRevision);
  connectionsRef.current = connections;
  selectedConnectionIdRef.current = selectedConnectionId;
  appliedDatabaseNameRef.current = databaseName;
  // The local invalidation helper can advance this ref before the scope hook
  // state has rendered. Never move it backwards when that state catches up.
  if (renderedScopeRevision > scopeRevisionRef.current) {
    scopeRevisionRef.current = renderedScopeRevision;
  }

  const invalidateCurrentScope = useCallback(() => {
    requestRevision.current += 1;
    scopeRevisionRef.current += 1;
    invalidateScopeState();
    setLoading(false);
  }, [invalidateScopeState]);

  const isScopeCurrent = useCallback((snapshot: SessionScopeSnapshot): boolean => (
    scopeRevisionRef.current === snapshot.revision
      && selectedConnectionIdRef.current === snapshot.connectionId
      && appliedDatabaseNameRef.current === snapshot.databaseName
  ), []);

  const refreshSessions = useCallback(async (
    databaseOverride: string | undefined,
    invalidateContext: boolean,
  ): Promise<boolean> => {
    if (invalidateContext) invalidateCurrentScope();

    const requestId = ++requestRevision.current;
    const requestedConnectionId = selectedConnectionIdRef.current;
    const requestedDatabaseName = normalized(
      databaseOverride === undefined ? appliedDatabaseNameRef.current : databaseOverride,
    );
    const requestScope: SessionScopeSnapshot = {
      connectionId: requestedConnectionId,
      databaseName: requestedDatabaseName,
      revision: scopeRevisionRef.current,
    };
    const isRequestCurrent = (): boolean => (
      requestRevision.current === requestId
        && scopeRevisionRef.current === requestScope.revision
        && selectedConnectionIdRef.current === requestScope.connectionId
    );
    const connection = connectionsRef.current.find(
      (candidate) => candidate.id === requestedConnectionId,
    );
    if (!connection) {
      if (isRequestCurrent()) {
        setPayload(null);
        setError('no_connection');
        setLoading(false);
      }
      return false;
    }

    setLoading(true);
    setError('');
    try {
      const result = await listDatabaseSessions(connection.config, requestedDatabaseName);
      if (!isRequestCurrent()) return false;
      if (result.success !== true) {
        setPayload(null);
        setError(normalized(result.message) || 'list_failed');
        return false;
      }
      setPayload(readSessionPayload(result));
      setDatabaseName(requestedDatabaseName);
      // 等首个会话列表快照完成后再加载库目录，避免 SHOW DATABASES 短连接被并发的 SHOW FULL PROCESSLIST 拍成幽灵会话。
      if (
        requestedConnectionId
        && loadedDatabaseCatalogConnectionRef.current !== requestedConnectionId
      ) {
        loadedDatabaseCatalogConnectionRef.current = requestedConnectionId;
        void loadDatabasesRef.current();
      }
      return true;
    } catch (cause) {
      if (!isRequestCurrent()) return false;
      setPayload(null);
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      // A newer request, or a scope invalidation, owns the loading indicator.
      if (requestRevision.current === requestId) setLoading(false);
    }
  }, [invalidateCurrentScope, setDatabaseName]);

  const refresh = useCallback(
    (databaseOverride?: string): Promise<boolean> => refreshSessions(databaseOverride, true),
    [refreshSessions],
  );

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const lastAutoRefreshRevisionRef = useRef<number | null>(null);
  useEffect(() => {
    if (lastAutoRefreshRevisionRef.current === autoRefreshRevision) return;
    lastAutoRefreshRevisionRef.current = autoRefreshRevision;
    setFilter('');
    setQuickSlice('all');
    setColumnFilters([]);
    void refreshRef.current();
  }, [autoRefreshRevision]);

  // The picker's catalog is deliberately not part of `refreshSessions`: it is
  // a second server round trip that only the picker needs, and re-reading it
  // on every refresh would double the cost of the common case. The rows still
  // contribute their own databases as a fallback, so a failed catalog call
  // degrades to "only databases that currently own a session".
  const loadDatabases = useCallback(async (): Promise<void> => {
    const connectionId = selectedConnectionIdRef.current;
    const connection = connectionsRef.current.find(
      (candidate) => candidate.id === connectionId,
    );
    if (!connection) {
      databasesRequestRevision.current += 1;
      setDatabases([]);
      setDatabasesLoading(false);
      return;
    }
    const requestId = ++databasesRequestRevision.current;
    setDatabasesLoading(true);
    try {
      const names = await listSessionDatabases(
        connection.config,
        appliedDatabaseNameRef.current,
      );
      // 库目录按连接独立防竞态，仅在连接切换或有更新的目录请求时丢弃，
      // 避免刷新会话列表或选中某个库筛选时误丢弃当前连接的库目录。
      if (
        databasesRequestRevision.current !== requestId
        || selectedConnectionIdRef.current !== connectionId
      ) {
        return;
      }
      setDatabases(names);
    } catch {
      if (
        databasesRequestRevision.current !== requestId
        || selectedConnectionIdRef.current !== connectionId
      ) {
        return;
      }
      setDatabases([]);
    } finally {
      if (databasesRequestRevision.current === requestId) setDatabasesLoading(false);
    }
  }, []);

  // The catalog is fetched per connection scope after the initial session list
  // completes so the short-lived SHOW DATABASES query does not appear as a
  // transient ghost row in SHOW FULL PROCESSLIST.
  loadDatabasesRef.current = loadDatabases;
  useEffect(() => {
    loadedDatabaseCatalogConnectionRef.current = '';
    setDatabases([]);
  }, [selectedConnectionId]);

  useEffect(() => () => {
    requestRevision.current += 1;
    databasesRequestRevision.current += 1;
    // React 18 StrictMode 会在开发态模拟一次挂载-卸载-重挂并保留 ref；
    // 卸载清理既然作废了首轮请求，就必须同步重置自动刷新与库目录去重游标，
    // 否则第二次挂载会跳过拉取、旧响应又被判定为过期，导致 loading 永远停在 true。
    lastAutoRefreshRevisionRef.current = null;
    loadedDatabaseCatalogConnectionRef.current = '';
  }, []);

  const setSelectedConnectionId = useCallback((connectionId: string) => {
    const nextConnectionId = normalized(connectionId);
    if (nextConnectionId === selectedConnectionIdRef.current) return;
    invalidateCurrentScope();
    databasesRequestRevision.current += 1;
    loadedDatabaseCatalogConnectionRef.current = '';
    setSelectedConnectionIdState(nextConnectionId);
    setDatabaseName('');
    setPayload(null);
    setDatabases([]);
    setDatabasesLoading(false);
    setError('');
    setFilter('');
    setQuickSlice('all');
    setColumnFilters([]);
  }, [invalidateCurrentScope, setDatabaseName, setSelectedConnectionIdState]);

  // Switching the database is a server-side rescope: PostgreSQL-lineage
  // servers expose only the connected database's sessions, so the new scope
  // has to be read from the server. The reload is driven by the scope hook's
  // auto-refresh revision rather than a manual request here: a manual request
  // would bump the revision a second time and discard its own response.
  const selectDatabase = useCallback((value: string) => {
    const next = normalized(value);
    if (next === appliedDatabaseNameRef.current) return;
    // The scope hook may already hold this value (it resolves a connection's
    // default database), in which case selecting it is a no-op.
    selectScopeDatabase(next);
    setPayload(null);
    setError('');
    setFilter('');
    setQuickSlice('all');
    setColumnFilters([]);
  }, [selectScopeDatabase]);

  const applyColumnFilter = useCallback((
    column: SessionColumnKey,
    draft: DataGridColumnFilterDraft,
  ): boolean => {
    setColumnFilters((current) => upsertSessionColumnFilter(current, column, draft));
    return true;
  }, []);

  const clearColumnFilter = useCallback((column: SessionColumnKey): boolean => {
    setColumnFilters((current) => removeSessionColumnFilter(current, column));
    return true;
  }, []);

  const clearColumnFilters = useCallback(() => {
    setColumnFilters([]);
  }, []);

  const clearAllFilters = useCallback(() => {
    setFilter('');
    setQuickSlice('all');
    setColumnFilters([]);
  }, []);

  const executeAction = useCallback(async (
    request: SessionActionRequest,
  ): Promise<SessionQueryResult> => {
    const requestedConnectionId = selectedConnectionIdRef.current;
    const requestedDatabaseName = appliedDatabaseNameRef.current;
    const actionScope: SessionScopeSnapshot = {
      connectionId: requestedConnectionId,
      databaseName: requestedDatabaseName,
      revision: scopeRevisionRef.current,
    };
    const connection = connectionsRef.current.find(
      (candidate) => candidate.id === requestedConnectionId,
    );
    if (!connection) return { success: false, message: 'no_connection' };

    const staleResult = (result: SessionQueryResult): SessionQueryResult => ({
      ...result,
      stale: true,
    });

    try {
      const result = await executeDatabaseSessionAction(
        connection.config,
        requestedDatabaseName,
        request,
      );
      if (!isScopeCurrent(actionScope)) return staleResult(result);
      // Refresh the exact scope the action ran against when the action succeeded
      // or when the server reported the target session had already ended.
      if (result.success === true || isSessionActionRejectedResult(result)) {
        await refreshSessions(requestedDatabaseName, false);
        if (!isScopeCurrent(actionScope)) return staleResult(result);
      }
      return result;
    } catch (cause) {
      const result: SessionQueryResult = {
        success: false,
        message: cause instanceof Error ? cause.message : String(cause),
      };
      return isScopeCurrent(actionScope) ? result : staleResult(result);
    }
  }, [isScopeCurrent, refreshSessions]);

  const executeActionBatch = useCallback(async (
    requests: SessionActionRequest[],
  ): Promise<SessionBatchActionResult> => {
    if (requests.length === 0) {
      return {
        total: 0,
        succeeded: 0,
        failed: 0,
        results: [],
        failureMessage: 'session_workbench.batch.no_targets',
      };
    }
    const requestedConnectionId = selectedConnectionIdRef.current;
    const requestedDatabaseName = appliedDatabaseNameRef.current;
    const actionScope: SessionScopeSnapshot = {
      connectionId: requestedConnectionId,
      databaseName: requestedDatabaseName,
      revision: scopeRevisionRef.current,
    };
    const connection = connectionsRef.current.find(
      (candidate) => candidate.id === requestedConnectionId,
    );
    if (!connection) {
      return {
        total: requests.length,
        succeeded: 0,
        failed: requests.length,
        results: [],
        failureMessage: 'no_connection',
      };
    }

    try {
      const result = await executeDatabaseSessionActions(
        connection.config,
        requestedDatabaseName,
        requests,
      );
      if (!isScopeCurrent(actionScope)) {
        return {
          ...normalizeSessionBatchActionResult(result.data, requests.length),
          stale: true,
        };
      }
      const hasBatchData = result.data !== undefined && result.data !== null;
      if (result.success !== true && !hasBatchData) {
        return {
          total: requests.length,
          succeeded: 0,
          failed: requests.length,
          results: [],
          failureMessage: String(result.message || '').trim() || undefined,
        };
      }
      const batchResult = normalizeSessionBatchActionResult(result.data, requests.length);
      if (batchResult.succeeded > 0 || batchResult.failed > 0) {
        await refreshSessions(requestedDatabaseName, false);
      }
      if (result.success !== true) {
        return {
          ...batchResult,
          failureMessage: String(result.message || '').trim() || undefined,
        };
      }
      return isScopeCurrent(actionScope) ? batchResult : { ...batchResult, stale: true };
    } catch (cause) {
      if (!isScopeCurrent(actionScope)) {
        return {
          total: requests.length,
          succeeded: 0,
          failed: requests.length,
          results: [],
          stale: true,
        };
      }
      return {
        total: requests.length,
        succeeded: 0,
        failed: requests.length,
        results: [],
        failureMessage: cause instanceof Error ? cause.message : String(cause),
      };
    }
  }, [isScopeCurrent, refreshSessions]);

  return {
    connections,
    selectedConnection,
    selectedConnectionId,
    setSelectedConnectionId,
    databaseName,
    selectDatabase,
    filter,
    setFilter,
    quickSlice,
    setQuickSlice,
    slowThresholdSeconds,
    setSlowThresholdSeconds,
    runningOnly,
    setRunningOnly,
    hideEmptyStatement,
    setHideEmptyStatement,
    columnFilters,
    applyColumnFilter,
    clearColumnFilter,
    clearColumnFilters,
    clearAllFilters,
    darkMode,
    databases,
    loadDatabases,
    databasesLoading,
    payload,
    loading,
    error,
    scopeRevision: scopeRevisionRef.current,
    refresh,
    executeAction,
    executeActionBatch,
  };
};

export const sessionRowByKey = (
  sessions: DatabaseSession[],
  key: string,
): DatabaseSession | null => sessions.find((session) => session.key === key) || null;
