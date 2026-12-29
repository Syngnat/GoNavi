import { describe, expect, it } from 'vitest';
import { buildDataGridCommitChangeSet } from './dataGrid/core/dataGridCommitChangeSet';
import { GONAVI_ROW_KEY } from './dataGrid/core/dataGridCellKeys';
import { normalizeDataGridCommitCellValue } from './dataGridCommitValues';

const normalize = (type: string, value: unknown, mode: 'insert' | 'update' = 'update') => (
  normalizeDataGridCommitCellValue({
    columnName: 'INSTCODE',
    value,
    mode,
    dbType: 'postgresql',
    meta: { type },
  })
);

describe('normalizeDataGridCommitCellValue', () => {
  it.each([
    'NUMBER(10,2)',
    'numeric(18,4)',
    'decimal(30,10)',
    'Int32',
    'UInt64',
    'BIGINT',
    'DOUBLE PRECISION',
    'BINARY_DOUBLE',
    'MONEY',
  ])('recognizes %s as a numeric commit type', (type) => {
    expect(normalize(type, '1192')).toBe(1192);
  });

  it('turns safe integer text into a number for numeric columns', () => {
    expect(normalize('NUMBER', '1192')).toBe(1192);
    expect(normalize('NUMBER(10,2)', '1192.50')).toBe(1192.5);
    expect(normalize('BIGINT', '-001192')).toBe(-1192);
  });

  it('keeps integer text outside the JavaScript safe range unchanged', () => {
    expect(normalize('BIGINT', '9007199254740991')).toBe(9007199254740991);
    expect(normalize('BIGINT', '9007199254740992')).toBe('9007199254740992');
    expect(normalize('BIGINT', '-9007199254740992')).toBe('-9007199254740992');
  });

  it('keeps high-precision decimal text unchanged', () => {
    expect(normalize('DECIMAL(30,20)', '0.10000000000000001')).toBe('0.10000000000000001');
    expect(normalize('NUMERIC', '12345678901234567890.123')).toBe('12345678901234567890.123');
  });

  it('does not coerce numeric-looking text in non-numeric columns', () => {
    expect(normalize('VARCHAR(20)', '1192')).toBe('1192');
    expect(normalize('TEXT', '9007199254740992')).toBe('9007199254740992');
  });

  it('preserves null, undefined, and blank values', () => {
    expect(normalize('NUMBER', null)).toBeNull();
    expect(normalize('NUMBER', undefined)).toBeUndefined();
    expect(normalize('NUMBER', '')).toBe('');
    expect(normalize('NUMBER', '   ')).toBe('   ');
  });

  it('keeps numeric grid edits typed in the submitted change set', () => {
    const result = buildDataGridCommitChangeSet({
      addedRows: [],
      modifiedRows: {
        '1': { INSTCODE: '1192' },
      },
      deletedRowKeys: new Set<string>(),
      data: [{ [GONAVI_ROW_KEY]: 1, INSTCODE: 0, ROWID: 105258 }],
      editLocator: {
        strategy: 'all-columns',
        columns: ['INSTCODE', 'ROWID'],
        valueColumns: ['INSTCODE', 'ROWID'],
        readOnly: false,
      },
      visibleColumnNames: ['INSTCODE', 'ROWID'],
      rowKeyToString: String,
      normalizeCommitCellValue: (columnName, value, mode) => normalizeDataGridCommitCellValue({
        columnName,
        value,
        mode,
        dbType: 'postgresql',
        meta: { type: columnName === 'INSTCODE' ? 'NUMBER' : 'BIGINT' },
      }),
      shouldCommitColumn: () => true,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.changes.updates).toHaveLength(1);
    expect(result.changes.updates[0].values.INSTCODE).toBe(1192);
  });

  it('normalizes temporal values used by delete and update locators', () => {
    const result = buildDataGridCommitChangeSet({
      addedRows: [],
      modifiedRows: {
        '2': {
          [GONAVI_ROW_KEY]: 2,
          ID: 2,
          INDATE: '2026-11-11T15:00:00+08:00',
          NAME: 'changed',
        },
      },
      deletedRowKeys: new Set<string>(['1']),
      data: [
        {
          [GONAVI_ROW_KEY]: 1,
          ID: 1,
          INDATE: '2026-11-11T14:36:20+08:00',
          NAME: 'deleted',
        },
        {
          [GONAVI_ROW_KEY]: 2,
          ID: 2,
          INDATE: '2026-11-11T15:00:00+08:00',
          NAME: 'before',
        },
      ],
      editLocator: {
        strategy: 'all-columns',
        columns: ['ID', 'INDATE', 'NAME'],
        valueColumns: ['ID', 'INDATE', 'NAME'],
        readOnly: false,
      },
      visibleColumnNames: ['ID', 'INDATE', 'NAME'],
      rowKeyToString: String,
      normalizeCommitCellValue: (columnName, value, mode) => normalizeDataGridCommitCellValue({
        columnName,
        value,
        mode,
        dbType: 'dameng',
        meta: {
          type: columnName === 'INDATE' ? 'TIMESTAMP' : columnName === 'ID' ? 'INTEGER' : 'VARCHAR2(64)',
        },
      }),
      shouldCommitColumn: () => true,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.changes.deletes).toEqual([{
      ID: 1,
      INDATE: '2026-11-11 14:36:20',
      NAME: 'deleted',
    }]);
    expect(result.changes.updates).toHaveLength(1);
    expect(result.changes.updates[0].keys).toEqual({
      ID: 2,
      INDATE: '2026-11-11 15:00:00',
      NAME: 'before',
    });
    expect(result.changes.updates[0].values).toEqual({ NAME: 'changed' });
  });
});

describe('commit column names with surrounding whitespace', () => {
  const input = {
    addedRows: [],
    modifiedRows: {},
    deletedRowKeys: new Set<string>(),
    data: [{ [GONAVI_ROW_KEY]: 1, id: 1, code: 'first', ' code ': 'second' }],
    editLocator: { strategy: 'primary-key' as const, columns: ['id'], valueColumns: ['id'], readOnly: false },
    visibleColumnNames: ['id', 'code', ' code '],
    rowKeyToString: String,
    normalizeCommitCellValue: (_column: string, value: unknown) => value,
    shouldCommitColumn: (column: string) => column !== GONAVI_ROW_KEY,
  };

  it('preserves both exact columns in SQLite table updates and their before-images', () => {
    const changes = { code: 'keep', ' code ': null };
    for (const patch of [changes, { ...input.data[0], ...changes }]) {
      const result = buildDataGridCommitChangeSet({ ...input, isSQLiteTable: true, modifiedRows: { '1': patch } });
      expect(result.ok && result.changes.updates).toEqual([{
        keys: { id: 1 }, values: changes, previousValues: { code: 'first', ' code ': 'second' },
      }]);
    }
  });

  it('keeps SQLite alias, locator, missing column and non-update guards', () => {
    const update = { ...input, isSQLiteTable: true, modifiedRows: { '1': { ' code ': null } } };
    const pk = input.editLocator;
    for (const overrides of [
      { editLocator: { ...pk, writableColumns: { ' code ': 'code' } } },
      { editLocator: { ...pk, strategy: 'all-columns' as const } },
      { editLocator: { ...pk, columns: ['code'], valueColumns: ['code'] } },
      { editLocator: { ...pk, valueColumns: ['otherId'] } },
      {
        editLocator: { ...pk, columns: ['[id]'], valueColumns: ['[id]'] },
        data: [{ ...input.data[0], '[id]': 2 }],
        visibleColumnNames: [...input.visibleColumnNames, '[id]'],
      },
      { visibleColumnNames: ['id', ' id ', 'code', ' code '] },
      { modifiedRows: { '1': { ' missing ': null } } },
      { modifiedRows: { '1': { id: 2, ' code ': null } } },
      { addedRows: [{ ' code ': 'new' }] },
      { deletedRowKeys: new Set(['1']) },
    ]) {
      expect(buildDataGridCommitChangeSet({ ...update, ...overrides }).ok).toBe(false);
    }
  });

  it('rejects the entire change set instead of redirecting writes to a trimmed name', () => {
    const result = buildDataGridCommitChangeSet({
      ...input,
      modifiedRows: { '1': { code: 'keep', ' code ': 'edited' } },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('" code "');
  });

  it('rejects unsafe insert targets and delete snapshots, including mapped columns', () => {
    expect(buildDataGridCommitChangeSet({
      ...input,
      addedRows: [{ label: 'edited' }],
      editLocator: { ...input.editLocator, writableColumns: { label: ' code ' } },
    }).ok).toBe(false);
    expect(buildDataGridCommitChangeSet({ ...input, deletedRowKeys: new Set(['1']) }).ok).toBe(false);
  });

  it('rejects a locator whose trimmed name could refer to two different columns', () => {
    expect(buildDataGridCommitChangeSet({
      ...input,
      editLocator: { ...input.editLocator, columns: ['code'], valueColumns: ['code'] },
      modifiedRows: { '1': { id: 2 } },
    }).ok).toBe(false);
  });

  it('allows a change to the ordinary column when the padded column is untouched', () => {
    const result = buildDataGridCommitChangeSet({
      ...input,
      modifiedRows: { '1': { ...input.data[0], code: 'edited' } },
    });
    expect(result.ok && result.changes.updates[0].values).toEqual({ code: 'edited' });
  });

  it('allows editing the ordinary column when writableColumns also contains a later padded column', () => {
    const result = buildDataGridCommitChangeSet({
      ...input,
      editLocator: { ...input.editLocator, writableColumns: { code: 'code', ' code ': ' code ' } },
      modifiedRows: { '1': { ...input.data[0], code: 'edited' } },
    });
    expect(result.ok && result.changes.updates[0].values).toEqual({ code: 'edited' });
  });

  it('rejects editing when a padded writableColumns key shadows the ordinary key', () => {
    const shadowed = buildDataGridCommitChangeSet({
      ...input,
      editLocator: { ...input.editLocator, writableColumns: { ' code ': ' code ', code: 'code' } },
      modifiedRows: { '1': { code: 'edited' } },
    });
    expect(shadowed.ok).toBe(false);
    if (!shadowed.ok) expect(shadowed.error).toContain('" code "');

    const paddedAlias = buildDataGridCommitChangeSet({
      ...input,
      editLocator: { ...input.editLocator, writableColumns: { ' label ': 'code' } },
      modifiedRows: { '1': { label: 'edited' } },
    });
    expect(paddedAlias.ok).toBe(false);
    if (!paddedAlias.ok) expect(paddedAlias.error).toContain('" label "');
  });

  it('still rejects editing the padded column when writableColumns lists the ordinary column first', () => {
    const result = buildDataGridCommitChangeSet({
      ...input,
      editLocator: { ...input.editLocator, writableColumns: { code: 'code', ' code ': ' code ' } },
      modifiedRows: { '1': { code: 'keep', ' code ': 'edited' } },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('" code "');
  });

  it('rejects a locator collision regardless of letter casing', () => {
    const result = buildDataGridCommitChangeSet({
      ...input,
      data: [{ [GONAVI_ROW_KEY]: 1, id: 1, CODE: 'first', ' code ': 'second' }],
      visibleColumnNames: ['id', 'CODE', ' code '],
      editLocator: { ...input.editLocator, columns: ['CODE'], valueColumns: ['CODE'] },
      modifiedRows: { '1': { id: 2 } },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('" code "');
  });

  it('rejects an all-columns locator collision regardless of letter casing', () => {
    const result = buildDataGridCommitChangeSet({
      ...input,
      data: [{ [GONAVI_ROW_KEY]: 1, ID: 1, CODE: 'first', ' code ': 'second' }],
      visibleColumnNames: ['ID', 'CODE', ' code '],
      editLocator: { strategy: 'all-columns', columns: ['ID', 'CODE'], valueColumns: ['ID', 'CODE'], readOnly: false },
      modifiedRows: { '1': { ID: 2 } },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('" code "');
  });

  it('rejects a clean alias mapped to a padded target column in updates and delete snapshots', () => {
    const mappedLocator = {
      ...input.editLocator,
      writableColumns: { id: 'id', label: ' code ' },
    };
    const updateResult = buildDataGridCommitChangeSet({
      ...input,
      data: [{ [GONAVI_ROW_KEY]: 1, id: 1, label: 'first' }],
      visibleColumnNames: ['id', 'label'],
      editLocator: mappedLocator,
      modifiedRows: { '1': { label: 'edited' } },
    });
    expect(updateResult.ok).toBe(false);
    if (!updateResult.ok) expect(updateResult.error).toContain('" code "');

    const deleteResult = buildDataGridCommitChangeSet({
      ...input,
      data: [{ [GONAVI_ROW_KEY]: 1, id: 1, label: 'first' }],
      visibleColumnNames: ['id', 'label'],
      editLocator: mappedLocator,
      deletedRowKeys: new Set(['1']),
    });
    expect(deleteResult.ok).toBe(false);
    if (!deleteResult.ok) expect(deleteResult.error).toContain('" code "');
  });
});
