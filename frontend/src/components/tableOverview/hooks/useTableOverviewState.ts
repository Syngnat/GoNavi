import React, { useState, useCallback, useRef, useDeferredValue, useMemo, useEffect } from 'react';
import { message } from 'antd';
import { useStore } from '../../../store';
import { getShortcutPlatform } from '../../../utils/shortcuts';
import { isMacLikePlatform } from '../../../utils/appearance';
import {
  type TableStatRow,
  type SortField,
  type SortOrder,
  type ViewMode,
  type OverviewContextMenuState,
  getMetadataDialect,
  isSchemaScopedTableOverviewDialect,
  parseTableStats,
  buildTableStatusSQL,
  buildDamengTableLiveStatsSQL,
  parseDamengTableLiveStats,
  mergeDamengTableLiveStats,
  buildMySQLTableUpdateTimesSQL,
  mergeMySQLTableUpdateTimes,
  parseMySQLTableUpdateTimes,
  usesTableListOverview,
  getTableOverviewDisplayName,
  isOverviewTablePinned,
  type OverviewTableSection,
  resolveOverviewContextMenuPosition,
  OVERVIEW_CONTEXT_MENU_WIDTH,
  OVERVIEW_CONTEXT_MENU_FALLBACK_HEIGHT,
} from '../tableOverviewModel';
import {
  TABLE_OVERVIEW_RENDER_BATCH_SIZE,
  buildTableOverviewSearchIndex,
  filterAndSortTableOverviewRows,
  prioritizePinnedTableOverviewRows,
  resolveTableOverviewVisibleRows,
} from '../../../utils/tableOverviewFilter';
import { getDataSourceCapabilities } from '../../../utils/dataSourceCapabilities';
import { ensureTableStatsServerVersion } from '../../sidebar/sidebarTableStatsVersion';
import { supportsTableClearAction } from '../../tableDataDangerActions';
import { isConnectionDataEditRestricted } from '../../../utils/connectionReadOnly';
import { useAutoFetchVisibility } from '../../../utils/autoFetchVisibility';
import {
  DBGetTables,
  DBRefreshTableStats,
  DBQuery,
  DBShowCreateTable,
} from '../../../../wailsjs/go/app/App';
import { buildRpcConnectionConfig } from '../../../utils/connectionRpcConfig';
import { buildMetadataDiscoveryScope, scopeMetadataQuery } from '../../../utils/metadataDiscoveryScope';
import { extractTableNameFromMetadataRow } from '../../../utils/tableMetadataRows';
import { t } from '../../../i18n';
import { resolveTableSelectQuery } from '../../../utils/objectQueryTemplates';
import { confirmProductionMutation } from '../../../utils/productionRiskConfirm';
import { confirmCopyTables } from '../../tableCopyAction';
import type { TableOverviewProps } from '../../TableOverview';
import {
  sanitizeTableOverviewCompactColumnWidths,
  sanitizeTableOverviewCompactColumns,
  type TableOverviewCompactColumn,
  type TableOverviewCompactColumnWidths,
} from '../../../utils/tableOverviewCompactColumns';
import { resolveConnectionHostSummary } from '../../../utils/tabDisplay';

const toWailsConnectionConfig = (
  rpcConfig: ReturnType<typeof buildRpcConnectionConfig>,
): Parameters<typeof DBQuery>[0] => rpcConfig as unknown as Parameters<typeof DBQuery>[0];

export interface UseTableOverviewStateInput {
  tab: TableOverviewProps['tab'];
}

