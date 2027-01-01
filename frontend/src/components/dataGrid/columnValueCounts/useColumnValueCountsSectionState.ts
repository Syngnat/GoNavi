import React from 'react';
import {
  sortGridColumnValueCounts,
  type DataGridColumnValueCount,
  type DataGridColumnValueCountSortOrder,
} from '../../../utils/dataGridClientFilter';
import type { DataGridColumnTitleTranslate } from '../../DataGridColumnTitle';
import { DEFAULT_DATABASE_VALUE_COUNTS_LIMIT } from './columnValueCountsSql';
import type {
  ColumnValueCountsSource,
  DatabaseColumnValueCountsProvider,
  DatabaseColumnValueCountsResult,
} from './columnValueCountsTypes';

const DB_SEARCH_DEBOUNCE_MS = 350;

const isAbortError = (error: unknown): boolean => (
  error instanceof Error && error.name === 'AbortError'
);

const formatCountNumber = (value: number): string => {
  try {
    return value.toLocaleString();
  } catch {
    return String(value);
  }
};

export interface ResolveValueCountsSummaryParams {
  sourceMode: ColumnValueCountsSource;
  currentCount: number;
  filteredCount: number;
  hasSearchKeyword: boolean;
  dbLoading: boolean;
  dbCancelled: boolean;
  dbError: string;
  dbResult: DatabaseColumnValueCountsResult | null;
  translate: DataGridColumnTitleTranslate;
}

export const resolveValueCountsSummaryText = ({
  sourceMode,
  currentCount,
  filteredCount,
  hasSearchKeyword,
  dbLoading,
  dbCancelled,
  dbError,
  dbResult,
  translate,
}: ResolveValueCountsSummaryParams): string => {
  if (sourceMode === 'current') {
    if (hasSearchKeyword) {
      return translate('data_grid.filter.value_counts.matched_of_total', {
        matched: formatCountNumber(filteredCount),
        total: formatCountNumber(currentCount),
      });
    }
    return translate('data_grid.filter.value_counts.total_distinct', {
      count: formatCountNumber(currentCount),
    });
  }
  if (dbLoading && !dbResult) return translate('data_grid.filter.value_counts.loading');
  if (dbCancelled) return translate('data_grid.filter.value_counts.cancelled');
  if (dbError && !dbResult) return translate('data_grid.filter.value_counts.load_failed');
  if (!dbResult) return '';

  const limitText = formatCountNumber(dbResult.limit || DEFAULT_DATABASE_VALUE_COUNTS_LIMIT);
  if (dbResult.keyword) {
    if (dbResult.truncated) {
      return dbResult.totalDistinct !== null
        ? translate('data_grid.filter.value_counts.matched_truncated_with_total', {
          limit: limitText,
          total: formatCountNumber(dbResult.totalDistinct),
        })
        : translate('data_grid.filter.value_counts.matched_truncated_unknown_total', { limit: limitText });
    }
    return translate('data_grid.filter.value_counts.matched_distinct', {
      count: formatCountNumber(dbResult.items.length),
    });
  }
  if (dbResult.truncated) {
    return dbResult.totalDistinct !== null
      ? translate('data_grid.filter.value_counts.truncated_with_total', {
        limit: limitText,
        total: formatCountNumber(dbResult.totalDistinct),
      })
      : translate('data_grid.filter.value_counts.truncated_unknown_total', { limit: limitText });
  }
  if (hasSearchKeyword) {
    return translate('data_grid.filter.value_counts.matched_of_total', {
      matched: formatCountNumber(filteredCount),
      total: formatCountNumber(dbResult.items.length),
    });
  }
  return translate('data_grid.filter.value_counts.total_distinct', {
    count: formatCountNumber(dbResult.items.length),
  });
};

