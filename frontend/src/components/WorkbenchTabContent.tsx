import React from 'react';
import { Alert, Spin } from 'antd';
import type { TabData } from '../types';
import { useStore } from '../store';
import { useWorkbenchTabActivation } from './useWorkbenchTabActivation';
import AIPanelErrorBoundary from './ai/AIPanelErrorBoundary';
import { t } from '../i18n';
import { lazyWithPreloadRetry } from '../utils/lazyWithPreloadRetry';
import '../styles/v2-theme-workbench.css';

const DataViewer = lazyWithPreloadRetry(() => import('./DataViewer'));
const QueryEditor = lazyWithPreloadRetry(() => import('./QueryEditor'));
const TableDesigner = lazyWithPreloadRetry(() => import('./TableDesigner'));
const RedisViewer = lazyWithPreloadRetry(() => import('./RedisViewer'));
const RedisCommandEditor = lazyWithPreloadRetry(() => import('./RedisCommandEditor'));
const RedisMonitor = lazyWithPreloadRetry(() => import('./RedisMonitor'));
const NacosViewer = lazyWithPreloadRetry(() => import('./NacosViewer'));
const NacosServiceViewer = lazyWithPreloadRetry(() => import('./NacosServiceViewer'));
const XxlJobWorkbench = lazyWithPreloadRetry(() => import('./xxljob/XxlJobWorkbench'));
const TriggerViewer = lazyWithPreloadRetry(() => import('./TriggerViewer'));
const DefinitionViewer = lazyWithPreloadRetry(() => import('./DefinitionViewer'));
const TableOverview = lazyWithPreloadRetry(() => import('./TableOverview'));
const ObjectOverview = lazyWithPreloadRetry(() => import('./objectOverview/ObjectOverview'));
const SavedQueriesOverview = lazyWithPreloadRetry(() => import('./objectOverview/SavedQueriesOverview'));
const DatabaseErDiagramWorkbench = lazyWithPreloadRetry(() => import('./erDiagram/DatabaseErDiagramWorkbench'));
const TableExportWorkbench = lazyWithPreloadRetry(() => import('./TableExportWorkbench'));
const DataImportWorkbench = lazyWithPreloadRetry(() => import('./DataImportWorkbench'));
const MockDataWorkbench = lazyWithPreloadRetry(() => import('./mockData/MockDataWorkbench'));
const DataSyncWorkbench = lazyWithPreloadRetry(() => import('./DataSyncWorkbench'));
const SQLFileExecutionWorkbench = lazyWithPreloadRetry(() => import('./SQLFileExecutionWorkbench'));
const JVMOverview = lazyWithPreloadRetry(() => import('./JVMOverview'));
const JVMResourceBrowser = lazyWithPreloadRetry(() => import('./JVMResourceBrowser'));
const JVMAuditViewer = lazyWithPreloadRetry(() => import('./JVMAuditViewer'));
const JVMDiagnosticConsole = lazyWithPreloadRetry(() => import('./JVMDiagnosticConsole'));
const JVMMonitoringDashboard = lazyWithPreloadRetry(() => import('./JVMMonitoringDashboard'));
const SqlAnalysisWorkbench = lazyWithPreloadRetry(() => import('./explain/SqlAnalysisWorkbench'));
const SqlAuditWorkbench = lazyWithPreloadRetry(() => import('./audit/SqlAuditWorkbench'));
const QueryHistoryWorkbench = lazyWithPreloadRetry(() => import('./queryHistory/QueryHistoryWorkbench'));
const DriverManagerWorkbench = lazyWithPreloadRetry(() => import('./DriverManagerWorkbench'));
const PluginManagerWorkbench = lazyWithPreloadRetry(() => import('./pluginManager/PluginManagerWorkbench'));
const CloudBackupSettings = lazyWithPreloadRetry(() => import('./CloudBackupSettings'));
const SettingsCenterWorkbench = lazyWithPreloadRetry(() => import('./settings/SettingsCenterWorkbench'));
const RequestDiagnosticsWorkbench = lazyWithPreloadRetry(() => import('./requestDiagnostics/RequestDiagnosticsWorkbench'));
const DMLSnapshotWorkbench = lazyWithPreloadRetry(() => import('./dmlSnapshot/DMLSnapshotWorkbench'));
const UserManagementWorkbench = lazyWithPreloadRetry(() => import('./userManagement/UserManagementWorkbench'));
const MessageQueueWorkbench = lazyWithPreloadRetry(() => import('./MessageQueueWorkbench'));
const SessionWorkbench = lazyWithPreloadRetry(() => import('./sessionWorkbench/SessionWorkbench'));
const SessionAgentWorkbench = lazyWithPreloadRetry(() => import('./sessionAgent/SessionAgentWorkbench'));
const ScriptWorkbench = lazyWithPreloadRetry(() => import('./scriptWorkbench/ScriptWorkbench'));
const PluginPageHost = lazyWithPreloadRetry(() => import('../pluginPages/PluginPageHost').then((module) => ({ default: module.PluginPageHost })));

