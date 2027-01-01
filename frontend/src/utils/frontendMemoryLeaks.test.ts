/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStore } from '../store';
import {
  holdQueryEditorScroll,
  installQueryEditorViewStateMemory,
  noteQueryEditorViewState,
} from '../components/queryEditor/queryEditorResultSessionLifecycle';
import {
  getNotedQueryEditorViewStateCountForTests,
  peekNotedQueryEditorViewState,
} from '../components/queryEditor/queryEditorViewStateCache';
import { bindQueryEditorSlashCommands } from '../components/queryEditor/monaco/queryEditorSlashCommandBinding';
import { bindQueryEditorEditorEvents } from '../components/queryEditor/monaco/queryEditorEditorEventBindings';
import {
  claimedAssistantMessages,
  createProjectedRun,
  hasActiveProjectedAIRun,
  projectedRuns,
  pruneTerminalProjectedAIRuns,
  resetAIChatRunEventProjection,
} from '../components/ai/runEvents/aiRunProjectionState';
import {
  getViewerFilterSnapshot,
  setViewerFilterSnapshot,
} from '../components/dataViewer/dataViewerFilterSnapshots';
import {
  resetQueryEditorTabSplitRatiosForTests,
  resolveQueryEditorTabSplitRatio,
  setQueryEditorTabSplitRatio,
} from './queryEditorSplitLayout';
import {
  getAIEditorSelection,
  publishAIEditorSelection,
} from '../components/ai/aiEditorSelectionContext';
import { normalizedDateTimeCache } from '../components/dataGrid/core/dataGridCellKeys';
import { sharedQueryEditorHoverDdlCache } from '../components/queryEditor/queryEditorHoverDdl';
import {
  peekQueryEditorResultSession,
  saveQueryEditorResultSession,
  clearQueryEditorResultSession,
} from './queryEditorResultSessionCache';
import {
  __getLocatorMetaCacheSize,
  clearLocatorMetaCache,
  getLocatorMetaCacheKey,
  setLocatorMetaCached,
} from './queryLocatorMetaCache';
import {
  FRONTEND_IDLE_STATE_EVENT,
  installFrontendIdleMemoryReclaim,
  reclaimFrontendMemoryOnIdle,
} from './frontendIdleMemoryReclaim';
import { setQueryEditorPendingResultChanges } from '../components/queryEditor/queryEditorPendingResultChanges';
import {
  ensureDatabaseServerVersion,
  peekDatabaseServerVersion,
  resetDatabaseServerVersionCache,
  setDatabaseServerVersionQuery,
} from '../components/queryEditor/queryEditorServerVersion';
import { resetUserActivityTrackerForTests } from './documentVisibilityPause';

