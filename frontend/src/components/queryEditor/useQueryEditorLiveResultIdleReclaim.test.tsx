/** @vitest-environment jsdom */
import React, { useRef, useState } from 'react';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useStore } from '../../store';
import type { TabData } from '../../types';
import type { QueryEditorResultSet } from '../QueryEditorResultsPanel';
import {
  clearQueryEditorResultSession,
  peekQueryEditorResultSession,
  reclaimLiveQueryEditorResultSessionsOnIdle,
  saveQueryEditorResultSession,
  takeQueryEditorResultSession,
  type QueryEditorResultSessionSnapshot,
} from '../../utils/queryEditorResultSessionCache';
import { reclaimFrontendMemoryOnIdle } from '../../utils/frontendIdleMemoryReclaim';
import { setQueryEditorPendingResultChanges } from './queryEditorPendingResultChanges';
import {
  resetQueryEditorTabExecutionStateForTests,
  setQueryEditorTabExecuting,
} from './queryEditorTabExecutionState';
import { useQueryEditorLiveResultIdleReclaim } from './useQueryEditorLiveResultIdleReclaim';
import { useQueryEditorResultSessionLifecycle } from './queryEditorResultSessionLifecycle';

type HarnessState = {
  resultSets: QueryEditorResultSet[];
  activeResultKey: string;
  isResultPanelVisible: boolean;
  readRestoredSession: () => QueryEditorResultSessionSnapshot | null;
  readRestoredHistoryRows: () => number;
};

const makeResultSet = (
  key: string,
  rowCount: number,
  extra: Partial<QueryEditorResultSet> = {},
): QueryEditorResultSet => ({
  key,
  sql: `select '${key}'`,
  rows: Array.from({ length: rowCount }, (_, idx) => ({ id: idx + 1 })),
  columns: ['id'],
  pkColumns: ['id'],
  readOnly: false,
  ...extra,
});

const buildQueryTab = (id: string): TabData => ({
  id,
  title: id,
  type: 'query',
  connectionId: 'conn-1',
  dbName: 'main',
  query: `select '${id}'`,
});

const LiveTabHarness: React.FC<{
  tabId: string;
  isActive: boolean;
  loading?: boolean;
  currentQueryId?: string;
  initialResultSets: QueryEditorResultSet[];
  initialVisible?: boolean;
  editorViewState?: unknown;
  hasResultDiffSession?: boolean;
  useSessionCacheRestore?: boolean;
  activeTotalCountRequests?: Record<string, { sequence: number; queryId: string }>;
  onState: (state: HarnessState) => void;
}> = ({
  tabId,
  isActive,
  loading = false,
  currentQueryId = '',
  initialResultSets,
  initialVisible = true,
  editorViewState = { scrollTop: 320, tabId },
  hasResultDiffSession = false,
  useSessionCacheRestore = false,
  activeTotalCountRequests = {},
  onState,
}) => {
  const restoredResultSessionRef = useRef<QueryEditorResultSessionSnapshot | null>(
    useSessionCacheRestore ? takeQueryEditorResultSession(tabId) : null,
  );
  const restoredResultHistoryRef = useRef<{
    resultSets: QueryEditorResultSet[];
    evictedKeys: string[];
  } | null>(
    restoredResultSessionRef.current
      ? { resultSets: restoredResultSessionRef.current.resultSets, evictedKeys: [] }
      : null,
  );
  const initialSets = restoredResultSessionRef.current?.resultSets ?? initialResultSets;
  const [resultSets, setResultSets] = useState<QueryEditorResultSet[]>(initialSets);
  const [activeResultKey, setActiveResultKey] = useState<string>(initialSets[0]?.key || '');
  const [isResultPanelVisible, setIsResultPanelVisible] = useState<boolean>(
    restoredResultSessionRef.current?.isResultPanelVisible ?? initialVisible,
  );

  const resultSetsRef = useRef(resultSets);
  const activeResultKeyRef = useRef(activeResultKey);
  const isResultPanelVisibleRef = useRef(isResultPanelVisible);
  const currentQueryIdRef = useRef(currentQueryId);
  const resultTotalCountRequestsRef = useRef(activeTotalCountRequests);
  const nativeRestoredResultRefs = useRef(
    new Map<string, { resultKey: string; result: QueryEditorResultSet }>(),
  );
  const editorRef = useRef({ saveViewState: () => editorViewState });

  resultSetsRef.current = resultSets;
  activeResultKeyRef.current = activeResultKey;
  isResultPanelVisibleRef.current = isResultPanelVisible;
  currentQueryIdRef.current = currentQueryId;
  resultTotalCountRequestsRef.current = activeTotalCountRequests;

  useQueryEditorLiveResultIdleReclaim({
    tabId,
    isActive,
    loading,
    currentQueryIdRef,
    resultSetsRef,
    setResultSets,
    activeResultKeyRef,
    setActiveResultKey,
    nativeRestoredResultRefs,
    restoredResultSessionRef,
    restoredResultHistoryRef,
    hasResultDiffSession,
    resultTotalCountRequestsRef,
  });

  useQueryEditorResultSessionLifecycle({
    tabId,
    resultSets,
    activeResultKey,
    isResultPanelVisible,
    publishesDetachedResultSession: false,
    resultSetsRef,
    activeResultKeyRef,
    isResultPanelVisibleRef,
    setIsResultPanelVisible,
    editorRef,
    isActive,
  });

  onState({
    resultSets,
    activeResultKey,
    isResultPanelVisible,
    readRestoredSession: () => restoredResultSessionRef.current,
    readRestoredHistoryRows: () => restoredResultHistoryRef.current?.resultSets.length ?? 0,
  });

  return null;
};

