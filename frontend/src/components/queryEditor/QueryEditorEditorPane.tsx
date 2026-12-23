import React, { useCallback, useMemo, useRef, useState } from 'react';
import { message, type MenuProps } from 'antd';
import { ExportOutlined } from '@ant-design/icons';
import QueryEditorToolbar from '../QueryEditorToolbar';
import { QueryEditorToolbarFullscreenAction } from './QueryEditorToolbarFullscreenAction';
import { isViewEditSql, resolveViewNameForVerify } from '../../utils/resultDiff/viewDataVerify';
import { DEFAULT_SQL_FORMAT_STYLE } from '../../utils/sqlFormatter/types';
import { t as translate } from '../../i18n';
import Editor from '../MonacoEditor';
import { canUseQueryEditorDatabaseContext } from './queryEditorLazyTablesCache';
import {
  type QueryEditorStreamingExportRequest,
  hasStreamingExportQueryParameters,
  resolveQueryEditorStreamingExportSql,
} from './queryEditorStreamingExport';

interface MonacoEditorExportHandle {
  getModel?: () => {
    getValue?: () => string;
    getValueInRange?: (range: unknown) => string;
  } | null;
  getSelection?: () => unknown;
  getPosition?: () => unknown;
  getValue?: () => string;
}
import type { QueryEditorCoreStateApi } from './hooks/useQueryEditorCoreState';
import type { QueryEditorShortcutsAndSnippetsApi } from './hooks/useQueryEditorShortcutsAndSnippets';
import type { QueryEditorConnectionContextApi } from './hooks/useQueryEditorConnectionContext';
import type { QueryEditorExecutionStatusApi } from './hooks/useQueryEditorExecutionStatus';
import type { QueryEditorResultTabsApi } from './hooks/useQueryEditorResultTabs';
import type { QueryEditorToolbarMenusApi } from './hooks/useQueryEditorToolbarMenus';
import type { QueryEditorFormattingApi } from './hooks/useQueryEditorFormatting';
import type { QueryEditorQueryContextApi } from './hooks/useQueryEditorQueryContext';
import type { QueryEditorAiContextApi } from './hooks/useQueryEditorAiContext';
import type { QueryEditorResultSetModelApi } from './hooks/useQueryEditorResultSetModel';
import type { QueryEditorRunApi } from './hooks/useQueryEditorRun';
import type { QueryEditorElasticsearchRunApi } from './hooks/useQueryEditorElasticsearchRun';
import type { QueryEditorSaveActionsApi } from './hooks/useQueryEditorSaveActions';
import type { QueryEditorDraftSyncApi } from './hooks/useQueryEditorDraftSync';
import type { QueryEditorMonacoMountApi } from './hooks/useQueryEditorMonacoMount';
import type { QueryEditorEditorSplitApi } from './hooks/useQueryEditorEditorSplit';
import type { QueryEditorProps } from '../QueryEditor';

