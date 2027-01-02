import { describe, expect, it } from 'vitest';

import {
  DUCKDB_ROWID_LOCATOR_COLUMN,
  ORACLE_ROWID_LOCATOR_COLUMN,
  filterHiddenLocatorColumns,
  resolveEditRowLocator,
  resolveRowLocatorValues,
} from './rowLocator';

const uniqueIndex = (name: string, columnName: string, seqInIndex = 1) => ({
  name,
  columnName,
  seqInIndex,
  nonUnique: 0,
  indexType: 'BTREE',
});

const normalIndex = (name: string, columnName: string, seqInIndex = 1) => ({
  name,
  columnName,
  seqInIndex,
  nonUnique: 1,
  indexType: 'BTREE',
});

describe('resolveEditRowLocator', () => {
  it('prefers an exact primary key even when a case variant comes first', () => {
    const locator = resolveEditRowLocator({
      dbType: 'postgres',
      resultColumns: ['ID', 'id', 'note'],
      primaryKeys: ['id'],
    });
    expect(resolveRowLocatorValues(locator, { ID: 2, id: 1 })).toEqual({ ok: true, values: { id: 1 } });
  });

  it('prefers an exact unique key and still accepts an unambiguous case fallback', () => {
    const locator = resolveEditRowLocator({
      dbType: 'postgres',
      resultColumns: ['CODE', 'code', 'TENANT'],
      indexes: [uniqueIndex('uk', 'code', 1), uniqueIndex('uk', 'tenant', 2)],
    });
    expect(locator.valueColumns).toEqual(['code', 'TENANT']);
  });

  it('does not guess which case variant supplies a missing key', () => {
    const locator = resolveEditRowLocator({
      dbType: 'postgres',
      resultColumns: ['ID', 'Id'],
      primaryKeys: ['id'],
    });
    expect(resolveRowLocatorValues(locator, { ID: 2, Id: 1 }).ok).toBe(false);
  });

  it('keeps distinct values for case-sensitive all-column locators', () => {
    const locator = resolveEditRowLocator({ dbType: 'postgres', resultColumns: ['ID', 'id'] });
    const values = { ID: 2, id: 1 };
    expect(resolveRowLocatorValues(locator, values)).toEqual({ ok: true, values });
  });

  it('prefers primary keys over unique indexes', () => {
    expect(resolveEditRowLocator({
      dbType: 'mysql',
      resultColumns: ['ID', 'EMAIL'],
      primaryKeys: ['ID'],
      indexes: [uniqueIndex('uk_email', 'EMAIL')],
    })).toEqual({
      strategy: 'primary-key',
      columns: ['ID'],
      valueColumns: ['ID'],
      readOnly: false,
    });
  });

  it('uses a unique index when there is no primary key', () => {
    expect(resolveEditRowLocator({
      dbType: 'mysql',
      resultColumns: ['EMAIL', 'NAME'],
      indexes: [uniqueIndex('uk_email', 'EMAIL')],
    })).toEqual({
      strategy: 'unique-key',
      columns: ['EMAIL'],
      valueColumns: ['EMAIL'],
      readOnly: false,
    });
  });

  it('sorts composite unique index columns by sequence', () => {
    expect(resolveEditRowLocator({
      dbType: 'postgres',
      resultColumns: ['TENANT_ID', 'CODE', 'NAME'],
      indexes: [
        uniqueIndex('uk_tenant_code', 'CODE', 2),
        uniqueIndex('uk_tenant_code', 'TENANT_ID', 1),
      ],
    })).toMatchObject({
      strategy: 'unique-key',
      columns: ['TENANT_ID', 'CODE'],
      valueColumns: ['TENANT_ID', 'CODE'],
      readOnly: false,
    });
  });

  it('falls back to all-columns matching when only non-unique indexes exist', () => {
    expect(resolveEditRowLocator({
      dbType: 'mysql',
      resultColumns: ['NAME'],
      indexes: [normalIndex('idx_name', 'NAME')],
    })).toMatchObject({
      strategy: 'all-columns',
      columns: ['NAME'],
      valueColumns: ['NAME'],
      readOnly: false,
      reason: 'No primary key or unique index was detected, so rows will be located by matching all columns. Edit with care.',
    });
  });

  it('falls back to all-columns matching when primary key columns are missing from result columns', () => {
    expect(resolveEditRowLocator({
      dbType: 'oracle',
      resultColumns: ['NAME'],
      primaryKeys: ['ID'],
    })).toMatchObject({
      strategy: 'all-columns',
      columns: ['NAME'],
      readOnly: false,
    });
  });

  it('localizes the all-columns hint through the provided translator', () => {
    const translate = (key: string) => ({
      'data_viewer.edit_hint.all_columns_locator': '未偵測到主鍵或唯一索引，將使用全欄位匹配定位資料列，請謹慎編輯。',
    }[key] ?? key);

    expect(resolveEditRowLocator({
      dbType: 'mysql',
      resultColumns: ['NAME'],
      primaryKeys: ['TENANT_ID', 'ID'],
      translate,
    })).toMatchObject({
      strategy: 'all-columns',
      readOnly: false,
      reason: '未偵測到主鍵或唯一索引，將使用全欄位匹配定位資料列，請謹慎編輯。',
    });

    expect(resolveEditRowLocator({
      dbType: 'oracle',
      resultColumns: ['NAME'],
      allowOracleRowID: true,
      translate,
    })).toMatchObject({
      strategy: 'all-columns',
      columns: ['NAME'],
      readOnly: false,
    });

    expect(resolveEditRowLocator({
      dbType: 'duckdb',
      resultColumns: ['name'],
      allowDuckDBRowID: true,
      translate,
    })).toMatchObject({
      strategy: 'all-columns',
      columns: ['name'],
      readOnly: false,
    });
  });

  it('uses Oracle ROWID when no primary or unique key is available', () => {
    expect(resolveEditRowLocator({
      dbType: 'oracle',
      resultColumns: ['NAME', ORACLE_ROWID_LOCATOR_COLUMN],
      allowOracleRowID: true,
    })).toEqual({
      strategy: 'oracle-rowid',
      columns: ['ROWID'],
      valueColumns: [ORACLE_ROWID_LOCATOR_COLUMN],
      hiddenColumns: [ORACLE_ROWID_LOCATOR_COLUMN],
      readOnly: false,
    });
  });

  it('uses DuckDB rowid when no primary or unique key is available', () => {
    expect(resolveEditRowLocator({
      dbType: 'duckdb',
      resultColumns: ['name', DUCKDB_ROWID_LOCATOR_COLUMN],
      allowDuckDBRowID: true,
    })).toEqual({
      strategy: 'duckdb-rowid',
      columns: ['rowid'],
      valueColumns: [DUCKDB_ROWID_LOCATOR_COLUMN],
      hiddenColumns: [DUCKDB_ROWID_LOCATOR_COLUMN],
      readOnly: false,
    });
  });
});