describe('useQueryEditorLiveResultIdleReclaim', () => {
  const originalStoreState = useStore.getState();
  let renderers: ReactTestRenderer[] = [];

  beforeEach(() => {
    renderers = [];
    resetQueryEditorTabExecutionStateForTests();
    useStore.setState({
      tabs: [],
      activeTabId: null,
      activeContext: null,
      detachedWorkbenchWindows: [],
      detachedQueryResultWindows: [],
      sqlEditorPendingTransactions: {},
    });
  });

  afterEach(() => {
    act(() => {
      renderers.forEach((renderer) => renderer.unmount());
    });
    renderers = [];
    resetQueryEditorTabExecutionStateForTests();
    for (const id of [
      'tab-active',
      'tab-clean-hidden',
      'tab-dirty-hidden',
      'tab-executing-hidden',
      'tab-detached-hidden',
      'tab-tx-hidden',
      'tab-pinned-hidden',
      'tab-restored-hidden',
      'tab-counting-hidden',
    ]) {
      setQueryEditorPendingResultChanges(id, false);
      clearQueryEditorResultSession(id);
    }
    useStore.setState(originalStoreState, true);
  });

  it('reclaims live React resultSets from clean hidden tabs on deep idle only, preserves editorViewState, and does not re-save on unmount', () => {
    const states = new Map<string, HarnessState>();
    const tabs = [
      buildQueryTab('tab-active'),
      buildQueryTab('tab-clean-hidden'),
      buildQueryTab('tab-dirty-hidden'),
      buildQueryTab('tab-executing-hidden'),
      buildQueryTab('tab-detached-hidden'),
      buildQueryTab('tab-tx-hidden'),
      buildQueryTab('tab-pinned-hidden'),
    ];
    useStore.setState({
      tabs,
      activeTabId: 'tab-active',
      detachedQueryResultWindows: [{
        id: 'qr-detached',
        sourceQueryTabId: 'tab-detached-hidden',
        connectionId: 'conn-1',
        dbName: 'main',
        title: 'Detached Result',
        result: makeResultSet('r-det', 5),
        x: 0,
        y: 0,
        width: 800,
        height: 600,
        zIndex: 1300,
      }],
      sqlEditorPendingTransactions: {
        'tab-tx-hidden': {
          id: 'tx-1',
          tabId: 'tab-tx-hidden',
          connectionId: 'conn-1',
          dbName: 'main',
          commitMode: 'manual',
          autoCommitDelayMs: 0,
          autoCommitDueAt: null,
          startedAt: Date.now(),
          statementCount: 1,
        } as any,
      },
    });
    setQueryEditorPendingResultChanges('tab-dirty-hidden', true);
    setQueryEditorTabExecuting('tab-executing-hidden', true);

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <>
          <LiveTabHarness
            tabId="tab-active"
            isActive
            initialResultSets={[makeResultSet('r-active', 10)]}
            onState={(s) => states.set('tab-active', s)}
          />
          <LiveTabHarness
            tabId="tab-clean-hidden"
            isActive={false}
            initialResultSets={[makeResultSet('r-clean-1', 50), makeResultSet('r-clean-2', 25)]}
            editorViewState={{ scrollTop: 880 }}
            onState={(s) => states.set('tab-clean-hidden', s)}
          />
          <LiveTabHarness
            tabId="tab-dirty-hidden"
            isActive={false}
            initialResultSets={[makeResultSet('r-dirty', 15, { hasPendingChanges: true })]}
            onState={(s) => states.set('tab-dirty-hidden', s)}
          />
          <LiveTabHarness
            tabId="tab-executing-hidden"
            isActive={false}
            loading
            currentQueryId="q-running-1"
            initialResultSets={[makeResultSet('r-exec', 12)]}
            onState={(s) => states.set('tab-executing-hidden', s)}
          />
          <LiveTabHarness
            tabId="tab-detached-hidden"
            isActive={false}
            initialResultSets={[makeResultSet('r-det', 8)]}
            onState={(s) => states.set('tab-detached-hidden', s)}
          />
          <LiveTabHarness
            tabId="tab-tx-hidden"
            isActive={false}
            initialResultSets={[makeResultSet('r-tx', 7)]}
            onState={(s) => states.set('tab-tx-hidden', s)}
          />
          <LiveTabHarness
            tabId="tab-pinned-hidden"
            isActive={false}
            initialResultSets={[
              makeResultSet('r-pinned', 3, { pinned: true }),
              makeResultSet('r-unpinned', 40),
            ]}
            onState={(s) => states.set('tab-pinned-hidden', s)}
          />
        </>,
      );
      renderers.push(renderer);
    });

    // Soft idle keeps live React resultSets intact for quick tab switching.
    let softStats!: ReturnType<typeof reclaimFrontendMemoryOnIdle>;
    act(() => {
      softStats = reclaimFrontendMemoryOnIdle({ deep: false });
    });
    expect(softStats.reclaimedLiveResultRows).toBe(0);
    expect(states.get('tab-clean-hidden')?.resultSets).toHaveLength(2);
    expect(states.get('tab-clean-hidden')?.isResultPanelVisible).toBe(true);

    // Deep idle drops clean hidden resultSets (75 rows) + unpinned rows (40 rows) = 115 rows.
    let deepStats!: ReturnType<typeof reclaimFrontendMemoryOnIdle>;
    act(() => {
      deepStats = reclaimFrontendMemoryOnIdle({ deep: true });
    });
    expect(deepStats.reclaimedLiveResultRows).toBe(115);
    expect(deepStats.reclaimedResultRows).toBe(115);

    // Clean hidden tab is completely emptied & its result panel hidden to unmount DataGrid.
    expect(states.get('tab-clean-hidden')?.resultSets).toEqual([]);
    expect(states.get('tab-clean-hidden')?.activeResultKey).toBe('');
    expect(states.get('tab-clean-hidden')?.isResultPanelVisible).toBe(false);

    // Pinned hidden tab keeps only its pinned result set and keeps the panel visible.
    expect(states.get('tab-pinned-hidden')?.resultSets.map((r) => r.key)).toEqual(['r-pinned']);
    expect(states.get('tab-pinned-hidden')?.isResultPanelVisible).toBe(true);

    // Protected tabs keep all live rows intact.
    expect(states.get('tab-active')?.resultSets[0]?.rows).toHaveLength(10);
    expect(states.get('tab-dirty-hidden')?.resultSets[0]?.rows).toHaveLength(15);
    expect(states.get('tab-executing-hidden')?.resultSets[0]?.rows).toHaveLength(12);
    expect(states.get('tab-detached-hidden')?.resultSets[0]?.rows).toHaveLength(8);
    expect(states.get('tab-tx-hidden')?.resultSets[0]?.rows).toHaveLength(7);

    // Unmounting after deep reclaim must preserve editorViewState and NOT re-save dropped rows.
    act(() => {
      renderer.unmount();
    });
    renderers = [];
    const savedClean = peekQueryEditorResultSession('tab-clean-hidden');
    expect(savedClean?.resultSets).toEqual([]);
    expect(savedClean?.isResultPanelVisible).toBe(false);
    expect(savedClean?.editorViewState).toEqual({ scrollTop: 880 });
  });

  it('releases initial restored resultSets from mount-only refs while keeping editorViewState', () => {
    const tab = buildQueryTab('tab-restored-hidden');
    useStore.setState({ tabs: [tab], activeTabId: 'other-tab' });
    saveQueryEditorResultSession(tab.id, {
      activeResultKey: 'r-restored',
      isResultPanelVisible: true,
      editorViewState: { scrollTop: 512 },
      resultSets: [makeResultSet('r-restored', 30)],
    });

    let latestState: HarnessState | undefined;
    act(() => {
      const renderer = TestRenderer.create(
        <LiveTabHarness
          tabId={tab.id}
          isActive={false}
          initialResultSets={[]}
          useSessionCacheRestore
          onState={(s) => {
            latestState = s;
          }}
        />,
      );
      renderers.push(renderer);
    });

    expect(latestState?.resultSets[0]?.rows).toHaveLength(30);
    expect(latestState?.readRestoredSession()?.resultSets).toEqual([]);
    expect(latestState?.readRestoredSession()?.editorViewState).toEqual({ scrollTop: 512 });
    expect(latestState?.readRestoredSession()?.isResultPanelVisible).toBe(true);
    expect(latestState?.readRestoredHistoryRows()).toBe(0);

    // Reclaiming all results also clears restoredResultSessionRef.isResultPanelVisible so
    // tab.resultPanelVisible effects cannot later reopen an empty result panel.
    act(() => {
      reclaimFrontendMemoryOnIdle({ deep: true });
    });
    expect(latestState?.resultSets).toEqual([]);
    expect(latestState?.isResultPanelVisible).toBe(false);
    expect(latestState?.readRestoredSession()?.isResultPanelVisible).toBe(false);
    expect(latestState?.readRestoredSession()?.editorViewState).toEqual({ scrollTop: 512 });
  });

  it('protects detached-window tabs and in-flight total-count tabs even when reclaimed directly without keepTabIds', () => {
    const detachedTab = buildQueryTab('tab-detached-hidden');
    const countingTab = buildQueryTab('tab-counting-hidden');
    const cleanTab = { ...buildQueryTab('tab-clean-hidden'), resultPanelVisible: true };
    useStore.setState({
      tabs: [detachedTab, countingTab, cleanTab],
      activeTabId: 'other-tab',
      detachedWorkbenchWindows: [{
        id: 'wb-detached-1',
        tabId: detachedTab.id,
        title: 'Detached WB',
        x: 0,
        y: 0,
        width: 800,
        height: 600,
        zIndex: 1200,
      } as any],
    });

    const states = new Map<string, HarnessState>();
    act(() => {
      const renderer = TestRenderer.create(
        <>
          <LiveTabHarness
            tabId={detachedTab.id}
            isActive={false}
            initialResultSets={[makeResultSet('r-wb', 11)]}
            onState={(s) => states.set(detachedTab.id, s)}
          />
          <LiveTabHarness
            tabId={countingTab.id}
            isActive={false}
            initialResultSets={[makeResultSet('r-cnt', 19)]}
            activeTotalCountRequests={{ 'r-cnt': { sequence: 1, queryId: 'cnt-1' } }}
            onState={(s) => states.set(countingTab.id, s)}
          />
          <LiveTabHarness
            tabId={cleanTab.id}
            isActive={false}
            initialResultSets={[makeResultSet('r-clean', 23)]}
            onState={(s) => states.set(cleanTab.id, s)}
          />
        </>,
      );
      renderers.push(renderer);
    });

    let reclaimed = 0;
    act(() => {
      reclaimed = reclaimLiveQueryEditorResultSessionsOnIdle();
    });

    expect(reclaimed).toBe(23);
    expect(states.get(detachedTab.id)?.resultSets[0]?.rows).toHaveLength(11);
    expect(states.get(countingTab.id)?.resultSets[0]?.rows).toHaveLength(19);
    expect(states.get(cleanTab.id)?.resultSets).toEqual([]);
    expect(states.get(cleanTab.id)?.isResultPanelVisible).toBe(false);
    expect(useStore.getState().tabs.find((t) => t.id === cleanTab.id)?.resultPanelVisible).toBe(false);
  });
});
