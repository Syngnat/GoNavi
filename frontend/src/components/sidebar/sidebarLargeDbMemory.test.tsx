import { describe, expect, it } from 'vitest';
import { renderSidebarObjectIcon } from './sidebarObjectIcons';
import {
  dedupeSidebarTreeNodesByKey,
  replaceSidebarTreeNodeChildren,
  type SidebarTreeNode,
} from './sidebarV2TreeNodes';
import { resolveSidebarDatabaseTreePruneKeys } from './sidebarV2TreeExpansion';

describe('Sidebar large database memory optimizations', () => {
  it('reuses singleton React elements for sidebar object icons', () => {
    const first = renderSidebarObjectIcon('table');
    const second = renderSidebarObjectIcon('table');
    const viewIcon = renderSidebarObjectIcon('view');

    expect(first).toBe(second);
    expect(first).not.toBe(viewIcon);
  });

  it('preserves structural sharing for untouched sibling database subtrees on update', () => {
    const db1Tables: SidebarTreeNode[] = Array.from({ length: 500 }, (_, i) => ({
      key: `conn-db1-table-${i}`,
      title: `t_${i}`,
      type: 'table',
      isLeaf: true,
    }));
    const tree: SidebarTreeNode[] = [
      {
        key: 'conn',
        title: 'Main',
        type: 'connection',
        children: [
          { key: 'conn-db1', title: 'db1', type: 'database', children: db1Tables },
          { key: 'conn-db2', title: 'db2', type: 'database' },
        ],
      },
    ];

    const canonical = dedupeSidebarTreeNodesByKey(tree);
    expect(dedupeSidebarTreeNodesByKey(canonical)).toBe(canonical);

    const db2Children: SidebarTreeNode[] = [
      { key: 'conn-db2-table-0', title: 'users', type: 'table', isLeaf: true },
    ];
    const updated = replaceSidebarTreeNodeChildren(canonical, 'conn-db2', db2Children);

    // Untouched db1 branch and its 500 table nodes must remain identical by reference.
    expect(updated[0].children?.[0]).toBe(canonical[0].children?.[0]);
    expect(updated[0].children?.[0].children).toBe(canonical[0].children?.[0].children);
    expect(updated[0].children?.[1].children).toHaveLength(1);
    expect(updated[0].children?.[1].children?.[0].key).toBe('conn-db2-table-0');
  });

  it('still deduplicates keys when replaced children collide with existing tree keys', () => {
    const tree: SidebarTreeNode[] = [
      {
        key: 'conn',
        title: 'Main',
        type: 'connection',
        children: [
          {
            key: 'conn-db1',
            title: 'db1',
            type: 'database',
            children: [{ key: 'dup-key', title: 'first', type: 'table', isLeaf: true }],
          },
          { key: 'conn-db2', title: 'db2', type: 'database' },
        ],
      },
    ];

    const updated = replaceSidebarTreeNodeChildren(tree, 'conn-db2', [
      { key: 'dup-key', title: 'duplicate', type: 'table', isLeaf: true },
      { key: 'unique-key', title: 'ok', type: 'table', isLeaf: true },
    ]);

    expect(updated[0].children?.[1].children?.map((n) => n.key)).toEqual(['unique-key']);
  });

  it('prunes collapsed large databases when total loaded node budget is exceeded', () => {
    const makeLargeDb = (key: string, tableCount: number): SidebarTreeNode => ({
      key,
      title: key,
      type: 'database',
      children: Array.from({ length: tableCount }, (_, i) => ({
        key: `${key}-table-${i}`,
        title: `table_${i}`,
        type: 'table',
        isLeaf: true,
      })),
    });

    const tree: SidebarTreeNode[] = [
      {
        key: 'conn',
        title: 'Main',
        type: 'connection',
        children: [
          makeLargeDb('conn-db1', 6000),
          makeLargeDb('conn-db2', 6000),
        ],
      },
    ];

    // Only 2 databases loaded (<= maxLoadedDatabases: 4), but 12,000 nodes > maxLoadedNodes: 10,000.
    // db1 is collapsed and inactive, db2 is active -> db1 must be pruned.
    const pruned = resolveSidebarDatabaseTreePruneKeys({
      treeData: tree,
      expandedKeys: ['conn', 'conn-db2'],
      selectedKeys: ['conn-db2'],
      activeDatabaseKey: 'conn-db2',
      touchedAtByDatabaseKey: { 'conn-db1': 100, 'conn-db2': 200 },
      maxLoadedDatabases: 4,
      maxLoadedNodes: 10_000,
    });

    expect(pruned).toEqual(['conn-db1']);
  });
});
