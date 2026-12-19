import { Modal, message } from 'antd';

import { t } from '../../i18n';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { confirmProductionMutation } from '../../utils/productionRiskConfirm';
import { ClearTables, DBShowCreateTable, DropTable, TruncateTables } from '../../../wailsjs/go/app/App';
import { showCountdownDangerConfirm } from '../common/countdownDangerConfirm';
import { resolveNodeSchemaName } from './sidebarObjectActionHelpers';
import { dispatchTableTabsCleared, dispatchTableTabsDropped } from '../../utils/sidebarDatabaseRefresh';
import type { V2MultiTableContextMenuActionKey } from '../V2TableContextMenu';
import type { OpenBatchTableWorkbenchOptions } from './useSidebarBatchExport';

// 多表右键菜单里的批量动作。truncate 走后端批量接口；drop 后端只有单表
// 接口，前端按表循环并在结束后统一刷新涉及的库。生产确认（productionRiskConfirm）
// 逐连接执行一次，不允许绕过。

export type SidebarMultiTableNode = {
  key?: unknown;
  type?: string;
  title?: unknown;
  dataRef?: Record<string, any>;
};

const MULTI_TABLE_IO_CONCURRENCY = 4;

const mapWithConcurrency = async <T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
  if (items.length === 0) return [];
  const normalizedLimit = Number.isFinite(limit) ? Math.max(1, Math.trunc(limit)) : 1;
  const workerCount = Math.min(normalizedLimit, items.length);
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const runWorker = async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  };
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
};

type RunSidebarMultiTableDangerActionDeps = {
  buildRuntimeConfig: (conn: any, overrideDatabase?: string, clearDatabase?: boolean) => any;
  loadTables: (
    node: any,
    options?: { ensureFresh?: boolean; schemaName?: string; droppedTables?: string[]; clearedTables?: string[] },
  ) => Promise<void>;
  getDatabaseNodeRef: (connRef: any, dbName: string) => any;
};

type TableGroup = {
  connectionId: string;
  dbName: string;
  schemaName?: string;
  dataRef: Record<string, any>;
  tableNames: string[];
  nodes: SidebarMultiTableNode[];
};

