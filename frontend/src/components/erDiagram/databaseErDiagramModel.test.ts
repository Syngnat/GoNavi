import { describe, expect, it } from 'vitest';
import {
  buildDatabaseErGraph,
  computeInitialSelectedTableKeys,
  normalizeDatabaseErSnapshotPayload,
  type DatabaseErTableSnapshot,
} from './databaseErDiagramModel';

const makeTable = (
  tableName: string,
  columns: Array<{ name: string; type: string; key?: string }>,
  foreignKeys: DatabaseErTableSnapshot['foreignKeys'] = [],
): DatabaseErTableSnapshot => ({
  tableName,
  comment: '',
  columns: columns.map((item) => ({
    name: item.name,
    type: item.type,
    nullable: item.key === 'PRI' ? 'NO' : 'YES',
    key: item.key || '',
    extra: '',
    comment: '',
  })),
  foreignKeys,
  uniqueKeyGroups: [],
});

describe('databaseErDiagramModel', () => {
  it('builds physical and optional inferred edges and supports hiding isolated tables', () => {
    const tables = [
      makeTable('users', [{ name: 'id', type: 'bigint', key: 'PRI' }, { name: 'email', type: 'varchar(128)' }]),
      makeTable('orders', [{ name: 'id', type: 'bigint', key: 'PRI' }, { name: 'user_id', type: 'bigint' }], [
        { name: 'fk_orders_user', columnName: 'user_id', refTableName: 'users', refColumnName: 'id', constraintName: 'fk_orders_user' },
      ]),
      makeTable('audit_logs', [{ name: 'id', type: 'bigint', key: 'PRI' }, { name: 'order_id', type: 'bigint' }]),
      makeTable('settings', [{ name: 'k', type: 'varchar(64)', key: 'PRI' }]),
    ];
    const selected = new Set(['users', 'orders', 'audit_logs', 'settings']);

    const physicalOnly = buildDatabaseErGraph({
      tables,
      selectedTableKeys: selected,
      includeInferredRelations: false,
      hideIsolatedTables: true,
    });
    expect(physicalOnly.nodes.map((node) => node.tableName)).toEqual(['users', 'orders']);
    expect(physicalOnly.physicalRelationCount).toBe(1);
    expect(physicalOnly.inferredRelationCount).toBe(0);
    expect(physicalOnly.hiddenIsolatedCount).toBe(2);

    const withInferred = buildDatabaseErGraph({
      tables,
      selectedTableKeys: selected,
      includeInferredRelations: true,
      hideIsolatedTables: false,
    });
    expect(withInferred.nodes).toHaveLength(4);
    expect(withInferred.physicalRelationCount).toBe(1);
    expect(withInferred.inferredRelationCount).toBe(1);
    expect(withInferred.edges.some((edge) => edge.relationSource === 'inferred')).toBe(true);
  });

  it('applies large-database threshold guard preferring connected tables first', () => {
    const tables = Array.from({ length: 80 }, (_, idx) => makeTable(
      `t_${idx}`,
      [{ name: 'id', type: 'bigint', key: 'PRI' }],
      idx === 1
        ? [{ name: 'fk_1_0', columnName: 't_0_id', refTableName: 't_0', refColumnName: 'id', constraintName: 'fk_1_0' }]
        : [],
    ));
    const physical = [
      {
        sourceTableName: 't_1',
        targetTableName: 't_0',
        columnName: 't_0_id',
        refColumnName: 'id',
        constraintName: 'fk_1_0',
        direction: 'outgoing' as const,
        relationSource: 'physical' as const,
      },
    ];
    const result = computeInitialSelectedTableKeys(tables, physical, undefined, 60);
    expect(result.truncatedByLargeDbGuard).toBe(true);
    expect(result.selectedKeys).toEqual(['t_0', 't_1']);
  });

  it('normalizes backend snapshot payload defensively', () => {
    const normalized = normalizeDatabaseErSnapshotPayload(
      {
        database: 'shop',
        tables: [{ tableName: 'users', columns: [{ name: 'id', type: 'int', key: 'PRI' }] }],
        partial: true,
        warnings: ['one table failed'],
      },
      'fallback_db',
    );
    expect(normalized.database).toBe('shop');
    expect(normalized.tables).toHaveLength(1);
    expect(normalized.partial).toBe(true);
    expect(normalized.warnings).toEqual(['one table failed']);
  });
});
