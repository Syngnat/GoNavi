import { message } from 'antd';

import { t } from '../../i18n';
import type { SavedConnection } from '../../types';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { getDataSourceCapabilities } from '../../utils/dataSourceCapabilities';
import { dispatchSidebarTableCreated } from '../../utils/sidebarDatabaseRefresh';
import { isSidebarViewNodeType } from './sidebarTableMultiSelect';
import type { SidebarTableClipboardTarget } from './useSidebarTableClipboard';

export type CopySidebarViewNodesInput = {
  sourceNodes: readonly any[];
  target?: SidebarTableClipboardTarget;
  resolveConnection: (connRef: any) => SavedConnection | null | undefined;
  confirmMutation: (connRef: any, targetLabel: string) => Promise<boolean>;
  buildRuntimeConfig: (conn: any, overrideDatabase?: string, clearDatabase?: boolean) => any;
  fallbackDbName?: string;
  fallbackSchemaName?: string;
  onAfterCopy?: (copiedTargets: string[]) => Promise<void> | void;
};

const extractViewNames = (nodes: readonly any[]): string[] => (
  nodes
    .map((node) => String(node?.dataRef?.viewName || node?.dataRef?.tableName || node?.title || '').trim())
    .filter(Boolean)
);

const isSameViewSourceScope = (nodes: readonly any[], first: Record<string, any>): boolean => (
  nodes.every((node) => (
    String(node?.dataRef?.id || '') === String(first.id || '')
    && String(node?.dataRef?.dbName || '') === String(first.dbName || '')
    && String(node?.dataRef?.schemaName || '') === String(first.schemaName || '')
  ))
);

// 侧栏与视图概览共用的视图复制执行链路：
// 校验对象类型、同源/同连接约束与生产确认；部分成功时仍在 finally 中触发刷新。
export const copySidebarViewNodes = async ({
  sourceNodes,
  target,
  resolveConnection,
  confirmMutation,
  buildRuntimeConfig,
  fallbackDbName = '',
  fallbackSchemaName = '',
  onAfterCopy,
}: CopySidebarViewNodesInput): Promise<string[]> => {
  const nodes = Array.isArray(sourceNodes) ? sourceNodes.filter(Boolean) : [];
  if (nodes.length === 0) return [];
  if (!nodes.every((node) => isSidebarViewNodeType(node?.type))) {
    message.warning(t('table_copy.message.mixed_sources'));
    return [];
  }
  const source = nodes[0]?.dataRef;
  const sourceConnection = resolveConnection(source);
  const viewNames = extractViewNames(nodes);
  if (!source || !sourceConnection || viewNames.length === 0) return [];
  if (!isSameViewSourceScope(nodes, source)) {
    message.warning(t('table_copy.message.mixed_sources'));
    return [];
  }
  const connectionId = String(sourceConnection.id || source.id || '').trim();
  if (target && target.connectionId !== connectionId) {
    message.warning(t('sidebar.view_clipboard.same_connection_required'));
    return [];
  }
  if (!getDataSourceCapabilities(sourceConnection.config).supportsCopyTable) {
    message.warning(t('sidebar.view_clipboard.unsupported'));
    return [];
  }
  const copyViewMethod = (window as any).go?.app?.App?.CopyView;
  if (typeof copyViewMethod !== 'function') {
    message.error(t('sidebar.view_clipboard.unsupported'));
    return [];
  }

  const sourceDBName = String(source.dbName || fallbackDbName || '').trim();
  const sourceSchemaName = String(source.schemaName || '').trim();
  const targetDBName = String(target?.database || fallbackDbName || source.dbName || '').trim();
  const targetSchemaName = String(target?.schema ?? fallbackSchemaName ?? '').trim();
  const targetLabel = viewNames.length === 1
    ? viewNames[0]
    : t('table_copy.message.selection_count', { count: viewNames.length });
  if (!await confirmMutation(
    sourceConnection,
    [targetDBName, targetSchemaName, targetLabel].filter(Boolean).join(' / '),
  )) {
    return [];
  }

  const config = buildRuntimeConfig(sourceConnection, targetDBName);
  const copiedTargets: string[] = [];
  let failed = false;
  try {
    for (const viewName of viewNames) {
      const result = await copyViewMethod(
        buildRpcConnectionConfig(config) as any,
        sourceDBName,
        sourceSchemaName,
        viewName,
        targetDBName,
        targetSchemaName,
      );
      if (!result?.success) {
        failed = true;
        message.error(result?.message || t('sidebar.view_clipboard.unsupported'));
        break;
      }
      const targetName = String(result.data || '').trim();
      if (targetName) {
        copiedTargets.push(targetName);
        dispatchSidebarTableCreated({
          connectionId,
          dbName: targetDBName,
          schemaName: targetSchemaName,
          tableName: targetName,
        });
      }
    }
  } finally {
    if (copiedTargets.length > 0) {
      await onAfterCopy?.(copiedTargets);
    }
  }

  if (!failed && copiedTargets.length === 1) {
    message.success(t('db.backend.message.view_copied', {
      source: viewNames[0],
      target: [targetDBName, targetSchemaName, copiedTargets[0]].filter(Boolean).join('.'),
    }));
  } else if (!failed && copiedTargets.length > 1) {
    message.success(t('sidebar.view_clipboard.copy_done_multiple', { count: copiedTargets.length }));
  }
  return copiedTargets;
};