export interface QueryEditorEditorPaneProps {
  editorPaneRef: QueryEditorCoreStateApi['editorPaneRef'];
  editorFullscreen: QueryEditorShortcutsAndSnippetsApi['editorFullscreen'];
  isElasticsearchMode: QueryEditorConnectionContextApi['isElasticsearchMode'];
  activeShortcutPlatform: QueryEditorShortcutsAndSnippetsApi['activeShortcutPlatform'];
  currentConnectionId: QueryEditorCoreStateApi['currentConnectionId'];
  currentDb: QueryEditorCoreStateApi['currentDb'];
  queryCapableConnections: QueryEditorConnectionContextApi['queryCapableConnections'];
  connectionTags: QueryEditorConnectionContextApi['connectionTags'];
  sidebarRootOrder: QueryEditorConnectionContextApi['sidebarRootOrder'];
  rootSortMode: QueryEditorConnectionContextApi['rootSortMode'];
  rootConnectionSortMode: QueryEditorConnectionContextApi['rootConnectionSortMode'];
  dbList: QueryEditorCoreStateApi['dbList'];
  queryContextLockRunSeq: QueryEditorCoreStateApi['queryContextLockRunSeq'];
  pendingSqlTransaction: QueryEditorExecutionStatusApi['pendingSqlTransaction'];
  canSelectQuerySchema: QueryEditorConnectionContextApi['canSelectQuerySchema'];
  currentSchema: QueryEditorCoreStateApi['currentSchema'];
  schemaList: QueryEditorCoreStateApi['schemaList'];
  schemaLoading: QueryEditorCoreStateApi['schemaLoading'];
  loading: QueryEditorCoreStateApi['loading'];
  queryContextLockRunSeqRef: QueryEditorCoreStateApi['queryContextLockRunSeqRef'];
  pendingSqlTransactionRef: QueryEditorExecutionStatusApi['pendingSqlTransactionRef'];
  currentSchemaRef: QueryEditorConnectionContextApi['currentSchemaRef'];
  latestSelectedSchemaRef: QueryEditorConnectionContextApi['latestSelectedSchemaRef'];
  setCurrentSchema: QueryEditorCoreStateApi['setCurrentSchema'];
  setSchemaList: QueryEditorCoreStateApi['setSchemaList'];
  updateQueryTabDraft: QueryEditorConnectionContextApi['updateQueryTabDraft'];
  tab: QueryEditorProps['tab'];
  queryOptions: QueryEditorCoreStateApi['queryOptions'];
  sqlEditorCommitMode: QueryEditorExecutionStatusApi['sqlEditorCommitMode'];
  sqlEditorAutoCommitDelayMs: QueryEditorExecutionStatusApi['sqlEditorAutoCommitDelayMs'];
  sqlEditorTransactionToolbar: QueryEditorResultTabsApi['sqlEditorTransactionToolbar'];
  runQueryShortcutBinding: QueryEditorShortcutsAndSnippetsApi['runQueryShortcutBinding'];
  saveQueryShortcutBinding: QueryEditorShortcutsAndSnippetsApi['saveQueryShortcutBinding'];
  formatSqlShortcutBinding: QueryEditorShortcutsAndSnippetsApi['formatSqlShortcutBinding'];
  triggerSqlAiCompletionShortcutBinding: QueryEditorShortcutsAndSnippetsApi['triggerSqlAiCompletionShortcutBinding'];
  toggleQueryResultsPanelShortcutBinding: QueryEditorShortcutsAndSnippetsApi['toggleQueryResultsPanelShortcutBinding'];
  isResultPanelVisible: QueryEditorConnectionContextApi['isResultPanelVisible'];
  wordWrapEnabled: QueryEditorCoreStateApi['wordWrapEnabled'];
  saveMoreMenuItems: QueryEditorToolbarMenusApi['saveMoreMenuItems'];
  analysisMenuItems: QueryEditorToolbarMenusApi['analysisMenuItems'];
  formatOptionsMenu: QueryEditorFormattingApi['formatOptionsMenu'];
  formatSettingsMenu: QueryEditorFormattingApi['formatSettingsMenu'];
  sqlFormatOptions: QueryEditorConnectionContextApi['sqlFormatOptions'];
  elasticsearchTemplateMenuItems: QueryEditorToolbarMenusApi['elasticsearchTemplateMenuItems'];
  switchQueryContext: QueryEditorQueryContextApi['switchQueryContext'];
  handleDatabaseChange: QueryEditorAiContextApi['handleDatabaseChange'];
  setQueryOptions: QueryEditorCoreStateApi['setQueryOptions'];
  setSqlEditorTransactionOptions: QueryEditorConnectionContextApi['setSqlEditorTransactionOptions'];
  captureEditorCursorPosition: QueryEditorResultSetModelApi['captureEditorCursorPosition'];
  handleRun: QueryEditorRunApi['handleRun'];
  handleElasticsearchRun: QueryEditorElasticsearchRunApi['handleElasticsearchRun'];
  handleCancel: QueryEditorRunApi['handleCancel'];
  handleQuickSave: QueryEditorSaveActionsApi['handleQuickSave'];
  handleOpenEditorFind: QueryEditorExecutionStatusApi['handleOpenEditorFind'];
  handleFormat: QueryEditorFormattingApi['handleFormat'];
  triggerAiInlineCompletionRef: QueryEditorCoreStateApi['triggerAiInlineCompletionRef'];
  toggleResultPanelVisibility: QueryEditorExecutionStatusApi['toggleResultPanelVisibility'];
  handleAIAction: QueryEditorFormattingApi['handleAIAction'];
  isObjectEditQueryTab: QueryEditorCoreStateApi['isObjectEditQueryTab'];
  query: QueryEditorCoreStateApi['query'];
  setViewDataVerifyOpen: QueryEditorCoreStateApi['setViewDataVerifyOpen'];
  editorStageRef: QueryEditorCoreStateApi['editorStageRef'];
  editorShellRef: QueryEditorCoreStateApi['editorShellRef'];
  queryEditorMonacoLanguage: QueryEditorConnectionContextApi['queryEditorMonacoLanguage'];
  darkMode: QueryEditorConnectionContextApi['darkMode'];
  syncQueryDraft: QueryEditorDraftSyncApi['syncQueryDraft'];
  paramsState: QueryEditorQueryContextApi['paramsState'];
  handleEditorBeforeMount: QueryEditorMonacoMountApi['handleEditorBeforeMount'];
  handleEditorDidMount: QueryEditorMonacoMountApi['handleEditorDidMount'];
  queryEditorMonacoOptions: QueryEditorCoreStateApi['queryEditorMonacoOptions'];
  executionElapsedLabel: QueryEditorExecutionStatusApi['executionElapsedLabel'];
  executionSpeedIcon: QueryEditorExecutionStatusApi['executionSpeedIcon'];
  executionElapsedText: QueryEditorExecutionStatusApi['executionElapsedText'];
  showExecutionElapsed: QueryEditorExecutionStatusApi['showExecutionElapsed'];
  executionStatusText: QueryEditorExecutionStatusApi['executionStatusText'];
  handleMouseDown: QueryEditorEditorSplitApi['handleMouseDown'];
}

