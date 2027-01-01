import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';

import type { QueryEditorResultSet } from '../QueryEditorResultsPanel';
import { useStore } from '../../store';
import { isNativeDetachedWindow } from '../../utils/nativeDetachedWindowClient';
import {
  registerLiveQueryEditorResultSessionParticipant,
  type QueryEditorResultSessionSnapshot,
} from '../../utils/queryEditorResultSessionCache';
import { hasQueryEditorPendingResultChanges } from './queryEditorPendingResultChanges';
import { isQueryEditorTabExecuting } from './queryEditorTabExecutionState';

type RestoredResultHistoryRefValue = {
  resultSets: QueryEditorResultSet[];
  evictedKeys: string[];
} | null;

export interface UseQueryEditorLiveResultIdleReclaimInput {
  tabId: string;
  isActive: boolean;
  loading: boolean;
  currentQueryIdRef: MutableRefObject<string>;
  resultSetsRef: MutableRefObject<QueryEditorResultSet[]>;
  setResultSets: Dispatch<SetStateAction<QueryEditorResultSet[]>>;
  activeResultKeyRef: MutableRefObject<string>;
  setActiveResultKey: Dispatch<SetStateAction<string>>;
  nativeRestoredResultRefs: MutableRefObject<Map<string, { resultKey: string; result: QueryEditorResultSet }>>;
  restoredResultSessionRef: MutableRefObject<QueryEditorResultSessionSnapshot | null>;
  restoredResultHistoryRef: MutableRefObject<RestoredResultHistoryRefValue>;
  hasResultDiffSession: boolean;
  resultTotalCountRequestsRef?: MutableRefObject<Record<string, { sequence: number; queryId: string }>>;
  setResultDataPreviewRequest?: Dispatch<SetStateAction<{ resultKey: string; requestId: string } | null>>;
  setElasticsearchViewModes?: Dispatch<SetStateAction<Record<string, 'table' | 'raw'>>>;
}

const countResultSetRows = (sets: readonly QueryEditorResultSet[]): number => {
  let total = 0;
  for (const item of sets) {
    if (Array.isArray(item?.rows)) {
      total += item.rows.length;
    }
  }
  return total;
};

// Reclaims heavy live React resultSets from clean hidden QueryEditor tabs
// during deep idle while preserving editorViewState, pinned results, dirty
// edits, executing queries, pending transactions, active tabs, and detached windows.
export const useQueryEditorLiveResultIdleReclaim = ({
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
  setResultDataPreviewRequest,
  setElasticsearchViewModes,
}: UseQueryEditorLiveResultIdleReclaimInput): void => {
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const hasResultDiffSessionRef = useRef(hasResultDiffSession);
  hasResultDiffSessionRef.current = hasResultDiffSession;

  // Release initial restored result-set rows from mount-only refs once React
  // state has absorbed them, while keeping isResultPanelVisible and editorViewState.
  useEffect(() => {
    const restoredSession = restoredResultSessionRef.current;
    if (restoredSession && restoredSession.resultSets.length > 0) {
      restoredResultSessionRef.current = {
        ...restoredSession,
        resultSets: [],
      };
    }
    const restoredHistory = restoredResultHistoryRef.current;
    if (restoredHistory && restoredHistory.resultSets.length > 0) {
      restoredResultHistoryRef.current = {
        ...restoredHistory,
        resultSets: [],
      };
    }
  }, [restoredResultHistoryRef, restoredResultSessionRef]);

  useEffect(() => {
    if (isNativeDetachedWindow()) return undefined;
    return registerLiveQueryEditorResultSessionParticipant(tabId, {
      reclaim: () => {
        if (isActiveRef.current || isNativeDetachedWindow()) {
          return { reclaimedRows: 0, clearedAllResults: false };
        }
        if (
          loadingRef.current
          || Boolean(String(currentQueryIdRef.current || '').trim())
          || isQueryEditorTabExecuting(tabId)
          || (resultTotalCountRequestsRef && Object.keys(resultTotalCountRequestsRef.current).length > 0)
        ) {
          return { reclaimedRows: 0, clearedAllResults: false };
        }
        if (hasResultDiffSessionRef.current || hasQueryEditorPendingResultChanges(tabId)) {
          return { reclaimedRows: 0, clearedAllResults: false };
        }
        const state = useStore.getState();
        if (
          state.activeTabId === tabId
          || Boolean(state.sqlEditorPendingTransactions?.[tabId])
          || (state.detachedWorkbenchWindows || []).some((item) => item?.tabId === tabId)
          || (state.detachedQueryResultWindows || []).some((item) => item?.sourceQueryTabId === tabId)
        ) {
          return { reclaimedRows: 0, clearedAllResults: false };
        }

        const currentSets = resultSetsRef.current;
        if (!Array.isArray(currentSets) || currentSets.length === 0) {
          return { reclaimedRows: 0, clearedAllResults: false };
        }
        if (currentSets.some((item) => item?.hasPendingChanges === true)) {
          return { reclaimedRows: 0, clearedAllResults: false };
        }

        const keptSets = currentSets.filter((item) => item?.pinned === true);
        const droppedSets = currentSets.filter((item) => item?.pinned !== true);
        if (droppedSets.length === 0) {
          return { reclaimedRows: 0, clearedAllResults: false };
        }

        const reclaimedRows = countResultSetRows(droppedSets);
        const clearedAllResults = keptSets.length === 0;
        const keptKeys = new Set(keptSets.map((item) => item.key));
        for (const [windowId, entry] of Array.from(nativeRestoredResultRefs.current.entries())) {
          if (!keptKeys.has(entry.resultKey)) {
            nativeRestoredResultRefs.current.delete(windowId);
          }
        }
        const restoredSession = restoredResultSessionRef.current;
        if (
          restoredSession
          && (restoredSession.resultSets.length > 0 || (clearedAllResults && restoredSession.isResultPanelVisible !== false))
        ) {
          restoredResultSessionRef.current = {
            ...restoredSession,
            resultSets: [],
            ...(clearedAllResults ? { isResultPanelVisible: false } : {}),
          };
        }

        const nextActiveKey = keptSets.some((item) => item.key === activeResultKeyRef.current)
          ? activeResultKeyRef.current
          : (keptSets[0]?.key || '');
        resultSetsRef.current = keptSets;
        activeResultKeyRef.current = nextActiveKey;
        setResultSets(keptSets);
        setActiveResultKey(nextActiveKey);
        setResultDataPreviewRequest?.((current) => (
          current && keptKeys.has(current.resultKey) ? current : null
        ));
        setElasticsearchViewModes?.((current) => {
          const keys = Object.keys(current);
          if (keys.length === 0 || keys.every((key) => keptKeys.has(key))) {
            return current;
          }
          const next: Record<string, 'table' | 'raw'> = {};
          for (const key of keys) {
            if (keptKeys.has(key)) next[key] = current[key];
          }
          return next;
        });

        return {
          reclaimedRows,
          clearedAllResults,
        };
      },
    });
  }, [
    activeResultKeyRef,
    currentQueryIdRef,
    nativeRestoredResultRefs,
    restoredResultSessionRef,
    resultSetsRef,
    resultTotalCountRequestsRef,
    setActiveResultKey,
    setElasticsearchViewModes,
    setResultDataPreviewRequest,
    setResultSets,
    tabId,
  ]);
};