describe('frontend memory leak and bounded cache regressions', () => {
  const originalStoreState = useStore.getState();

  beforeEach(() => {
    vi.useFakeTimers();
    resetAIChatRunEventProjection();
    resetQueryEditorTabSplitRatiosForTests();
    resetUserActivityTrackerForTests();
    clearLocatorMetaCache();
    normalizedDateTimeCache.clear();
    sharedQueryEditorHoverDdlCache.clear();
    useStore.setState({
      tabs: [],
      activeTabId: null,
      activeContext: null,
      detachedWorkbenchWindows: [],
      detachedQueryResultWindows: [],
    });
  });

  afterEach(() => {
    resetAIChatRunEventProjection();
    resetQueryEditorTabSplitRatiosForTests();
    resetUserActivityTrackerForTests();
    clearLocatorMetaCache();
    normalizedDateTimeCache.clear();
    sharedQueryEditorHoverDdlCache.clear();
    useStore.setState(originalStoreState, true);
    delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
    vi.useRealTimers();
  });

  it('disposes previous and expired layout listeners in holdQueryEditorScroll across repeated switches', () => {
    const layoutListeners = new Set<() => void>();
    const disposeListeners = new Set<() => void>();
    const editor = {
      getLayoutInfo: () => ({ height: 300 }),
      getDomNode: () => ({ getClientRects: () => [{ width: 100 }] }),
      restoreViewState: vi.fn(),
      setScrollTop: vi.fn(),
      setScrollLeft: vi.fn(),
      onDidLayoutChange: (listener: () => void) => {
        layoutListeners.add(listener);
        return { dispose: () => layoutListeners.delete(listener) };
      },
      onDidDispose: (listener: () => void) => {
        disposeListeners.add(listener);
        return { dispose: () => disposeListeners.delete(listener) };
      },
    };
    const remembered = { viewState: { scrollTop: 320 }, scrollTop: 320, scrollLeft: 0 };

    // Simulate 50 rapid tab switches back to the same editor.
    for (let i = 0; i < 50; i += 1) {
      holdQueryEditorScroll(editor, remembered);
    }
    expect(layoutListeners.size).toBe(1);
    expect(disposeListeners.size).toBe(1);

    // After the 800ms hold window expires, the listener auto-disposes cleanly.
    vi.advanceTimersByTime(1_000);
    expect(layoutListeners.size).toBe(0);
    expect(disposeListeners.size).toBe(0);
  });

  it('disposes scroll/cursor listeners in installQueryEditorViewStateMemory and slash commands on editor dispose', () => {
    const activeRegistrations = new Set<symbol>();
    const onDisposeCallbacks: Array<() => void> = [];
    const register = () => {
      const token = Symbol('listener');
      activeRegistrations.add(token);
      return { dispose: () => activeRegistrations.delete(token) };
    };
    const editor: any = {
      getLayoutInfo: () => ({ height: 300 }),
      getDomNode: () => ({ getClientRects: () => [{ width: 100 }] }),
      getScrollTop: () => 0,
      restoreViewState: vi.fn(),
      setScrollTop: vi.fn(),
      setScrollLeft: vi.fn(),
      onDidLayoutChange: register,
      onDidScrollChange: register,
      onDidChangeCursorPosition: register,
      onDidChangeModelContent: register,
      onDidDispose: (listener: () => void) => {
        onDisposeCallbacks.push(listener);
        return { dispose: () => undefined };
      },
    };

    installQueryEditorViewStateMemory('tab-dispose', editor, { viewState: { s: 1 }, scrollTop: 20, scrollLeft: 0 });
    bindQueryEditorSlashCommands({
      editor,
      connectionsRef: { current: [] },
      currentConnectionIdRef: { current: '' },
      getCurrentQuery: () => '',
      currentDbRef: { current: '' },
    });
    expect(activeRegistrations.size).toBe(4);

    for (const cb of onDisposeCallbacks) cb();
    expect(activeRegistrations.size).toBe(0);
  });

  it('removes all Monaco and DOM IME/drag listeners in bindQueryEditorEditorEvents on editor dispose', () => {
    const activeMonacoListeners = new Set<symbol>();
    const disposeCallbacks: Array<() => void> = [];
    const registerMonaco = () => {
      const token = Symbol('monaco');
      activeMonacoListeners.add(token);
      return { dispose: () => activeMonacoListeners.delete(token) };
    };
    const domNode = document.createElement('div');
    const domListeners = new Map<string, number>();
    const origAdd = domNode.addEventListener.bind(domNode);
    const origRemove = domNode.removeEventListener.bind(domNode);
    vi.spyOn(domNode, 'addEventListener').mockImplementation((type, listener, options) => {
      domListeners.set(type, (domListeners.get(type) ?? 0) + 1);
      origAdd(type, listener, options);
    });
    vi.spyOn(domNode, 'removeEventListener').mockImplementation((type, listener, options) => {
      domListeners.set(type, Math.max(0, (domListeners.get(type) ?? 0) - 1));
      origRemove(type, listener, options);
    });

    const actionDisposed = vi.fn();
    const editor: any = {
      addAction: () => ({ dispose: actionDisposed }),
      onDidChangeCursorPosition: registerMonaco,
      onDidChangeCursorSelection: registerMonaco,
      onDidChangeModelContent: registerMonaco,
      onDidScrollChange: registerMonaco,
      onDidLayoutChange: registerMonaco,
      onMouseMove: registerMonaco,
      onMouseLeave: registerMonaco,
      onMouseDown: registerMonaco,
      onDidDispose: (cb: () => void) => {
        disposeCallbacks.push(cb);
        return { dispose: () => undefined };
      },
      getModel: () => null,
      getSelection: () => null,
      getDomNode: () => domNode,
    };
    const monaco: any = {
      editor: { setTheme: vi.fn(), MouseTargetType: { CONTENT_EMPTY: 7 } },
      KeyMod: { CtrlCmd: 2048 },
      KeyCode: { KeyQ: 47 },
      Range: class {},
    };
    const objectHoverActionRef = { current: null as any };
    bindQueryEditorEditorEvents({
      monaco,
      darkMode: false,
      objectHoverActionRef,
      editor,
      lastHoverTargetPositionRef: { current: null },
      showObjectInfoAtPosition: () => false,
      lastEditorCursorPositionRef: { current: null },
      aiInlineGhostRef: { current: null },
      clearAiInlineGhost: vi.fn(),
      tab: { id: 'tab-dom-cleanup', title: 'Test', type: 'query', connectionId: '', dbName: '', query: '' },
      currentConnectionIdRef: { current: '' },
      currentDbRef: { current: '' },
      queryEditorMonacoLanguage: 'sql',
      triggerSqlAiCompletionFallbackApplyingRef: { current: false },
      triggerSqlAiCompletionFallbackRef: { current: null },
      triggerSqlAiCompletionAltGestureAtRef: { current: 0 },
      buildInlineGhostEditorSnapshotFromInsertedTextRemoval: vi.fn() as any,
      connectionsRef: { current: [] },
      syncQueryDraft: vi.fn(),
      getEditorText: () => '',
      triggerAiInlineCompletionRef: { current: null },
      objectDecorationsDirtyRef: { current: false },
      cancelPendingObjectDecorationRefresh: vi.fn(),
      cancelPendingSqlReferencedMetadataRefresh: vi.fn(),
      imeCompositionFallbackTimerRef: { current: null },
      clearImeCompositionFallbackTimer: vi.fn(),
      refreshObjectDecorations: vi.fn(),
      sqlReferencedMetadataTimerRef: { current: null },
      editorRef: { current: editor },
      visibleDbsRef: { current: [] },
      lastSqlReferencedMetadataKeyRef: { current: '' },
      metadataRetryPendingRef: { current: false },
      setQueryEditorMetadataReloadTick: vi.fn(),
      scheduleObjectDecorationRefresh: vi.fn(),
      setSqlReferencedMetadataKey: vi.fn(),
      aiInlineGhostAcceptingRef: { current: false },
      didModelContentAcceptCurrentAiInlineGhost: () => false,
      requestAiInlineGhost: vi.fn(),
      scheduleAiInlineGhost: vi.fn(),
      repositionAiInlineGhost: vi.fn(),
      syncModifierState: vi.fn(),
      applyNavigationHoverState: vi.fn(),
      linkDecorationIdsRef: { current: [] },
      handleWindowBlur: vi.fn(),
      handleSqlFieldDragEnd: vi.fn(),
      editorDomNode: domNode,
      handleImeBeforeInput: vi.fn(),
      handleImeCompositionStart: vi.fn(),
      handleImeCompositionEnd: vi.fn(),
      handleEditorDragOver: vi.fn(),
      handleEditorDragLeave: vi.fn(),
      handleEditorDrop: vi.fn(),
    });

    expect(activeMonacoListeners.size).toBeGreaterThanOrEqual(7);
    expect(domListeners.get('beforeinput')).toBe(1);
    expect(domListeners.get('compositionstart')).toBe(1);
    expect(domListeners.get('compositionend')).toBe(1);
    expect(domListeners.get('dragover')).toBe(1);
    expect(domListeners.get('dragleave')).toBe(1);
    expect(domListeners.get('drop')).toBe(1);

    for (const cb of disposeCallbacks) cb();

    expect(activeMonacoListeners.size).toBe(0);
    expect(actionDisposed).toHaveBeenCalledTimes(1);
    for (const count of domListeners.values()) {
      expect(count).toBe(0);
    }
  });

  it('bounds notedViewStates and cleans up all per-tab and per-connection caches on close', () => {
    for (let i = 0; i < 80; i += 1) {
      noteQueryEditorViewState(`overflow-${i}`, { scrollTop: i });
    }
    expect(getNotedQueryEditorViewStateCountForTests()).toBeLessThanOrEqual(64);

    const tabId = 'query-close-leak';
    const connId = 'conn-close-leak';
    useStore.setState({
      tabs: [{
        id: tabId,
        title: 'Leak Check',
        type: 'query',
        connectionId: connId,
        dbName: 'main',
        query: 'select 1',
      }],
      activeTabId: tabId,
    });
    noteQueryEditorViewState(tabId, { scrollTop: 99 });
    setQueryEditorTabSplitRatio(tabId, 0.72);
    setViewerFilterSnapshot(tabId, {
      showFilter: true,
      conditions: [],
      quickWhereCondition: 'id = 1',
      currentPage: 2,
      pageSize: 50,
      sortInfo: [],
      scrollTop: 10,
      scrollLeft: 5,
    });
    publishAIEditorSelection({ tabId, text: 'select * from users' });
    sharedQueryEditorHoverDdlCache.set(`${connId}\u00000\u00000\u0000t`, 'CREATE TABLE t (id int)');
    setLocatorMetaCached(getLocatorMetaCacheKey({ id: connId }, 'main', 't'), { columns: [] });

    useStore.getState().closeTabsByConnection(connId);

    expect(peekNotedQueryEditorViewState(tabId)).toBeUndefined();
    expect(resolveQueryEditorTabSplitRatio(tabId, 0.5)).toBe(0.5);
    expect(getViewerFilterSnapshot(tabId).showFilter).toBe(false);
    expect(getAIEditorSelection(tabId)).toBeNull();
    expect(sharedQueryEditorHoverDdlCache.size).toBe(0);
    expect(__getLocatorMetaCacheSize()).toBe(0);
  });

  it('evicts oldest terminal AI projected runs while retaining active runs', () => {
    for (let i = 0; i < 45; i += 1) {
      const run = createProjectedRun();
      run.assistantMessageId = `msg-${i}`;
      run.terminal = 'completed';
      run.completedModelText = 'x'.repeat(100);
      projectedRuns.set(`run-${i}`, run);
      claimedAssistantMessages.set(`msg-${i}`, `run-${i}`);
    }
    const activeRun = createProjectedRun();
    activeRun.assistantMessageId = 'msg-active';
    projectedRuns.set('run-active', activeRun);
    claimedAssistantMessages.set('msg-active', 'run-active');

    expect(hasActiveProjectedAIRun()).toBe(true);
    const evicted = pruneTerminalProjectedAIRuns(10);
    expect(evicted).toBe(35);
    expect(projectedRuns.has('run-active')).toBe(true);
    expect(projectedRuns.size).toBe(11);
    expect(claimedAssistantMessages.has('msg-active')).toBe(true);
    expect(claimedAssistantMessages.has('msg-0')).toBe(false);
  });

  it('reclaims cold caches on hidden/idle while keeping active session rows and cold viewState', () => {
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });

    useStore.setState({
      tabs: [
        { id: 'active-tab', title: 'Active', type: 'query', connectionId: 'conn-1', dbName: 'db', query: 'select 1' },
        { id: 'cold-tab', title: 'Cold', type: 'query', connectionId: 'conn-2', dbName: 'db', query: 'select 2' },
      ],
      activeTabId: 'active-tab',
    });
    normalizedDateTimeCache.set('2026-01-01T00:00:00Z', '2026-01-01 00:00:00');
    sharedQueryEditorHoverDdlCache.set('conn-2\u0000ddl', 'CREATE TABLE cold (id INT)');
    saveQueryEditorResultSession('active-tab', {
      activeResultKey: 'r1',
      resultSets: [{ key: 'r1', sql: 'select 1', rows: [{ a: 1 }], columns: ['a'], pkColumns: [], readOnly: true }],
    });
    saveQueryEditorResultSession('cold-tab', {
      activeResultKey: 'r2',
      editorViewState: { scrollTop: 240 },
      resultSets: [{ key: 'r2', sql: 'select 2', rows: [{ a: 1 }, { a: 2 }], columns: ['a'], pkColumns: [], readOnly: true }],
    });

    const onReclaim = vi.fn();
    const dispose = installFrontendIdleMemoryReclaim({
      hiddenDelayMs: 5_000,
      idleThresholdMs: 30_000,
      idleCheckIntervalMs: 5_000,
      onReclaim,
    });

    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(5_000);

    expect(onReclaim).toHaveBeenCalledTimes(1);
    expect(normalizedDateTimeCache.size).toBe(0);
    expect(sharedQueryEditorHoverDdlCache.size).toBe(0);
    // Active tab keeps its result rows; cold tab drops result rows but preserves editorViewState.
    expect(peekQueryEditorResultSession('active-tab')?.resultSets[0]?.rows).toHaveLength(1);
    expect(peekQueryEditorResultSession('cold-tab')?.resultSets).toEqual([]);
    expect(peekQueryEditorResultSession('cold-tab')?.isResultPanelVisible).toBe(false);
    expect(peekQueryEditorResultSession('cold-tab')?.editorViewState).toEqual({ scrollTop: 240 });

    dispose();
    clearQueryEditorResultSession('active-tab');
    clearQueryEditorResultSession('cold-tab');

    // Direct call smoke test
    const stats = reclaimFrontendMemoryOnIdle({ deep: false });
    expect(stats.deepTrim).toBe(false);
  });

  it('never drops cached result sets for background query tabs with pending unsaved edits and runs two-stage hidden trim', async () => {
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });

    useStore.setState({
      tabs: [
        { id: 'active-tab', title: 'Active', type: 'query', connectionId: 'conn-1', dbName: 'db', query: 'select 1' },
        { id: 'dirty-bg-tab', title: 'Dirty', type: 'query', connectionId: 'conn-2', dbName: 'db', query: 'select 2' },
        { id: 'clean-bg-tab', title: 'Clean', type: 'query', connectionId: 'conn-3', dbName: 'db', query: 'select 3' },
      ],
      activeTabId: 'active-tab',
    });
    setQueryEditorPendingResultChanges('dirty-bg-tab', true);
    const locatorKey = getLocatorMetaCacheKey({ id: 'conn-1' }, 'db', 'users');
    setLocatorMetaCached(locatorKey, { columns: [] });
    saveQueryEditorResultSession('dirty-bg-tab', {
      activeResultKey: 'r-dirty',
      isResultPanelVisible: true,
      resultSets: [{ key: 'r-dirty', sql: 'select 2', rows: [{ id: 1 }], columns: ['id'], pkColumns: ['id'], readOnly: false }],
    });
    saveQueryEditorResultSession('clean-bg-tab', {
      activeResultKey: 'r-clean',
      isResultPanelVisible: true,
      editorViewState: { scrollTop: 100 },
      resultSets: [{ key: 'r-clean', sql: 'select 3', rows: [{ id: 2 }], columns: ['id'], pkColumns: ['id'], readOnly: true }],
    });

    const stages: boolean[] = [];
    const dispose = installFrontendIdleMemoryReclaim({
      hiddenDelayMs: 5_000,
      hiddenDeepDelayMs: 20_000,
      idleThresholdMs: 30_000,
      idleDeepThresholdMs: 60_000,
      idleCheckIntervalMs: 5_000,
      onReclaim: (stats) => stages.push(stats.deepTrim),
    });

    // Stage 1 (soft hidden trim): preserves active locator cache & dirty background tab rows.
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(5_000);
    expect(stages).toEqual([false]);
    expect(__getLocatorMetaCacheSize()).toBe(1);
    expect(peekQueryEditorResultSession('dirty-bg-tab')?.resultSets[0]?.rows).toHaveLength(1);
    expect(peekQueryEditorResultSession('clean-bg-tab')?.resultSets).toEqual([]);
    expect(peekQueryEditorResultSession('clean-bg-tab')?.isResultPanelVisible).toBe(false);

    // Stage 2 (deep hidden trim): clears locator cache but STILL preserves dirty background tab!
    vi.advanceTimersByTime(15_000);
    expect(stages).toEqual([false, true]);
    expect(__getLocatorMetaCacheSize()).toBe(0);
    expect(peekQueryEditorResultSession('dirty-bg-tab')?.resultSets[0]?.rows).toHaveLength(1);

    dispose();
    setQueryEditorPendingResultChanges('dirty-bg-tab', false);
    clearQueryEditorResultSession('dirty-bg-tab');
    clearQueryEditorResultSession('clean-bg-tab');

    // Closing a connection also clears its cached database server version.
    resetDatabaseServerVersionCache();
    setDatabaseServerVersionQuery(async () => ({ success: true, message: 'MySQL 8.0.36' }));
    await ensureDatabaseServerVersion({ id: 'conn-ver', config: { type: 'mysql', host: '127.0.0.1' } });
    expect(peekDatabaseServerVersion('conn-ver')).toBe('MySQL 8.0.36');
    useStore.setState({
      tabs: [{ id: 'tab-ver', title: 'Q', type: 'query', connectionId: 'conn-ver', dbName: 'db', query: '' }],
      activeTabId: 'tab-ver',
    });
    useStore.getState().closeTabsByConnection('conn-ver');
    expect(peekDatabaseServerVersion('conn-ver')).toBe('');
    setDatabaseServerVersionQuery(null);
  });

  it('emits backend idle-state events on visible deep idle and immediately resumes on user activity', () => {
    const eventsEmit = vi.fn();
    const prevRuntime = (window as any).runtime;
    (window as any).runtime = { EventsEmit: eventsEmit };

    try {
      const stages: boolean[] = [];
      const dispose = installFrontendIdleMemoryReclaim({
        idleThresholdMs: 5_000,
        idleDeepThresholdMs: 15_000,
        idleCheckIntervalMs: 5_000,
        onReclaim: (stats) => stages.push(stats.deepTrim),
      });

      // Soft idle at 5s does NOT tell backend to enter deep-idle LOW mode yet.
      vi.advanceTimersByTime(5_000);
      expect(stages).toEqual([false]);
      expect(eventsEmit).not.toHaveBeenCalled();

      // Deep idle at 15s (visible & focused overnight) notifies backend once.
      vi.advanceTimersByTime(10_000);
      expect(stages).toEqual([false, true]);
      expect(eventsEmit).toHaveBeenCalledTimes(1);
      expect(eventsEmit).toHaveBeenLastCalledWith(FRONTEND_IDLE_STATE_EVENT, { idle: true });

      // Further idle ticks do not spam duplicate idle notifications.
      vi.advanceTimersByTime(30_000);
      expect(eventsEmit).toHaveBeenCalledTimes(1);

      // User activity immediately notifies backend to restore NORMAL mode once.
      document.dispatchEvent(new Event('pointerdown'));
      expect(eventsEmit).toHaveBeenCalledTimes(2);
      expect(eventsEmit).toHaveBeenLastCalledWith(FRONTEND_IDLE_STATE_EVENT, { idle: false });

      // Additional user activity while already active does not spam events.
      vi.advanceTimersByTime(2_000);
      document.dispatchEvent(new Event('keydown'));
      expect(eventsEmit).toHaveBeenCalledTimes(2);

      // Going deep idle a second time notifies backend again, and dispose clears idle.
      // Because keydown occurred 2s into the 5s interval phase, advance 20s so the next tick observes >= 15s idle.
      vi.advanceTimersByTime(20_000);
      expect(eventsEmit).toHaveBeenCalledTimes(3);
      expect(eventsEmit).toHaveBeenLastCalledWith(FRONTEND_IDLE_STATE_EVENT, { idle: true });

      dispose();
      expect(eventsEmit).toHaveBeenCalledTimes(4);
      expect(eventsEmit).toHaveBeenLastCalledWith(FRONTEND_IDLE_STATE_EVENT, { idle: false });
    } finally {
      (window as any).runtime = prevRuntime;
    }
  });

  it('never emits backend idle-state events from a detached window route', () => {
    const eventsEmit = vi.fn();
    const prevRuntime = (window as any).runtime;
    const prevDetached = (window as any).__GONAVI_DETACHED__;
    (window as any).runtime = { EventsEmit: eventsEmit };
    (window as any).__GONAVI_DETACHED__ = { active: true };

    try {
      const dispose = installFrontendIdleMemoryReclaim({
        idleThresholdMs: 5_000,
        idleDeepThresholdMs: 10_000,
        idleCheckIntervalMs: 5_000,
      });
      vi.advanceTimersByTime(15_000);
      expect(eventsEmit).not.toHaveBeenCalled();
      dispose();
      expect(eventsEmit).not.toHaveBeenCalled();
    } finally {
      (window as any).runtime = prevRuntime;
      if (prevDetached === undefined) {
        delete (window as any).__GONAVI_DETACHED__;
      } else {
        (window as any).__GONAVI_DETACHED__ = prevDetached;
      }
    }
  });

  it('runs deep hidden reclaim when hiddenDeepDelayMs equals hiddenDelayMs and swallows async EventsEmit rejections', async () => {
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });

    const eventsEmit = vi.fn(() => Promise.reject(new Error('wails runtime unavailable')));
    const prevRuntime = (window as any).runtime;
    (window as any).runtime = { EventsEmit: eventsEmit };

    try {
      const stages: boolean[] = [];
      const dispose = installFrontendIdleMemoryReclaim({
        hiddenDelayMs: 10_000,
        hiddenDeepDelayMs: 10_000,
        onReclaim: (stats) => stages.push(stats.deepTrim),
      });

      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();

      expect(stages).toEqual([true]);
      expect(eventsEmit).toHaveBeenCalledTimes(1);
      expect(eventsEmit).toHaveBeenLastCalledWith(FRONTEND_IDLE_STATE_EVENT, { idle: true });

      dispose();
      await Promise.resolve();
      expect(eventsEmit).toHaveBeenCalledTimes(2);
      expect(eventsEmit).toHaveBeenLastCalledWith(FRONTEND_IDLE_STATE_EVENT, { idle: false });
    } finally {
      (window as any).runtime = prevRuntime;
    }
  });
});
