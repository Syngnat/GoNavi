import React, { useRef, useState } from 'react';

import { useStore } from '../../store';
import type { QueryEditorResultSet } from '../QueryEditorResultsPanel';
import QueryEditorResultTruncatedBanner from './QueryEditorResultTruncatedBanner';
import {
  type QueryEditorStreamingExportRequest,
  resolveStreamingExportDialect,
  resolveStreamingExportResultSql,
} from './queryEditorStreamingExport';

const LazyQueryEditorStreamingExportRunner = React.lazy(
  () => import('./QueryEditorStreamingExportRunner'),
);

export interface QueryEditorTruncatedResultBannerHostProps {
  result: QueryEditorResultSet;
  connectionId: string;
  currentDb: string;
  visibleColumns: string[];
  darkMode?: boolean;
}

// 仅在结果集被安全截断时挂载，避免普通查询结果引入额外的 store 订阅与状态开销。
const QueryEditorTruncatedResultBannerHost: React.FC<QueryEditorTruncatedResultBannerHostProps> = ({
  result,
  connectionId,
  currentDb,
  visibleColumns,
  darkMode: darkModeProp,
}) => {
  const storeDarkMode = useStore((state) => (darkModeProp === undefined ? state.theme === 'dark' : false));
  const darkMode = darkModeProp ?? storeDarkMode;
  const connectionConfig = useStore((state) => (
    state.connections.find((connection) => connection.id === connectionId)?.config
  ));
  const exportSeqRef = useRef(0);
  const [exportRunnerMounted, setExportRunnerMounted] = useState(false);
  const [streamingExportRequest, setStreamingExportRequest] = useState<QueryEditorStreamingExportRequest | null>(null);

  const rawExportSql = String(result.page?.exportAllSql || result.exportSql || result.sql || '').trim();
  const dialect = resolveStreamingExportDialect(connectionConfig);
  const normalizedExportSql = resolveStreamingExportResultSql(rawExportSql, dialect);
  const hasParameterBindings = Array.isArray(result.executionBindings) && result.executionBindings.length > 0;
  const canStreamExportAll = Boolean(connectionId && normalizedExportSql && !hasParameterBindings);

  const handleExportAll = () => {
    if (!canStreamExportAll) return;
    setExportRunnerMounted(true);
    setStreamingExportRequest({
      requestId: `result-truncated-export-${result.key}-${Date.now()}-${++exportSeqRef.current}`,
      sql: normalizedExportSql,
      connectionId,
      dbName: result.executionDbName ?? result.metadataDbName ?? currentDb,
      connectionParamsOverride: result.executionConnectionParams,
      tableName: result.tableName,
      defaultName: result.tableName || 'query_result',
      availableColumns: visibleColumns.length > 0 ? visibleColumns : undefined,
      columnMetaMap: result.columnMetaMap,
    });
  };

  return (
    <>
      <QueryEditorResultTruncatedBanner
        rowCount={Array.isArray(result.rows) ? result.rows.length : 0}
        darkMode={darkMode}
        onExportAll={canStreamExportAll ? handleExportAll : undefined}
      />
      {exportRunnerMounted ? (
        <React.Suspense fallback={null}>
          <LazyQueryEditorStreamingExportRunner
            request={streamingExportRequest}
            onDone={() => setStreamingExportRequest(null)}
          />
        </React.Suspense>
      ) : null}
    </>
  );
};

QueryEditorTruncatedResultBannerHost.displayName = 'QueryEditorTruncatedResultBannerHost';

export default QueryEditorTruncatedResultBannerHost;
