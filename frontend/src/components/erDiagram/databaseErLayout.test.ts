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
});
