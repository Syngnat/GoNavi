import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Menu } from 'antd';
import { resolveV2ConnectionProfileMenuProps } from './connectionProfileMenu';
import V2ActionMenuPopup from '../common/V2ActionMenuPopup';
import {
  V2DatabaseContextMenuView,
  V2ConnectionGroupContextMenuView,
  V2ConnectionContextMenuView,
  V2SchemaContextMenuView,
  V2TableContextMenuView,
  V2TableGroupContextMenuView,
  V2MultiTableContextMenuView,
  type V2MultiTableContextMenuActionKey,
  type V2DatabaseContextMenuActionKey,
  type V2ConnectionGroupContextMenuActionKey,
  type V2ConnectionContextMenuActionKey,
  type V2SchemaContextMenuActionKey,
  type V2TableContextMenuActionKey,
  type V2TableContextMenuStats,
  type V2TableGroupContextMenuActionKey,
} from '../V2TableContextMenu';
import type { SavedConnection } from '../../types';
import { t } from '../../i18n';
import { DBQuery } from '../../../wailsjs/go/app/App';
import { getCaseInsensitiveRawValue, getCaseInsensitiveValue, getMetadataDialect, splitQualifiedName, escapeSQLLiteral, parseSidebarTableRowCount } from './sidebarMetadataLoaders';
import { getDataSourceCapabilities } from '../../utils/dataSourceCapabilities';
import { filterPluginConnectionActions, type PluginConnectionActionEntry } from '../../plugins/connectionActions';
import type { PluginConnectionActionTarget } from './pluginConnectionActionMenu';
import { registryAllowsImport } from '../../utils/dataSourceRegistry';
import { isConnectionDataEditRestricted } from '../../utils/connectionReadOnly';
import { resolveConnectionHostSummary } from '../../utils/tabDisplay';
import { resolveConnectionIconType } from '../../utils/connectionVisual';
import { supportsDatabaseDefinition } from '../../utils/databaseDefinition';
import { resolveSidebarTreeMetaText } from './sidebarTreeMetaText';
import { formatSidebarRowCount } from './sidebarHelpers';
import { resolveMultiTableSelection } from './sidebarTableMultiSelect';
import { resolvePgTableStatsSql } from '../../utils/dataSourceRegistry/tableStats';
import { peekTableStatsServerVersion } from './sidebarTableStatsVersion';
import {
  isSidebarDatabasePinned,
  isSidebarTablePinned,
  type SidebarTreeNode as TreeNode,
  type V2RailConnectionGroup,
} from '../sidebarV2Utils';
import { getTableDataDangerActionMeta, supportsTableClearAction, supportsTableTruncateAction } from '../tableDataDangerActions';
import {
  SIDEBAR_CONTEXT_MENU_FALLBACK_HEIGHT,
  SIDEBAR_CONTEXT_MENU_FALLBACK_WIDTH,
  resolveSidebarContextMenuPosition,
} from '../sidebarCoreUtils';
import { isShortcutMatch, type ShortcutPlatform } from '../../utils/shortcuts';
import {
  normalizeSidebarDatabaseRefreshRequest,
  SIDEBAR_DATABASE_REFRESH_EVENT,
} from '../../utils/sidebarDatabaseRefresh';
import type { SidebarTreeLoadOptions } from './useSidebarTreeLoaders';

export type SidebarContextMenuState = {
  x: number;
  y: number;
  sourceX?: number;
  sourceY?: number;
  items: any;
  kind?: 'v2-table' | 'v2-database' | 'v2-schema' | 'v2-table-group' | 'v2-connection' | 'v2-connection-group' | 'v2-node';
  node?: any;
  rootClassName?: string;
  overlayStyle?: React.CSSProperties;
  maxHeight?: number;
};