describe('resolveRowLocatorValues', () => {
  it('extracts locator values from the original row', () => {
    const locator = resolveEditRowLocator({
      dbType: 'mysql',
      resultColumns: ['EMAIL', 'NAME'],
      indexes: [uniqueIndex('uk_email', 'EMAIL')],
    });

    expect(resolveRowLocatorValues(locator, { EMAIL: 'a@example.com', NAME: 'A' })).toEqual({
      ok: true,
      values: { EMAIL: 'a@example.com' },
    });
  });

  it('rejects nullable unique locator values', () => {
    const locator = resolveEditRowLocator({
      dbType: 'mysql',
      resultColumns: ['EMAIL', 'NAME'],
      indexes: [uniqueIndex('uk_email', 'EMAIL')],
    });

    expect(resolveRowLocatorValues(locator, { EMAIL: null, NAME: 'A' }, {
      emptyLocatorValue: (column) => `Locator column ${column} is empty, so changes cannot be submitted safely.`,
    })).toEqual({
      ok: false,
      error: 'Locator column EMAIL is empty, so changes cannot be submitted safely.',
    });
  });

  it('uses injected messages when no safe locator is available', () => {
    expect(resolveRowLocatorValues(undefined, { EMAIL: 'a@example.com' }, {
      noSafeLocator: () => 'No safe row locator is available for this result set.',
    })).toEqual({
      ok: false,
      error: 'No safe row locator is available for this result set.',
    });
  });

  it('extracts DuckDB rowid locator values from the original row', () => {
    const locator = resolveEditRowLocator({
      dbType: 'duckdb',
      resultColumns: ['name', DUCKDB_ROWID_LOCATOR_COLUMN],
      allowDuckDBRowID: true,
    });

    expect(resolveRowLocatorValues(locator, { name: 'launch', [DUCKDB_ROWID_LOCATOR_COLUMN]: 17 })).toEqual({
      ok: true,
      values: { rowid: 17 },
    });
  });

  it('collects non-empty scalar values for all-columns locators', () => {
    const locator = resolveEditRowLocator({
      dbType: 'mysql',
      resultColumns: ['ID', 'NAME', 'NOTE', 'PAYLOAD'],
    });

    expect(locator.strategy).toBe('all-columns');
    expect(resolveRowLocatorValues(locator, {
      ID: 7,
      NAME: 'A',
      NOTE: null,
      PAYLOAD: { nested: true },
    })).toEqual({
      ok: true,
      values: { ID: 7, NAME: 'A' },
    });
  });

  it('skips oversized string values for all-columns locators', () => {
    const locator = resolveEditRowLocator({
      dbType: 'mysql',
      resultColumns: ['ID', 'BLOB_TEXT'],
    });

    expect(resolveRowLocatorValues(locator, {
      ID: 1,
      BLOB_TEXT: 'x'.repeat(5000),
    })).toEqual({
      ok: true,
      values: { ID: 1 },
    });
  });

  it('falls back to row keys when an all-columns locator has no columns', () => {
    const locator = resolveEditRowLocator({
      dbType: 'mysql',
      resultColumns: [],
    });

    expect(locator.strategy).toBe('all-columns');
    expect(resolveRowLocatorValues(locator, {
      ID: 3,
      NAME: 'B',
      __gonavi_row_key__: 'internal',
    })).toEqual({
      ok: true,
      values: { ID: 3, NAME: 'B' },
    });
  });

  it('rejects all-columns rows without any usable locator value', () => {
    const locator = resolveEditRowLocator({
      dbType: 'mysql',
      resultColumns: ['NOTE'],
    });

    expect(resolveRowLocatorValues(locator, { NOTE: null }, {
      noSafeLocator: () => 'No usable locator values.',
    })).toEqual({
      ok: false,
      error: 'No usable locator values.',
    });
  });
});

