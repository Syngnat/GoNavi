import { useRef, useEffect } from 'react';
import {
  waitForSidebarLocateLoadKey,
  runSidebarLocateDatabaseObject,
} from './sidebarLocateDatabaseObject';
import {
  normalizeSidebarLocateObjectRequest,
  resolveSidebarLocateTarget,
  findSidebarNodePathForLocate,
  type SidebarLocateTreeNodeLike,
} from '../../utils/sidebarLocate';
import { message } from 'antd';
import { t } from '../../i18n';
import { useStore } from '../../store';
import { shouldHideSchemaPrefix } from './sidebarMetadataLoaders';
import { resolveSidebarTitlebarObjectName } from './sidebarHelpers';
import { buildOptionalSchemaContext } from './sidebarRootHelpers';
import { useSidebarTreeLoaders } from './useSidebarTreeLoaders';
import { sidebarSchemaNodeKey } from './sidebarSchemaLoading';
import {
  describeSidebarLocateFailure,
  dispatchSidebarActiveQueryTableLocate,
  resolveSidebarActiveTabLocateAction,
} from './sidebarLocateActiveTab';
import {
  normalizeSidebarDatabaseRefreshRequest,
  SIDEBAR_DATABASE_REFRESH_EVENT,
  type SidebarDatabaseRefreshRequest,
} from '../../utils/sidebarDatabaseRefresh';
import type { SidebarSearchStateApi } from './useSidebarSearchState';
import type { SidebarTreeDataApi } from './useSidebarTreeData';
import type { SidebarTreeViewStateApi } from './useSidebarTreeViewState';
import type { SidebarTitlebarSyncApi } from './useSidebarTitlebarSync';
import type { SidebarStoreStateApi } from './useSidebarStoreState';
import type { SidebarProps } from '../Sidebar';

export interface UseSidebarLocateInput {
  loadingNodesRef: SidebarSearchStateApi['loadingNodesRef'];
  onEnsureSidebarExpanded: SidebarProps['onEnsureSidebarExpanded'];
  refreshGlobalExternalSQLRootNode: SidebarTreeDataApi['refreshGlobalExternalSQLRootNode'];
  treeDataRef: SidebarTreeViewStateApi['treeDataRef'];
  findTreeNodeByKey: SidebarTitlebarSyncApi['findTreeNodeByKey'];
  setSearchValue: SidebarSearchStateApi['setSearchValue'];
  setV2ExplorerFilter: SidebarSearchStateApi['setV2ExplorerFilter'];
  mergeExpandedTreeKeys: SidebarTreeDataApi['mergeExpandedTreeKeys'];
  setSidebarSelectedKeys: SidebarSearchStateApi['setSidebarSelectedKeys'];
  selectedNodesRef: SidebarSearchStateApi['selectedNodesRef'];
  activeContext: SidebarStoreStateApi['activeContext'];
  activeTab: SidebarStoreStateApi['activeTab'];
  setActiveContext: SidebarStoreStateApi['setActiveContext'];
  publishTitlebarSelection: SidebarTitlebarSyncApi['publishTitlebarSelection'];
  resolveSidebarSelectionContext: SidebarTitlebarSyncApi['resolveSidebarSelectionContext'];
  scrollSidebarTreeToKey: SidebarTreeDataApi['scrollSidebarTreeToKey'];
  connections: SidebarStoreStateApi['connections'];
  clearStaleHostStateOnSelection: (node: any) => void;
  loadDatabases: ReturnType<typeof useSidebarTreeLoaders>['loadDatabases'];
  loadTables: ReturnType<typeof useSidebarTreeLoaders>['loadTables'];
  activeTabLocateAction: SidebarStoreStateApi['activeTabLocateAction'];
  findTreeNodeByKeyRef: SidebarTreeViewStateApi['findTreeNodeByKeyRef'];
  refreshConnectionResourcesRef: SidebarSearchStateApi['refreshConnectionResourcesRef'];
}