export const buildSidebarNodeMenuProps = ({
  menu,
  portalRef,
  onClose,
}: {
  menu: SidebarContextMenuState;
  portalRef: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) => ({
  className: 'gn-v2-sidebar-node-menu',
  items: menu.items,
  selectable: false,
  onClick: onClose,
  getPopupContainer: () => portalRef.current || document.body,
});

export const SidebarNodeContextMenuContent: React.FC<{
  menu: SidebarContextMenuState;
  portalRef: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
}> = ({ menu, portalRef, onClose }) => (
  <V2ActionMenuPopup
    title={String(menu.node?.title || t('sidebar.context_menu.object_fallback'))}
    badge={String(menu.node?.type || 'OBJECT').toUpperCase()}
  >
    <Menu {...buildSidebarNodeMenuProps({ menu, portalRef, onClose })} />
  </V2ActionMenuPopup>
);

type SidebarV2ContextMenuOptions = {
  connections: SavedConnection[];
  connectionTags: Array<{ id: string; name: string; connectionIds: string[] }>;
  activeShortcutPlatform: ShortcutPlatform;
  flattenConnectionNodes: (nodes: TreeNode[]) => TreeNode[];
  v2TreeMetrics: {
    databaseTableCounts: Map<React.Key, number>;
    objectGroupCounts: Map<React.Key, number>;
  };
  tableSortPreference: Record<string, any>;
  pinnedSidebarTables: any[];
  pinnedSidebarDatabases: string[];
  /** 当前选中节点引用：右键表时判定是否处于多表选中态。 */
  selectedNodesRef: React.MutableRefObject<unknown[]>;
  getConnectionNodeForAction: (conn: SavedConnection) => TreeNode;
  buildRuntimeConfig: (conn: any, overrideDatabase?: string, clearDatabase?: boolean) => any;
  extractObjectName: (fullName: string) => string;
  isPostgresSchemaDialect: (dialect: string) => boolean;
  loadTables: (node: any, options?: SidebarTreeLoadOptions) => Promise<void>;
  getDatabaseNodeRef: (connRef: any, dbName: string) => any;
  handleExportSchemaSQL: (node: any, includeData: boolean) => Promise<void>;
  handleDeleteSchema: (node: any) => void;
  openRenameSchemaModal: (node: any) => void;
  openSchemaVisibilitySettings: (node: any) => void;
  supportsConnectionVisibility: (connection: SavedConnection) => boolean;
  resolveMessagePublishTarget: (node: any) => unknown;
  pluginConnectionActions?: PluginConnectionActionEntry[];
  runPluginConnectionAction?: (entry: PluginConnectionActionEntry, target: PluginConnectionActionTarget) => void;
  addSqlLog: (log: any) => void;
  handleV2TableContextMenuAction: (node: any, action: V2TableContextMenuActionKey) => void;
  handleV2MultiTableContextMenuAction: (nodes: any[], action: V2MultiTableContextMenuActionKey) => void;
  handleV2TableGroupContextMenuAction: (node: any, action: V2TableGroupContextMenuActionKey) => void;
  handleV2DatabaseContextMenuAction: (node: any, action: V2DatabaseContextMenuActionKey) => void;
  handleV2ConnectionContextMenuAction: (node: any, action: V2ConnectionContextMenuActionKey) => void;
  handleV2ConnectionGroupContextMenuAction: (group: V2RailConnectionGroup, action: V2ConnectionGroupContextMenuActionKey) => void;
};

export const handleSidebarV2ContextMenuShortcut = ({
  event,
  contextMenu,
  shortcutPlatform,
  onTableAction,
  onMultiTableAction,
  onClose,
  selectedNodes,
}: {
  event: KeyboardEvent;
  contextMenu: SidebarContextMenuState | null;
  shortcutPlatform: ShortcutPlatform;
  onTableAction: (node: any, action: V2TableContextMenuActionKey) => void;
  onMultiTableAction?: (nodes: any[], action: V2MultiTableContextMenuActionKey) => void;
  onClose: () => void;
  selectedNodes?: ReadonlyArray<any>;
}): boolean => {
  if (event.key === 'Escape') {
    onClose();
    return true;
  }
  if (event.defaultPrevented || contextMenu?.kind !== 'v2-table' || !contextMenu.node) {
    return false;
  }

  if (event.key === 'F2') {
    event.preventDefault();
    event.stopPropagation();
    onClose();
    const multiTableNodes = resolveMultiTableSelection(contextMenu.node, selectedNodes);
    if (multiTableNodes && onMultiTableAction) {
      onMultiTableAction(multiTableNodes, 'rename-table');
    } else {
      onTableAction(contextMenu.node, 'rename-table');
    }
    return true;
  }

  const copyShortcut = shortcutPlatform === 'mac' ? 'Meta+C' : 'Ctrl+C';
  if (!isShortcutMatch(event, copyShortcut)) {
    return false;
  }

  event.preventDefault();
  event.stopPropagation();
  onClose();
  onTableAction(contextMenu.node, 'copy-table-name');
  return true;
};

export const buildV2TableStatusSQL = ({
  conn,
  tableName,
  extractObjectName,
}: {
  conn: SavedConnection & { dbName?: string; tableName?: string; schemaName?: string };
  tableName: string;
  extractObjectName: (fullName: string) => string;
}): string => {
  const dialect = getMetadataDialect(conn);
  const dbName = String(conn?.dbName || '').trim();
  const objectName = extractObjectName(tableName);
  const schemaName = String(conn?.schemaName || splitQualifiedName(tableName).schemaName || '').trim();
  switch (dialect) {
      case 'mysql': {
          if (!dbName || !objectName) return '';
          return [
              'SELECT TABLE_ROWS AS table_rows, DATA_LENGTH AS data_length, INDEX_LENGTH AS index_length, ENGINE AS engine',
              'FROM information_schema.tables',
              `WHERE table_schema = '${escapeSQLLiteral(dbName)}'`,
              `AND table_name = '${escapeSQLLiteral(objectName)}'`,
              'LIMIT 1',
          ].join('\n');
      }
      case 'starrocks':
          return [
              'SELECT TABLE_ROWS AS table_rows, DATA_LENGTH AS data_length, INDEX_LENGTH AS index_length, ENGINE AS engine',
              'FROM information_schema.tables',
              `WHERE table_schema = '${escapeSQLLiteral(dbName)}'`,
              `AND table_name = '${escapeSQLLiteral(objectName)}'`,
              'LIMIT 1',
          ].join('\n');
      case 'postgres':
      case 'kingbase':
      case 'vastbase':
      case 'highgo':
      case 'opengauss':
      case 'gaussdb': {
          const schema = schemaName || 'public';
          const stats = resolvePgTableStatsSql(conn?.config?.type, peekTableStatsServerVersion(conn));
          return [
              `SELECT ${stats.rows} AS table_rows, ${stats.size} AS data_length, ${stats.indexSize} AS index_length, 'heap' AS engine`,
              'FROM pg_class c',
              'JOIN pg_namespace n ON n.oid = c.relnamespace',
              "WHERE c.relkind = 'r'",
              `AND n.nspname = '${escapeSQLLiteral(schema)}'`,
              `AND c.relname = '${escapeSQLLiteral(objectName)}'`,
              'LIMIT 1',
          ].join('\n');
      }
      case 'sqlserver': {
          const safeTable = tableName.replace(/'/g, "''");
          return [
              'SELECT SUM(p.rows) AS table_rows, SUM(a.total_pages) * 8 * 1024 AS data_length, SUM(a.used_pages) * 8 * 1024 AS index_length, NULL AS engine',
              'FROM sys.tables t',
              'JOIN sys.indexes i ON t.object_id = i.object_id',
              'JOIN sys.partitions p ON i.object_id = p.object_id AND i.index_id = p.index_id',
              'JOIN sys.allocation_units a ON p.partition_id = a.container_id',
              `WHERE t.object_id = OBJECT_ID('${safeTable}')`,
          ].join('\n');
      }
      case 'clickhouse':
          return [
              'SELECT total_rows AS table_rows, total_bytes AS data_length, 0 AS index_length, engine AS engine',
              'FROM system.tables',
              `WHERE database = '${escapeSQLLiteral(dbName)}'`,
              `AND name = '${escapeSQLLiteral(objectName)}'`,
              'LIMIT 1',
          ].join('\n');
      case 'oracle':
      case 'dm': {
          const owner = (schemaName || dbName || '').toUpperCase();
          return [
              'SELECT num_rows AS table_rows, 0 AS data_length, 0 AS index_length, NULL AS engine',
              'FROM all_tables',
              `WHERE owner = '${escapeSQLLiteral(owner)}'`,
              `AND table_name = '${escapeSQLLiteral(objectName.toUpperCase())}'`,
              'FETCH FIRST 1 ROWS ONLY',
          ].join('\n');
      }
      case 'sqlite':
      case 'duckdb':
          return `SELECT COUNT(*) AS table_rows, 0 AS data_length, 0 AS index_length, NULL AS engine FROM ${tableName}`;
      default:
          return '';
  }
};

export const useSidebarV2ContextMenu = ({
  connections,
  connectionTags,
  activeShortcutPlatform,
  flattenConnectionNodes,
  v2TreeMetrics,
  tableSortPreference,
  pinnedSidebarTables,
  pinnedSidebarDatabases,
  selectedNodesRef,
  getConnectionNodeForAction,
  buildRuntimeConfig,
  extractObjectName,
  isPostgresSchemaDialect,
  loadTables,
  getDatabaseNodeRef,
  handleExportSchemaSQL,
  handleDeleteSchema,
  openRenameSchemaModal,
  openSchemaVisibilitySettings,
  supportsConnectionVisibility,
  resolveMessagePublishTarget,
  pluginConnectionActions,
  runPluginConnectionAction,
  addSqlLog,
  handleV2TableContextMenuAction,
  handleV2MultiTableContextMenuAction,
  handleV2TableGroupContextMenuAction,
  handleV2DatabaseContextMenuAction,
  handleV2ConnectionContextMenuAction,
  handleV2ConnectionGroupContextMenuAction,
}: SidebarV2ContextMenuOptions) => {
  const [contextMenu, setContextMenu] = useState<SidebarContextMenuState | null>(null);
  const contextMenuPortalRef = useRef<HTMLDivElement | null>(null);
  const lastSidebarPointerDownRef = useRef(false);
  const [v2TableContextMenuStats, setV2TableContextMenuStats] = useState<Record<string, V2TableContextMenuStats>>({});

  useEffect(() => {
      const invalidateDatabaseStats = (event: Event) => {
          const request = normalizeSidebarDatabaseRefreshRequest((event as CustomEvent).detail);
          if (!request) return;
          const keyPrefix = request.dbName
              ? `${request.connectionId}::${request.dbName}::`
              : `${request.connectionId}::`;
          setV2TableContextMenuStats((current) => {
              const staleKeys = Object.keys(current).filter((key) => key.startsWith(keyPrefix));
              if (staleKeys.length === 0) return current;
              const next = { ...current };
              staleKeys.forEach((key) => delete next[key]);
              return next;
          });
      };
      window.addEventListener(SIDEBAR_DATABASE_REFRESH_EVENT, invalidateDatabaseStats as EventListener);
      return () => {
          window.removeEventListener(SIDEBAR_DATABASE_REFRESH_EVENT, invalidateDatabaseStats as EventListener);
      };
  }, []);

  const openV2ConnectionContextMenu = (
      event: React.MouseEvent,
      connOrNode: SavedConnection | TreeNode,
  ) => {
      event.preventDefault();
      event.stopPropagation();
      const node = (connOrNode as TreeNode).type === 'connection'
          ? connOrNode as TreeNode
          : getConnectionNodeForAction(connOrNode as SavedConnection);
      if (!node?.key || !node?.dataRef) return;
      const position = resolveSidebarContextMenuPosition(event.clientX, event.clientY);
      setContextMenu({
          x: position.x,
          y: position.y,
          sourceX: event.clientX,
          sourceY: event.clientY,
          items: [],
          kind: 'v2-connection',
          node,
          rootClassName: 'gn-v2-table-context-menu-popup',
          overlayStyle: { width: 264, maxWidth: 'calc(100vw - 24px)' },
          maxHeight: position.maxHeight,
      });
  };

  // The per-node-kind rules live in `sidebarTreeMetaText`, where they are unit
  // testable; this hook only supplies the sidebar's live data.
  const getV2TreeMetaText = (node: any): string => resolveSidebarTreeMetaText(node, {
      countTagConnections: () => flattenConnectionNodes(node?.children || []).length,
      countObjectGroupObjects: () => v2TreeMetrics.objectGroupCounts.get(node?.key) || 0,
      formatRowCount: formatSidebarRowCount,
  });

  const getV2TableContextMenuStatsKey = (node: any): string => {
      const id = String(node?.dataRef?.id || '');
      const dbName = String(node?.dataRef?.dbName || '');
      const tableName = String(node?.dataRef?.tableName || node?.title || '');
      return `${id}::${dbName}::${tableName}`;
  };

  const readNumericMetadataValue = (row: Record<string, any>, keys: string[]): number | undefined => {
      const value = getCaseInsensitiveRawValue(row, keys);
      if (value === undefined || value === null || value === '') return undefined;
      const normalized = Number(String(value).replace(/,/g, ''));
      return Number.isFinite(normalized) ? normalized : undefined;
  };

  const buildTableStatusSQLForNode = (node: any): string => {
      const conn = node.dataRef as SavedConnection & { dbName?: string; tableName?: string; schemaName?: string };
      const tableName = String(conn?.tableName || node?.title || '').trim();
      return buildV2TableStatusSQL({ conn, tableName, extractObjectName });
  };

  const renderV2MultiTableContextMenu = (nodes: any[]) => {
      const configs = nodes.map((node) => node?.dataRef?.config).filter(Boolean);
      const supportsTruncate = configs.length > 0 && configs.every((config) => supportsTableTruncateAction(config?.type, config?.driver));
      const supportsClear = configs.length > 0 && configs.every((config) => supportsTableClearAction(config?.type, config?.driver) && !isConnectionDataEditRestricted(config));
      const supportsBatchTables = configs.length > 0 && configs.every((config) => (
          getDataSourceCapabilities(config).supportsSqlQueryExport
      ));
      return (
          <V2MultiTableContextMenuView
              tableNames={nodes.map((node) => String(node?.dataRef?.tableName || node?.title || '').trim()).filter(Boolean)}
              supportsTruncate={supportsTruncate}
              supportsClear={supportsClear}
              supportsBatchTables={supportsBatchTables}
              onAction={(action) => {
                  setContextMenu(null);
                  handleV2MultiTableContextMenuAction(nodes, action);
              }}
          />
      );
  };

  const renderV2TableContextMenu = (node: any) => {
      // 多表选中态落在其中一张表上：换用只含批量动作的多表菜单。
      const multiNodes = resolveMultiTableSelection(node, selectedNodesRef.current as any[]);
      if (multiNodes) {
          return renderV2MultiTableContextMenu(multiNodes as any[]);
      }
      const tableName = String(node?.dataRef?.tableName || node?.title || '').trim();
      const statsKey = getV2TableContextMenuStatsKey(node);
      const stats = v2TableContextMenuStats[statsKey];
      const isStarRocks = getMetadataDialect(node.dataRef as SavedConnection) === 'starrocks';
      const dataSourceCapabilities = getDataSourceCapabilities(node.dataRef?.config);
      const supportsCopyTable = dataSourceCapabilities.supportsCopyTable;
      const supportsClear = supportsTableClearAction(
          node.dataRef?.config?.type,
          node.dataRef?.config?.driver,
      ) && !isConnectionDataEditRestricted(node.dataRef?.config);
      const supportsMessagePublish = Boolean(resolveMessagePublishTarget(node));
      const isPinned = isSidebarTablePinned(
          pinnedSidebarTables,
          String(node?.dataRef?.id || ''),
          String(node?.dataRef?.dbName || ''),
          tableName,
          String(node?.dataRef?.schemaName || ''),
      );
      return (
          <V2TableContextMenuView
              tableName={tableName}
              shortcutPlatform={activeShortcutPlatform}
              stats={stats}
              isPinned={isPinned}
              supportsTruncate={supportsTableTruncateAction(node.dataRef?.config?.type, node.dataRef?.config?.driver)}
              supportsClear={supportsClear}
              supportsCopyTable={supportsCopyTable}
              supportsStarRocksRollup={isStarRocks}
              supportsMessagePublish={supportsMessagePublish}
              supportsBatchTables={dataSourceCapabilities.supportsSqlQueryExport}
              supportsSqlExport={dataSourceCapabilities.supportsSqlQueryExport}
              supportsMockData={dataSourceCapabilities.supportsMockData}
              pluginActions={buildPluginActions(node, 'collection')}
              onAction={(action) => {
                  setContextMenu(null);
                  handleV2TableContextMenuAction(node, action);
              }}
          />
      );
  };

  const renderV2TableGroupContextMenu = (node: any) => {
      const groupData = node.dataRef || {};
      const sortPreferenceKey = `${groupData.id}-${groupData.dbName}`;
      const currentSort = tableSortPreference[sortPreferenceKey] || 'name';
      return (
          <V2TableGroupContextMenuView
              shortcutPlatform={activeShortcutPlatform}
              dbName={String(groupData.dbName || '')}
              count={Array.isArray(node.children) ? node.children.length : 0}
              currentSort={currentSort}
              onAction={(action) => {
                  setContextMenu(null);
                  handleV2TableGroupContextMenuAction(node, action);
              }}
          />
      );
  };

  const buildPluginActions = (node: any, scope: 'connection' | 'database' | 'collection') =>
      filterPluginConnectionActions(pluginConnectionActions ?? [], String(node.dataRef?.config?.type || ''), scope)
          .map((entry) => ({
              key: `plugin-connection-action:${entry.pluginID}:${entry.action.id}`,
              title: entry.action.title,
              onSelect: () => {
                  setContextMenu(null);
                  runPluginConnectionAction?.(entry, {
                      connectionId: String(node.dataRef?.id || node.key || ''),
                      database: scope === 'connection' ? undefined : String(node.dataRef?.dbName || node.title || ''),
                      collection: scope === 'collection' ? String(node.dataRef?.tableName || '') : undefined,
                  });
              },
          }));

  const renderV2DatabaseContextMenu = (node: any) => {
      const dialect = getMetadataDialect(node.dataRef as SavedConnection);
      const capabilities = getDataSourceCapabilities((node.dataRef as SavedConnection)?.config);
      const dbName = String(node.dataRef?.dbName || node.title || '');
      const isPinned = isSidebarDatabasePinned(
          pinnedSidebarDatabases,
          String(node.dataRef?.id || ''),
          dbName,
      );
      return (
          <V2DatabaseContextMenuView
              dbName={dbName}
              shortcutPlatform={activeShortcutPlatform}
              dialect={dialect}
              supportsSchemaActions={isPostgresSchemaDialect(dialect)}
              supportsSchemaVisibility={capabilities.supportsSecondarySchemaVisibility}
              supportsStarRocksActions={dialect === 'starrocks'}
              supportsRenameDatabase={capabilities.supportsRenameDatabase}
              supportsDropDatabase={capabilities.supportsDropDatabase}
              supportsBatchWorkbench={capabilities.supportsSqlQueryExport}
              supportsRunSqlFile={registryAllowsImport((node.dataRef as SavedConnection)?.config?.type, 'sqlFile')}
              supportsCreateDatabaseDdl={supportsDatabaseDefinition(dialect)}
              isPinned={isPinned}
              pluginActions={buildPluginActions(node, 'database')}
              onAction={(action) => {
                  setContextMenu(null);
                  if (action === 'schema-visibility') {
                      openSchemaVisibilitySettings(node);
                      return;
                  }
                  handleV2DatabaseContextMenuAction(node, action);
              }}
          />
      );
  };

  const handleV2SchemaContextMenuAction = (node: any, action: V2SchemaContextMenuActionKey) => {
      switch (action) {
          case 'new-query':
              handleV2DatabaseContextMenuAction(node, 'new-query');
              return;
          case 'rename-schema':
              openRenameSchemaModal(node);
              return;
          case 'refresh-schema':
              void loadTables(
                  getDatabaseNodeRef(node?.dataRef, String(node?.dataRef?.dbName || '').trim()),
                  { ensureFresh: true },
              );
              return;
          case 'export-schema':
              void handleExportSchemaSQL(node, false);
              return;
          case 'backup-schema-sql':
              void handleExportSchemaSQL(node, true);
              return;
          case 'drop-schema':
              handleDeleteSchema(node);
              return;
          default:
              return;
      }
  };

  const renderV2SchemaContextMenu = (node: any) => (
      <V2SchemaContextMenuView
          dbName={String(node?.dataRef?.dbName || '')}
          schemaName={String(node?.dataRef?.schemaName || node?.title || '')}
          shortcutPlatform={activeShortcutPlatform}
          onAction={(action) => {
              setContextMenu(null);
              handleV2SchemaContextMenuAction(node, action);
          }}
      />
  );

  const renderV2ConnectionContextMenu = (node: any) => {
      const conn = node.dataRef as SavedConnection;
      const capabilities = getDataSourceCapabilities(conn?.config);
      const isMessageQueue = ['mqtt', 'kafka', 'rocketmq', 'rabbitmq', 'pulsar'].includes(capabilities.type);
      const currentTagId = connectionTags.find((tag) => tag.connectionIds.includes(String(conn.id || node.key)))?.id || '';
      const profileMenuProps = resolveV2ConnectionProfileMenuProps(conn);
      return (
          <V2ConnectionContextMenuView
              connectionName={String(conn?.name || node.title || t('connection.unnamed'))}
              shortcutPlatform={activeShortcutPlatform}
              hostSummary={resolveConnectionHostSummary(conn?.config)}
              driverLabel={resolveConnectionIconType(conn)}
              isRedis={conn?.config?.type === 'redis'}
              supportsCreateIndex={capabilities.supportsCreateIndex}
              createIndexLabel={capabilities.supportsCreateIndex
                  ? t('query_editor.elasticsearch.templates.create_index')
                  : undefined}
              supportsCreateDatabase={capabilities.supportsCreateDatabase}
              supportsVisibility={supportsConnectionVisibility(conn)}
              supportsQueryEditor={capabilities.supportsQueryEditor}
              supportsRunSqlFile={registryAllowsImport(conn?.config?.type, 'sqlFile')}
              isMessageQueue={isMessageQueue}
              supportsMessagePublish={capabilities.supportsMessagePublish}
              supportsUserManagement={capabilities.supportsUserManagement}
              tags={connectionTags.map((tag) => ({ id: tag.id, name: tag.name, selected: tag.id === currentTagId }))}
              {...profileMenuProps}
              pluginActions={buildPluginActions(node, 'connection')}
              onAction={(action) => {
                  setContextMenu(null);
                  handleV2ConnectionContextMenuAction(node, action);
              }}
          />
      );
  };

  const renderV2ConnectionGroupContextMenu = (group: V2RailConnectionGroup) => (
      <V2ConnectionGroupContextMenuView
          groupName={group.name}
          count={group.connections.length}
          onAction={(action) => {
              setContextMenu(null);
              handleV2ConnectionGroupContextMenuAction(group, action);
          }}
      />
  );

  const renderV2SidebarContextMenuContent = (menu: SidebarContextMenuState) => {
      if (!menu.node) return null;
      if (menu.kind === 'v2-table') return renderV2TableContextMenu(menu.node);
      if (menu.kind === 'v2-database') return renderV2DatabaseContextMenu(menu.node);
      if (menu.kind === 'v2-schema') return renderV2SchemaContextMenu(menu.node);
      if (menu.kind === 'v2-table-group') return renderV2TableGroupContextMenu(menu.node);
      if (menu.kind === 'v2-connection') return renderV2ConnectionContextMenu(menu.node);
      if (menu.kind === 'v2-connection-group') return renderV2ConnectionGroupContextMenu(menu.node);
      if (menu.kind === 'v2-node') {
          return (
              <SidebarNodeContextMenuContent
                  menu={menu}
                  portalRef={contextMenuPortalRef}
                  onClose={() => setContextMenu(null)}
              />
          );
      }
      return null;
  };

  useEffect(() => {
      if (!contextMenu?.kind) return;
      const onPointerDown = (event: MouseEvent) => {
          const target = event.target instanceof Node ? event.target : null;
          if (target && contextMenuPortalRef.current?.contains(target)) return;
          if ((target as Element | null)?.closest?.('[data-v2-profile-submenu="true"]')) return;
          setContextMenu(null);
      };
      const onKeyDown = (event: KeyboardEvent) => {
          handleSidebarV2ContextMenuShortcut({
              event,
              contextMenu,
              shortcutPlatform: activeShortcutPlatform,
              onTableAction: handleV2TableContextMenuAction,
              onMultiTableAction: handleV2MultiTableContextMenuAction,
              onClose: () => setContextMenu(null),
              selectedNodes: selectedNodesRef.current,
          });
      };
      document.addEventListener('mousedown', onPointerDown);
      document.addEventListener('keydown', onKeyDown, true);
      return () => {
          document.removeEventListener('mousedown', onPointerDown);
          document.removeEventListener('keydown', onKeyDown, true);
      };
  }, [
      activeShortcutPlatform,
      contextMenu,
      handleV2MultiTableContextMenuAction,
      handleV2TableContextMenuAction,
      selectedNodesRef,
  ]);

  useEffect(() => {
      const onPointerDown = (event: MouseEvent) => {
          lastSidebarPointerDownRef.current = Boolean(
              (event.target as Element | null)?.closest?.('[data-sidebar-tree-panel="true"]'),
          );
      };
      const onKeyDown = (event: KeyboardEvent) => {
          if (event.defaultPrevented || event.key !== 'F2' || contextMenu) return;
          const target = event.target as HTMLElement | null;
          const activeElement = typeof document !== 'undefined'
              ? document.activeElement as HTMLElement | null
              : null;
          const isSidebarTarget = Boolean(
              lastSidebarPointerDownRef.current
              || target?.closest?.('[data-sidebar-tree-panel="true"]')
              || activeElement?.closest?.('[data-sidebar-tree-panel="true"]'),
          );
          if (!isSidebarTarget) return;
          const isEditableTarget = Boolean(
              target?.closest?.('input, textarea, select, [contenteditable="true"]')
              || activeElement?.closest?.('input, textarea, select, [contenteditable="true"]'),
          );
          if (isEditableTarget) return;
          const selectedNodes = (Array.isArray(selectedNodesRef.current) ? selectedNodesRef.current : [])
              .filter(Boolean);
          const selectedTableNodes = selectedNodes.filter((node) => (
              (node as { type?: string })?.type === 'table'
          )) as any[];
          if (selectedTableNodes.length === 0 || selectedTableNodes.length !== selectedNodes.length) return;
          event.preventDefault();
          event.stopPropagation();
          if (selectedTableNodes.length === 1) {
              handleV2TableContextMenuAction(selectedTableNodes[0], 'rename-table');
          } else {
              handleV2MultiTableContextMenuAction(selectedTableNodes, 'rename-table');
          }
      };
      document.addEventListener('mousedown', onPointerDown, true);
      document.addEventListener('keydown', onKeyDown, true);
      return () => {
          document.removeEventListener('mousedown', onPointerDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
      };
  }, [
      contextMenu,
      handleV2MultiTableContextMenuAction,
      handleV2TableContextMenuAction,
      selectedNodesRef,
  ]);

  useEffect(() => {
      if (!contextMenu?.kind) return;
      const frame = requestAnimationFrame(() => {
          const portal = contextMenuPortalRef.current;
          if (!portal) return;
          const rect = portal.getBoundingClientRect();
          const content = portal.querySelector('.gn-v2-table-context-menu') as HTMLElement | null;
          const measuredHeight = Math.max(rect.height, content?.scrollHeight || 0);
          const position = resolveSidebarContextMenuPosition(contextMenu.sourceX ?? contextMenu.x, contextMenu.sourceY ?? contextMenu.y, {
              width: rect.width || SIDEBAR_CONTEXT_MENU_FALLBACK_WIDTH,
              height: measuredHeight || SIDEBAR_CONTEXT_MENU_FALLBACK_HEIGHT,
          });
          setContextMenu(prev => {
              if (!prev?.kind) return prev;
              if (prev.x === position.x && prev.y === position.y && prev.maxHeight === position.maxHeight) return prev;
              return { ...prev, x: position.x, y: position.y, maxHeight: position.maxHeight };
          });
      });
      return () => cancelAnimationFrame(frame);
  }, [contextMenu?.kind, contextMenu?.x, contextMenu?.y]);

  const fetchV2TableContextMenuStats = async (node: any) => {
      const statsKey = getV2TableContextMenuStatsKey(node);
      if (!statsKey || v2TableContextMenuStats[statsKey]?.loading) return;
      const sql = buildTableStatusSQLForNode(node);
      if (!sql) {
          setV2TableContextMenuStats(prev => ({ ...prev, [statsKey]: { unavailable: true } }));
          return;
      }

      setV2TableContextMenuStats(prev => ({ ...prev, [statsKey]: { ...prev[statsKey], loading: true } }));
      const startTime = Date.now();
      try {
          const conn = node.dataRef;
          const res = await DBQuery(buildRuntimeConfig(conn, conn.dbName) as any, conn.dbName || '', sql);
          if (!res.success || !Array.isArray(res.data) || res.data.length === 0) {
              setV2TableContextMenuStats(prev => ({ ...prev, [statsKey]: { unavailable: true } }));
              return;
          }
          const row = res.data[0] as Record<string, any>;
          setV2TableContextMenuStats(prev => ({
              ...prev,
              [statsKey]: {
                  rowCount: parseSidebarTableRowCount(row, conn as SavedConnection),
                  dataLength: readNumericMetadataValue(row, ['data_length', 'DATA_LENGTH', 'total_bytes']),
                  indexLength: readNumericMetadataValue(row, ['index_length', 'INDEX_LENGTH']),
                  engine: getCaseInsensitiveValue(row, ['engine', 'ENGINE']),
              },
          }));
          addSqlLog({
              id: `${Date.now()}-table-stats`,
              timestamp: Date.now(),
              sql,
              status: 'success',
              duration: Date.now() - startTime,
              dbName: conn.dbName,
          });
      } catch (error: any) {
          setV2TableContextMenuStats(prev => ({ ...prev, [statsKey]: { unavailable: true } }));
          addSqlLog({
              id: `${Date.now()}-table-stats-error`,
              timestamp: Date.now(),
              sql,
              status: 'error',
              duration: Date.now() - startTime,
              message: error?.message || String(error),
              dbName: node?.dataRef?.dbName,
          });
      }
  };

  const refreshV2TableContextMenuStats = (node: any) => {
      const statsKey = getV2TableContextMenuStatsKey(node);
      setV2TableContextMenuStats(prev => ({ ...prev, [statsKey]: { loading: true } }));
      void fetchV2TableContextMenuStats(node);
  };


  return {
      contextMenu,
      setContextMenu,
      contextMenuPortalRef,
      openV2ConnectionContextMenu,
      getV2TreeMetaText,
      renderV2SidebarContextMenuContent,
      fetchV2TableContextMenuStats,
      refreshV2TableContextMenuStats,
  };
};
