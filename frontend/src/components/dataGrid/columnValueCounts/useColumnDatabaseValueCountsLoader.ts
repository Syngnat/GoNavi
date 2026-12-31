import { useCallback, useEffect, useMemo } from 'react';
import { v4 as uuid } from 'uuid';
import { CancelQuery, DBQueryApplicationWithCancel } from '../../../../wailsjs/go/app/App';
import { useStore } from '../../../store';
import type { ConnectionConfig } from '../../../types';
import { buildRpcConnectionConfig } from '../../../utils/connectionRpcConfig';
import { buildWhereSQL, type FilterCondition } from '../../../utils/sql';
import type { DataGridProps } from '../core/dataGridTypes';
import {
  buildColumnDistinctCountSQL,
  buildColumnValueCountsSQL,
  collectCrossFilterConditions,
  DEFAULT_DATABASE_VALUE_COUNTS_LIMIT,
  parseColumnValueCountsRows,
  parseDistinctCountRow,
  supportsDatabaseColumnValueCounts,
} from './columnValueCountsSql';
import type {
  DatabaseColumnValueCountsProvider,
  DatabaseColumnValueCountsRequest,
  DatabaseColumnValueCountsResult,
} from './columnValueCountsTypes';

const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 64;
const DEFAULT_QUERY_TIMEOUT_SECONDS = 20;
const MAX_QUERY_TIMEOUT_SECONDS = 30;

interface CacheEntry {
  result: DatabaseColumnValueCountsResult;
  expiresAt: number;
}

// Shared bounded cache across column popovers; invalidated on reload/commit or scope change.
const sharedValueCountsCache = new Map<string, CacheEntry>();

export interface UseColumnDatabaseValueCountsLoaderInput {
  exportScope: Exclude<DataGridProps['exportScope'], undefined>;
  currentConnConfig: ConnectionConfig | undefined;
  connectionId?: string;
  dbName?: string;
  tableName?: string;
  dbType: string;
  appliedFilterConditions?: FilterCondition[];
  quickWhereCondition?: string;
  getColumnFilterType: (columnName: string) => string;
}

const buildScopePrefix = (
  connectionId?: string,
  dbName?: string,
  tableName?: string,
): string => `${String(connectionId || '')}|${String(dbName || '')}|${String(tableName || '')}|`;

export const invalidateColumnDatabaseValueCountsCache = (
  connectionId?: string,
  dbName?: string,
  tableName?: string,
): void => {
  if (!connectionId && !dbName && !tableName) {
    sharedValueCountsCache.clear();
    return;
  }
  const prefix = buildScopePrefix(connectionId, dbName, tableName);
  for (const key of Array.from(sharedValueCountsCache.keys())) {
    if (key.startsWith(prefix)) {
      sharedValueCountsCache.delete(key);
    }
  }
};

const readFreshCacheEntry = (cacheKey: string): DatabaseColumnValueCountsResult | null => {
  const cached = sharedValueCountsCache.get(cacheKey);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    sharedValueCountsCache.delete(cacheKey);
    return null;
  }
  return cached.result;
};

