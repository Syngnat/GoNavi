import { describe, expect, it } from 'vitest';

import { buildCompareRepairSQL } from './compareRepairSql';
import { projectCompareDetailRows } from './dataSyncCompareDetailModel';
import { buildStudioTableDdlPreview } from './studio/studioDialectHelpers';
import { decodeFieldMetadata, decodeObjectMetadata } from './wailsDtoMetadata';
import { decodeCompareResult } from './wailsDtoRuns';

describe('TDengine DataSync super/normal/child table support', () => {
  it('emits native CREATE STABLE, child USING, and normal CREATE TABLE in compare repair SQL', () => {
    const sql = buildCompareRepairSQL(
      {
        success: true,
        message: '',
        content: 'schema',
        tables: [
          {
            table: 'meters',
            canSync: true,
            inserts: 0,
            updates: 0,
            deletes: 0,
            same: 0,
            hasSchema: true,
            targetTableExists: false,
            tableKind: 'stable',
            createTableSql:
              'CREATE STABLE IF NOT EXISTS `dst`.`meters` (`ts` TIMESTAMP, `current` FLOAT) TAGS (`location` BINARY(64))',
          },
          {
            table: 'd1001',
            canSync: true,
            inserts: 0,
            updates: 0,
            deletes: 0,
            same: 0,
            hasSchema: true,
            targetTableExists: false,
            tableKind: 'child',
            parentStable: 'meters',
            preDataSql: [
              'CREATE STABLE IF NOT EXISTS `dst`.`meters` (`ts` TIMESTAMP, `current` FLOAT) TAGS (`location` BINARY(64))',
            ],
            createTableSql:
              'CREATE TABLE IF NOT EXISTS `dst`.`d1001` USING `dst`.`meters` TAGS ("bj")',
          },
          {
            table: 'sensor_log',
            canSync: true,
            inserts: 0,
            updates: 0,
            deletes: 0,
            same: 0,
            hasSchema: true,
            targetTableExists: false,
            tableKind: 'normal',
            createTableSql:
              'CREATE TABLE IF NOT EXISTS `dst`.`sensor_log` (`ts` TIMESTAMP, `val` DOUBLE)',
          },
        ],
      },
      { dialect: 'tdengine', schema: 'dst' },
    );

    expect(sql).toContain('CREATE STABLE IF NOT EXISTS `dst`.`meters`');
    expect(sql.match(/CREATE STABLE IF NOT EXISTS `dst`\.`meters`/g)?.length).toBe(1);
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS `dst`.`d1001` USING `dst`.`meters` TAGS ("bj");');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS `dst`.`sensor_log` (`ts` TIMESTAMP, `val` DOUBLE);');
  });

  it('distinguishes super, child, and normal tables in Studio DDL preview', () => {
    const baseFields = [
      { name: 'ts', type: 'TIMESTAMP', nullable: false, ordinal: 1, key: false },
      { name: 'current', type: 'FLOAT', nullable: true, ordinal: 2, key: false },
      { name: 'location', type: 'BINARY(64)', nullable: true, ordinal: 3, key: false, tag: true },
    ];
    const baseMapping = {
      id: 'm1',
      enabled: true,
      sourceObject: 'meters',
      targetObject: 'meters',
      targetMode: 'create_or_reuse' as const,
      keyColumns: [],
      fields: [],
    };

    const stableSql = buildStudioTableDdlPreview({
      mapping: baseMapping,
      sourceType: 'tdengine',
      targetType: 'tdengine',
      targetSchema: 'dst',
      targetExists: false,
      sourceFields: baseFields,
      targetFields: [],
      sourceObjectMeta: { name: 'meters', kind: 'table', tableKind: 'stable' },
      autoAddColumns: false,
      createIndexes: false,
    });
    expect(stableSql).toContain('CREATE STABLE IF NOT EXISTS `dst`.`meters`');
    expect(stableSql).toContain(') TAGS (');
    expect(stableSql).toContain('`location` BINARY(64)');

    const childSql = buildStudioTableDdlPreview({
      mapping: { ...baseMapping, sourceObject: 'd1001', targetObject: 'd1001' },
      sourceType: 'tdengine',
      targetType: 'tdengine',
      targetSchema: 'dst',
      targetExists: false,
      sourceFields: baseFields,
      targetFields: [],
      sourceObjectMeta: { name: 'd1001', kind: 'table', tableKind: 'child', parentStable: 'meters' },
      parentStableOverride: 'meters_v2',
      autoAddColumns: false,
      createIndexes: false,
    });
    expect(childSql).toContain('CREATE TABLE IF NOT EXISTS `dst`.`d1001` USING `dst`.`meters_v2` TAGS (...);');

    const normalSql = buildStudioTableDdlPreview({
      mapping: { ...baseMapping, sourceObject: 'sensor_log', targetObject: 'sensor_log' },
      sourceType: 'tdengine',
      targetType: 'tdengine',
      targetSchema: 'dst',
      targetExists: false,
      sourceFields: baseFields.slice(0, 2),
      targetFields: [],
      sourceObjectMeta: { name: 'sensor_log', kind: 'table', tableKind: 'normal' },
      autoAddColumns: false,
      createIndexes: false,
    });
    expect(normalSql).toContain('CREATE TABLE IF NOT EXISTS `dst`.`sensor_log`');
    expect(normalSql).not.toContain('STABLE');
    expect(normalSql).not.toContain('PRIMARY KEY');
  });

  it('decodes TDengine tableKind, parentStable, TAG fields, and compare DDL metadata', () => {
    const objects = decodeObjectMetadata(
      [
        { Table: 'meters', tableKind: 'stable' },
        { Table: 'd1001', tableKind: 'child', parentStable: 'meters' },
        { Table: 'sensor_log', tableKind: 'normal' },
      ],
      'tdengine',
    );
    expect(objects[0]).toMatchObject({ name: 'meters', tableKind: 'stable' });
    expect(objects[1]).toMatchObject({ name: 'd1001', tableKind: 'child', parentStable: 'meters' });
    expect(objects[2]).toMatchObject({ name: 'sensor_log', tableKind: 'normal' });

    const fields = decodeFieldMetadata([
      { name: 'ts', type: 'TIMESTAMP', nullable: 'NO', key: '' },
      { name: 'location', type: 'BINARY(64)', nullable: 'YES', key: 'TAG', extra: 'TAG' },
    ]);
    expect(fields[0].tag).toBeUndefined();
    expect(fields[1].tag).toBe(true);

    const compare = decodeCompareResult(
      {
        success: true,
        message: '',
        content: 'schema',
        tables: [
          {
            table: 'd1001',
            canSync: true,
            inserts: 0,
            updates: 0,
            deletes: 0,
            same: 0,
            targetTableExists: false,
            tableKind: 'child',
            parentStable: 'meters',
            preDataSql: ['CREATE STABLE IF NOT EXISTS `dst`.`meters` (`ts` TIMESTAMP) TAGS (`loc` NCHAR(16))'],
            createTableSql: 'CREATE TABLE IF NOT EXISTS `dst`.`d1001` USING `dst`.`meters` TAGS ("bj")',
          },
        ],
      },
      'compare',
    );
    expect(compare.tables[0]).toMatchObject({
      tableKind: 'child',
      parentStable: 'meters',
      createTableSql: 'CREATE TABLE IF NOT EXISTS `dst`.`d1001` USING `dst`.`meters` TAGS ("bj")',
    });
    expect(compare.tables[0].preDataSql).toHaveLength(1);

    const detailRows = projectCompareDetailRows(
      {
        success: true,
        message: '',
        content: 'schema',
        tables: [
          {
            table: 'meters',
            canSync: true,
            inserts: 0,
            updates: 0,
            deletes: 0,
            same: 0,
            hasSchema: true,
            targetTableExists: true,
            schemaDiffCount: 1,
            tableKind: 'stable',
            targetTableKind: 'normal',
          },
        ],
      },
      'schema',
    );
    expect(detailRows).toHaveLength(1);
    expect(detailRows[0]).toMatchObject({
      table: 'meters',
      tableKind: 'stable',
      targetSide: 'normal',
      sourceSide: 'stable',
      risk: 'blocking',
    });
  });
});