export const useSidebarLocate = ({
  loadingNodesRef, onEnsureSidebarExpanded, refreshGlobalExternalSQLRootNode, treeDataRef,
  findTreeNodeByKey, setSearchValue, setV2ExplorerFilter, mergeExpandedTreeKeys,
  setSidebarSelectedKeys, selectedNodesRef, activeContext, activeTab, setActiveContext,
  publishTitlebarSelection, resolveSidebarSelectionContext, scrollSidebarTreeToKey, connections,
  clearStaleHostStateOnSelection, loadDatabases, loadTables, activeTabLocateAction,
  findTreeNodeByKeyRef, refreshConnectionResourcesRef,
}: UseSidebarLocateInput) => {
  const locateObjectInSidebarRef = useRef<(detail: unknown) => Promise<void>>(async () => {});

  const waitForSidebarLoadKey = async (loadKey: string): Promise<boolean> => (
      waitForSidebarLocateLoadKey(loadKey, (key) => loadingNodesRef.current.has(key))
  );

  const locateObjectInSidebar = async (detail: unknown) => {
      const request = normalizeSidebarLocateObjectRequest(detail);
      if (!request) {
          message.warning(t('sidebar.message.locate_current_table_unavailable'));
          return;
      }

      onEnsureSidebarExpanded?.();

      if (request.objectGroup === 'externalSqlFiles') {
          await refreshGlobalExternalSQLRootNode(false);
          const target = resolveSidebarLocateTarget(request, { groupBySchema: false });
          const path = findSidebarNodePathForLocate(treeDataRef.current as SidebarLocateTreeNodeLike[], target);
          if (!path) {
              message.warning(t('sidebar.message.locate_external_sql_file_not_found', { path: request.filePath }));
              return;
          }
          const targetKey = path[path.length - 1];
          const targetNode = findTreeNodeByKey(treeDataRef.current, targetKey);
          setSearchValue('');
          setV2ExplorerFilter('all');
          mergeExpandedTreeKeys(path.slice(0, -1));
          setSidebarSelectedKeys([targetKey]);
          selectedNodesRef.current = targetNode ? [targetNode] : [];
          const connectionId = String(request.connectionId || activeContext?.connectionId || activeTab?.connectionId || '').trim();
          const dbName = String(request.dbName || activeContext?.dbName || activeTab?.dbName || '').trim();
          if (connectionId) {
              setActiveContext({ connectionId, dbName });
              publishTitlebarSelection(
                  resolveSidebarSelectionContext(targetNode)
                  || {
                      connectionId,
                      dbName,
                      sidebarStateKey: connectionId,
                  },
                  targetKey,
              );
          }
          scrollSidebarTreeToKey(targetKey, 'center');
          return;
      }

      if (request.objectGroup === 'savedQueries') {
          const target = resolveSidebarLocateTarget(request, { groupBySchema: false });
          const path = findSidebarNodePathForLocate(treeDataRef.current as SidebarLocateTreeNodeLike[], target);
          if (!path) {
              message.warning(t('sidebar.message.locate_saved_query_not_found', {
                  name: request.savedQueryName || request.savedQueryId,
              }));
              return;
          }
          const targetKey = path[path.length - 1];
          const targetNode = findTreeNodeByKey(treeDataRef.current, targetKey);
          setSearchValue('');
          setV2ExplorerFilter('all');
          mergeExpandedTreeKeys(path.slice(0, -1));
          setSidebarSelectedKeys([targetKey]);
          selectedNodesRef.current = targetNode ? [targetNode] : [];
          const connectionId = String(request.connectionId || activeContext?.connectionId || activeTab?.connectionId || '').trim();
          const dbName = String(request.dbName || activeContext?.dbName || activeTab?.dbName || '').trim();
          if (connectionId) {
              setActiveContext({ connectionId, dbName });
              publishTitlebarSelection(
                  resolveSidebarSelectionContext(targetNode)
                  || {
                      connectionId,
                      dbName,
                      sidebarStateKey: connectionId,
                  },
                  targetKey,
              );
          }
          scrollSidebarTreeToKey(targetKey, 'center');
          return;
      }

      const conn = connections.find(item => item.id === request.connectionId);
      if (!conn) {
          message.warning(t('sidebar.message.locate_connection_not_found_for_object'));
          return;
      }

      const target = resolveSidebarLocateTarget(request, {
          groupBySchema: shouldHideSchemaPrefix(conn),
      });
      const objectLabel = request.objectGroup === 'materializedViews'
          ? t('sidebar.locate.object.materialized_view')
          : request.objectGroup === 'views'
              ? t('sidebar.locate.object.view')
              : request.objectGroup === 'triggers'
                  ? t('sidebar.locate.object.trigger')
                  : request.objectGroup === 'routines'
                      ? t('sidebar.locate.object.routine')
                      : t('sidebar.locate.object.table');

      setSearchValue('');
      setV2ExplorerFilter('all');
      const outcome = await runSidebarLocateDatabaseObject({
          request,
          target,
          objectLabel,
          getTree: () => treeDataRef.current as SidebarLocateTreeNodeLike[],
          findNode: (key) => findTreeNodeByKey(treeDataRef.current, key),
          mergeExpandedTreeKeys,
          revealNode: (key, node, stage) => {
              setSidebarSelectedKeys([key]);
              selectedNodesRef.current = node ? [node] : [];
              if (stage === 'connection') {
                  clearStaleHostStateOnSelection(node);
              }
              setActiveContext({
                  connectionId: request.connectionId,
                  dbName: request.dbName,
                  ...(stage === 'object'
                      ? {
                          tableName: resolveSidebarTitlebarObjectName(node) || request.tableName,
                          ...buildOptionalSchemaContext(node?.dataRef?.schemaName || request.schemaName),
                      }
                      : {}),
              });
              publishTitlebarSelection(
                  resolveSidebarSelectionContext(node)
                  || {
                      connectionId: request.connectionId,
                      dbName: request.dbName,
                      ...(stage === 'object' ? { tableName: request.tableName } : {}),
                      sidebarStateKey: request.connectionId,
                  },
                  key,
              );
              scrollSidebarTreeToKey(key, stage === 'object' ? 'center' : 'nearest');
          },
          loadDatabases,
          loadTables,
          isLoadPending: (loadKey) => loadingNodesRef.current.has(loadKey),
      });
      if (outcome.status === 'failed') {
          const notify = outcome.message.level === 'info' ? message.info : message.warning;
          notify(t(outcome.message.key, outcome.message.params));
      }
  };

  const handleLocateActiveTabInSidebar = () => {
      const state = useStore.getState();
      const liveTab = state.activeTabId
          ? state.tabs.find((tab) => tab.id === state.activeTabId) || null
          : null;
      const liveHasConnection = Boolean(
          liveTab?.connectionId
          && state.connections.some((connection) => connection.id === liveTab.connectionId),
      );
      const resolvedLocateAction = activeTabLocateAction.kind !== 'unavailable'
          ? activeTabLocateAction
          : resolveSidebarActiveTabLocateAction({ tab: liveTab, hasConnection: liveHasConnection });
      if (resolvedLocateAction.kind === 'object') {
          void locateObjectInSidebar(resolvedLocateAction.request).catch((error: unknown) => {
              console.error('GoNavi sidebar locate failed', error);
              message.error(t('sidebar.message.locate_failed', { detail: describeSidebarLocateFailure(error) }));
          });
          return;
      }
      if (resolvedLocateAction.kind === 'query-line-table') {
          dispatchSidebarActiveQueryTableLocate(resolvedLocateAction);
          return;
      }
      message.warning(t('sidebar.message.locate_current_table_unavailable'));
  };

  useEffect(() => {
      locateObjectInSidebarRef.current = locateObjectInSidebar;
  });

  useEffect(() => {
      const handleLocateSidebarObject = (event: Event) => {
          void locateObjectInSidebarRef.current((event as CustomEvent).detail);
      };
      window.addEventListener('gonavi:locate-sidebar-object', handleLocateSidebarObject as EventListener);
      return () => {
          window.removeEventListener('gonavi:locate-sidebar-object', handleLocateSidebarObject as EventListener);
      };
  }, []);

  const findDatabaseNodeForRefresh = (
      connectionId: string,
      dbName: string,
  ) => {
      const exact = findTreeNodeByKeyRef.current(treeDataRef.current, `${connectionId}-${dbName}`);
      if (exact) return exact;
      const connectionNode = findTreeNodeByKeyRef.current(treeDataRef.current, connectionId);
      if (!connectionNode?.children?.length) return null;
      const targetLower = dbName.toLowerCase();
      return connectionNode.children.find((child) => (
          child.type === 'database'
          && String(child.dataRef?.dbName || child.title || '').trim().toLowerCase() === targetLower
      )) || null;
  };

  const findSchemaNodeForRefresh = (
      dbNode: NonNullable<ReturnType<typeof findDatabaseNodeForRefresh>>,
      schemaName: string,
  ) => {
      const exact = findTreeNodeByKeyRef.current(
          treeDataRef.current,
          sidebarSchemaNodeKey(String(dbNode.key), schemaName),
      );
      if (exact) return exact;
      const targetLower = schemaName.toLowerCase();
      return (dbNode.children || []).find((child) => (
          child.type === 'object-group'
          && child.dataRef?.groupKey === 'schema'
          && String(child.dataRef?.schemaName || child.title || '').trim().toLowerCase() === targetLower
      )) || null;
  };

  const refreshDatabaseNodeTables = (
      dbNode: NonNullable<ReturnType<typeof findDatabaseNodeForRefresh>>,
      options: Partial<SidebarDatabaseRefreshRequest>,
  ) => {
      const schemaName = String(options.schemaName || '').trim();
      if (schemaName) {
          const schemaNode = findSchemaNodeForRefresh(dbNode, schemaName);
          if (schemaNode?.dataRef?.schemaLazy) {
              void loadTables(schemaNode, { ...options, ensureFresh: true });
              return;
          }
      }
      if (!options.schemaListChanged) {
          const loadedLazySchemas = (dbNode.children || []).filter((child) => (
              child.type === 'object-group'
              && child.dataRef?.groupKey === 'schema'
              && child.dataRef?.schemaLazy === true
              && child.dataRef?.schemaLoaded === true
          ));
          if (loadedLazySchemas.length > 0) {
              loadedLazySchemas.forEach((schemaNode) => {
                  void loadTables(schemaNode, { ...options, ensureFresh: true });
              });
              return;
          }
      }
      void loadTables(dbNode, { ...options, ensureFresh: true });
  };

  useEffect(() => {
      const handleSidebarTableCreated = (event: Event) => {
          const detail = (event as CustomEvent).detail || {};
          const connectionId = String(detail.connectionId || '').trim();
          const dbName = String(detail.dbName || '').trim();
          if (!connectionId || !dbName) return;
          const dbNode = findDatabaseNodeForRefresh(connectionId, dbName);
          if (dbNode) {
              refreshDatabaseNodeTables(dbNode, { schemaName: detail.schemaName });
          }
      };
      window.addEventListener('gonavi:sidebar-table-created', handleSidebarTableCreated as EventListener);
      return () => {
          window.removeEventListener('gonavi:sidebar-table-created', handleSidebarTableCreated as EventListener);
      };
  }, []);

  useEffect(() => {
      const handleSidebarDatabaseRefresh = (event: Event) => {
          const request = normalizeSidebarDatabaseRefreshRequest((event as CustomEvent).detail);
          if (!request) return;
          if (!request.dbName) {
              const connectionNode = findTreeNodeByKeyRef.current(
                  treeDataRef.current,
                  request.connectionId,
              );
              if (connectionNode) {
                  void refreshConnectionResourcesRef.current(connectionNode);
              }
              return;
          }
          const dbNode = findDatabaseNodeForRefresh(request.connectionId, request.dbName);
          if (dbNode) {
              refreshDatabaseNodeTables(dbNode, request);
          }
      };
      window.addEventListener(SIDEBAR_DATABASE_REFRESH_EVENT, handleSidebarDatabaseRefresh as EventListener);
      return () => {
          window.removeEventListener(SIDEBAR_DATABASE_REFRESH_EVENT, handleSidebarDatabaseRefresh as EventListener);
      };
  }, []);
  return {
    waitForSidebarLoadKey, locateObjectInSidebar, handleLocateActiveTabInSidebar,
  };
};

export type SidebarLocateApi = ReturnType<typeof useSidebarLocate>;
