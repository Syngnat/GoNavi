import { message } from 'antd';

import { t } from '../../i18n';
import type { SavedConnection } from '../../types';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { confirmProductionMutation } from '../../utils/productionRiskConfirm';
import { dispatchTableTabsDropped } from '../../utils/sidebarDatabaseRefresh';
import { DropView } from '../../../wailsjs/go/app/App';
import { showCountdownDangerConfirm } from '../common/countdownDangerConfirm';
import { getMetadataDialect } from './sidebarMetadataLoaders';
import { resolveNodeSchemaName } from './sidebarObjectActionHelpers';
import { loadSidebarViewDefinitionForEditing } from './sidebarViewEditDefinition';

export type SidebarMultiViewNode = {
  key?: unknown;
  type?: string;
  title?: unknown;
  dataRef?: Record<string, any>;
};

const MULTI_VIEW_IO_CONCURRENCY = 4;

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

type ViewGroup = {
  connectionId: string;
  dbName: string;
  schemaName?: string;
  dataRef: Record<string, any>;
  viewNames: string[];
  nodes: SidebarMultiViewNode[];
};

const groupViewsByDatabase = (nodes: SidebarMultiViewNode[]): ViewGroup[] => {
  const groups = new Map<string, ViewGroup>();
  nodes.forEach((node) => {
    const dataRef = node.dataRef || {};
    const connectionId = String(dataRef.id || '');
    const dbName = String(dataRef.dbName || '');
    const viewName = String(dataRef.viewName || dataRef.tableName || node.title || '').trim();
    if (!connectionId || !dbName || !viewName) return;
    const groupKey = `${connectionId}\u0000${dbName}\u0000${String(dataRef.schemaName || '')}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.viewNames.push(viewName);
      existing.nodes.push(node);
      return;
    }
    groups.set(groupKey, {
      connectionId,
      dbName,
      schemaName: resolveNodeSchemaName(node),
      dataRef,
      viewNames: [viewName],
      nodes: [node],
    });
  });
  return Array.from(groups.values());
};

// 复制多个视图名称（按可视选择顺序逐行拼接）。
export const copySidebarMultiViewNames = async (nodes: SidebarMultiViewNode[]): Promise<void> => {
  const names = nodes
    .map((node) => String(node.dataRef?.viewName || node.dataRef?.tableName || node.title || '').trim())
    .filter(Boolean);
  if (names.length === 0) return;
  try {
    await navigator.clipboard.writeText(names.join('\n'));
    message.success(t('sidebar.view_clipboard.copy_names_done', { count: names.length }));
  } catch (error: any) {
    message.error(t('sidebar.copy_object_name.failed', {
      label: t('sidebar.copy_object_name.label.view'),
      error: error?.message || String(error),
    }));
  }
};

// 读取单个或多个视图的定义 SQL，全部成功后按选择顺序写入剪贴板。
export const copySidebarViewDefinitions = async (
  nodes: SidebarMultiViewNode[],
  buildRuntimeConfig: (conn: any, overrideDatabase?: string, clearDatabase?: boolean) => any,
): Promise<void> => {
  const targets = nodes
    .map((node) => {
      const dataRef = node?.dataRef;
      const dbName = String(dataRef?.dbName || '').trim();
      const viewName = String(dataRef?.viewName || dataRef?.tableName || node?.title || '').trim();
      if (!dataRef?.config || !dbName || !viewName) return null;
      return {
        node,
        dataRef,
        dbName,
        viewName,
        schemaName: resolveNodeSchemaName(node),
        dialect: getMetadataDialect(dataRef as SavedConnection),
        viewKind: (node.type === 'materialized-view' || dataRef.objectKind === 'materialized-view'
          ? 'materialized'
          : 'view') as 'view' | 'materialized',
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  if (targets.length === 0) return;

  const hide = targets.length > 1
    ? message.loading(t('sidebar.multi_view_menu.action_loading', { count: targets.length }), 0)
    : undefined;
  try {
    const results = await mapWithConcurrency(
      targets,
      MULTI_VIEW_IO_CONCURRENCY,
      async (target) => {
        try {
          const config = buildRuntimeConfig(target.dataRef, target.dbName);
          const loaded = await loadSidebarViewDefinitionForEditing({
            connectionConfig: config,
            dbName: target.dbName,
            viewName: target.viewName,
            schemaName: target.schemaName,
            dialect: target.dialect,
            viewKind: target.viewKind,
          });
          if (!loaded.definition) {
            return { ok: false as const, error: t('sidebar.message.view_definition_load_failed', { name: target.viewName }) };
          }
          return { ok: true as const, value: loaded.definition };
        } catch (error: any) {
          return { ok: false as const, error: String(error?.message || error || '').trim() };
        }
      },
    );
    const failureIndex = results.findIndex((result) => !result.ok);
    if (failureIndex >= 0) {
      const failed = results[failureIndex];
      const detail = failed.ok || !failed.error
        ? targets[failureIndex].viewName
        : `${targets[failureIndex].viewName}: ${failed.error}`;
      message.error(t('table_overview.message.copy_structure_failed', { detail }));
      return;
    }

    try {
      await navigator.clipboard.writeText(
        results.map((result) => (result.ok ? result.value : '')).join('\n\n'),
      );
      message.success(t('sidebar.view_clipboard.copy_definition_success'));
    } catch (error: any) {
      message.error(t('table_overview.message.copy_structure_failed', {
        detail: String(error?.message || error || ''),
      }));
    }
  } finally {
    hide?.();
  }
};

export type RunSidebarMultiViewDropDeps = {
  buildRuntimeConfig: (conn: any, overrideDatabase?: string, clearDatabase?: boolean) => any;
  loadTables: (
    node: any,
    options?: { ensureFresh?: boolean; schemaName?: string },
  ) => Promise<void>;
  getDatabaseNodeRef: (connRef: any, dbName: string) => any;
};

// 批量删除所选视图，逐连接执行生产风险确认并统一刷新受影响的库。
export const runSidebarMultiViewDrop = async (
  deps: RunSidebarMultiViewDropDeps,
  nodes: SidebarMultiViewNode[],
): Promise<void> => {
  const groups = groupViewsByDatabase(nodes);
  const total = groups.reduce((sum, group) => sum + group.viewNames.length, 0);
  if (total === 0) return;

  showCountdownDangerConfirm({
    title: t('sidebar.multi_view_menu.confirm_drop_title', { count: total }),
    content: t('sidebar.multi_view_menu.confirm_drop_content'),
    countdownSeconds: 0,
    onOk: async () => {
      const confirmed = new Set<string>();
      for (const group of groups) {
        if (confirmed.has(group.connectionId)) continue;
        const ok = await confirmProductionMutation(
          group.dataRef as any,
          t('connection.production_risk.action.execute_sql'),
          [group.dbName, `×${group.viewNames.length}`].filter(Boolean).join(' / '),
          t,
        );
        if (!ok) return;
        confirmed.add(group.connectionId);
      }

      const hide = message.loading(t('sidebar.multi_view_menu.action_loading', { count: total }), 0);
      let succeeded = 0;
      const droppedByGroup = new Map<ViewGroup, string[]>();
      try {
        for (const group of groups) {
          const config = deps.buildRuntimeConfig(group.dataRef, group.dbName);
          const rpcConfig = buildRpcConnectionConfig(config) as any;
          for (const viewName of group.viewNames) {
            const res = await DropView(rpcConfig, group.dbName, viewName);
            if (res.success) {
              succeeded += 1;
              const dropped = droppedByGroup.get(group) || [];
              dropped.push(viewName);
              droppedByGroup.set(group, dropped);
            } else {
              message.error(res.message);
            }
          }
        }
      } finally {
        hide();
      }
      for (const [group, viewNames] of droppedByGroup) {
        dispatchTableTabsDropped({
          connectionId: group.connectionId,
          dbName: group.dbName,
          schemaName: group.schemaName,
          tableNames: viewNames,
        });
      }
      await Promise.all(groups.map((group) => deps.loadTables(
        deps.getDatabaseNodeRef(group.dataRef, group.dbName),
        { ensureFresh: true, schemaName: group.schemaName },
      )));
      message.success(t('sidebar.multi_table_menu.action_done', { success: succeeded, total }));
    },
  });
};