const filterAndSortValueCounts = ({
  sourceMode,
  currentValueCounts,
  dbResult,
  dbBaseResult,
  valueCountSearch,
  valueCountSortOrder,
  getValueCountDisplay,
}: {
  sourceMode: ColumnValueCountsSource;
  currentValueCounts: DataGridColumnValueCount[] | undefined;
  dbResult: DatabaseColumnValueCountsResult | null;
  dbBaseResult: DatabaseColumnValueCountsResult | null;
  valueCountSearch: string;
  valueCountSortOrder: DataGridColumnValueCountSortOrder;
  getValueCountDisplay: (item: DataGridColumnValueCount) => string;
}) => {
  const activeItems = sourceMode === 'database'
    ? (dbResult?.items || [])
    : (currentValueCounts || []);
  const normalizedSearch = valueCountSearch.trim().toLocaleLowerCase();
  const shouldFilterLocally = sourceMode === 'current'
    || !dbResult
    || (dbBaseResult !== null && !dbBaseResult.truncated)
    || dbResult.keyword.toLocaleLowerCase() !== normalizedSearch;
  const filteredValueCounts = shouldFilterLocally
    ? activeItems.filter((item) => (
      !normalizedSearch
      || getValueCountDisplay(item).toLocaleLowerCase().includes(normalizedSearch)
    ))
    : activeItems;
  return {
    normalizedSearch,
    filteredValueCounts,
    sortedFilteredValueCounts: sortGridColumnValueCounts(filteredValueCounts, valueCountSortOrder),
  };
};