export const useTableOverviewState = ({ tab }: UseTableOverviewStateInput) => {
  const connections = useStore(state => state.connections);
  const theme = useStore(state => state.theme);
  const appearance = useStore(state => state.appearance);
  const addTab = useStore(state => state.addTab);
  const setActiveContext = useStore(state => state.setActiveContext);
  const setAIPanelVisible = useStore(state => state.setAIPanelVisible);
  const addAIContext = useStore(state => state.addAIContext);
  const pinnedSidebarTables = useStore(state => state.pinnedSidebarTables);
  const setSidebarTablePinned = useStore(state => state.setSidebarTablePinned);
  const queryOptions = useStore(state => state.queryOptions);
  const setQueryOptions = useStore(state => state.setQueryOptions);
  const darkMode = theme === 'dark';

  const tableDoubleClickAction = appearance.tableDoubleClickAction === 'open-design' ? 'open-design' : 'open-data';
  const activeShortcutPlatform = getShortcutPlatform(isMacLikePlatform());

  const [tables, setTables] = useState<TableStatRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchText, setSearchText] = useState('');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const viewMode: ViewMode = queryOptions.tableOverviewViewMode || ('card');
  const setViewMode = useCallback((nextViewMode: ViewMode) => {
      setQueryOptions({ tableOverviewViewMode: nextViewMode });
  }, [setQueryOptions]);
  const [v2ContextMenu, setV2ContextMenu] = useState<OverviewContextMenuState | null>(null);
  const compactColumnsSignature = (queryOptions.tableOverviewCompactColumns ?? []).join('\u0000');
  const compactColumns = useMemo(
      () => sanitizeTableOverviewCompactColumns(queryOptions.tableOverviewCompactColumns),
      [compactColumnsSignature],
  );
  const setCompactColumns = useCallback((columns: TableOverviewCompactColumn[]) => {
      setQueryOptions({
          tableOverviewCompactColumns: sanitizeTableOverviewCompactColumns(columns),
      });
  }, [setQueryOptions]);
  const compactColumnWidths = useMemo(
      () => sanitizeTableOverviewCompactColumnWidths(queryOptions.tableOverviewCompactColumnWidths),
      [queryOptions.tableOverviewCompactColumnWidths],
  );
  const setCompactColumnWidths = useCallback((widths: TableOverviewCompactColumnWidths) => {
      setQueryOptions({
          tableOverviewCompactColumnWidths: sanitizeTableOverviewCompactColumnWidths(widths),
      });
  }, [setQueryOptions]);
  const v2ContextMenuPortalRef = useRef<HTMLDivElement | null>(null);
  const [visibleTableLimit, setVisibleTableLimit] = useState(TABLE_OVERVIEW_RENDER_BATCH_SIZE);
  const deferredSearchText = useDeferredValue(searchText);
  const isSearchPending = searchText !== deferredSearchText;

  const connection = useMemo(() => connections.find(c => c.id === tab.connectionId), [connections, tab.connectionId]);
  const metadataDialect = useMemo(
      () => getMetadataDialect(connection?.config?.type || '', connection?.config?.driver, connection?.config?.oceanBaseProtocol),
      [connection?.config?.driver, connection?.config?.oceanBaseProtocol, connection?.config?.type]
  );
  const connectionHostSummary = useMemo(
      () => resolveConnectionHostSummary(connection?.config),
      [connection?.config],
  );
  const schemaName = String((tab as any).schemaName || '').trim();
  const overviewSchemaName = isSchemaScopedTableOverviewDialect(metadataDialect)
      ? (schemaName || 'public')
      : schemaName;
  const dataSourceCapabilities = getDataSourceCapabilities(connection?.config);
  const supportsDesignWrite = !dataSourceCapabilities.forceReadOnlyStructureDesigner;
  const supportsCopyTable = dataSourceCapabilities.supportsCopyTable;
  const allowClear = supportsTableClearAction(
      connection?.config?.type || '',
      connection?.config?.driver,
  ) && !isConnectionDataEditRestricted(connection?.config);
  const autoFetchVisible = useAutoFetchVisibility();
  const loadDataRequestIdRef = useRef(0);

  const enrichDamengTableStats = useCallback((
      metadataRpcConfig: ReturnType<typeof buildRpcConnectionConfig>,
      isLatestRequest: () => boolean,
      rows: TableStatRow[],
  ) => {
      if (metadataDialect !== 'dm' || !tab.dbName || rows.length === 0) {
          return;
      }
      void DBQuery(
          toWailsConnectionConfig(metadataRpcConfig),
          tab.dbName,
          buildDamengTableLiveStatsSQL(tab.dbName, schemaName),
      ).then((res) => {
          if (!isLatestRequest() || !res.success || !Array.isArray(res.data)) return;
          const liveStats = parseDamengTableLiveStats(res.data as Record<string, unknown>[]);
          if (liveStats.size === 0) return;
          setTables((current) => mergeDamengTableLiveStats(current, liveStats));
      }).catch(() => undefined);
  }, [metadataDialect, schemaName, setTables, tab.dbName]);

  const loadData = useCallback(async () => {
      const requestId = loadDataRequestIdRef.current + 1;
      loadDataRequestIdRef.current = requestId;
      const isLatestRequest = () => loadDataRequestIdRef.current === requestId;
      if (!connection) {
          setLoading(false);
          return;
      }
      setLoading(true);
      try {
          const config = {
              ...connection.config,
              port: Number(connection.config.port),
              password: connection.config.password || '',
              database: connection.config.database || '',
              useSSH: connection.config.useSSH || false,
              ssh: connection.config.ssh || { host: '', port: 22, user: '', password: '', keyPath: '' },
          };
          // 表概览全部元数据查询走独立元数据通道（metadataScope 非空），避免与用户查询共用连接池/代理管道。
          const discoveryScope = buildMetadataDiscoveryScope(connection, tab.dbName || '');
          const metadataRpcConfig = buildRpcConnectionConfig(config, {
              id: connection.id,
              metadataScope: discoveryScope || {},
          });
          const enrichMySQLUpdateTimes = (rows: TableStatRow[]) => {
              if (
                  metadataDialect !== 'mysql'
                  || connection.config.type !== 'mysql'
                  || !tab.dbName
                  || !rows.some((row) => !row.updateTime)
              ) {
                  return;
              }
              void DBQuery(
                  toWailsConnectionConfig(metadataRpcConfig),
                  tab.dbName,
                  buildMySQLTableUpdateTimesSQL(tab.dbName),
              ).then((res) => {
                  if (!isLatestRequest() || !res.success || !Array.isArray(res.data)) return;
                  const updates = parseMySQLTableUpdateTimes(res.data);
                  if (Object.keys(updates).length === 0) return;
                  setTables((current) => mergeMySQLTableUpdateTimes(current, updates));
              }).catch(() => {
                  // innodb_table_stats may be unavailable or require mysql schema access.
              });
          };
          if (usesTableListOverview(metadataDialect, connection?.config?.type)) {
              const res = await DBGetTables(toWailsConnectionConfig(metadataRpcConfig), tab.dbName || '');
              if (!isLatestRequest()) return;
              if (res.success && Array.isArray(res.data)) {
                  setTables(parseTableStats(metadataDialect, res.data));
                  if (metadataDialect === 'sqlite' || metadataDialect === 'sqlite3') {
                      setLoading(false);
                      const tableNames = res.data
                          .map((row: Record<string, any>) => extractTableNameFromMetadataRow(row))
                          .filter((tableName: string) => tableName !== '');
                      const refreshed = await DBRefreshTableStats(
                          toWailsConnectionConfig(metadataRpcConfig),
                          tab.dbName || '',
                          tableNames,
                      ).catch(() => null);
                      if (!isLatestRequest()) return;
                      if (refreshed?.success && Array.isArray(refreshed.data)) {
                          setTables(parseTableStats(metadataDialect, refreshed.data));
                      }
                  }
              } else {
                  message.error(t('table_overview.message.load_tables_failed', {
                      detail: res.message || t('table_overview.message.unknown_error'),
                  }));
              }
              return;
          }
          const rawSql = buildTableStatusSQL(metadataDialect, tab.dbName || '', schemaName, connection?.config?.type, await ensureTableStatsServerVersion(connection));
          const sql = metadataDialect === 'sqlserver' && !schemaName
              ? scopeMetadataQuery(rawSql, 's.name', discoveryScope?.schemas, metadataDialect)
              : rawSql;
          const res = await DBQuery(toWailsConnectionConfig(metadataRpcConfig), tab.dbName || '', sql);
          if (!isLatestRequest()) return;
          if (res.success && Array.isArray(res.data)) {
              const rows = parseTableStats(metadataDialect, res.data);
              setTables(rows);
              enrichMySQLUpdateTimes(rows);
              enrichDamengTableStats(metadataRpcConfig, isLatestRequest, rows);
          } else {
              message.error(t('table_overview.message.load_tables_failed', {
                  detail: res.message || t('table_overview.message.unknown_error'),
              }));
          }
      } catch (e: any) {
          if (!isLatestRequest()) return;
          message.error(t('table_overview.message.load_tables_failed', {
              detail: e?.message || String(e),
          }));
      } finally {
          if (isLatestRequest()) {
              setLoading(false);
          }
      }
  }, [connection, enrichDamengTableStats, metadataDialect, schemaName, t, tab.dbName]);

  useEffect(() => {
      if (!autoFetchVisible) {
          return;
      }
      void loadData();
  }, [autoFetchVisible, loadData]);

  const tableSearchIndex = useMemo(
      () => buildTableOverviewSearchIndex(tables, (table) => getTableOverviewDisplayName(metadataDialect, table.name, overviewSchemaName)),
      [metadataDialect, overviewSchemaName, tables],
  );

  const sortedFiltered = useMemo(() => (
      filterAndSortTableOverviewRows(tableSearchIndex, deferredSearchText, sortField, sortOrder)
  ), [deferredSearchText, sortField, sortOrder, tableSearchIndex]);

  const pinnedOverview = useMemo(() => (
      prioritizePinnedTableOverviewRows(
          sortedFiltered,
          (table) => isOverviewTablePinned(pinnedSidebarTables, connection?.id, tab.dbName, schemaName, table.name),
      )
  ), [connection?.id, pinnedSidebarTables, schemaName, sortedFiltered, tab.dbName]);

  useEffect(() => {
      setVisibleTableLimit(TABLE_OVERVIEW_RENDER_BATCH_SIZE);
  }, [deferredSearchText, sortField, sortOrder, viewMode, tables, pinnedSidebarTables]);

  const visibleOverview = useMemo(() => (
      resolveTableOverviewVisibleRows(pinnedOverview.orderedRows, visibleTableLimit)
  ), [pinnedOverview.orderedRows, visibleTableLimit]);

  const visibleTables = visibleOverview.visibleRows;

  const visibleTableSections = useMemo<OverviewTableSection[]>(() => {
      if (pinnedOverview.pinnedRows.length === 0) {
          return [{ key: 'all', kind: 'all', rows: visibleTables }];
      }
      const visiblePinnedNames = new Set(
          visibleTables
              .filter((table) => isOverviewTablePinned(pinnedSidebarTables, connection?.id, tab.dbName, schemaName, table.name))
              .map((table) => table.name),
      );
      const pinnedRows = pinnedOverview.pinnedRows.filter((table) => visiblePinnedNames.has(table.name));
      const regularRows = visibleTables.filter((table) => !visiblePinnedNames.has(table.name));
      return [
          ...(pinnedRows.length > 0 ? [{ key: 'pinned', kind: 'pinned' as const, rows: pinnedRows }] : []),
          ...(regularRows.length > 0 ? [{ key: 'all', kind: 'all' as const, rows: regularRows }] : []),
      ];
  }, [connection?.id, pinnedOverview.pinnedRows, pinnedSidebarTables, schemaName, tab.dbName, visibleTables]);

  const v2ContextMenuTable = useMemo(
      () => (v2ContextMenu ? tables.find(table => table.name === v2ContextMenu.tableName) || null : null),
      [tables, v2ContextMenu],
  );

  const openV2OverviewContextMenu = useCallback((event: React.MouseEvent, table: TableStatRow) => {

      event.preventDefault();
      event.stopPropagation();
      const position = resolveOverviewContextMenuPosition(event.clientX, event.clientY);
      setV2ContextMenu({
          tableName: table.name,
          x: position.x,
          y: position.y,
          sourceX: event.clientX,
          sourceY: event.clientY,
          maxHeight: position.maxHeight,
      });
  }, [true]);

  useEffect(() => {
      if (!v2ContextMenu) return;
      const onPointerDown = (event: MouseEvent) => {
          const target = event.target instanceof Node ? event.target : null;
          if (target && v2ContextMenuPortalRef.current?.contains(target)) return;
          setV2ContextMenu(null);
      };
      const onKeyDown = (event: KeyboardEvent) => {
          if (event.key !== 'Escape') return;
          setV2ContextMenu(null);
      };
      document.addEventListener('mousedown', onPointerDown);
      document.addEventListener('keydown', onKeyDown);
      return () => {
          document.removeEventListener('mousedown', onPointerDown);
          document.removeEventListener('keydown', onKeyDown);
      };
  }, [v2ContextMenu]);

  useEffect(() => {
      if (!v2ContextMenu) return;
      const frame = requestAnimationFrame(() => {
          const portal = v2ContextMenuPortalRef.current;
          if (!portal) return;
          const rect = portal.getBoundingClientRect();
          const content = portal.querySelector('.gn-v2-table-context-menu') as HTMLElement | null;
          const measuredHeight = Math.max(rect.height, content?.scrollHeight || 0);
          const position = resolveOverviewContextMenuPosition(v2ContextMenu.sourceX, v2ContextMenu.sourceY, {
              width: rect.width || OVERVIEW_CONTEXT_MENU_WIDTH,
              height: measuredHeight || OVERVIEW_CONTEXT_MENU_FALLBACK_HEIGHT,
          });
          setV2ContextMenu(prev => {
              if (!prev) return prev;
              if (prev.x === position.x && prev.y === position.y && prev.maxHeight === position.maxHeight) return prev;
              return { ...prev, x: position.x, y: position.y, maxHeight: position.maxHeight };
          });
      });
      return () => cancelAnimationFrame(frame);
  }, [v2ContextMenu]);

  const openTable = useCallback((tableName: string) => {
      if (!connection) return;
      setActiveContext({ connectionId: connection.id, dbName: tab.dbName || '', schemaName: schemaName || undefined });
      addTab({
          id: `${connection.id}-${tab.dbName}${schemaName ? `-${schemaName}` : ''}-${tableName}`,
          title: tableName,
          type: 'table',
          connectionId: connection.id,
          dbName: tab.dbName,
          tableName,
          schemaName: schemaName || undefined,
          objectType: 'table',
      });
  }, [connection, schemaName, tab.dbName, addTab, setActiveContext]);

  const openDesign = useCallback((tableName: string) => {
      if (!connection) return;
      setActiveContext({ connectionId: connection.id, dbName: tab.dbName || '', schemaName: schemaName || undefined });
      const structureOnly = !supportsDesignWrite;
      addTab({
          id: `design-${connection.id}-${tab.dbName}${schemaName ? `-${schemaName}` : ''}-${tableName}`,
          title: t(
              structureOnly ? 'table_overview.tab.table_structure_title' : 'table_overview.tab.design_table_title',
              { table: tableName },
          ),
          type: 'design',
          connectionId: connection.id,
          dbName: tab.dbName,
          tableName,
          schemaName: schemaName || undefined,
          initialTab: 'columns',
          readOnly: structureOnly,
      });
  }, [connection, schemaName, tab.dbName, addTab, setActiveContext, supportsDesignWrite, t]);

  const openTableObjectDesigner = useCallback((tableName: string) => {
      if (!connection) return;
      setActiveContext({ connectionId: connection.id, dbName: tab.dbName || '', schemaName: schemaName || undefined });
      addTab({
          id: `${connection.id}-${tab.dbName}${schemaName ? `-${schemaName}` : ''}-${tableName}`,
          title: tableName,
          type: 'table',
          connectionId: connection.id,
          dbName: tab.dbName,
          tableName,
          schemaName: schemaName || undefined,
          initialViewMode: 'fields',
          initialViewModeRequestId: String(Date.now()),
          objectType: 'table',
      });
  }, [connection, schemaName, tab.dbName, addTab, setActiveContext]);

  const openTableByDefaultAction = useCallback((tableName: string) => {
      if (tableDoubleClickAction === 'open-design') {
          openTableObjectDesigner(tableName);
          return;
      }
      openTable(tableName);
  }, [openTable, openTableObjectDesigner, tableDoubleClickAction]);

  const openTableDdl = useCallback((tableName: string) => {
      if (!connection) return;
      setActiveContext({ connectionId: connection.id, dbName: tab.dbName || '', schemaName: schemaName || undefined });
      addTab({
          id: `design-${connection.id}-${tab.dbName}${schemaName ? `-${schemaName}` : ''}-${tableName}`,
          title: t('table_overview.tab.table_structure_title', { table: tableName }),
          type: 'design',
          connectionId: connection.id,
          dbName: tab.dbName,
          tableName,
          schemaName: schemaName || undefined,
          initialTab: 'ddl',
          readOnly: true,
      });
  }, [connection, schemaName, tab.dbName, addTab, setActiveContext, t]);

  const openQueryForTable = useCallback((tableName: string) => {
      if (!connection) return;
      void (async () => {
          setActiveContext({ connectionId: connection.id, dbName: tab.dbName || '', schemaName: schemaName || undefined });
          const queryTemplate = await resolveTableSelectQuery({
              dbType: metadataDialect,
              tableName,
              dbName: String(tab.dbName || ''),
              connectionConfig: connection.config,
          });
          addTab({
              id: `query-${Date.now()}`,
              title: t('table_overview.menu.new_query'),
              type: 'query',
              connectionId: connection.id,
              dbName: tab.dbName,
              schemaName: schemaName || undefined,
              query: queryTemplate,
          });
      })();
  }, [addTab, connection, metadataDialect, schemaName, setActiveContext, t, tab.dbName]);

  const openTableInER = useCallback((tableName: string) => {
      if (!connection) return;
      openTable(tableName);
      setTimeout(() => {
          window.dispatchEvent(new CustomEvent('gonavi:data-grid:set-view-mode', {
              detail: {
                  connectionId: connection.id,
                  dbName: tab.dbName,
                  schemaName: schemaName || undefined,
                  tableName,
                  viewMode: 'er',
              },
          }));
      }, 0);
  }, [connection, openTable, schemaName, tab.dbName]);

  const buildConfig = useCallback(() => {
      if (!connection) return null;
      return {
          ...connection.config,
          port: Number(connection.config.port),
          password: connection.config.password || '',
          database: connection.config.database || '',
          useSSH: connection.config.useSSH || false,
          ssh: connection.config.ssh || { host: '', port: 22, user: '', password: '', keyPath: '' },
      };
  }, [connection]);

  const handleCopyStructure = useCallback(async (tableName: string) => {
      const config = buildConfig();
      if (!config) return;
      const res = await DBShowCreateTable(buildRpcConnectionConfig(config) as any, tab.dbName || '', tableName);
      if (res.success) {
          navigator.clipboard.writeText(res.data as string);
          message.success(t('table_overview.message.copy_structure_success'));
      } else {
          message.error(t('table_overview.message.copy_structure_failed', {
              detail: res.message || t('table_overview.message.unknown_error'),
          }));
      }
  }, [buildConfig, t, tab.dbName]);

  const handleCopyTableName = useCallback(async (tableName: string) => {
      const name = String(tableName || '').trim();
      if (!name) {
          message.warning(t('table_overview.message.copy_table_name_empty'));
          return;
      }
      try {
          await navigator.clipboard.writeText(name);
          message.success(t('table_overview.message.copy_table_name_success'));
      } catch (e: any) {
          message.error(t('table_overview.message.copy_table_name_failed', {
              detail: e?.message || String(e),
          }));
      }
  }, [t]);

  const handleCopyTables = useCallback(async (tableNames: string[]) => {
      const names = Array.from(new Set(
          (Array.isArray(tableNames) ? tableNames : [])
              .map((name) => String(name || '').trim())
              .filter(Boolean),
      ));
      if (names.length === 0) return;
      if (!supportsCopyTable) {
          message.warning(t('table_copy.message.unsupported'));
          return;
      }
      const config = buildConfig();
      if (!config) return;
      const targetLabel = names.length === 1
          ? names[0]
          : t('table_copy.message.selection_count', { count: names.length });
      if (!await confirmProductionMutation(
          connection,
          t('connection.production_risk.action.execute_sql'),
          [tab.dbName, targetLabel].filter(Boolean).join(' / '),
          t,
      )) return;
      confirmCopyTables({
          config: buildRpcConnectionConfig(config) as any,
          dbName: tab.dbName || '',
          sourceSchemaName: schemaName,
          sourceTableNames: names,
          onSuccess: async () => {
              await loadData();
          },
      });
  }, [buildConfig, connection, loadData, schemaName, supportsCopyTable, t, tab.dbName]);

  const handleCopyTable = useCallback(
      (tableName: string) => handleCopyTables([tableName]),
      [handleCopyTables],
  );
  return {
    addTab, setAIPanelVisible, addAIContext, pinnedSidebarTables, setSidebarTablePinned, darkMode,
    activeShortcutPlatform, tables, loading, searchText, setSearchText, sortField, setSortField,
    sortOrder, setSortOrder, viewMode, setViewMode, compactColumns, setCompactColumns,
    compactColumnWidths, setCompactColumnWidths,
    v2ContextMenu, setV2ContextMenu,
    v2ContextMenuPortalRef, setVisibleTableLimit, deferredSearchText, isSearchPending, connection,
    metadataDialect, connectionHostSummary, schemaName, overviewSchemaName, supportsCopyTable, allowClear, loadData,
    sortedFiltered, pinnedOverview, visibleOverview, visibleTables, visibleTableSections,
    v2ContextMenuTable, openV2OverviewContextMenu, openTable, openDesign, openTableByDefaultAction,
    openTableDdl, openQueryForTable, openTableInER, buildConfig, handleCopyStructure,
    handleCopyTableName, handleCopyTable, handleCopyTables,
  };
};

export type TableOverviewStateApi = ReturnType<typeof useTableOverviewState>;
