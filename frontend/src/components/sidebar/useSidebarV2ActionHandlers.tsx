import { openPreferencePage } from '../settings/preferences/preferencePages';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { message } from 'antd';
import type { FormInstance } from 'antd/es/form';

import Modal from '../common/ResizableDraggableModal';
import { t } from '../../i18n';
import type { ConnectionTag, SavedConnection } from '../../types';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { resolveConnectionAccentColor, resolveConnectionIconType } from '../../utils/connectionVisual';
import { getDataSourceCapabilities } from '../../utils/dataSourceCapabilities';
import { isConnectionDataEditRestricted } from '../../utils/connectionReadOnly';
import { buildElasticsearchConsoleTemplates } from '../../utils/elasticsearchConsole';
import { buildUserManagementWorkbenchTab } from '../../utils/userManagementTab';
import { buildMockDataWorkbenchTab } from '../../utils/mockDataTab';
import { buildDatabaseErDiagramTab } from '../../utils/erDiagramTab';
import { openObjectOverview } from '../objectOverview/objectOverviewActions';
import {
  buildTableSelectQuery,
  isElasticsearchDbType,
  resolveTableSelectQuery,
} from '../../utils/objectQueryTemplates';
import { DBReleaseConnection } from '../../../wailsjs/go/app/App';
import { updateSidebarDatabasePinKeys } from '../../store';
import { syncLoadedSidebarTablePins } from './sidebarTablePinRefresh';
import { resolveSidebarTableGroupRefreshTarget } from './sidebarTableGroupRefresh';
import type { SidebarTableSortPreference } from '../../utils/sidebarTreeOrder';
import { getDbIcon } from '../DatabaseIcons';
import { getMetadataDialect } from './sidebarMetadataLoaders';
import {
  type V2DatabaseContextMenuActionKey,
  type V2ConnectionGroupContextMenuActionKey,
  type V2ConnectionContextMenuActionKey,
  type V2TableContextMenuActionKey,
  type V2TableGroupContextMenuActionKey,
} from '../V2TableContextMenu';
import {
  applySidebarDatabasePinning,
  buildV2SidebarDatabaseSectionedChildren,
  isSidebarDatabasePinned,
  isSidebarTablePinned,
  resolveSidebarNodeConnectionId,
  type SidebarConnectionState,
  type SidebarTreeNode as TreeNode,
  type V2RailConnectionGroup,
} from '../sidebarV2Utils';
import type { SidebarTreeLoadOptions } from './useSidebarTreeLoaders';
import { supportsTableClearAction } from '../tableDataDangerActions';
import { isElasticsearchFamilyType } from '../../utils/elasticsearchFamily';
import { buildSidebarDatabaseDefinitionTab } from './sidebarDatabaseDefinitionTab';
import { useSidebarConnectionProfiles } from './useSidebarConnectionProfiles';
import { openConnectionProfilesModal } from '../../utils/connectionProfiles';