const QueryWorkbenchContent: React.FC<{ tab: TabData; isActive: boolean }> = React.memo(({
  tab,
  isActive,
}) => {
  // Keep the editor subscribed to its own live SQL while its TabManager/Floating
  // host ignores query-only updates. Local typing remains contained here, and
  // native/external query replacements still reach the editor.
  const liveQuery = useStore((state) => (
    state.tabs.find((candidate) => candidate.id === tab.id)?.query
  ));
  const liveTab = React.useMemo(
    () => (Object.is(liveQuery, tab.query) ? tab : { ...tab, query: liveQuery }),
    [liveQuery, tab],
  );
  return <QueryEditor tab={liveTab} isActive={isActive} />;
});

QueryWorkbenchContent.displayName = 'QueryWorkbenchContent';

export const WORKBENCH_CONTENT_READY_FALLBACK_MS = 4_000;
const WORKBENCH_PENDING_CONTENT_SELECTOR = '[data-monaco-editor-loading="true"]';

export const waitForWorkbenchContentReady = (
  onReady: () => void,
  root: Pick<Document, 'querySelector'> = document,
): (() => void) => {
  let settled = false;
  let observer: MutationObserver | null = null;
  const finish = () => {
    if (settled) return;
    settled = true;
    observer?.disconnect();
    clearTimeout(fallbackTimer);
    onReady();
  };
  const check = () => {
    if (!root.querySelector(WORKBENCH_PENDING_CONTENT_SELECTOR)) finish();
  };
  const fallbackTimer = setTimeout(finish, WORKBENCH_CONTENT_READY_FALLBACK_MS);
  check();
  if (!settled && typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver(check);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    check();
  }
  return () => {
    settled = true;
    observer?.disconnect();
    clearTimeout(fallbackTimer);
  };
};

const WorkbenchContentReady: React.FC<{
  marker: string;
  onReady?: () => void;
}> = ({ onReady }) => {
  React.useEffect(() => {
    if (!onReady) return undefined;
    return waitForWorkbenchContentReady(onReady);
  }, [onReady]);
  return null;
};

export interface WorkbenchTabContentProps {
  tab: TabData;
  isActive?: boolean;
  onContentReady?: () => void;
  onRequestClose?: () => void;
}

