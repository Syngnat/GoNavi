import type {
  ConnectionSidebarLayout,
  SavedConnection,
} from '../../types';
import type { CloudBackupRestoreConnectionSummary } from '../CloudBackupRestoreDialog';
import {
  buildSidebarConnectionTagTree,
  type SidebarConnectionTagTreeItem,
} from '../sidebar/sidebarV2ConnectionGroups';

export type CloudBackupConnectionTreeNode =
  | {
    kind: 'group';
    id: string;
    name: string;
    totalConnectionCount: number;
    children: CloudBackupConnectionTreeNode[];
  }
  | {
    kind: 'connection';
    id: string;
    connection: CloudBackupRestoreConnectionSummary;
  };

const countTreeNodeConnections = (nodes: CloudBackupConnectionTreeNode[]): number => (
  nodes.reduce(
    (total, node) => total + (node.kind === 'connection' ? 1 : node.totalConnectionCount),
    0,
  )
);

const toSidebarSavedConnection = (
  item: CloudBackupRestoreConnectionSummary,
  index: number,
): SavedConnection => {
  const id = String(item.id || '').trim() || `cb-conn-${index}`;
  const name = String(item.name || '').trim() || id;
  return {
    id,
    name,
    iconType: item.iconType,
    iconColor: item.iconColor,
    config: {
      id,
      type: (item.type || 'custom') as SavedConnection['config']['type'],
      host: String(item.host || '').trim(),
      port: 0,
      user: '',
      database: '',
    },
  };
};

export const buildCloudBackupConnectionPreviewTree = (
  connections: CloudBackupRestoreConnectionSummary[],
  layout?: ConnectionSidebarLayout | null,
): CloudBackupConnectionTreeNode[] => {
  if (!Array.isArray(connections) || connections.length === 0) {
    return [];
  }
  const tags = Array.isArray(layout?.connectionTags) ? layout.connectionTags : [];
  if (tags.length === 0) {
    return connections.map((connection, index) => ({
      kind: 'connection',
      id: String(connection.id || '').trim() || `cb-conn-${index}`,
      connection,
    }));
  }

  const summaryById = new Map<string, CloudBackupRestoreConnectionSummary>();
  const pseudoSaved: SavedConnection[] = connections.map((item, index) => {
    const converted = toSidebarSavedConnection(item, index);
    summaryById.set(converted.id, item);
    return converted;
  });

  const treeItems = buildSidebarConnectionTagTree(
    pseudoSaved,
    tags,
    Array.isArray(layout?.sidebarRootOrder) ? layout.sidebarRootOrder : [],
    layout?.rootSortMode ?? 'manual',
    layout?.rootConnectionSortMode ?? 'createdAt',
  );

  const convertItem = (item: SidebarConnectionTagTreeItem): CloudBackupConnectionTreeNode | null => {
    if (item.kind === 'connection') {
      const summary = summaryById.get(item.id);
      if (!summary) return null;
      return {
        kind: 'connection',
        id: item.id,
        connection: summary,
      };
    }
    const children = item.children
      .map(convertItem)
      .filter((child): child is CloudBackupConnectionTreeNode => child !== null);
    return {
      kind: 'group',
      id: item.tag.id,
      name: item.tag.name,
      totalConnectionCount: countTreeNodeConnections(children),
      children,
    };
  };

  return treeItems
    .map(convertItem)
    .filter((node): node is CloudBackupConnectionTreeNode => node !== null);
};

export const collectCloudBackupConnectionGroupIds = (
  nodes: CloudBackupConnectionTreeNode[],
): string[] => {
  const ids: string[] = [];
  const walk = (items: CloudBackupConnectionTreeNode[]) => {
    items.forEach((item) => {
      if (item.kind === 'group') {
        ids.push(item.id);
        walk(item.children);
      }
    });
  };
  walk(nodes);
  return ids;
};