const useDatabaseQueryRunner = (
  databaseValueCounts: DatabaseColumnValueCountsProvider | null | undefined,
  translate: DataGridColumnTitleTranslate,
) => {
  const [dbLoading, setDbLoading] = React.useState(false);
  const [dbCancelled, setDbCancelled] = React.useState(false);
  const [dbError, setDbError] = React.useState('');
  const [dbResult, setDbResult] = React.useState<DatabaseColumnValueCountsResult | null>(null);
  const [dbBaseResult, setDbBaseResult] = React.useState<DatabaseColumnValueCountsResult | null>(null);

  const abortControllerRef = React.useRef<AbortController | null>(null);
  const requestSeqRef = React.useRef(0);
  const searchTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const dbBaseResultRef = React.useRef<DatabaseColumnValueCountsResult | null>(null);
  const providerRef = React.useRef(databaseValueCounts);
  providerRef.current = databaseValueCounts;

  const updateDbBaseResult = React.useCallback((next: DatabaseColumnValueCountsResult | null) => {
    dbBaseResultRef.current = next;
    setDbBaseResult(next);
  }, []);

  const clearPendingTimer = React.useCallback(() => {
    if (searchTimerRef.current !== null) {
      globalThis.clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
  }, []);

  const abortInFlight = React.useCallback(() => {
    clearPendingTimer();
    requestSeqRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, [clearPendingTimer]);

  const clearState = React.useCallback(() => {
    abortInFlight();
    setDbLoading(false);
    setDbCancelled(false);
    setDbError('');
    setDbResult(null);
    updateDbBaseResult(null);
  }, [abortInFlight, updateDbBaseResult]);

  const runDatabaseQuery = React.useCallback((keyword: string, forceRefresh = false) => {
    const provider = providerRef.current;
    if (!provider) return;
    abortInFlight();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = requestSeqRef.current;
    setDbLoading(true);
    setDbCancelled(false);
    setDbError('');

    void provider.load({ keyword, forceRefresh }, controller.signal).then(
      (result) => {
        if (requestSeqRef.current !== seq) return;
        abortControllerRef.current = null;
        setDbResult(result);
        if (!keyword) {
          updateDbBaseResult(result);
          if (!result.truncated) clearPendingTimer();
        }
        setDbLoading(false);
      },
      (error: unknown) => {
        if (requestSeqRef.current !== seq || isAbortError(error)) return;
        abortControllerRef.current = null;
        const message = error instanceof Error ? error.message : String(error || '');
        setDbError(message || translate('data_grid.filter.value_counts.load_failed'));
        setDbLoading(false);
      },
    );
  }, [abortInFlight, clearPendingTimer, translate, updateDbBaseResult]);

  const scheduleDatabaseSearch = React.useCallback((keyword: string) => {
    clearPendingTimer();
    searchTimerRef.current = globalThis.setTimeout(() => {
      searchTimerRef.current = null;
      if (dbBaseResultRef.current && !dbBaseResultRef.current.truncated) return;
      runDatabaseQuery(keyword, false);
    }, DB_SEARCH_DEBOUNCE_MS);
  }, [clearPendingTimer, runDatabaseQuery]);

  React.useEffect(() => () => abortInFlight(), [abortInFlight]);

  return {
    dbLoading,
    setDbLoading,
    dbCancelled,
    setDbCancelled,
    dbError,
    setDbError,
    dbResult,
    setDbResult,
    dbBaseResult,
    updateDbBaseResult,
    providerRef,
    clearPendingTimer,
    abortInFlight,
    clearState,
    runDatabaseQuery,
    scheduleDatabaseSearch,
  };
};

const createValueCountsActionHandlers = ({
  sourceMode,
  setSourceMode,
  valueCountSearch,
  setValueCountSearch,
  runner,
}: {
  sourceMode: ColumnValueCountsSource;
  setSourceMode: React.Dispatch<React.SetStateAction<ColumnValueCountsSource>>;
  valueCountSearch: string;
  setValueCountSearch: React.Dispatch<React.SetStateAction<string>>;
  runner: ReturnType<typeof useDatabaseQueryRunner>;
}) => {
  const handleSelectSourceMode = (nextMode: ColumnValueCountsSource) => {
    if (nextMode === sourceMode) return;
    if (nextMode === 'current') {
      runner.abortInFlight();
      runner.setDbLoading(false);
      runner.setDbCancelled(false);
      runner.setDbError('');
      setSourceMode('current');
      return;
    }
    if (!runner.providerRef.current) return;
    setSourceMode('database');
    const trimmedKeyword = valueCountSearch.trim();
    if (!trimmedKeyword && runner.dbBaseResult) {
      runner.setDbResult(runner.dbBaseResult);
      runner.setDbError('');
      runner.setDbCancelled(false);
      return;
    }
    runner.runDatabaseQuery(trimmedKeyword, false);
  };

  const handleSearchChange = (nextValue: string) => {
    setValueCountSearch(nextValue);
    if (sourceMode !== 'database') return;
    runner.clearPendingTimer();
    const trimmed = nextValue.trim();
    if (!trimmed) {
      if (runner.dbBaseResult) {
        runner.abortInFlight();
        runner.setDbLoading(false);
        runner.setDbCancelled(false);
        runner.setDbError('');
        runner.setDbResult(runner.dbBaseResult);
      } else {
        runner.runDatabaseQuery('', false);
      }
      return;
    }
    if (runner.dbBaseResult && !runner.dbBaseResult.truncated) {
      if (runner.dbResult !== runner.dbBaseResult) runner.setDbResult(runner.dbBaseResult);
      return;
    }
    runner.scheduleDatabaseSearch(trimmed);
  };

  const handleSearchPressEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (sourceMode !== 'database') return;
    if (runner.dbBaseResult && !runner.dbBaseResult.truncated) return;
    runner.clearPendingTimer();
    runner.runDatabaseQuery(valueCountSearch.trim(), false);
  };

  const handleCancelDatabaseQuery = () => {
    runner.abortInFlight();
    runner.setDbLoading(false);
    runner.setDbCancelled(true);
  };

  const handleRefreshDatabaseQuery = () => {
    const trimmed = valueCountSearch.trim();
    const wasFullLoaded = Boolean(runner.dbBaseResult && !runner.dbBaseResult.truncated);
    runner.updateDbBaseResult(null);
    runner.runDatabaseQuery(wasFullLoaded ? '' : trimmed, true);
  };

  return {
    handleSelectSourceMode,
    handleSearchChange,
    handleSearchPressEnter,
    handleCancelDatabaseQuery,
    handleRefreshDatabaseQuery,
  };
};

export interface UseColumnValueCountsSectionStateInput {
  popoverOpen: boolean;
  translate: DataGridColumnTitleTranslate;
  currentValueCounts: DataGridColumnValueCount[] | undefined;
  databaseValueCounts?: DatabaseColumnValueCountsProvider | null;
}

export const useColumnValueCountsSectionState = ({
  popoverOpen,
  translate,
  currentValueCounts,
  databaseValueCounts,
}: UseColumnValueCountsSectionStateInput) => {
  const [sourceMode, setSourceMode] = React.useState<ColumnValueCountsSource>('current');
  const [valueCountSearch, setValueCountSearch] = React.useState('');
  const [valueCountSortOrder, setValueCountSortOrder] = React.useState<DataGridColumnValueCountSortOrder>('descend');
  const prevPopoverOpenRef = React.useRef(popoverOpen);
  const crossFilterKey = databaseValueCounts?.crossFilterKey ?? '';
  const prevCrossFilterKeyRef = React.useRef(crossFilterKey);
  const runner = useDatabaseQueryRunner(databaseValueCounts, translate);

  const resetAll = React.useCallback(() => {
    runner.clearState();
    setSourceMode('current');
    setValueCountSearch('');
  }, [runner.clearState]);

  React.useEffect(() => {
    const wasOpen = prevPopoverOpenRef.current;
    prevPopoverOpenRef.current = popoverOpen;
    if (wasOpen && !popoverOpen) resetAll();
  }, [popoverOpen, resetAll]);

  React.useEffect(() => {
    if (!databaseValueCounts && sourceMode === 'database') resetAll();
  }, [databaseValueCounts, resetAll, sourceMode]);

  React.useEffect(() => {
    if (prevCrossFilterKeyRef.current === crossFilterKey) return;
    prevCrossFilterKeyRef.current = crossFilterKey;
    runner.clearState();
    if (popoverOpen && sourceMode === 'database' && databaseValueCounts) {
      runner.runDatabaseQuery(valueCountSearch.trim(), false);
    }
  }, [crossFilterKey, databaseValueCounts, popoverOpen, runner, sourceMode, valueCountSearch]);

  const handlers = createValueCountsActionHandlers({
    sourceMode,
    setSourceMode,
    valueCountSearch,
    setValueCountSearch,
    runner,
  });

  const getValueCountDisplay = (item: DataGridColumnValueCount) => {
    if (item.kind === 'nullish') return translate('data_grid.filter.value_counts.nullish');
    if (item.kind === 'empty') return translate('data_grid.filter.value_counts.empty');
    return item.display;
  };

  const { normalizedSearch, filteredValueCounts, sortedFilteredValueCounts } = filterAndSortValueCounts({
    sourceMode,
    currentValueCounts,
    dbResult: runner.dbResult,
    dbBaseResult: runner.dbBaseResult,
    valueCountSearch,
    valueCountSortOrder,
    getValueCountDisplay,
  });

  const summaryText = resolveValueCountsSummaryText({
    sourceMode,
    currentCount: (currentValueCounts || []).length,
    filteredCount: filteredValueCounts.length,
    hasSearchKeyword: normalizedSearch.length > 0,
    dbLoading: runner.dbLoading,
    dbCancelled: runner.dbCancelled,
    dbError: runner.dbError,
    dbResult: runner.dbResult,
    translate,
  });

  return {
    sourceMode,
    valueCountSearch,
    valueCountSortOrder,
    setValueCountSortOrder,
    dbLoading: runner.dbLoading,
    dbCancelled: runner.dbCancelled,
    dbError: runner.dbError,
    dbResult: runner.dbResult,
    dbBaseResult: runner.dbBaseResult,
    filteredValueCounts,
    sortedFilteredValueCounts,
    summaryText,
    getValueCountDisplay,
    ...handlers,
  };
};