export const WorkbenchTabContent: React.FC<WorkbenchTabContentProps> = React.memo(({
  tab,
  isActive: isActiveProp,
  onContentReady,
  onRequestClose,
}) => {
  const isActive = useWorkbenchTabActivation(tab.id, isActiveProp);
  let content: React.ReactNode;
  if (tab.type === 'query') {
    content = <QueryWorkbenchContent tab={tab} isActive={isActive} />;
  } else if (tab.type === 'table') {
    content = <DataViewer tab={tab} isActive={isActive} />;
  } else if (tab.type === 'design') {
    content = <TableDesigner tab={tab} />;
  } else if (tab.type === 'redis-keys') {
    content = <RedisViewer connectionId={tab.connectionId} redisDB={tab.redisDB ?? 0} />;
  } else if (tab.type === 'redis-command') {
    content = <RedisCommandEditor connectionId={tab.connectionId} redisDB={tab.redisDB ?? 0} />;
  } else if (tab.type === 'redis-monitor') {
    content = <RedisMonitor connectionId={tab.connectionId} redisDB={tab.redisDB ?? 0} isActive={isActive} />;
  } else if (tab.type === 'nacos-config') {
    content = (
      <NacosViewer
        connectionId={tab.connectionId}
        namespaceId={tab.nacosNamespaceId ?? ''}
        namespaceName={tab.nacosNamespaceName}
        initialGroup={tab.nacosGroup}
      />
    );
  } else if (tab.type === 'nacos-services') {
    content = (
      <NacosServiceViewer
        connectionId={tab.connectionId}
        namespaceId={tab.nacosNamespaceId ?? ''}
        namespaceName={tab.nacosNamespaceName}
        initialGroup={tab.nacosGroup}
        isActive={isActive}
      />
    );
  } else if (tab.type === 'trigger') {
    content = <TriggerViewer tab={tab} />;
  } else if (tab.type === 'view-def' || tab.type === 'event-def' || tab.type === 'job-def' || tab.type === 'routine-def' || tab.type === 'sequence-def' || tab.type === 'package-def' || tab.type === 'database-link-def' || tab.type === 'database-def') {
    content = <DefinitionViewer tab={tab} />;
  } else if (tab.type === 'table-overview') {
    content = <TableOverview tab={tab} />;
  } else if (tab.type === 'object-overview') {
    content = tab.overviewKind === 'saved-queries'
      ? <SavedQueriesOverview tab={tab} />
      : <ObjectOverview tab={tab} />;
  } else if (tab.type === 'er-diagram') {
    content = <DatabaseErDiagramWorkbench tab={tab} />;
  } else if (tab.type === 'table-export') {
    content = <TableExportWorkbench tab={tab} />;
  } else if (tab.type === 'data-import') {
    content = <DataImportWorkbench tab={tab} />;
  } else if (tab.type === 'mock-data') {
    content = <MockDataWorkbench tab={tab} />;
  } else if (tab.type === 'data-sync') {
    content = <DataSyncWorkbench tab={tab} />;
  } else if (tab.type === 'sql-file-execution') {
    content = <SQLFileExecutionWorkbench tab={tab} />;
  } else if (tab.type === 'sql-analysis') {
    content = <SqlAnalysisWorkbench tab={tab} />;
  } else if (tab.type === 'sql-audit') {
    content = tab.sqlAuditView === 'query-history'
      ? <QueryHistoryWorkbench tab={tab} isActive={isActive} />
      : <SqlAuditWorkbench tab={tab} isActive={isActive} />;
  } else if (tab.type === 'dml-snapshot') {
    content = <DMLSnapshotWorkbench isActive={isActive} />;
  } else if (tab.type === 'user-management') {
    content = <UserManagementWorkbench tab={tab} isActive={isActive} />;
  } else if (tab.type === 'driver-manager') {
    content = (
      <DriverManagerWorkbench
        tab={tab}
        isActive={isActive}
        onRequestClose={onRequestClose}
      />
    );
  } else if (tab.type === 'plugin-manager') {
    content = <PluginManagerWorkbench />;
  } else if (tab.type === 'cloud-backup') {
    content = <CloudBackupSettings />;
  } else if (tab.type === 'settings-center') {
    content = <SettingsCenterWorkbench tab={tab} isActive={isActive} />;
  } else if (tab.type === 'plugin-page') {
    content = tab.pluginPage
      ? <PluginPageHost pluginID={tab.pluginPage.pluginID} pageID={tab.pluginPage.pageID} launch={tab.pluginPage.launch} />
      : null;
  } else if (tab.type === 'request-diagnostics') {
    content = <RequestDiagnosticsWorkbench tab={tab} isActive={isActive} />;
  } else if (tab.type === 'message-queue') {
    content = <MessageQueueWorkbench tab={tab} isActive={isActive} />;
  } else if (tab.type === 'session-workbench') {
    content = <SessionWorkbench tab={tab} isActive={isActive} />;
  } else if (tab.type === 'agent-assets') {
    content = <SessionAgentWorkbench tab={tab} />;
  } else if (tab.type === 'script-workbench') {
    content = <ScriptWorkbench tab={tab} isActive={isActive} />;
  } else if (tab.type === 'xxljob-groups' || tab.type === 'xxljob-jobs' || tab.type === 'xxljob-logs') {
    content = <XxlJobWorkbench tab={tab} isActive={isActive} />;
  } else if (tab.type === 'jvm-overview') {
    content = <JVMOverview tab={tab} />;
  } else if (tab.type === 'jvm-resource') {
    content = <JVMResourceBrowser tab={tab} />;
  } else if (tab.type === 'jvm-audit') {
    content = <JVMAuditViewer tab={tab} />;
  } else if (tab.type === 'jvm-diagnostic') {
    content = <JVMDiagnosticConsole tab={tab} />;
  } else if (tab.type === 'jvm-monitoring') {
    content = <JVMMonitoringDashboard tab={tab} />;
  } else {
    const exhaustiveType: never = tab.type;
    return exhaustiveType;
  }

  // 页签内容崩溃只圈在本页签内：页签栏与其他页签继续可用，用户可以
  // 直接关闭出错的页签，而不是整窗白屏无路可走（用户实测反馈）。
  const renderTabErrorFallback = (error: Error | null) => (
    <div
      role="alert"
      data-testid="workbench-tab-error"
      style={{ flex: '1 1 auto', minWidth: 0, minHeight: 0, display: 'grid', placeItems: 'center', padding: 24 }}
    >
      <Alert
        type="error"
        showIcon
        message={t('workbench.tab_error.title')}
        description={error?.message || t('workbench.tab_error.unknown')}
        style={{ maxWidth: 560 }}
      />
    </div>
  );

  return (
    <React.Suspense
      fallback={(
        <div
          aria-busy="true"
          style={{ flex: '1 1 auto', minWidth: 0, minHeight: 0, display: 'grid', placeItems: 'center' }}
        >
          <Spin size="small" />
        </div>
      )}
    >
      <AIPanelErrorBoundary fallback={renderTabErrorFallback}>
        {content}
        <WorkbenchContentReady
          key={`${tab.id}:${tab.type}`}
          marker={`${tab.id}:${tab.type}`}
          onReady={onContentReady}
        />
      </AIPanelErrorBoundary>
    </React.Suspense>
  );
});

WorkbenchTabContent.displayName = 'WorkbenchTabContent';

export default WorkbenchTabContent;