type UseSidebarV2ActionHandlersArgs = {
  connections: SavedConnection[];
  expandedKeys?: React.Key[];
  connectionTags: ConnectionTag[];
  pinnedSidebarTables: any[];
  pinnedSidebarDatabases: string[];
  loadingNodesRef: MutableRefObject<Set<string>>;
  treeDataRef: MutableRefObject<TreeNode[]>;
  refreshConnectionResources: (node: any) => Promise<void>;
  invalidateConnectionLoads: (connectionId: string) => void;
  findTreeNodeByKeyRef: MutableRefObject<(nodes: TreeNode[], targetKey: React.Key) => TreeNode | null>;
  refreshV2TableContextMenuStatsRef: MutableRefObject<(node: any) => void | Promise<void>>;
  setConnectionStates: Dispatch<SetStateAction<Record<string, SidebarConnectionState>>>;
  setExpandedKeys: Dispatch<SetStateAction<React.Key[]>>;
  setLoadedKeys: Dispatch<SetStateAction<React.Key[]>>;
  setTargetConnection: Dispatch<SetStateAction<any>>;
  setIsCreateDbModalOpen: Dispatch<SetStateAction<boolean>>;
  setRenameDbTarget: Dispatch<SetStateAction<any>>;
  setIsRenameDbModalOpen: Dispatch<SetStateAction<boolean>>;
  setRenameTableTarget: Dispatch<SetStateAction<any>>;
  setIsRenameTableModalOpen: Dispatch<SetStateAction<boolean>>;
  setRenameViewTarget: Dispatch<SetStateAction<any>>;
  setIsCreateTagModalOpen: Dispatch<SetStateAction<boolean>>;
  renameDbForm: FormInstance;
  renameTableForm: FormInstance;
  createTagForm: FormInstance;
  addTab: (tab: any) => void;
  closeTabsByDatabase: (connectionId: string, dbName: string) => void;
  closeTabsByConnection: (connectionId: string) => void;
  removeConnection: (connectionId: string) => void;
  removeConnectionTag: (tagId: string) => void;
  moveConnectionToTag: (connectionId: string, tagId: string | null) => void;
  setSidebarTablePinned: (connectionId: string, dbName: string, tableName: string, schemaName: string, pinned: boolean) => void;
  setSidebarDatabasePinned: (connectionId: string, dbName: string, pinned: boolean) => void;
  setTableSortPreference: (connectionId: string, dbName: string, sortBy: SidebarTableSortPreference) => void;
  replaceTreeNodeChildren: (key: React.Key, children: TreeNode[] | undefined) => void;
  loadDatabases: (node: any, options?: SidebarTreeLoadOptions) => Promise<void>;
  loadTables: (node: any, options?: SidebarTreeLoadOptions) => Promise<void>;
  getDatabaseNodeRef: (connRef: any, dbName: string) => any;
  extractObjectName: (fullName: string) => string;
  openDesign: (node: any, initialTab: string, readOnly?: boolean) => void;
  openNewTableDesign: (node: any) => void;
  onDoubleClick: (event: any, node: any, options?: { forceAction?: 'open-data' | 'open-design' }) => void;
  openMessageQueueWorkbench: (node: any, action?: 'open' | 'consume' | 'publish') => void;
  openMessagePublishModal: (node: any) => void;
  openTableDdlInDesigner: (node: any) => void;
  openTableInERView: (node: any) => void;
  handleCopyTableName: (node: any) => Promise<void>;
  handleCopyTable: (node: any) => void;
  handleCopyDatabaseName: (node: any) => Promise<void>;
  handleCopyDatabase: (node: any) => Promise<void>;
  handleCopyStructure: (node: any) => Promise<void>;
  handleCopyTableAsInsert: (node: any) => Promise<void>;
  openCreateStarRocksRollup: (node: any) => void;
  handleExport: (node: any, options: { format: string; xlsxMaxRowsPerSheet?: number }) => Promise<void>;
  openExportDialog: (node: any) => Promise<void>;
  injectTablePromptToAI: (node: any, promptKind: 'explain' | 'query') => Promise<void>;
  handleTableDataDangerAction: (node: any, action: 'truncate' | 'clear') => Promise<void>;
  handleDeleteTable: (node: any) => void;
  openCreateSchemaModal: (node: any) => void;
  openCreateStarRocksMaterializedView: (node: any) => void;
  openCreateStarRocksExternalCatalog: (node: any) => void;
  handleExportDatabaseSQL: (node: any, includeData: boolean) => Promise<void>;
  openBatchTableWorkbench: (node?: any) => void;
  openBatchDatabaseWorkbench: (node?: any) => void;
  openBatchConnectionWorkbench: (node?: any) => void;
  handleRunSQLFile: (node: any) => void;
  handleDeleteDatabase: (node: any) => void;
  onCreateConnectionInGroup?: (targetTagId: string) => void;
  onEditConnection?: (conn: SavedConnection) => void;
  openConnectionVisibilitySettings: (conn: SavedConnection) => void;
  handleDuplicateConnection: (conn: SavedConnection) => Promise<void>;
  buildConnectionRootQueryTabTitle: () => string;
  buildConnectionRootRedisCommandTabTitle: (redisDbLabel?: string) => string;
  buildConnectionRootRedisMonitorTabTitle: (redisDbLabel?: string) => string;
};