const writeCacheEntry = (cacheKey: string, result: DatabaseColumnValueCountsResult): void => {
  if (sharedValueCountsCache.has(cacheKey)) {
    sharedValueCountsCache.delete(cacheKey);
  } else if (sharedValueCountsCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = sharedValueCountsCache.keys().next().value;
    if (oldestKey !== undefined) {
      sharedValueCountsCache.delete(oldestKey);
    }
  }
  sharedValueCountsCache.set(cacheKey, {
    result,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
};

const createAbortError = (): Error => {
  const err = new Error('Query cancelled');
  err.name = 'AbortError';
  return err;
};

const resolveQueryTimeoutSeconds = (connConfig: ConnectionConfig): number => {
  const configured = Number(connConfig.queryTimeout);
  if (Number.isFinite(configured) && configured > 0) {
    return Math.min(Math.trunc(configured), MAX_QUERY_TIMEOUT_SECONDS);
  }
  return DEFAULT_QUERY_TIMEOUT_SECONDS;
};

const recordValueCountsSqlLog = (
  queryId: string,
  sql: string,
  dbName: string,
  durationMs: number,
  result: { success?: boolean; message?: string; data?: unknown },
): void => {
  try {
    useStore.getState()?.addSqlLog?.({
      id: `log-${queryId}`,
      timestamp: Date.now(),
      sql,
      status: result.success ? 'success' : 'error',
      duration: durationMs,
      message: result.success ? '' : String(result.message || ''),
      affectedRows: Array.isArray(result.data) ? result.data.length : undefined,
      dbName,
    });
  } catch {
    // Logging must never break column value queries.
  }
};

const executeCancellableSql = async (
  rpcConfig: ReturnType<typeof buildRpcConnectionConfig>,
  dbName: string,
  sql: string,
  signal: AbortSignal,
) => {
  if (signal.aborted) {
    throw createAbortError();
  }
  const queryId = `col-val-counts-${uuid()}`;
  const onAbort = () => {
    void CancelQuery(queryId).catch(() => undefined);
  };
  signal.addEventListener('abort', onAbort, { once: true });
  const startedAt = Date.now();
  try {
    const result = await DBQueryApplicationWithCancel(rpcConfig, dbName, sql, queryId);
    if (signal.aborted) {
      throw createAbortError();
    }
    recordValueCountsSqlLog(queryId, sql, dbName, Date.now() - startedAt, result);
    return result;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
};

const loadColumnDatabaseValueCounts = async ({
  cacheKey,
  connConfig,
  dbName,
  tableName,
  dbType,
  columnName,
  columnType,
  otherConditions,
  crossFiltered,
  options,
  signal,
}: {
  cacheKey: string;
  connConfig: ConnectionConfig;
  dbName: string;
  tableName: string;
  dbType: string;
  columnName: string;
  columnType: string;
  otherConditions: FilterCondition[];
  crossFiltered: boolean;
  options: DatabaseColumnValueCountsRequest;
  signal: AbortSignal;
}): Promise<DatabaseColumnValueCountsResult> => {
  const keyword = String(options.keyword || '').trim();
  if (!options.forceRefresh) {
    const cached = readFreshCacheEntry(cacheKey);
    if (cached) return cached;
  }

  const rpcConfig = buildRpcConnectionConfig(connConfig, {
    queryTimeout: resolveQueryTimeoutSeconds(connConfig),
  });
  const valueCountsSql = buildColumnValueCountsSQL({
    dbType,
    tableName,
    columnName,
    columnType,
    otherConditions,
    quickWhereCondition: '',
    searchKeyword: keyword,
    limit: DEFAULT_DATABASE_VALUE_COUNTS_LIMIT,
  });

  const valueCountsRes = await executeCancellableSql(rpcConfig, dbName, valueCountsSql, signal);
  if (!valueCountsRes.success) {
    throw new Error(String(valueCountsRes.message || 'Database query failed'));
  }

  const parsed = parseColumnValueCountsRows(valueCountsRes.data, DEFAULT_DATABASE_VALUE_COUNTS_LIMIT);
  let totalDistinct: number | null = parsed.truncated ? null : parsed.items.length;

  if (parsed.truncated && !signal.aborted) {
    const distinctSql = buildColumnDistinctCountSQL({
      dbType,
      tableName,
      columnName,
      columnType,
      otherConditions,
      quickWhereCondition: '',
      searchKeyword: keyword,
    });
    try {
      const distinctRes = await executeCancellableSql(rpcConfig, dbName, distinctSql, signal);
      if (distinctRes.success) {
        totalDistinct = parseDistinctCountRow(distinctRes.data);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      totalDistinct = null;
    }
  }

  const result: DatabaseColumnValueCountsResult = {
    items: parsed.items,
    truncated: parsed.truncated,
    limit: parsed.limit,
    totalDistinct,
    keyword,
    crossFiltered,
  };
  writeCacheEntry(cacheKey, result);
  return result;
};

export const useColumnDatabaseValueCountsLoader = ({
  exportScope,
  currentConnConfig,
  connectionId,
  dbName,
  tableName,
  dbType,
  appliedFilterConditions,
  quickWhereCondition,
  getColumnFilterType,
}: UseColumnDatabaseValueCountsLoaderInput) => {
  const scopePrefix = buildScopePrefix(connectionId, dbName, tableName);
  const fullScopeKey = [
    scopePrefix,
    String(dbType || ''),
    String(currentConnConfig?.connectionParams || ''),
    String(currentConnConfig?.oceanBaseProtocol || ''),
  ].join('|');

  useEffect(() => {
    invalidateColumnDatabaseValueCountsCache(connectionId, dbName, tableName);
  }, [connectionId, dbName, fullScopeKey, tableName]);

  const supported = useMemo(() => {
    if (exportScope !== 'table') return false;
    if (!currentConnConfig || !String(tableName || '').trim()) return false;
    return supportsDatabaseColumnValueCounts(dbType, currentConnConfig);
  }, [currentConnConfig, dbType, exportScope, tableName]);

  const getColumnDatabaseValueCountsProvider = useCallback((
    columnName: string,
  ): DatabaseColumnValueCountsProvider | null => {
    if (!supported || !currentConnConfig || !tableName) {
      return null;
    }

    const { conditions: otherConditions, crossFiltered } = collectCrossFilterConditions(
      appliedFilterConditions,
      columnName,
      quickWhereCondition,
    );
    const otherWhereFingerprint = buildWhereSQL(dbType, otherConditions);

    return {
      crossFiltered,
      crossFilterKey: otherWhereFingerprint,
      load: (options, signal) => {
        const keyword = String(options.keyword || '').trim();
        const cacheKey = `${fullScopeKey}\u0000${columnName}\u0000${otherWhereFingerprint}\u0000${keyword.toLowerCase()}`;
        return loadColumnDatabaseValueCounts({
          cacheKey,
          connConfig: currentConnConfig,
          dbName: String(dbName || ''),
          tableName,
          dbType,
          columnName,
          columnType: getColumnFilterType(columnName),
          otherConditions,
          crossFiltered,
          options,
          signal,
        });
      },
    };
  }, [
    appliedFilterConditions,
    currentConnConfig,
    dbName,
    dbType,
    fullScopeKey,
    getColumnFilterType,
    quickWhereCondition,
    supported,
    tableName,
  ]);

  return {
    supportsDatabaseValueCounts: supported,
    getColumnDatabaseValueCountsProvider,
  };
};
