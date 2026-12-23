import { useState, useRef, useCallback, useEffect } from 'react';
import { DBGetColumns } from '../../../../wailsjs/go/app/App';
import type { ColumnDefinition } from '../../../types';
import { t } from '../../../i18n';
import { buildRpcConnectionConfig } from '../../../utils/connectionRpcConfig';
import { normalizeUniqueTableExportColumnDefinitions } from '../tableExportColumnMetadata';
import type { normalizeConnectionConfig } from '../tableExportWorkbenchOptions';

export type TableExportBatchColumnState = {
  availableColumns: string[];
  columnDefinitions: ColumnDefinition[];
  selectedColumns: string[];
  loading: boolean;
  error: string;
  loaded?: boolean;
};

type BatchColumnRpcResponse = {
  success?: boolean;
  message?: string;
  data?: unknown;
};

type BatchColumnFetchResult = {
  tableName: string;
  res: BatchColumnRpcResponse | null;
  error: unknown;
};

type NormalizedConnectionConfig = ReturnType<typeof normalizeConnectionConfig>;

type WindowWithBatchAllColumns = Window & {
  go?: {
    app?: {
      App?: {
        DBGetAllColumns?: (
          config: ReturnType<typeof buildRpcConnectionConfig>,
          dbName: string,
        ) => Promise<BatchColumnRpcResponse>;
      };
    };
  };
};

export interface UseTableExportBatchColumnsInput {
  isBatchTablesWorkbench: boolean;
  needsBatchTableColumns: boolean;
  connectionConfig: NormalizedConnectionConfig | null;
  selectedDbName: string;
  selectedObjectNames: string[];
  columnReloadRevision: number;
  schemaSupported: boolean;
}

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const raw = (error as { message?: unknown }).message;
    if (typeof raw === 'string' && raw) return raw;
  }
  return '';
};

const groupAllColumnsByTable = (rows: unknown[]): Map<string, unknown[]> => {
  const grouped = new Map<string, unknown[]>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const record = row as { tableName?: unknown; table_name?: unknown };
    const rawTable = String(record.tableName || record.table_name || '').trim();
    if (!rawTable) continue;
    const lower = rawTable.toLowerCase();
    const bucket = grouped.get(lower);
    if (bucket) bucket.push(row);
    else grouped.set(lower, [row]);
  }
  return grouped;
};

