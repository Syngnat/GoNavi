import React, { useCallback, useMemo, useRef, useState } from 'react';
import { message, type MenuProps } from 'antd';
import { ExportOutlined } from '@ant-design/icons';

import { t as translate } from '../../i18n';
import type { SavedConnection } from '../../types';
import { canUseQueryEditorDatabaseContext } from './queryEditorLazyTablesCache';
import {
  hasStreamingExportQueryParameters,
  resolveQueryEditorStreamingExportSql,
  type QueryEditorStreamingExportRequest,
} from './queryEditorStreamingExport';
import type { QueryEditorQueryContextApi } from './hooks/useQueryEditorQueryContext';

export interface MonacoEditorExportHandle {
  getModel?: () => {
    getValue?: () => string;
    getValueInRange?: (range: unknown) => string;
  } | null;
  getSelection?: () => unknown;
  getPosition?: () => unknown;
  getValue?: () => string;
}

export const useQueryEditorStreamingExportAction = ({
  localEditorRef,
  isElasticsearchMode,
  loading,
  saveMoreMenuItems,
  canSelectQuerySchema,
  currentConnectionId,
  currentDb,
  currentSchema,
  paramsState,
  query,
  queryCapableConnections,
}: {
  localEditorRef: React.MutableRefObject<MonacoEditorExportHandle | null>;
  isElasticsearchMode: boolean;
  loading: boolean;
  saveMoreMenuItems: MenuProps['items'];
  canSelectQuerySchema: boolean;
  currentConnectionId: string;
  currentDb: string;
  currentSchema: string;
  paramsState: QueryEditorQueryContextApi['paramsState'];
  query: string;
  queryCapableConnections: SavedConnection[];
}) => {
  const exportSeqRef = useRef(0);
  const triggerSeqRef = useRef(0);
  const latestContextRef = useRef({ connectionId: currentConnectionId, dbName: currentDb });
  latestContextRef.current = { connectionId: currentConnectionId, dbName: currentDb };
  const [exportRunnerMounted, setExportRunnerMounted] = useState(false);
  const [streamingExportRequest, setStreamingExportRequest] = useState<QueryEditorStreamingExportRequest | null>(null);

  const handleTriggerStreamingExport = useCallback(async () => {
    const conn = queryCapableConnections.find((item) => item.id === currentConnectionId);
    if (!conn) {
      message.error(translate('query_editor.message.connection_not_found'));
      return;
    }
    const editor = localEditorRef.current;
    const model = editor?.getModel?.();
    const selection = editor?.getSelection?.();
    const selectedText = model && selection ? String(model.getValueInRange?.(selection) || '') : '';
    const cursorPosition = editor?.getPosition?.() ?? selection;
    const liveFullText = String(model?.getValue?.() ?? editor?.getValue?.() ?? query ?? '');

    const resolved = resolveQueryEditorStreamingExportSql({
      fullText: liveFullText,
      selectedText,
      cursorPosition,
      connectionConfig: conn.config,
    });
    if (!resolved.ok) {
      message.warning(translate(resolved.messageKey));
      return;
    }
    if (!canUseQueryEditorDatabaseContext(conn, currentDb, resolved.sql)) {
      message.error(translate('query_editor.message.select_database_first'));
      return;
    }
    const triggerSeq = ++triggerSeqRef.current;
    if (typeof paramsState.analyzeNow === 'function') {
      const freshAnalysis = await paramsState.analyzeNow(resolved.sql, currentDb);
      if (
        triggerSeqRef.current !== triggerSeq
        || latestContextRef.current.connectionId !== currentConnectionId
        || latestContextRef.current.dbName !== currentDb
      ) {
        return;
      }
      if (freshAnalysis?.supported && freshAnalysis.parameterNames.length > 0) {
        message.warning(translate('query_editor.export.message.params_unresolved'));
        return;
      }
    } else if (hasStreamingExportQueryParameters(resolved.sql, paramsState.analysis)) {
      message.warning(translate('query_editor.export.message.params_unresolved'));
      return;
    }
    setExportRunnerMounted(true);
    setStreamingExportRequest({
      requestId: `editor-stream-export-${Date.now()}-${++exportSeqRef.current}`,
      sql: resolved.sql,
      connectionId: currentConnectionId,
      dbName: currentDb,
      schemaName: canSelectQuerySchema ? currentSchema : undefined,
      defaultName: 'query_result',
    });
  }, [canSelectQuerySchema, currentConnectionId, currentDb, currentSchema, localEditorRef, paramsState, query, queryCapableConnections]);

  const mergedSaveMoreMenuItems = useMemo<MenuProps['items']>(() => {
    const items = Array.isArray(saveMoreMenuItems) ? saveMoreMenuItems : [];
    if (isElasticsearchMode) return items;
    const exportItem = {
      key: 'export-query-result',
      label: translate('query_editor.action.export_query_result'),
      icon: ExportOutlined ? React.createElement(ExportOutlined) : undefined,
      disabled: loading,
      onClick: () => { void handleTriggerStreamingExport(); },
    };
    let appended = false;
    const nextItems = items.map((item) => {
      if (item && 'type' in item && item.type === 'group' && item.key === 'query-actions' && Array.isArray(item.children)) {
        appended = true;
        return { ...item, children: [...item.children, exportItem] };
      }
      return item;
    });
    return appended ? nextItems : [...nextItems, exportItem];
  }, [handleTriggerStreamingExport, isElasticsearchMode, loading, saveMoreMenuItems]);

  return {
    exportRunnerMounted,
    streamingExportRequest,
    setStreamingExportRequest,
    mergedSaveMoreMenuItems,
  };
};
