import { useCallback, useEffect, useRef } from 'react';
import { message } from 'antd';
import { v4 as uuid } from 'uuid';
import * as AppBackend from '../../../../wailsjs/go/app/App';
import {
  CancelQuery,
  DBGetColumns,
  DBQueryApplicationWithCancel,
} from '../../../../wailsjs/go/app/App';
import {
  invalidateTableMetadataRequest,
  requestTableMetadata,
  type TableMetadataRequestKey,
} from '../../../utils/tableMetadataRequestCache';
import type { UseDataViewerFetchDataInput } from './useDataViewerFetchData';

const resolveDBGetColumnsWithCancel = (): typeof AppBackend.DBGetColumnsWithCancel | undefined => {
  try {
    return typeof AppBackend.DBGetColumnsWithCancel === 'function'
      ? AppBackend.DBGetColumnsWithCancel
      : undefined;
  } catch {
    return undefined;
  }
};

type Input = Pick<UseDataViewerFetchDataInput,
  'fetchSeqRef' | 'setLoading' | 'invalidateManualCount' | 'addSqlLog' | 'viewerLoadContextKey'>;

export function useDataViewerQueryCancellation({
  fetchSeqRef, setLoading, invalidateManualCount, addSqlLog, viewerLoadContextKey,
}: Input) {
  const activeQueries = useRef(new Set<string>());
  const activeMetadataKeys = useRef(new Set<TableMetadataRequestKey>());
  const cancelQueries = useCallback(() => {
    for (const id of activeQueries.current) {
      void CancelQuery(id).then(result => {
        if (!result.success && result.message) message.warning(result.message);
      }).catch(error => message.warning(String(error)));
    }
    activeQueries.current.clear();
    for (const key of activeMetadataKeys.current) {
      invalidateTableMetadataRequest(key);
    }
    activeMetadataKeys.current.clear();
  }, []);
  const cancelFetch = useCallback(() => {
    fetchSeqRef.current++;
    cancelQueries();
    invalidateManualCount();
    setLoading(false);
  }, [fetchSeqRef, cancelQueries, invalidateManualCount, setLoading]);
  useEffect(() => () => {
    fetchSeqRef.current++;
    cancelQueries();
  }, [viewerLoadContextKey, fetchSeqRef, cancelQueries]);

  const requestCancellableMetadata = useCallback(<T,>(
    key: TableMetadataRequestKey,
    loader: () => Promise<T>,
  ): Promise<T> => {
    activeMetadataKeys.current.add(key);
    return requestTableMetadata(key, loader).finally(() => {
      activeMetadataKeys.current.delete(key);
    });
  }, []);

  const executeColumnsMetadata = useCallback(async (
    seq: number,
    config: Parameters<typeof DBGetColumns>[0],
    dbName: string,
    tableName: string,
  ) => {
    if (fetchSeqRef.current !== seq) {
      return { success: false, message: 'context canceled', data: [] };
    }
    const getColumnsWithCancel = resolveDBGetColumnsWithCancel();
    if (!getColumnsWithCancel) {
      return DBGetColumns(config, dbName, tableName);
    }
    const id = `table-columns-${uuid()}`;
    activeQueries.current.add(id);
    try {
      return await getColumnsWithCancel(config, dbName, tableName, id);
    } finally {
      activeQueries.current.delete(id);
    }
  }, [fetchSeqRef]);

  const executeQuery = useCallback(async (
    seq: number, config: Parameters<typeof DBQueryApplicationWithCancel>[0],
    dbName: string, sql: string, attemptLabel: string,
  ) => {
    const assertCurrent = () => {
      if (fetchSeqRef.current !== seq) throw new Error('Table refresh cancelled');
    };
    assertCurrent();
    const id = `table-refresh-${uuid()}`;
    activeQueries.current.add(id);
    const start = Date.now();
    const result = await DBQueryApplicationWithCancel(config, dbName, sql, id)
      .catch((error: unknown) => ({
        success: false, message: error instanceof Error ? error.message : String(error),
        data: [], fields: [],
      })).finally(() => activeQueries.current.delete(id));
    assertCurrent();
    addSqlLog({
      id: `log-${id}`, timestamp: Date.now(), sql,
      status: result.success ? 'success' : 'error', duration: Date.now() - start,
      message: result.success ? '' : `${attemptLabel}: ${result.message}`,
      affectedRows: Array.isArray(result.data) ? result.data.length : undefined, dbName,
    });
    return result;
  }, [fetchSeqRef, addSqlLog]);
  return {
    cancelFetch,
    cancelQueries,
    executeColumnsMetadata,
    executeQuery,
    requestCancellableMetadata,
  };
}