const fetchBatchTableColumns = async (
  connectionConfig: NormalizedConnectionConfig,
  selectedDbName: string,
  missingTargets: string[],
): Promise<BatchColumnFetchResult[]> => {
  const rpcConfig = buildRpcConnectionConfig(connectionConfig);
  const resultsByTable = new Map<string, BatchColumnFetchResult>();
  let remainingTargets = missingTargets;

  // Batch fetch all database columns in 1 RPC when loading multiple tables.
  const getAllColumns = typeof window !== 'undefined'
    ? (window as WindowWithBatchAllColumns)?.go?.app?.App?.DBGetAllColumns
    : undefined;
  if (missingTargets.length >= 2 && typeof getAllColumns === 'function') {
    try {
      const allRes = await getAllColumns(rpcConfig, selectedDbName);
      if (allRes?.success && Array.isArray(allRes.data)) {
        const grouped = groupAllColumnsByTable(allRes.data);
        const unresolved: string[] = [];
        for (const tableName of missingTargets) {
          const bareName = tableName.includes('.') ? tableName.slice(tableName.lastIndexOf('.') + 1) : tableName;
          const matched = grouped.get(tableName.toLowerCase()) || grouped.get(bareName.toLowerCase());
          if (matched && matched.length > 0) {
            resultsByTable.set(tableName, { tableName, res: { success: true, data: matched }, error: null });
          } else {
            unresolved.push(tableName);
          }
        }
        remainingTargets = unresolved;
      }
    } catch {
      // Fall back to bounded per-table DBGetColumns below.
    }
  }

  if (remainingTargets.length > 0) {
    const concurrency = Math.min(6, remainingTargets.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < remainingTargets.length) {
        const idx = cursor++;
        const tableName = remainingTargets[idx];
        try {
          const res = await DBGetColumns(rpcConfig as Parameters<typeof DBGetColumns>[0], selectedDbName, tableName);
          resultsByTable.set(tableName, { tableName, res, error: null });
        } catch (error) {
          resultsByTable.set(tableName, { tableName, res: null, error });
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  }

  return missingTargets.map((tableName) => resultsByTable.get(tableName) || { tableName, res: null, error: null });
};

type ParsedBatchColumnOutcome = {
  tableName: string;
  errorMessage: string;
  availableColumns: string[];
  columnDefinitions: ColumnDefinition[];
  loaded: boolean;
};

const parseBatchColumnResults = (
  results: BatchColumnFetchResult[],
  schemaSupported: boolean,
): { outcomes: ParsedBatchColumnOutcome[]; errors: string[] } => {
  const errors: string[] = [];
  const outcomes = results.map(({ tableName, res, error }): ParsedBatchColumnOutcome => {
    if (error || !res?.success) {
      const message = getErrorMessage(error) || res?.message || t('data_export.message.load_columns_failed');
      errors.push(`${tableName}: ${message}`);
      return { tableName, errorMessage: message, availableColumns: [], columnDefinitions: [], loaded: false };
    }
    const columnDefinitions = normalizeUniqueTableExportColumnDefinitions(res.data);
    const availableColumns = columnDefinitions.map((definition) => definition.name);
    if (availableColumns.length === 0) {
      if (!schemaSupported) {
        return { tableName, errorMessage: '', availableColumns: [], columnDefinitions: [], loaded: true };
      }
      const message = t('data_export.message.load_columns_failed');
      errors.push(`${tableName}: ${message}`);
      return { tableName, errorMessage: message, availableColumns: [], columnDefinitions: [], loaded: false };
    }
    return { tableName, errorMessage: '', availableColumns, columnDefinitions, loaded: true };
  });
  return { outcomes, errors };
};

const mergeBatchColumnOutcomes = (
  prev: Record<string, TableExportBatchColumnState>,
  outcomes: ParsedBatchColumnOutcome[],
): Record<string, TableExportBatchColumnState> => {
  const next = { ...prev };
  outcomes.forEach(({ tableName, errorMessage, availableColumns, columnDefinitions, loaded }) => {
    if (errorMessage || availableColumns.length === 0) {
      next[tableName] = {
        availableColumns: [],
        columnDefinitions: [],
        selectedColumns: [],
        loading: false,
        error: errorMessage,
        loaded,
      };
      return;
    }
    const current = next[tableName];
    const sameAvailableColumns = !!current
      && current.availableColumns.length === availableColumns.length
      && current.availableColumns.every((column, index) => column === availableColumns[index]);
    const availableSet = new Set(availableColumns);
    next[tableName] = {
      availableColumns,
      columnDefinitions,
      selectedColumns: sameAvailableColumns
        ? current.selectedColumns.filter((column) => availableSet.has(column))
        : availableColumns,
      loading: false,
      error: '',
      loaded: true,
    };
  });
  return next;
};

export const useTableExportBatchColumns = ({
  isBatchTablesWorkbench,
  needsBatchTableColumns,
  connectionConfig,
  selectedDbName,
  selectedObjectNames,
  columnReloadRevision,
  schemaSupported,
}: UseTableExportBatchColumnsInput) => {
  const [batchTableColumnStates, setBatchTableColumnStates] = useState<Record<string, TableExportBatchColumnState>>({});
  const [loadingBatchColumns, setLoadingBatchColumns] = useState(false);
  const [batchColumnLoadError, setBatchColumnLoadError] = useState('');

  const batchTableColumnStatesRef = useRef(batchTableColumnStates);
  batchTableColumnStatesRef.current = batchTableColumnStates;
  const batchColumnCacheScopeRef = useRef('');

  useEffect(() => {
    if (!isBatchTablesWorkbench || !needsBatchTableColumns || !connectionConfig || !selectedDbName) {
      if (isBatchTablesWorkbench) {
        setLoadingBatchColumns(false);
        setBatchColumnLoadError('');
      }
      return undefined;
    }
    const targets = selectedObjectNames
      .map((name) => String(name || '').trim())
      .filter(Boolean);
    if (targets.length === 0) {
      setLoadingBatchColumns(false);
      setBatchColumnLoadError('');
      return undefined;
    }

    const cacheScope = `${connectionConfig.id || ''}|${selectedDbName}|${columnReloadRevision}`;
    const scopeChanged = batchColumnCacheScopeRef.current !== cacheScope;
    batchColumnCacheScopeRef.current = cacheScope;

    const currentStates = scopeChanged ? {} : batchTableColumnStatesRef.current;
    const missingTargets = targets.filter((tableName) => {
      const existing = currentStates[tableName];
      return !existing || existing.loading || !!existing.error || (!existing.loaded && existing.availableColumns.length === 0);
    });
    if (missingTargets.length === 0) {
      setLoadingBatchColumns(false);
      return undefined;
    }

    let alive = true;
    setLoadingBatchColumns(true);
    setBatchColumnLoadError('');
    setBatchTableColumnStates((prev) => {
      const next = scopeChanged ? {} : { ...prev };
      missingTargets.forEach((tableName) => {
        const current = next[tableName];
        next[tableName] = {
          availableColumns: current?.availableColumns || [],
          columnDefinitions: current?.columnDefinitions || [],
          selectedColumns: current?.selectedColumns || [],
          loading: true,
          error: '',
        };
      });
      return next;
    });

    fetchBatchTableColumns(connectionConfig, selectedDbName, missingTargets)
      .then((results) => {
        if (!alive) return;
        const { outcomes, errors } = parseBatchColumnResults(results, schemaSupported);
        setBatchTableColumnStates((prev) => mergeBatchColumnOutcomes(prev, outcomes));
        setBatchColumnLoadError(errors.join('; '));
      })
      .finally(() => {
        if (alive) setLoadingBatchColumns(false);
      });

    return () => {
      alive = false;
    };
  }, [
    columnReloadRevision,
    connectionConfig,
    isBatchTablesWorkbench,
    needsBatchTableColumns,
    schemaSupported,
    selectedDbName,
    selectedObjectNames,
  ]);

  const setBatchTableSelectedColumns = useCallback((tableName: string, columns: string[]) => {
    const key = String(tableName || '').trim();
    if (!key) return;
    setBatchTableColumnStates((prev) => {
      const current = prev[key];
      if (!current) return prev;
      return {
        ...prev,
        [key]: {
          ...current,
          selectedColumns: columns,
        },
      };
    });
  }, []);

  return {
    batchTableColumnStates,
    setBatchTableSelectedColumns,
    loadingBatchColumns,
    batchColumnLoadError,
  };
};
