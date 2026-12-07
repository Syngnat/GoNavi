import { describe, expect, it } from 'vitest';
import { buildImportTableIndexStatements } from './importTableIndexSql';
import { supportsImportTableIndex } from './importTableTypeMapping';
import type { ImportTableColumnDraft } from './importTableTypeMapping.types';

const makeColumn = (
  name: string,
  indexKind: ImportTableColumnDraft['indexKind'],
  primaryKey = false,
): ImportTableColumnDraft => ({
  key: name,
  name,
  sourceName: name,
  logicalType: 'text',
  type: 'varchar(255)',
  nullable: !primaryKey,
  primaryKey,
  indexKind,
  comment: '',
});

describe('importTableIndexSql', () => {
  it('generates dialect-specific CREATE INDEX statements and skips primary key columns', () => {
    const columns = [
      makeColumn('id', 'unique', true),
      makeColumn('order_no', 'unique'),
      makeColumn('created_at', 'normal'),
      makeColumn('note', ''),
    ];

    expect(buildImportTableIndexStatements({
      dbType: 'mysql',
      tableName: 'orders',
      columns,
    })).toEqual([
      'CREATE UNIQUE INDEX `uk_orders_order_no` ON `orders` (`order_no`);',
      'CREATE INDEX `idx_orders_created_at` ON `orders` (`created_at`);',
    ]);

    expect(buildImportTableIndexStatements({
      dbType: 'postgres',
      tableName: 'public.orders',
      columns,
    })).toEqual([
      'CREATE UNIQUE INDEX uk_orders_order_no ON public.orders (order_no);',
      'CREATE INDEX idx_orders_created_at ON public.orders (created_at);',
    ]);

    expect(buildImportTableIndexStatements({
      dbType: 'sqlserver',
      tableName: 'dbo.orders',
      columns,
    })).toEqual([
      'CREATE UNIQUE INDEX [uk_orders_order_no] ON [dbo].[orders] ([order_no]);',
      'CREATE INDEX [idx_orders_created_at] ON [dbo].[orders] ([created_at]);',
    ]);
  });

  it('deduplicates colliding sanitized index names and keeps names within 60 chars', () => {
    const longTable = 'very_long_enterprise_orders_table_name_for_import_testing';
    const statements = buildImportTableIndexStatements({
      dbType: 'mysql',
      tableName: longTable,
      columns: [
        makeColumn('col-a', 'normal'),
        makeColumn('col a', 'normal'),
      ],
    });

    expect(statements).toHaveLength(2);
    const names = statements.map((sql) => sql.match(/CREATE INDEX `([^`]+)`/)?.[1] || '');
    expect(names[0]).not.toBe(names[1]);
    names.forEach((name) => {
      expect(name.length).toBeGreaterThan(0);
      expect(name.length).toBeLessThanOrEqual(60);
    });
  });

  it('reports index support accurately across relational and analytical/timeseries dialects', () => {
    expect(supportsImportTableIndex('mysql')).toBe(true);
    expect(supportsImportTableIndex('postgres')).toBe(true);
    expect(supportsImportTableIndex('oracle')).toBe(true);
    expect(supportsImportTableIndex('sqlserver')).toBe(true);
    expect(supportsImportTableIndex('sqlite')).toBe(true);
    expect(supportsImportTableIndex('tdengine')).toBe(false);
    expect(supportsImportTableIndex('greptimedb')).toBe(false);
    expect(supportsImportTableIndex('clickhouse')).toBe(false);
    expect(supportsImportTableIndex('hive')).toBe(false);
    expect(supportsImportTableIndex('starrocks')).toBe(false);
    expect(supportsImportTableIndex('doris')).toBe(false);
  });
});