export const useSidebarV2ActionHandlers = ({
  connections,
  expandedKeys,
  connectionTags,
  pinnedSidebarTables,
  pinnedSidebarDatabases,
  loadingNodesRef,
  treeDataRef,
  refreshConnectionResources,
  invalidateConnectionLoads,
  findTreeNodeByKeyRef,
  refreshV2TableContextMenuStatsRef,
  setConnectionStates,
  setExpandedKeys,
  setLoadedKeys,
  setTargetConnection,
  setIsCreateDbModalOpen,
  setRenameDbTarget,
  setIsRenameDbModalOpen,
  setRenameTableTarget,
  setIsRenameTableModalOpen,
  setRenameViewTarget,
  setIsCreateTagModalOpen,
  renameDbForm,
  renameTableForm,
  createTagForm,
  addTab,
  closeTabsByDatabase,
  closeTabsByConnection,
  removeConnection,
  removeConnectionTag,
  moveConnectionToTag,
  setSidebarTablePinned,
  setSidebarDatabasePinned,
  setTableSortPreference,
  replaceTreeNodeChildren,
  loadDatabases,
  loadTables,
  extractObjectName,
  openDesign,
  openNewTableDesign,
  onDoubleClick,
  openMessageQueueWorkbench,
  openMessagePublishModal,
  openTableDdlInDesigner,
  openTableInERView,
  handleCopyTableName,
  handleCopyTable,
  handleCopyDatabaseName,
  handleCopyDatabase,
  handleCopyStructure,
  handleCopyTableAsInsert,
  openCreateStarRocksRollup,
  handleExport,
  openExportDialog,
  injectTablePromptToAI,
  handleTableDataDangerAction,
  handleDeleteTable,
  openCreateSchemaModal,
  openCreateStarRocksMaterializedView,
  openCreateStarRocksExternalCatalog,
  handleExportDatabaseSQL,
  openBatchTableWorkbench,
  openBatchDatabaseWorkbench,
  openBatchConnectionWorkbench,
  handleRunSQLFile,
  handleDeleteDatabase,
  onCreateConnectionInGroup,
  onEditConnection,
  openConnectionVisibilitySettings,
  handleDuplicateConnection,
  buildConnectionRootQueryTabTitle,
  buildConnectionRootRedisCommandTabTitle,
  buildConnectionRootRedisMonitorTabTitle,
}: UseSidebarV2ActionHandlersArgs) => {
  const handleV2TableContextMenuAction = (node: any, action: V2TableContextMenuActionKey) => {
    switch (action) {
      case 'pin-table':
      case 'unpin-table': {
        toggleSidebarTablePinned(node, action === 'pin-table');
        return;
      }
      case 'open-data':
      case 'open-new-tab':
        onDoubleClick(null, node, { forceAction: 'open-data' });
        return;
      case 'design-table':
        openDesign(node, 'columns', false);
        return;
      case 'new-query': {
        void (async () => {
          const tableName = String(node.dataRef?.tableName || '').trim();
          const dbType = getMetadataDialect(node.dataRef as SavedConnection);
          const queryTemplate = await resolveTableSelectQuery({
            dbType,
            tableName,
            dbName: String(node.dataRef?.dbName || ''),
            connectionConfig: node.dataRef?.config,
          });
          addTab({
            id: `query-${Date.now()}`,
            title: t('query.new'),
            type: 'query',
            connectionId: node.dataRef.id,
            dbName: node.dataRef.dbName,
            schemaName: String(node.dataRef?.schemaName || '').trim() || undefined,
            query: queryTemplate,
          });
        })();
        return;
      }
      case 'publish-message':
        openMessagePublishModal(node);
        return;
      case 'view-ddl':
        openTableDdlInDesigner(node);
        return;
      case 'view-er':
        openTableInERView(node);
        return;
      case 'copy-table-name':
        void handleCopyTableName(node);
        return;
      case 'copy-structure':
        void handleCopyStructure(node);
        return;
      case 'copy-table':
        handleCopyTable(node);
        return;
      case 'copy-insert':
        void handleCopyTableAsInsert(node);
        return;
      case 'rename-table':
        setRenameTableTarget(node);
        renameTableForm.setFieldsValue({ newName: extractObjectName(node.dataRef?.tableName || node.title) });
        setIsRenameTableModalOpen(true);
        return;
      case 'new-rollup':
        openCreateStarRocksRollup(node);
        return;
      case 'backup-table':
        void handleExport(node, { format: 'sql' });
        return;
      case 'refresh-stats':
        refreshV2TableContextMenuStatsRef.current(node);
        return;
      case 'export-data':
        void openExportDialog(node);
        return;
      case 'batch-tables':
        openBatchTableWorkbench(node);
        return;
      case 'mock-data':
        addTab(buildMockDataWorkbenchTab({
          connectionId: String(node?.dataRef?.id || ''),
          dbName: node?.dataRef?.dbName,
          tableName: String(node?.dataRef?.tableName || node?.title || ''),
          schemaName: node?.dataRef?.schemaName,
        }));
        return;
      case 'ai-explain':
        void injectTablePromptToAI(node, 'explain');
        return;
      case 'ai-generate-query':
        void injectTablePromptToAI(node, 'query');
        return;
      case 'truncate-table':
        void handleTableDataDangerAction(node, 'truncate');
        return;
      case 'clear-table':
        if (
          !supportsTableClearAction(node.dataRef?.config?.type, node.dataRef?.config?.driver)
          || isConnectionDataEditRestricted(node.dataRef?.config)
        ) return;
        void handleTableDataDangerAction(node, 'clear');
        return;
      case 'drop-table':
        handleDeleteTable(node);
        return;
      default:
        return;
    }
  };

  const toggleSidebarTablePinned = (node: any, pinned?: boolean) => {
    const conn = node?.dataRef || {};
    const tableName = String(conn.tableName || node?.title || '').trim();
    const dbName = String(conn.dbName || '').trim();
    if (!conn.id || !dbName || !tableName) return;
    const currentlyPinned = isSidebarTablePinned(
      pinnedSidebarTables,
      String(conn.id || ''),
      dbName,
      tableName,
      String(conn.schemaName || ''),
    );
    const shouldPin = pinned ?? !currentlyPinned;
    setSidebarTablePinned(conn.id, dbName, tableName, conn.schemaName || '', shouldPin);
    // Schema-lazy engines drop expanded schema keys when the whole database reloads.
    syncLoadedSidebarTablePins(
      treeDataRef.current,
      { connectionId: String(conn.id), dbName },
      replaceTreeNodeChildren,
    );
    message.success(shouldPin ? t('sidebar.message.table_pinned') : t('sidebar.message.table_unpinned'));
  };

  const toggleSidebarDatabasePinned = (node: any, pinned?: boolean) => {
    const conn = node?.dataRef || {};
    const connectionId = String(conn.id || '').trim();
    const dbName = String(conn.dbName || node?.title || '').trim();
    if (!connectionId || !dbName) return;
    const currentlyPinned = isSidebarDatabasePinned(
      pinnedSidebarDatabases,
      connectionId,
      dbName,
    );
    const shouldPin = pinned ?? !currentlyPinned;
    const nextPinnedSidebarDatabases = updateSidebarDatabasePinKeys(
      pinnedSidebarDatabases,
      connectionId,
      dbName,
      shouldPin,
    );
    setSidebarDatabasePinned(connectionId, dbName, shouldPin);

    const connectionNode = findTreeNodeByKeyRef.current(treeDataRef.current, connectionId);
    if (connectionNode?.children?.length) {
      replaceTreeNodeChildren(
        connectionId,
        buildV2SidebarDatabaseSectionedChildren(
          connectionId,
          applySidebarDatabasePinning(
            connectionNode.children,
            { connectionId, pinnedSidebarDatabases: nextPinnedSidebarDatabases },
          ),
        ),
      );
    } else {
      const latestConnection = connections.find((candidate) => candidate.id === connectionId);
      void loadDatabases({ key: connectionId, dataRef: latestConnection || conn });
    }
    message.success(shouldPin
      ? t('sidebar.message.database_pinned')
      : t('sidebar.message.database_unpinned'));
  };

  const handleTableGroupSortAction = (node: any, sortBy: 'name' | 'frequency') => {
    const groupData = node.dataRef;
    setTableSortPreference(groupData.id, groupData.dbName, sortBy);
    const dbNode = {
      key: `${groupData.id}-${groupData.dbName}`,
      dataRef: groupData,
    };
    loadTables(dbNode, { ensureFresh: true });
  };

  const handleTableGroupRefreshAction = (node: any) => {
    const targetNode = resolveSidebarTableGroupRefreshTarget(node);
    if (!targetNode) return;
    void loadTables(targetNode, { ensureFresh: true });
  };

  const handleV2TableGroupContextMenuAction = (node: any, action: V2TableGroupContextMenuActionKey) => {
    switch (action) {
      case 'open-overview': {
        const groupData = node?.dataRef || {};
        const connectionId = resolveSidebarNodeConnectionId(
          node,
          connections.map((candidate) => candidate.id),
        ) || String(groupData.id || '').trim();
        openObjectOverview(addTab, 'tables', {
          connectionId,
          dbName: String(groupData.dbName || '').trim(),
          schemaName: String(groupData.schemaName || '').trim() || undefined,
        });
        return;
      }
      case 'new-table':
        openNewTableDesign(node);
        return;
      case 'view-er':
        openDatabaseErDiagram(node);
        return;
      case 'refresh':
        handleTableGroupRefreshAction(node);
        return;
      case 'sort-by-name':
        handleTableGroupSortAction(node, 'name');
        return;
      case 'sort-by-frequency':
        handleTableGroupSortAction(node, 'frequency');
        return;
      default:
        return;
    }
  };

  const closeDatabaseNode = (node: any) => {
    const dbConnId = String(node.dataRef?.id || '');
    const dbName = String(node.dataRef?.dbName || node.title || '').trim();
    loadingNodesRef.current.delete(`tables-${dbConnId}-${dbName}`);
    setConnectionStates(prev => {
      const next = { ...prev };
      delete next[node.key];
      return next;
    });
    setExpandedKeys(prev => prev.filter(k => k !== node.key && !k.toString().startsWith(`${node.key}-`)));
    setLoadedKeys(prev => prev.filter(k => k !== node.key && !k.toString().startsWith(`${node.key}-`)));
    replaceTreeNodeChildren(node.key, undefined);
    if (dbConnId && dbName) {
      closeTabsByDatabase(dbConnId, dbName);
    }
    message.success(t('sidebar.message.database_closed'));
  };

  const openDatabaseQuery = (node: any) => {
    const nodeConnectionId = resolveSidebarNodeConnectionId(
      node,
      connections.map((candidate) => candidate.id),
    );
    const connection = connections.find((candidate) => candidate.id === nodeConnectionId);
    if (!connection) {
      message.error(t('query_editor.message.connection_not_found'));
      return;
    }
    const dbName = String(node.dataRef?.dbName || node.title || '').trim();
    const schemaName = String(node.dataRef?.schemaName || '').trim();
    const dbType = getMetadataDialect(connection);
    addTab({
      id: `query-${Date.now()}`,
      title: t('sidebar.tab.new_query_database', { database: dbName }),
      type: 'query',
      connectionId: connection.id,
      dbName,
      schemaName: schemaName || undefined,
      query: isElasticsearchDbType(dbType)
        ? buildTableSelectQuery(dbType, dbName)
        : '',
    });
  };

  const openDatabaseDefinition = (node: any) => {
    const dbName = String(node?.dataRef?.dbName || node?.title || '').trim();
    const tab = buildSidebarDatabaseDefinitionTab({
      connectionId: String(node?.dataRef?.id || node?.key || '').trim(),
      dbName,
      nodeKey: String(node?.key || ''),
      title: t('sidebar.tab.database_definition', { name: dbName }),
    });
    if (tab) addTab(tab);
  };

  const openDatabaseErDiagram = (node: any) => {
    const nodeConnectionId = resolveSidebarNodeConnectionId(
      node,
      connections.map((candidate) => candidate.id),
    );
    const connection = connections.find((candidate) => candidate.id === nodeConnectionId);
    const connectionId = connection?.id || String(node?.dataRef?.id || '').trim();
    if (!connectionId) {
      message.error(t('query_editor.message.connection_not_found'));
      return;
    }
    const dbName = String(node?.dataRef?.dbName || (node?.type === 'database' ? node?.title : '') || '').trim();
    const schemaName = String(node?.dataRef?.schemaName || (node?.type === 'schema' ? node?.title : '') || '').trim();
    addTab(buildDatabaseErDiagramTab({
      connectionId,
      dbName,
      schemaName: schemaName || undefined,
    }));
  };

  const handleV2DatabaseContextMenuAction = (node: any, action: V2DatabaseContextMenuActionKey) => {
    switch (action) {
      case 'pin-database':
      case 'unpin-database':
        toggleSidebarDatabasePinned(node, action === 'pin-database');
        return;
      case 'copy-database-name':
        void handleCopyDatabaseName(node);
        return;
      case 'copy-database':
        void handleCopyDatabase(node);
        return;
      case 'view-create-database':
        openDatabaseDefinition(node);
        return;
      case 'view-er':
        openDatabaseErDiagram(node);
        return;
      case 'new-table':
        openNewTableDesign(node);
        return;
      case 'new-schema':
        openCreateSchemaModal(node);
        return;
      case 'new-materialized-view':
        openCreateStarRocksMaterializedView(node);
        return;
      case 'new-external-catalog':
        openCreateStarRocksExternalCatalog(node);
        return;
      case 'rename-db':
        setRenameDbTarget(node);
        renameDbForm.setFieldsValue({ newName: node.dataRef?.dbName || '' });
        setIsRenameDbModalOpen(true);
        return;
      case 'refresh':
        loadTables(node, { ensureFresh: true });
        return;
      case 'export-db-schema':
        void handleExportDatabaseSQL(node, false);
        return;
      case 'backup-db-sql':
        void handleExportDatabaseSQL(node, true);
        return;
      case 'batch-tables':
        openBatchTableWorkbench(node);
        return;
      case 'batch-databases':
        openBatchDatabaseWorkbench(node);
        return;
      case 'disconnect-db':
        closeDatabaseNode(node);
        return;
      case 'new-query':
        openDatabaseQuery(node);
        return;
      case 'run-sql':
        handleRunSQLFile(node);
        return;
      case 'drop-db':
        handleDeleteDatabase(node);
        return;
      default:
        return;
    }
  };

  const releaseConnectionResources = async (conn: SavedConnection | undefined) => {
    if (!conn?.config) return;
    const res = await DBReleaseConnection(buildRpcConnectionConfig(conn.config, { id: conn.id }) as any);
    if (res && res.success === false) {
      throw new Error(String(res.message || '').trim());
    }
  };

  const disconnectConnectionNode = async (node: any) => {
    const connKey = String(node?.key || node?.dataRef?.id || '');
    if (!connKey) return;
    const conn = (connections.find((item) => item.id === connKey) || node?.dataRef) as SavedConnection | undefined;
    invalidateConnectionLoads(connKey);
    Array.from(loadingNodesRef.current).forEach((loadingKey) => {
      if (loadingKey === `dbs-${connKey}` || loadingKey.startsWith(`tables-${connKey}-`)) {
        loadingNodesRef.current.delete(loadingKey);
      }
    });
    setConnectionStates(prev => {
      const next = { ...prev };
      Object.keys(next).forEach(k => {
        if (k === connKey || k.startsWith(`${connKey}-`)) {
          delete next[k];
        }
      });
      return next;
    });
    setExpandedKeys(prev => prev.filter(k => k !== connKey && !k.toString().startsWith(`${connKey}-`)));
    setLoadedKeys(prev => prev.filter(k => k !== connKey && !k.toString().startsWith(`${connKey}-`)));
    replaceTreeNodeChildren(connKey, undefined);
    closeTabsByConnection(connKey);
    try {
      await releaseConnectionResources(conn);
    } catch (error: any) {
      message.warning(String(error?.message || '').trim() || t('sidebar.message.connection_release_failed_from_sidebar'));
    }
    message.success(t('connection.sidebar.disconnect.success'));
  };

  const deleteConnectionNode = (node: any) => {
    Modal.confirm({
      title: t('connection.sidebar.delete.confirmTitle'),
      content: t('connection.sidebar.delete.confirmContent', { name: node.title }),
      onOk: async () => {
        const connId = String(node.key);
        const backendApp = (window as any).go?.app?.App;
        if (typeof backendApp?.DeleteConnection !== 'function') {
          message.error(t('connection.sidebar.delete.backendUnavailable'));
          throw new Error('DeleteConnection unavailable');
        }
        try {
          await backendApp.DeleteConnection(connId);
          invalidateConnectionLoads(connId);
          closeTabsByConnection(connId);
          removeConnection(connId);
          message.success(t('connection.sidebar.delete.success'));
        } catch (error: any) {
          message.error(error?.message || t('connection.sidebar.delete.failureFallback'));
          throw error;
        }
      },
    });
  };

  const createConnectionTreeNode = (conn: SavedConnection): TreeNode => ({
    title: conn.name,
    key: conn.id,
    icon: getDbIcon(resolveConnectionIconType(conn), resolveConnectionAccentColor(conn), 20),
    type: 'connection',
    dataRef: conn,
    isLeaf: false,
  });

  const getConnectionNodeForAction = (conn: SavedConnection): TreeNode => {
    return findTreeNodeByKeyRef.current(treeDataRef.current, conn.id) || createConnectionTreeNode(conn);
  };

  const { switchConnectionProfile } = useSidebarConnectionProfiles({
    connections,
    treeDataRef,
    expandedKeys,
    findTreeNodeByKeyRef,
    refreshConnectionResources,
    invalidateConnectionLoads,
    setConnectionStates,
    setLoadedKeys,
    replaceTreeNodeChildren,
    loadingNodesRef,
  });

  const handleV2ConnectionContextMenuAction = (node: any, action: V2ConnectionContextMenuActionKey) => {
    const connId = String(node?.key || node?.dataRef?.id || '');
    if (!connId) return;
    switch (action) {
      case 'sidebar-settings':
        openPreferencePage('sidebar-settings');
        return;
      case 'new-db': {
        const capabilities = getDataSourceCapabilities(node?.dataRef?.config);
        if (isElasticsearchFamilyType(capabilities.type)) {
          if (!capabilities.supportsCreateIndex) return;
          const query = buildElasticsearchConsoleTemplates('')
            .find((template) => template.id === 'create_index')?.source || '';
          addTab({
            id: `query-${Date.now()}`,
            title: buildConnectionRootQueryTabTitle(),
            type: 'query',
            connectionId: connId,
            dbName: undefined,
            query,
          });
          return;
        }
        setTargetConnection(node);
        setIsCreateDbModalOpen(true);
        return;
      }
      case 'refresh':
        void refreshConnectionResources(node);
        return;
      case 'visibility':
        openConnectionVisibilitySettings(node.dataRef as SavedConnection);
        return;
      case 'new-query':
        addTab({
          id: `query-${Date.now()}`,
          title: buildConnectionRootQueryTabTitle(),
          type: 'query',
          connectionId: connId,
          dbName: undefined,
          query: '',
        });
        return;
      case 'open-message-workbench':
        openMessageQueueWorkbench(node, 'open');
        return;
      case 'consume-messages':
        openMessageQueueWorkbench(node, 'consume');
        return;
      case 'publish-message':
        openMessagePublishModal(node);
        return;
      case 'open-sql-file':
        handleRunSQLFile(node);
        return;
      case 'new-command':
        addTab({
          id: `redis-cmd-${connId}-${Date.now()}`,
          title: buildConnectionRootRedisCommandTabTitle(),
          type: 'redis-command',
          connectionId: connId,
          redisDB: 0,
        });
        return;
      case 'open-monitor':
        addTab({
          id: `redis-monitor-${connId}-${Date.now()}`,
          title: buildConnectionRootRedisMonitorTabTitle(),
          type: 'redis-monitor',
          connectionId: connId,
          redisDB: 0,
        });
        return;
      case 'user-management':
        addTab(buildUserManagementWorkbenchTab(connId));
        return;
      case 'edit':
        if (onEditConnection) onEditConnection(node.dataRef);
        return;
      case 'manage-profiles':
        openConnectionProfilesModal(connId);
        return;
      case 'copy-connection':
        void handleDuplicateConnection(node.dataRef as SavedConnection);
        return;
      case 'batch-connections':
        openBatchConnectionWorkbench(node);
        return;
      case 'disconnect':
        void disconnectConnectionNode(node);
        return;
      case 'delete':
        deleteConnectionNode(node);
        return;
      case 'move-to-ungrouped':
        moveConnectionToTag(connId, null);
        return;
      default:
        if (action.startsWith('switch-profile:')) {
          const targetProfileId = action.slice('switch-profile:'.length);
          const targetConn = connections.find((item) => item.id === connId) || (node?.dataRef as SavedConnection);
          if (targetConn) {
            void switchConnectionProfile(targetConn, targetProfileId);
          }
          return;
        }
        if (action.startsWith('move-to-tag:')) {
          moveConnectionToTag(connId, action.slice('move-to-tag:'.length));
        }
    }
  };

  const handleV2ConnectionGroupContextMenuAction = (group: V2RailConnectionGroup, action: V2ConnectionGroupContextMenuActionKey) => {
    const tag = connectionTags.find((item) => item.id === group.id);
    if (!tag) return;
    if (action === 'new-connection') {
      onCreateConnectionInGroup?.(tag.id);
      return;
    }
    if (action === 'new-subgroup') {
      createTagForm.resetFields();
      createTagForm.setFieldsValue({
        parentTagId: tag.id,
        connectionIds: [],
      });
      setRenameViewTarget(null);
      setIsCreateTagModalOpen(true);
      return;
    }
    if (action === 'edit-group') {
      createTagForm.setFieldsValue({
        name: tag.name,
        parentTagId: tag.parentTagId,
        connectionIds: tag.connectionIds,
      });
      setRenameViewTarget({
        title: tag.name,
        key: `tag-${tag.id}`,
        type: 'tag',
        dataRef: tag,
      });
      setIsCreateTagModalOpen(true);
      return;
    }
    if (action === 'delete-group') {
      Modal.confirm({
        title: t('connection.sidebar.group.deleteConfirmTitle'),
        content: t('connection.sidebar.group.deleteConfirmContent', { name: tag.name }),
        onOk: () => {
          removeConnectionTag(tag.id);
        },
      });
    }
  };

  return {
    getConnectionNodeForAction,
    handleV2TableContextMenuAction,
    handleTableGroupSortAction,
    handleV2TableGroupContextMenuAction,
    handleV2DatabaseContextMenuAction,
    disconnectConnectionNode,
    deleteConnectionNode,
    handleV2ConnectionContextMenuAction,
    handleV2ConnectionGroupContextMenuAction,
  };
};