const LazyQueryEditorStreamingExportRunner = React.lazy(
  () => import('./QueryEditorStreamingExportRunner'),
);

export const QueryEditorEditorPane = ({
  editorPaneRef, editorFullscreen, isElasticsearchMode, activeShortcutPlatform, currentConnectionId,
  currentDb, queryCapableConnections, connectionTags, sidebarRootOrder, rootSortMode,
  rootConnectionSortMode, dbList, queryContextLockRunSeq, pendingSqlTransaction,
  canSelectQuerySchema, currentSchema, schemaList, schemaLoading, loading,
  queryContextLockRunSeqRef, pendingSqlTransactionRef, currentSchemaRef, latestSelectedSchemaRef,
  setCurrentSchema, setSchemaList, updateQueryTabDraft, tab, queryOptions, sqlEditorCommitMode,
  sqlEditorAutoCommitDelayMs, sqlEditorTransactionToolbar, runQueryShortcutBinding,
  saveQueryShortcutBinding, formatSqlShortcutBinding, triggerSqlAiCompletionShortcutBinding,
  toggleQueryResultsPanelShortcutBinding, isResultPanelVisible, wordWrapEnabled, saveMoreMenuItems,
  analysisMenuItems, formatOptionsMenu, formatSettingsMenu, sqlFormatOptions, elasticsearchTemplateMenuItems,
  switchQueryContext, handleDatabaseChange, setQueryOptions, setSqlEditorTransactionOptions,
  captureEditorCursorPosition, handleRun, handleElasticsearchRun, handleCancel, handleQuickSave,
  handleOpenEditorFind, handleFormat, triggerAiInlineCompletionRef, toggleResultPanelVisibility,
  handleAIAction, isObjectEditQueryTab, query, setViewDataVerifyOpen, editorStageRef,
  editorShellRef, queryEditorMonacoLanguage, darkMode, syncQueryDraft, paramsState,
  handleEditorBeforeMount, handleEditorDidMount, queryEditorMonacoOptions, executionElapsedLabel,
  executionSpeedIcon, executionElapsedText, showExecutionElapsed, executionStatusText, handleMouseDown,
}: QueryEditorEditorPaneProps) => {
  const localEditorRef = useRef<MonacoEditorExportHandle | null>(null);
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
  }, [
    canSelectQuerySchema,
    currentConnectionId,
    currentDb,
    currentSchema,
    paramsState,
    query,
    queryCapableConnections,
  ]);

  const mergedSaveMoreMenuItems = useMemo<MenuProps['items']>(() => {
    const items = Array.isArray(saveMoreMenuItems) ? saveMoreMenuItems : [];
    if (isElasticsearchMode) return items;
    const exportItem = {
      key: 'export-query-result',
      label: translate('query_editor.action.export_query_result'),
      icon: ExportOutlined ? <ExportOutlined /> : undefined,
      disabled: loading,
      onClick: () => {
        void handleTriggerStreamingExport();
      },
    };
    let appended = false;
    const nextItems = items.map((item) => {
      if (
        item
        && 'type' in item
        && item.type === 'group'
        && item.key === 'query-actions'
        && Array.isArray(item.children)
      ) {
        appended = true;
        return {
          ...item,
          children: [...item.children, exportItem],
        };
      }
      return item;
    });
    return appended ? nextItems : [...nextItems, exportItem];
  }, [handleTriggerStreamingExport, isElasticsearchMode, loading, saveMoreMenuItems]);

  const handleMount = useCallback((
    ...args: Parameters<QueryEditorMonacoMountApi['handleEditorDidMount']>
  ) => {
    localEditorRef.current = (args[0] ?? null) as MonacoEditorExportHandle | null;
    handleEditorDidMount(...args);
  }, [handleEditorDidMount]);

  return (
  <div
    ref={editorPaneRef}
    className="gn-v2-query-editor-pane"
    style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: editorFullscreen.resultsAreaMounted ? '0 0 auto' : '1 1 auto' }}
  >
  <QueryEditorToolbar
    editorMode={isElasticsearchMode ? 'elasticsearch' : 'sql'}
    editorFullscreenAction={<QueryEditorToolbarFullscreenAction active={editorFullscreen.active} shortcutBinding={editorFullscreen.shortcutBinding} activeShortcutPlatform={activeShortcutPlatform} onToggle={editorFullscreen.toggle} />}
    currentConnectionId={currentConnectionId}
    currentDb={currentDb}
    queryCapableConnections={queryCapableConnections}
    connectionTags={connectionTags}
    sidebarRootOrder={sidebarRootOrder}
    rootSortMode={rootSortMode}
    rootConnectionSortMode={rootConnectionSortMode}
    dbList={dbList}
    contextSelectionDisabled={queryContextLockRunSeq !== 0 || Boolean(pendingSqlTransaction)}
    schemaSelect={canSelectQuerySchema ? {
        value: currentSchema,
        options: schemaList,
        loading: schemaLoading,
        disabled: schemaLoading || loading || queryContextLockRunSeq !== 0 || Boolean(pendingSqlTransaction),
        onChange: (schemaName) => {
            const nextSchema = String(schemaName || '').trim();
            if (
                !nextSchema
                || queryContextLockRunSeqRef.current !== 0
                || pendingSqlTransactionRef.current
            ) return;
            currentSchemaRef.current = nextSchema;
            latestSelectedSchemaRef.current = nextSchema;
            setCurrentSchema(nextSchema);
            setSchemaList((current) => current.includes(nextSchema)
                ? current
                : [nextSchema, ...current]);
            updateQueryTabDraft(tab.id, { schemaName: nextSchema });
        },
    } : undefined}
    sqlEditorCommitMode={sqlEditorCommitMode}
    sqlEditorAutoCommitDelayMs={sqlEditorAutoCommitDelayMs}
    pendingTransactionToolbar={pendingSqlTransaction ? sqlEditorTransactionToolbar : null}
    runQueryShortcutBinding={runQueryShortcutBinding}
    saveQueryShortcutBinding={saveQueryShortcutBinding}
    formatSqlShortcutBinding={formatSqlShortcutBinding}
    triggerSqlAiCompletionShortcutBinding={triggerSqlAiCompletionShortcutBinding}
    toggleQueryResultsPanelShortcutBinding={toggleQueryResultsPanelShortcutBinding}
    activeShortcutPlatform={activeShortcutPlatform}
    isResultPanelVisible={isResultPanelVisible}
    wordWrapEnabled={wordWrapEnabled}
    loading={loading}
    runDisabled={canSelectQuerySchema && schemaLoading}
    saveMoreMenuItems={mergedSaveMoreMenuItems}
    analysisMenuItems={analysisMenuItems}
    formatOptionsMenu={formatOptionsMenu}
    formatSettingsMenu={formatSettingsMenu}
    formatSettingsSelectedKeys={[
      `style:${sqlFormatOptions.style ?? DEFAULT_SQL_FORMAT_STYLE}`,
      sqlFormatOptions.keywordCase,
    ]}
    templateMenuItems={elasticsearchTemplateMenuItems}
    onConnectionChange={(val) => {
        void switchQueryContext(val, '');
    }}
    onDatabaseChange={handleDatabaseChange}
    onCommitModeChange={(mode) => setSqlEditorTransactionOptions(
        mode === 'auto'
            ? { commitMode: mode, autoCommitDelayMs: 0 }
            : { commitMode: mode },
    )}
    onAutoCommitDelayMsChange={(delayMs) => setSqlEditorTransactionOptions({ autoCommitDelayMs: delayMs })}
    onCaptureEditorCursorPosition={captureEditorCursorPosition}
    onRun={handleRun}
    onRunAll={() => void handleElasticsearchRun(true)}
    onCancel={handleCancel}
    onQuickSave={handleQuickSave}
    quickSaveTitle={tab.queryMode === 'object-create' || tab.queryMode === 'object-edit'
      ? translate('query_editor.action.save_to_database')
      : undefined}
    onFindInEditor={handleOpenEditorFind}
    onToggleWordWrap={() => setQueryOptions({ wordWrap: !wordWrapEnabled })}
    onFormat={handleFormat}
    onTriggerSqlAiCompletion={() => triggerAiInlineCompletionRef.current?.()}
    onToggleResultPanelVisibility={toggleResultPanelVisibility}
    showSqlExecutionLog={queryOptions?.showSqlExecutionLog !== false}
    onToggleSqlExecutionLog={() => setQueryOptions({ showSqlExecutionLog: queryOptions?.showSqlExecutionLog === false })}
    onAIAction={handleAIAction}
    showViewDataVerify={
      isObjectEditQueryTab
      && (
        Boolean(String(tab.viewName || '').trim())
        || tab.objectType === 'view'
        || tab.objectType === 'materialized-view'
        || isViewEditSql(query)
      )
    }
    onViewDataVerify={() => {
      const viewName = resolveViewNameForVerify({
        sql: query,
        tabViewName: tab.viewName,
        tabTitle: tab.title,
      });
      if (!viewName) {
        message.warning(translate('result_diff.view_verify.error.no_view_name'));
        return;
      }
      setViewDataVerifyOpen(true);
    }}
  />

  <div
    ref={editorStageRef}
    className="gn-v2-query-monaco-stage gn-query-monaco-stage"
    data-file-drop-target="true"
    style={editorFullscreen.stageStyle}
  >
    <div
      ref={editorShellRef}
      className="gn-v2-query-monaco-shell gn-query-monaco-shell"
      style={{ flex: '1 1 auto', minHeight: 0, minWidth: 0 }}
    >
      <Editor
        height="100%"
        gonaviTypography="sql"
        language={queryEditorMonacoLanguage}
        theme={darkMode ? "transparent-dark" : "transparent-light"}
        defaultValue={query}
        onChange={(val) => {
            const nextValue = val || '';
            syncQueryDraft(nextValue);
            paramsState.requestAnalysis(nextValue);
        }}
        beforeMount={handleEditorBeforeMount}
        onMount={handleMount}
        options={isElasticsearchMode ? {
            ...queryEditorMonacoOptions,
            quickSuggestions: false,
            suggestOnTriggerCharacters: false,
            inlineSuggest: { enabled: false },
        } : queryEditorMonacoOptions}
      />
    </div>
    <div className="gn-query-execution-statusbar">
      {/* Show live pure-SQL execution elapsed while running, frozen before result transfer/decoding. */}
      {showExecutionElapsed ? (
        <span
          aria-label={executionElapsedLabel}
          className="gn-query-execution-timer"
          role="timer"
          title={executionElapsedLabel}
        >
          <span aria-hidden="true" className="gn-query-execution-speed-icon">
            {executionSpeedIcon}
          </span>
          <span className="gn-query-execution-elapsed">
            {executionElapsedText}
          </span>
        </span>
      ) : null}
      {executionStatusText ? (
        <span className="gn-query-execution-status-label" title={executionStatusText}>
          {executionStatusText}
        </span>
      ) : null}
    </div>
  </div>

  {editorFullscreen.resultsAreaMounted && (
    <div
      className="gn-v2-query-resizer"
      onMouseDown={handleMouseDown}
      style={{
          height: '5px',
          cursor: 'row-resize',
          background: darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)',
          flexShrink: 0,
          zIndex: 10
      }}
      title={translate('query_editor.action.resize_editor')}
    />
  )}
  {exportRunnerMounted ? (
    <React.Suspense fallback={null}>
      <LazyQueryEditorStreamingExportRunner
        request={streamingExportRequest}
        onDone={() => setStreamingExportRequest(null)}
      />
    </React.Suspense>
  ) : null}
  </div>
  );
};