describe('filterHiddenLocatorColumns', () => {
  it('removes hidden Oracle ROWID columns from displayed columns', () => {
    const locator = resolveEditRowLocator({
      dbType: 'oracle',
      resultColumns: ['NAME', ORACLE_ROWID_LOCATOR_COLUMN],
      allowOracleRowID: true,
    });

    expect(filterHiddenLocatorColumns(['NAME', ORACLE_ROWID_LOCATOR_COLUMN], locator)).toEqual(['NAME']);
  });

  it('removes hidden DuckDB rowid columns from displayed columns', () => {
    const locator = resolveEditRowLocator({
      dbType: 'duckdb',
      resultColumns: ['name', DUCKDB_ROWID_LOCATOR_COLUMN],
      allowDuckDBRowID: true,
    });

    expect(filterHiddenLocatorColumns(['name', DUCKDB_ROWID_LOCATOR_COLUMN], locator)).toEqual(['name']);
  });
});

describe('partial and expression unique index guards', () => {
  it('does not treat a partial unique index on a plain column as a table-wide unique locator', () => {
    const locator = resolveEditRowLocator({
      dbType: 'postgres',
      resultColumns: ['code', 'status'],
      indexes: [
        {
          name: 'tasks_code_active_uq',
          columnName: 'code',
          nonUnique: 0,
          seqInIndex: 1,
          indexType: 'BTREE',
          filterPredicate: "(status = 'active'::text)",
        },
      ],
    });

    expect(locator.strategy).toBe('all-columns');
  });

  it('disqualifies an entire composite unique index when any member key is an expression', () => {
    const locator = resolveEditRowLocator({
      dbType: 'postgres',
      resultColumns: ['email', 'tenant_id'],
      indexes: [
        {
          name: 'users_email_tenant_uq',
          columnName: 'lower(email)',
          nonUnique: 0,
          seqInIndex: 1,
          indexType: 'BTREE',
          isExpression: true,
        },
        {
          name: 'users_email_tenant_uq',
          columnName: 'tenant_id',
          nonUnique: 0,
          seqInIndex: 2,
          indexType: 'BTREE',
          isExpression: false,
        },
      ],
    });

    expect(locator.strategy).toBe('all-columns');
  });
});
