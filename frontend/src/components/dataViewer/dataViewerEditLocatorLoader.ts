import type { MutableRefObject } from 'react';
import { message } from 'antd';
import { DBGetIndexes } from '../../../wailsjs/go/app/App';
import type { ColumnDefinition, IndexDefinition } from '../../types';
import type { RpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { getColumnDefinitionKey, getColumnDefinitionName } from '../../utils/columnDefinition';
import {
  type EditRowLocator,
  DUCKDB_ROWID_LOCATOR_COLUMN,
  ORACLE_ROWID_LOCATOR_COLUMN,
  buildAllColumnsLocator,
  resolveEditRowLocator,
} from '../../utils/rowLocator';
import { isOracleLikeDialect } from '../../utils/sqlDialect';
import { isTableMetadataConnectionFailure } from '../../utils/tableMetadataConnectionFailure';
import type { TableMetadataRequestKey } from '../../utils/tableMetadataRequestCache';
import {
  formatDataViewerTableName,
  getTableColumnNames,
  localizeDataViewerReadOnlyLocator,
  warnDataViewerReadOnly,
} from './dataViewerEditLocator';
import type { DataViewerTranslator } from './dataViewerTotals';

export { isTableMetadataConnectionFailure as isDataViewerMetadataConnectionFailure };

export type DataViewerEditLocatorLoadResult =
  | { status: 'resolved'; primaryKeys: string[]; locator: EditRowLocator }
  | { status: 'connection-error'; message: string; durationMs: number }
  | { status: 'cancelled' };

type MetadataQueryResponse = {
  success?: boolean;
  message?: string;
  data?: unknown;
};

export interface LoadDataViewerEditLocatorInput {
  seq: number;
  locatorSeq: number;
  locatorKey: string;
  connectionId: string;
  connectionParams: string;
  dbName: string;
  tableName: string;
  dbType: string;
  rpcConfig: RpcConnectionConfig;
  tr: DataViewerTranslator;
  fetchSeqRef: MutableRefObject<number>;
  pkSeqRef: MutableRefObject<number>;
  pkKeyRef: MutableRefObject<string>;
  setPkColumns: (columns: string[]) => void;
  setEditLocator: (locator: EditRowLocator | undefined) => void;
  executeColumnsMetadata: (
    seq: number,
    config: RpcConnectionConfig,
    dbName: string,
    tableName: string,
  ) => Promise<MetadataQueryResponse>;
  requestCancellableMetadata: <T>(
    key: TableMetadataRequestKey,
    loader: () => Promise<T>,
  ) => Promise<T>;
}

export const loadDataViewerEditLocator = async ({
  seq,
  locatorSeq,
  locatorKey,
  connectionId,
  connectionParams,
  dbName,
  tableName,
  dbType,
  rpcConfig,
  tr,
  fetchSeqRef,
  pkSeqRef,
  pkKeyRef,
  setPkColumns,
  setEditLocator,
  executeColumnsMetadata,
  requestCancellableMetadata,
}: LoadDataViewerEditLocatorInput): Promise<DataViewerEditLocatorLoadResult> => {
  const startedAt = Date.now();
  const isCurrent = () => (
    fetchSeqRef.current === seq
    && pkSeqRef.current === locatorSeq
    && pkKeyRef.current === locatorKey
  );
  const resetKeyIfOwned = () => {
    if (pkSeqRef.current === locatorSeq && pkKeyRef.current === locatorKey) {
      pkKeyRef.current = '';
    }
  };
  const fallbackAllColumns = (): DataViewerEditLocatorLoadResult => {
    const nextLocator = buildAllColumnsLocator([], { translate: tr });
    setPkColumns([]);
    setEditLocator(nextLocator);
    if (nextLocator.reason) message.info(nextLocator.reason);
    return { status: 'resolved', primaryKeys: [], locator: nextLocator };
  };

  try {
    const columnsKey: TableMetadataRequestKey = {
      connectionId,
      dbName,
      tableName,
      kind: 'columns',
      connectionParams,
    };
    const indexesKey: TableMetadataRequestKey = {
      connectionId,
      dbName,
      tableName,
      kind: 'indexes',
      connectionParams,
    };
    // 并行发起列和索引查询（健康连接零额外往返），但先等待列定义：
    // 列元数据因建连超时/冷却失败时立即中止，避免继续苦等索引或主查询。
    const columnsPromise = requestCancellableMetadata(
      columnsKey,
      () => executeColumnsMetadata(seq, rpcConfig, dbName, tableName),
    );
    const indexesPromise = requestCancellableMetadata(
      indexesKey,
      () => DBGetIndexes(rpcConfig as any, dbName, tableName),
    ).catch((error: unknown) => ({
      success: false,
      message: error instanceof Error ? error.message : String(error || 'Failed to load indexes'),
      data: [],
    }));

    const resCols = await columnsPromise;
    if (!isCurrent()) {
      resetKeyIfOwned();
      return { status: 'cancelled' };
    }

    if (!resCols?.success || !Array.isArray(resCols.data)) {
      const errorDetail = String(resCols?.message || '').trim();
      if (isTableMetadataConnectionFailure(errorDetail)) {
        resetKeyIfOwned();
        return {
          status: 'connection-error',
          message: errorDetail,
          durationMs: Date.now() - startedAt,
        };
      }
      return fallbackAllColumns();
    }

    const resIndexes = await indexesPromise;
    if (!isCurrent()) {
      resetKeyIfOwned();
      return { status: 'cancelled' };
    }

    const columnDefs = resCols.data as ColumnDefinition[];
    const primaryKeys = columnDefs
      .filter((column: any) => getColumnDefinitionKey(column) === 'PRI')
      .map(getColumnDefinitionName)
      .filter(Boolean);
    const indexes = resIndexes?.success && Array.isArray(resIndexes.data)
      ? resIndexes.data as IndexDefinition[]
      : [];
    const resultColumns = getTableColumnNames(columnDefs);
    const dbTypeLower = String(dbType || '').trim().toLowerCase();
    const locatorColumns = isOracleLikeDialect(dbType)
      ? [...resultColumns, ORACLE_ROWID_LOCATOR_COLUMN]
      : (dbTypeLower === 'duckdb'
        ? [...resultColumns, DUCKDB_ROWID_LOCATOR_COLUMN]
        : resultColumns);
    const nextLocator = localizeDataViewerReadOnlyLocator(resolveEditRowLocator({
      dbType,
      resultColumns: locatorColumns,
      primaryKeys,
      indexes,
      allowOracleRowID: true,
      allowDuckDBRowID: dbTypeLower === 'duckdb',
      translate: tr,
    }), tr);

    setPkColumns(primaryKeys);
    setEditLocator(nextLocator);
    if (nextLocator.readOnly) {
      warnDataViewerReadOnly('table', formatDataViewerTableName(dbName, tableName), nextLocator.reason, tr);
    } else if (nextLocator.strategy === 'all-columns' && nextLocator.reason) {
      message.info(nextLocator.reason);
    }
    return { status: 'resolved', primaryKeys, locator: nextLocator };
  } catch (error) {
    if (!isCurrent()) {
      resetKeyIfOwned();
      return { status: 'cancelled' };
    }
    const detail = error instanceof Error ? error.message : String(error || '').trim();
    if (isTableMetadataConnectionFailure(detail)) {
      resetKeyIfOwned();
      return {
        status: 'connection-error',
        message: detail,
        durationMs: Date.now() - startedAt,
      };
    }
    return fallbackAllColumns();
  }
};
