import React from 'react';

import type { I18nParams } from '../../i18n/types';
import { useStore } from '../../store';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import {
  canRecallDatabaseSchema,
  recallDatabaseSchema,
  type AISchemaRecallColumnDoc,
  type AISchemaRecallTableDoc,
} from './aiPhase5Client';

interface UseAISchemaSmartRecallParams {
  connectionId?: string | null;
  selectedDbName: string;
  contextTables: { name: string }[];
  selectedTableKeys: string[];
  setSelectedTableKeys: React.Dispatch<React.SetStateAction<string[]>>;
  translateMessage: (key: string, fallback: string, params?: I18nParams) => string;
}

interface OptionalDBAllColumnsRpc {
  DBGetAllColumns?: (
    config: unknown,
    dbName: string,
  ) => Promise<{ success?: boolean; data?: unknown[] }>;
}

const buildAllColumnsLookup = async (
  connectionId: string,
  dbName: string,
  tableCount: number,
): Promise<Map<string, AISchemaRecallColumnDoc[]>> => {
  const map = new Map<string, AISchemaRecallColumnDoc[]>();
  if (tableCount > 500 || typeof window === 'undefined') {
    return map;
  }
  const appRpc = (window as unknown as { go?: { app?: { App?: OptionalDBAllColumnsRpc } } }).go?.app?.App;
  if (typeof appRpc?.DBGetAllColumns !== 'function') {
    return map;
  }
  const conn = useStore.getState().connections.find((item) => item.id === connectionId);
  if (!conn) return map;
  try {
    const res = await appRpc.DBGetAllColumns(buildRpcConnectionConfig(conn.config), dbName);
    if (!res?.success || !Array.isArray(res.data)) return map;
    for (const raw of res.data) {
      if (!raw || typeof raw !== 'object') continue;
      const row = raw as Record<string, unknown>;
      const tbl = String(row.tableName ?? row.table_name ?? row.TABLE_NAME ?? '').trim();
      const col = String(row.name ?? row.columnName ?? row.column_name ?? row.COLUMN_NAME ?? '').trim();
      if (!tbl || !col) continue;
      const list = map.get(tbl) ?? [];
      list.push({
        name: col,
        comment: String(row.comment ?? row.COLUMN_COMMENT ?? '').trim() || undefined,
        primaryKey: Boolean(row.key === 'PRI' || row.primaryKey === true),
      });
      map.set(tbl, list);
    }
  } catch {
    // Column enrichment is best-effort; table-name + semantic FTS5 still runs.
  }
  return map;
};

export const useAISchemaSmartRecall = ({
  connectionId,
  selectedDbName,
  contextTables,
  selectedTableKeys,
  setSelectedTableKeys,
  translateMessage,
}: UseAISchemaSmartRecallParams) => {
  const [recallQuery, setRecallQuery] = React.useState('');
  const [recallLoading, setRecallLoading] = React.useState(false);
  const [recallSummary, setRecallSummary] = React.useState('');

  const resetRecall = React.useCallback(() => {
    setRecallQuery('');
    setRecallSummary('');
    setRecallLoading(false);
  }, []);

  const handleSmartRecall = React.useCallback(async () => {
    const query = recallQuery.trim();
    const connId = String(connectionId || '').trim();
    if (!query || contextTables.length === 0 || !canRecallDatabaseSchema()) {
      return;
    }
    setRecallLoading(true);
    setRecallSummary('');
    try {
      const colMap = connId
        ? await buildAllColumnsLookup(connId, selectedDbName, contextTables.length)
        : new Map<string, AISchemaRecallColumnDoc[]>();
      const docs: AISchemaRecallTableDoc[] = contextTables.map((t) => ({
        name: t.name,
        columns: colMap.get(t.name),
      }));
      const res = await recallDatabaseSchema({
        connectionId: connId || undefined,
        query,
        topK: 8,
        maxNeighbors: 4,
        tables: docs,
      });
      if (res.tables.length === 0) {
        setRecallSummary(
          translateMessage(
            'ai_chat.input.context.selector.recall_empty',
            'No matching tables recalled for this question.',
          ),
        );
        return;
      }
      const addedKeys = res.tables.map((item) => `${selectedDbName}::${item.name}`);
      const merged = Array.from(new Set([...selectedTableKeys, ...addedKeys]));
      setSelectedTableKeys(merged);
      const neighborCount = res.tables.filter((item) => item.reason === 'fk_neighbor').length;
      setRecallSummary(
        translateMessage(
          'ai_chat.input.context.selector.recall_summary',
          `Recalled ${res.tables.length} tables (${neighborCount} 1-hop join neighbors).`,
          { total: res.tables.length, neighbors: neighborCount },
        ),
      );
    } catch {
      setRecallSummary(
        translateMessage(
          'ai_chat.input.context.selector.recall_failed',
          'Smart schema recall failed.',
        ),
      );
    } finally {
      setRecallLoading(false);
    }
  }, [connectionId, contextTables, recallQuery, selectedDbName, selectedTableKeys, setSelectedTableKeys, translateMessage]);

  return {
    smartRecallAvailable: canRecallDatabaseSchema(),
    recallQuery,
    setRecallQuery,
    recallLoading,
    recallSummary,
    handleSmartRecall,
    resetRecall,
  };
};
