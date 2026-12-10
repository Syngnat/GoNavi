import { describe, expect, it } from 'vitest';
import { buildDatabaseErGraph, type DatabaseErTableSnapshot } from './databaseErDiagramModel';
import { computeDatabaseErLayout } from './databaseErLayout';

const makeTable = (
  tableName: string,
  foreignKeys: DatabaseErTableSnapshot['foreignKeys'] = [],
): DatabaseErTableSnapshot => ({
  tableName,
  comment: '',
  columns: [
    { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
    { name: 'name', type: 'varchar(64)', nullable: 'YES', key: '', extra: '', comment: '' },
  ],
  foreignKeys,
  uniqueKeyGroups: [],
});

describe('databaseErLayout', () => {
  it('places connected components via dagre and isolated tables in a non-overlapping grid below', () => {
    const tables = [
      makeTable('users'),
      makeTable('orders', [{ name: 'fk1', columnName: 'user_id', refTableName: 'users', refColumnName: 'id', constraintName: 'fk1' }]),
      makeTable('iso_a'),
      makeTable('iso_b'),
      makeTable('iso_c'),
      makeTable('iso_d'),
    ];
    const graph = buildDatabaseErGraph({
      tables,
      selectedTableKeys: new Set(tables.map((item) => item.tableName)),
      includeInferredRelations: false,
      hideIsolatedTables: false,
    });

    const layout = computeDatabaseErLayout(graph.nodes, graph.edges, 'LR', new Set());
    expect(layout.positions.size).toBe(6);

    const boxes = Array.from(layout.positions.values());
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const overlaps = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
        expect(overlaps).toBe(false);
      }
    }

    const usersBox = layout.positions.get('db-er:users')!;
    const isoBox = layout.positions.get('db-er:iso_a')!;
    expect(isoBox.y).toBeGreaterThan(usersBox.y + usersBox.height);
  });

  it('reserves extra loop headroom for self-referencing tables in both LR and TB layouts', () => {
    const tables: DatabaseErTableSnapshot[] = [
      {
        tableName: 'iam_tenant',
        comment: '',
        columns: [
          { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
        ],
        foreignKeys: [],
        uniqueKeyGroups: [],
      },
      {
        tableName: 'iam_org_node',
        comment: '',
        columns: [
          { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
          { name: 'tenant_id', type: 'bigint', nullable: 'NO', key: '', extra: '', comment: '' },
          { name: 'parent_id', type: 'bigint', nullable: 'YES', key: '', extra: '', comment: '' },
        ],
        foreignKeys: [
          { name: 'fk_org_tenant', columnName: 'tenant_id', refTableName: 'iam_tenant', refColumnName: 'id', constraintName: 'fk_org_tenant' },
        ],
        uniqueKeyGroups: [],
      },
      {
        tableName: 'iam_permission',
        comment: '',
        columns: [
          { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
          { name: 'tenant_id', type: 'bigint', nullable: 'NO', key: '', extra: '', comment: '' },
          { name: 'parent_id', type: 'bigint', nullable: 'YES', key: '', extra: '', comment: '' },
        ],
        foreignKeys: [
          { name: 'fk_perm_tenant', columnName: 'tenant_id', refTableName: 'iam_tenant', refColumnName: 'id', constraintName: 'fk_perm_tenant' },
        ],
        uniqueKeyGroups: [],
      },
    ];
    const graph = buildDatabaseErGraph({
      tables,
      selectedTableKeys: new Set(['iam_tenant', 'iam_org_node', 'iam_permission']),
      includeInferredRelations: true,
      hideIsolatedTables: false,
    });

    const lrLayout = computeDatabaseErLayout(graph.nodes, graph.edges, 'LR', new Set());
    const orgLR = lrLayout.positions.get('db-er:iam_org_node')!;
    const permLR = lrLayout.positions.get('db-er:iam_permission')!;
    // LR 顶部自环预留了 >= 44px 顶部空间，且同层两张自关联表垂直间距 >= 78px
    expect(Math.min(orgLR.y, permLR.y)).toBeGreaterThanOrEqual(76);
    const verticalGapLR = Math.abs(permLR.y - orgLR.y) - orgLR.height;
    expect(verticalGapLR).toBeGreaterThanOrEqual(78);

    const tbLayout = computeDatabaseErLayout(graph.nodes, graph.edges, 'TB', new Set());
    const orgTB = tbLayout.positions.get('db-er:iam_org_node')!;
    const permTB = tbLayout.positions.get('db-er:iam_permission')!;
    // TB 同层两张自关联表左右并排时，水平间距 >= 132px，给右侧自环与标签留足空间
    const horizontalGapTB = Math.abs(permTB.x - orgTB.x) - orgTB.width;
    expect(horizontalGapTB).toBeGreaterThanOrEqual(132);
    expect(tbLayout.bounds.width).toBeGreaterThanOrEqual(Math.max(orgTB.x + orgTB.width, permTB.x + permTB.width) + 104);
  });
});