const groupTablesByDatabase = (nodes: SidebarMultiTableNode[]): TableGroup[] => {
  const groups = new Map<string, TableGroup>();
  nodes.forEach((node) => {
    const dataRef = node.dataRef || {};
    const connectionId = String(dataRef.id || '');
    const dbName = String(dataRef.dbName || '');
    const tableName = String(dataRef.tableName || node.title || '').trim();
    if (!connectionId || !dbName || !tableName) return;
    const groupKey = `${connectionId}\u0000${dbName}\u0000${String(dataRef.schemaName || '')}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.tableNames.push(tableName);
      existing.nodes.push(node);
      return;
    }
    groups.set(groupKey, {
      connectionId,
      dbName,
      schemaName: resolveNodeSchemaName(node),
      dataRef,
      tableNames: [tableName],
      nodes: [node],
    });
  });
  return Array.from(groups.values());
};

const refreshGroups = async (
  groups: TableGroup[],
  deps: RunSidebarMultiTableDangerActionDeps,
  mutationTablesByGroup?: Map<TableGroup, string[]>,
  mutationKey: 'droppedTables' | 'clearedTables' = 'droppedTables',
) => {
  await Promise.all(groups.map((group) => deps.loadTables(
    deps.getDatabaseNodeRef(group.dataRef, group.dbName),
    {
      ensureFresh: true,
      schemaName: group.schemaName,
      ...(mutationTablesByGroup?.get(group)?.length
        ? { [mutationKey]: mutationTablesByGroup.get(group) }
        : {}),
    },
  )));
};

const confirmEachProductionConnection = async (groups: TableGroup[]): Promise<boolean> => {
  const confirmed = new Set<string>();
  for (const group of groups) {
    if (confirmed.has(group.connectionId)) continue;
    const ok = await confirmProductionMutation(
      group.dataRef as any,
      t('connection.production_risk.action.execute_sql'),
      [group.dbName, `×${group.tableNames.length}`].filter(Boolean).join(' / '),
      t,
    );
    if (!ok) return false;
    confirmed.add(group.connectionId);
  }
  return true;
};

/** 复制多张表的表名（按可视选择顺序逐行拼接）。 */
export const copySidebarMultiTableNames = async (nodes: SidebarMultiTableNode[]): Promise<void> => {
  const names = nodes
    .map((node) => String(node.dataRef?.tableName || node.title || '').trim())
    .filter(Boolean);
  if (names.length === 0) return;
  try {
    await navigator.clipboard.writeText(names.join('\n'));
    message.success(t('sidebar.multi_table_menu.copy_names_done', { count: names.length }));
  } catch (error: any) {
    message.error(t('sidebar.copy_object_name.failed', { label: '', error: error?.message || String(error) }));
  }
};

// 逐表读取建表语句，全部成功后按选择顺序写入剪贴板。
export const copySidebarMultiTableStructures = async (
  nodes: SidebarMultiTableNode[],
): Promise<void> => {
  const targets = nodes
    .map((node) => ({
      config: node?.dataRef?.config as Record<string, any> | undefined,
      dbName: String(node?.dataRef?.dbName || '').trim(),
      tableName: String(node?.dataRef?.tableName || node?.title || '').trim(),
    }))
    .filter((item): item is { config: Record<string, any>; dbName: string; tableName: string } => (
      Boolean(item.config && item.dbName && item.tableName)
    ));
  if (targets.length === 0) return;

  const hide = targets.length > 1
    ? message.loading(t('sidebar.multi_table_menu.action_loading', { count: targets.length }), 0)
    : undefined;
  try {
    const results = await mapWithConcurrency(
      targets,
      MULTI_TABLE_IO_CONCURRENCY,
      async (target) => {
        try {
          const res = await DBShowCreateTable(
            buildRpcConnectionConfig(target.config) as any,
            target.dbName,
            target.tableName,
          );
          if (!res?.success) {
            return { ok: false as const, error: String(res?.message || '').trim() };
          }
          return { ok: true as const, value: String(res?.data ?? '') };
        } catch (error: any) {
          return { ok: false as const, error: String(error?.message || error || '').trim() };
        }
      },
    );
    const failureIndex = results.findIndex((result) => !result.ok);
    if (failureIndex >= 0) {
      const failed = results[failureIndex];
      const tableName = targets[failureIndex].tableName;
      const detail = failed.ok || !failed.error ? tableName : `${tableName}: ${failed.error}`;
      message.error(t('table_overview.message.copy_structure_failed', { detail }));
      return;
    }

    try {
      await navigator.clipboard.writeText(
        results.map((result) => (result.ok ? result.value : '')).join('\n\n'),
      );
      message.success(t('table_overview.message.copy_structure_success'));
    } catch (error: any) {
      message.error(t('table_overview.message.copy_structure_failed', {
        detail: String(error?.message || error || ''),
      }));
    }
  } finally {
    hide?.();
  }
};

// 批量刷新右键菜单缓存的表统计信息，限制并发避免大选集瞬间打满连接。
export const runSidebarMultiTableStatsRefresh = async (
  refresh: (node: SidebarMultiTableNode) => void | Promise<void>,
  nodes: SidebarMultiTableNode[],
  concurrency = MULTI_TABLE_IO_CONCURRENCY,
): Promise<void> => {
  if (typeof refresh !== 'function' || nodes.length === 0) return;
  await mapWithConcurrency(nodes, concurrency, async (node) => {
    try {
      await refresh(node);
    } catch {
      // A single table failure must not block the rest of the selection.
    }
  });
};

export type SidebarMultiTableCopyMaintenanceDeps = {
  openBatchTableWorkbench: (node?: any, options?: OpenBatchTableWorkbenchOptions) => void;
  handleCopyTables: (nodes: any[]) => void | Promise<void>;
  openMultiTableRenameModal: (nodes: any[]) => void;
  refreshV2TableContextMenuStats: (node: any) => void | Promise<void>;
};

export const runSidebarMultiTableCopyMaintenanceAction = (
  deps: SidebarMultiTableCopyMaintenanceDeps,
  nodes: SidebarMultiTableNode[],
  action: V2MultiTableContextMenuActionKey,
): boolean => {
  switch (action) {
    case 'copy-structure':
      void copySidebarMultiTableStructures(nodes);
      return true;
    case 'copy-table':
      void deps.handleCopyTables(nodes);
      return true;
    case 'copy-insert':
      deps.openBatchTableWorkbench(undefined, {
        nodes,
        contentMode: 'dataOnly',
        includeDropIfExists: false,
        autoStart: true,
        title: t('file.backend.dialog.export_tables_sql'),
      });
      return true;
    case 'rename-table':
      deps.openMultiTableRenameModal(nodes);
      return true;
    case 'backup-table':
      deps.openBatchTableWorkbench(undefined, {
        nodes,
        contentMode: 'backup',
        includeDropIfExists: false,
        title: t('file.backend.dialog.export_tables_sql'),
      });
      return true;
    case 'refresh-stats':
      void runSidebarMultiTableStatsRefresh(deps.refreshV2TableContextMenuStats, nodes);
      return true;
    default:
      return false;
  }
};

export const runSidebarMultiTableTruncate = async (
  deps: RunSidebarMultiTableDangerActionDeps,
  nodes: SidebarMultiTableNode[],
): Promise<void> => {
  const groups = groupTablesByDatabase(nodes);
  const total = groups.reduce((sum, group) => sum + group.tableNames.length, 0);
  if (total === 0) return;
  const confirmed = await new Promise<boolean>((resolve) => {
    Modal.confirm({
      title: t('sidebar.multi_table_menu.confirm_truncate_title', { count: total }),
      content: t('sidebar.multi_table_menu.confirm_truncate_content'),
      okText: t('sidebar.action.continue'),
      cancelText: t('common.cancel'),
      okButtonProps: { danger: true },
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
  if (!confirmed) return;
  if (!await confirmEachProductionConnection(groups)) return;

  const hide = message.loading(t('sidebar.multi_table_menu.action_loading', { count: total }), 0);
  let succeeded = 0;
  const clearedTablesByGroup = new Map<TableGroup, string[]>();
  try {
    for (const group of groups) {
      const config = deps.buildRuntimeConfig(group.dataRef, group.dbName);
      const res = await TruncateTables(buildRpcConnectionConfig(config) as any, group.dbName, group.tableNames);
      if (res.success) {
        succeeded += group.tableNames.length;
        clearedTablesByGroup.set(group, group.tableNames);
      } else message.error(res.message);
    }
  } finally {
    hide();
  }
  for (const [group, tableNames] of clearedTablesByGroup) {
    dispatchTableTabsCleared({
      connectionId: group.connectionId,
      dbName: group.dbName,
      schemaName: group.schemaName,
      tableNames,
    });
  }
  await refreshGroups(groups, deps, clearedTablesByGroup, 'clearedTables');
  message.success(t('sidebar.multi_table_menu.action_done', { success: succeeded, total }));
};

export const runSidebarMultiTableDrop = async (
  deps: RunSidebarMultiTableDangerActionDeps,
  nodes: SidebarMultiTableNode[],
): Promise<void> => {
  const groups = groupTablesByDatabase(nodes);
  const total = groups.reduce((sum, group) => sum + group.tableNames.length, 0);
  if (total === 0) return;
  showCountdownDangerConfirm({
    title: t('sidebar.multi_table_menu.confirm_drop_title', { count: total }),
    content: t('sidebar.multi_table_menu.confirm_drop_content'),
    countdownSeconds: 0,
    onOk: async () => {
      if (!await confirmEachProductionConnection(groups)) return;
      const hide = message.loading(t('sidebar.multi_table_menu.action_loading', { count: total }), 0);
      let succeeded = 0;
      const droppedTablesByGroup = new Map<TableGroup, string[]>();
      try {
        const batchDropTables = typeof window !== 'undefined'
          ? (window as any)?.go?.app?.App?.DropTables
          : undefined;
        for (const group of groups) {
          const config = deps.buildRuntimeConfig(group.dataRef, group.dbName);
          const rpcConfig = buildRpcConnectionConfig(config) as any;
          if (typeof batchDropTables === 'function' && group.tableNames.length > 1) {
            const res = await batchDropTables(rpcConfig, group.dbName, group.tableNames);
            const droppedList: string[] = Array.isArray(res?.data?.dropped)
              ? res.data.dropped
              : (res?.success ? group.tableNames : []);
            if (droppedList.length > 0) {
              succeeded += droppedList.length;
              droppedTablesByGroup.set(group, droppedList);
            }
            const failedList: Array<{ table?: string; error?: string }> = Array.isArray(res?.data?.failed)
              ? res.data.failed
              : [];
            if (failedList.length > 0) {
              failedList.forEach((item) => {
                message.error(item.table ? `${item.table}: ${item.error || res?.message || ''}` : (item.error || res?.message));
              });
            } else if (!res?.success && res?.message) {
              message.error(res.message);
            }
            continue;
          }
          for (const tableName of group.tableNames) {
            const res = await DropTable(rpcConfig, group.dbName, tableName);
            if (res.success) {
              succeeded += 1;
              const droppedTables = droppedTablesByGroup.get(group) || [];
              droppedTables.push(tableName);
              droppedTablesByGroup.set(group, droppedTables);
            }
            else message.error(res.message);
          }
        }
      } finally {
        hide();
      }
      for (const [group, tableNames] of droppedTablesByGroup) {
        dispatchTableTabsDropped({
          connectionId: group.connectionId,
          dbName: group.dbName,
          schemaName: group.schemaName,
          tableNames,
        });
      }
      await refreshGroups(groups, deps, droppedTablesByGroup);
      message.success(t('sidebar.multi_table_menu.action_done', { success: succeeded, total }));
    },
  });
};

// ClearTables 与 Truncate 共用批量接口；菜单按能力开关单独呈现。
export const runSidebarMultiTableClear = async (
  deps: RunSidebarMultiTableDangerActionDeps,
  nodes: SidebarMultiTableNode[],
): Promise<void> => {
  const groups = groupTablesByDatabase(nodes);
  const total = groups.reduce((sum, group) => sum + group.tableNames.length, 0);
  if (total === 0) return;
  const confirmed = await new Promise<boolean>((resolve) => {
    Modal.confirm({
      title: t('sidebar.multi_table_menu.confirm_clear_title', { count: total }),
      content: t('sidebar.multi_table_menu.confirm_clear_content'),
      okText: t('sidebar.action.continue'),
      cancelText: t('common.cancel'),
      okButtonProps: { danger: true },
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
  if (!confirmed) return;
  if (!await confirmEachProductionConnection(groups)) return;

  const hide = message.loading(t('sidebar.multi_table_menu.action_loading', { count: total }), 0);
  let succeeded = 0;
  const clearedTablesByGroup = new Map<TableGroup, string[]>();
  try {
    for (const group of groups) {
      const config = deps.buildRuntimeConfig(group.dataRef, group.dbName);
      const res = await ClearTables(buildRpcConnectionConfig(config) as any, group.dbName, group.tableNames);
      if (res.success) {
        succeeded += group.tableNames.length;
        clearedTablesByGroup.set(group, group.tableNames);
      } else message.error(res.message);
    }
  } finally {
    hide();
  }
  for (const [group, tableNames] of clearedTablesByGroup) {
    dispatchTableTabsCleared({
      connectionId: group.connectionId,
      dbName: group.dbName,
      schemaName: group.schemaName,
      tableNames,
    });
  }
  await refreshGroups(groups, deps, clearedTablesByGroup, 'clearedTables');
  message.success(t('sidebar.multi_table_menu.action_done', { success: succeeded, total }));
};
