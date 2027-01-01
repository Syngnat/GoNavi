import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  setSharedAllColumnsData,
  setSharedConnections,
  setSharedCurrentConnectionId,
  setSharedCurrentDb,
  setSharedCurrentSchema,
  setSharedTablesData,
} from '../queryEditorCompletionState';
import { clearQueryEditorMetadataCaches } from '../queryEditorMetadataCaches';
import {
  extractEnclosingSqlStatement,
  inferEnclosingInColumnRef,
  resolveQueryEditorInColumnTypeSync,
  runQueryEditorJoinWithCommaAction,
  type MonacoJoinCommaEditorLike,
} from './queryEditorJoinComma';

const mockDBGetColumns = vi.hoisted(() => vi.fn());
vi.mock('../../../../wailsjs/go/app/App', () => ({
  DBGetColumns: mockDBGetColumns,
}));

const createMockEditor = (sql: string, startOffset: number, endOffset: number) => {
  let value = sql;
  let versionId = 1;
  const lineOffsets = [0];
  for (let i = 0; i < sql.length; i += 1) {
    if (sql[i] === '\n') lineOffsets.push(i + 1);
  }
  const offsetToPos = (offset: number) => {
    let lineIndex = 0;
    for (let i = 0; i < lineOffsets.length; i += 1) {
      if (lineOffsets[i] <= offset) lineIndex = i;
      else break;
    }
    return {
      lineNumber: lineIndex + 1,
      column: offset - lineOffsets[lineIndex] + 1,
    };
  };
  const posToOffset = (pos: { lineNumber: number; column: number }) => (
    (lineOffsets[pos.lineNumber - 1] ?? 0) + (pos.column - 1)
  );
  const start = offsetToPos(startOffset);
  const end = offsetToPos(endOffset);
  const selection = {
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: end.lineNumber,
    endColumn: end.column,
    isEmpty: () => startOffset === endOffset,
  };
  const pushUndoStop = vi.fn();
  const executeEdits = vi.fn((
    _source: string,
    edits: Array<{
      range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number };
      text: string;
    }>,
  ) => {
    const edit = edits[0];
    if (!edit) return false;
    const s = posToOffset({ lineNumber: edit.range.startLineNumber, column: edit.range.startColumn });
    const e = posToOffset({ lineNumber: edit.range.endLineNumber, column: edit.range.endColumn });
    value = `${value.slice(0, s)}${edit.text}${value.slice(e)}`;
    versionId += 1;
    return true;
  });

  const model = {
    getValue: () => value,
    getValueInRange: (range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }) => {
      const s = posToOffset({ lineNumber: range.startLineNumber, column: range.startColumn });
      const e = posToOffset({ lineNumber: range.endLineNumber, column: range.endColumn });
      return value.slice(s, e);
    },
    getOffsetAt: posToOffset,
    getPositionAt: offsetToPos,
    getVersionId: () => versionId,
  };
  let activeModel: typeof model | null = model;

  const editor: MonacoJoinCommaEditorLike = {
    getModel: () => activeModel,
    getPosition: () => start,
    getSelection: () => selection,
    pushUndoStop,
    executeEdits,
  };

  return {
    editor,
    getValue: () => value,
    bumpVersion: () => { versionId += 1; },
    swapModel: () => {
      activeModel = { ...model };
    },
    pushUndoStop,
    executeEdits,
  };
};

describe('queryEditorJoinComma', () => {
  beforeEach(() => {
    clearQueryEditorMetadataCaches();
    setSharedConnections([]);
    setSharedCurrentConnectionId('');
    setSharedCurrentDb('');
    setSharedCurrentSchema('');
    setSharedTablesData([]);
    setSharedAllColumnsData([]);
    mockDBGetColumns.mockReset();
  });

  afterEach(() => {
    clearQueryEditorMetadataCaches();
    setSharedConnections([]);
    setSharedCurrentConnectionId('');
    setSharedCurrentDb('');
    setSharedCurrentSchema('');
    setSharedTablesData([]);
    setSharedAllColumnsData([]);
  });

  it('infers qualified, unqualified, quoted, and NOT IN column references', () => {
    const sql1 = 'SELECT * FROM isms.TSOIICMRB9 t WHERE 1=1\nAND t.SEQ in(20210329112409\n20210329112522)';
    expect(inferEnclosingInColumnRef(sql1, sql1.indexOf('20210329112409'), 'oracle'))
      .toEqual({ qualifier: 't', column: 'SEQ' });

    const sql2 = 'SELECT * FROM `mk_captcha_code_record` WHERE `account` NOT IN (\n-- test\n1\n2)';
    expect(inferEnclosingInColumnRef(sql2, sql2.indexOf('\n1'), 'mysql'))
      .toEqual({ column: 'account' });

    const sql3 = "SELECT * FROM orders o WHERE o.status IN ('ok', 100\n200)";
    expect(inferEnclosingInColumnRef(sql3, sql3.indexOf('100'), 'mysql'))
      .toEqual({ qualifier: 'o', column: 'status' });

    const nonInSql = 'SELECT COUNT(1\n2) FROM orders';
    expect(inferEnclosingInColumnRef(nonInSql, nonInSql.indexOf('1'), 'mysql')).toBeNull();
  });

  it('isolates the enclosing SQL statement when multiple statements reuse the same alias', () => {
    const sql = 'SELECT * FROM orders t WHERE t.id = 1;\nSELECT * FROM users t WHERE t.code IN (100\n200);';
    const offset = sql.indexOf('100');
    expect(extractEnclosingSqlStatement(sql, offset, 'mysql').trim())
      .toBe('SELECT * FROM users t WHERE t.code IN (100\n200)');
  });

  it('quotes pure-digit values when the enclosing IN column is VARCHAR2 in metadata', () => {
    setSharedCurrentDb('isms');
    setSharedTablesData([{ dbName: 'isms', tableName: 'TSOIICMRB9' }]);
    setSharedAllColumnsData([
      { dbName: 'isms', tableName: 'TSOIICMRB9', name: 'SEQ', type: 'VARCHAR2(14 BYTE)' },
    ]);

    const selected = '20210329112409\n20210329112522\n20210329113204';
    const sql = `SELECT * FROM isms.TSOIICMRB9 t WHERE 1=1\nAND t.SEQ in(${selected}\n)`;
    const start = sql.indexOf(selected);
    const mock = createMockEditor(sql, start, start + selected.length);

    const result = runQueryEditorJoinWithCommaAction(mock.editor, 'oracle');
    expect(result).toBe(true);
    expect(mock.getValue()).toBe(
      "SELECT * FROM isms.TSOIICMRB9 t WHERE 1=1\nAND t.SEQ in('20210329112409', '20210329112522', '20210329113204'\n)",
    );
    expect(mock.pushUndoStop).toHaveBeenCalledTimes(2);
  });

  it('keeps numeric values unquoted when the enclosing IN column is BIGINT in metadata', () => {
    setSharedCurrentDb('app');
    setSharedTablesData([{ dbName: 'app', tableName: 'orders' }]);
    setSharedAllColumnsData([
      { dbName: 'app', tableName: 'orders', name: 'id', type: 'bigint(20) unsigned' },
    ]);

    const selected = '101\n102\n103';
    const sql = `SELECT * FROM orders WHERE id IN (${selected})`;
    const start = sql.indexOf(selected);
    const mock = createMockEditor(sql, start, start + selected.length);

    const result = runQueryEditorJoinWithCommaAction(mock.editor, 'mysql');
    expect(result).toBe(true);
    expect(mock.getValue()).toBe('SELECT * FROM orders WHERE id IN (101, 102, 103)');
  });

  it('lazily fetches table columns via DBGetColumns when metadata is not cached yet', async () => {
    setSharedCurrentConnectionId('conn-oracle');
    setSharedCurrentDb('isms');
    setSharedConnections([{
      id: 'conn-oracle',
      name: 'Oracle Prod',
      config: { type: 'oracle', host: '127.0.0.1', port: 1521, user: 'isms', database: 'isms' },
    } as any]);
    mockDBGetColumns.mockResolvedValueOnce({
      success: true,
      data: [{ name: 'SEQ', type: 'VARCHAR2(14 BYTE)' }],
    });

    const selected = '20210329112409\n20210329112522';
    const sql = `SELECT * FROM isms.TSOIICMRB9 t WHERE t.SEQ IN (${selected})`;
    const start = sql.indexOf(selected);
    const syncInfo = resolveQueryEditorInColumnTypeSync(sql, start, 'oracle');
    expect(syncInfo.unloadedTableTarget).toMatchObject({ dbName: 'isms', lookupTableName: 'TSOIICMRB9' });

    const mock = createMockEditor(sql, start, start + selected.length);
    const result = await runQueryEditorJoinWithCommaAction(mock.editor, 'oracle');
    expect(result).toBe(true);
    expect(mockDBGetColumns).toHaveBeenCalledWith(expect.anything(), 'isms', 'TSOIICMRB9');
    expect(mock.getValue()).toBe(
      "SELECT * FROM isms.TSOIICMRB9 t WHERE t.SEQ IN ('20210329112409', '20210329112522')",
    );
  });

  it('falls back cleanly when column metadata is unavailable', () => {
    const selected = '00123\n4D0415B280\n42';
    const sql = `SELECT * FROM unknown_tbl WHERE code IN (${selected})`;
    const start = sql.indexOf(selected);
    const mock = createMockEditor(sql, start, start + selected.length);

    const result = runQueryEditorJoinWithCommaAction(mock.editor, 'oracle');
    expect(result).toBe(true);
    expect(mock.getValue()).toBe("SELECT * FROM unknown_tbl WHERE code IN ('00123', '4D0415B280', 42)");
  });

  it('joins the enclosing bracket inner content directly when selection is collapsed inside brackets', () => {
    setSharedCurrentDb('mkefu_test_new');
    setSharedTablesData([{ dbName: 'mkefu_test_new', tableName: 'mk_captcha_code_record' }]);
    setSharedAllColumnsData([
      { dbName: 'mkefu_test_new', tableName: 'mk_captcha_code_record', name: 'account', type: 'varchar(64)' },
    ]);

    const sql = [
      'SELECT *',
      'FROM `mk_captcha_code_record`',
      'WHERE account IN (',
      '    1',
      '    2',
      '    3',
      '    );',
    ].join('\n');
    // Caret sits on `2` with no selection.
    const caretOffset = sql.indexOf('    2') + 4;
    const mock = createMockEditor(sql, caretOffset, caretOffset);

    const result = runQueryEditorJoinWithCommaAction(mock.editor, 'mysql');
    expect(result).toBe(true);
    expect(mock.getValue()).toBe([
      'SELECT *',
      'FROM `mk_captcha_code_record`',
      'WHERE account IN (',
      "    '1', '2', '3'",
      '    );',
    ].join('\n'));
  });

  it('aborts async lazy edit when version changes or editor swaps models while DBGetColumns is in flight', async () => {
    setSharedCurrentConnectionId('conn-pg');
    setSharedCurrentDb('prod_db');
    setSharedConnections([{
      id: 'conn-pg',
      name: 'Postgres Prod',
      config: { type: 'postgres', host: '127.0.0.1', port: 5432, user: 'pg', database: 'prod_db' },
    } as any]);

    let resolveColumns!: (val: unknown) => void;
    mockDBGetColumns.mockImplementationOnce(() => new Promise((resolve) => {
      resolveColumns = resolve;
    }));

    const selected = '101\n102';
    const sql = `SELECT * FROM public.users u WHERE u.code IN (${selected})`;
    const start = sql.indexOf(selected);
    const mock = createMockEditor(sql, start, start + selected.length);

    const pending = runQueryEditorJoinWithCommaAction(mock.editor, 'postgres');
    expect(mockDBGetColumns).toHaveBeenCalledWith(expect.anything(), 'prod_db', 'public.users');
    // Simulate switching to a different model with the exact same versionId (1).
    mock.swapModel();
    resolveColumns({ success: true, data: [{ name: 'code', type: 'varchar' }] });
    expect(await pending).toBe(false);
    expect(mock.executeEdits).not.toHaveBeenCalled();

    // Also test stale versionId cancellation on the same model.
    clearQueryEditorMetadataCaches();
    mockDBGetColumns.mockImplementationOnce(() => new Promise((resolve) => {
      resolveColumns = resolve;
    }));
    const mock2 = createMockEditor(sql, start, start + selected.length);
    const pending2 = runQueryEditorJoinWithCommaAction(mock2.editor, 'postgres');
    mock2.bumpVersion();
    resolveColumns({ success: true, data: [{ name: 'code', type: 'varchar' }] });
    expect(await pending2).toBe(false);
    expect(mock2.executeEdits).not.toHaveBeenCalled();
  });

  it('falls back to value inference when lazy DBGetColumns rejects', async () => {
    setSharedCurrentConnectionId('conn-oracle');
    setSharedCurrentDb('isms');
    setSharedConnections([{
      id: 'conn-oracle',
      name: 'Oracle',
      config: { type: 'oracle', host: '127.0.0.1', port: 1521, user: 'isms', database: 'isms' },
    } as any]);
    mockDBGetColumns.mockRejectedValueOnce(new Error('network timeout'));

    const selected = '00123\n42';
    const sql = `SELECT * FROM isms.T_TEST t WHERE t.COL IN (${selected})`;
    const start = sql.indexOf(selected);
    const mock = createMockEditor(sql, start, start + selected.length);

    expect(await runQueryEditorJoinWithCommaAction(mock.editor, 'oracle')).toBe(true);
    expect(mock.getValue()).toBe("SELECT * FROM isms.T_TEST t WHERE t.COL IN ('00123', 42)");
  });

  it('fetches all unloaded tables in a JOIN when the IN column belongs to a later joined table', async () => {
    setSharedCurrentConnectionId('conn-mysql');
    setSharedCurrentDb('shop');
    setSharedConnections([{
      id: 'conn-mysql',
      name: 'MySQL Prod',
      config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', database: 'shop' },
    } as any]);
    mockDBGetColumns.mockImplementation(async (_cfg, _db, tableName) => {
      if (tableName === 'orders') {
        return { success: true, data: [{ name: 'id', type: 'bigint' }, { name: 'customer_id', type: 'bigint' }] };
      }
      if (tableName === 'customers') {
        return { success: true, data: [{ name: 'id', type: 'bigint' }, { name: 'customer_code', type: 'varchar(32)' }] };
      }
      return { success: true, data: [] };
    });

    const selected = '211143\n211251\n211873';
    const sql = `SELECT * FROM orders o JOIN customers c ON o.customer_id = c.id WHERE customer_code in(${selected});`;
    const start = sql.indexOf(selected);
    const mock = createMockEditor(sql, start, start + selected.length);

    const result = await runQueryEditorJoinWithCommaAction(mock.editor, 'mysql');
    expect(result).toBe(true);
    expect(mock.getValue()).toBe(
      "SELECT * FROM orders o JOIN customers c ON o.customer_id = c.id WHERE customer_code in('211143', '211251', '211873');",
    );
  });

  it('uses table schema from sharedTablesData and 3-part db.schema.table names when lazy-fetching columns', async () => {
    setSharedCurrentConnectionId('conn-pg');
    setSharedCurrentDb('appdb');
    setSharedCurrentSchema('');
    setSharedTablesData([{ dbName: 'appdb', tableName: 'biz.orders' }]);
    setSharedConnections([{
      id: 'conn-pg',
      name: 'Postgres',
      config: { type: 'postgres', host: '127.0.0.1', port: 5432, user: 'pg', database: 'appdb' },
    } as any]);
    mockDBGetColumns.mockResolvedValueOnce({
      success: true,
      data: [{ name: 'order_no', type: 'character varying' }],
    });

    const selected = '211143\n211251';
    const sql = `SELECT * FROM orders WHERE order_no in(${selected});`;
    const start = sql.indexOf(selected);
    const mock = createMockEditor(sql, start, start + selected.length);

    expect(await runQueryEditorJoinWithCommaAction(mock.editor, 'postgres')).toBe(true);
    expect(mockDBGetColumns).toHaveBeenCalledWith(expect.anything(), 'appdb', 'biz.orders');
    expect(mock.getValue()).toBe("SELECT * FROM orders WHERE order_no in('211143', '211251');");

    clearQueryEditorMetadataCaches();
    setSharedCurrentConnectionId('conn-mssql');
    setSharedCurrentDb('master');
    setSharedTablesData([]);
    setSharedConnections([{
      id: 'conn-mssql',
      name: 'MSSQL',
      config: { type: 'sqlserver', host: '127.0.0.1', port: 1433, user: 'sa', database: 'master' },
    } as any]);
    mockDBGetColumns.mockResolvedValueOnce({
      success: true,
      data: [{ name: 'order_no', type: 'nvarchar(50)' }],
    });

    const mssql = `SELECT * FROM LeYanERP.dbo.Orders WHERE order_no in(${selected});`;
    const mssqlStart = mssql.indexOf(selected);
    const mssqlMock = createMockEditor(mssql, mssqlStart, mssqlStart + selected.length);

    expect(await runQueryEditorJoinWithCommaAction(mssqlMock.editor, 'sqlserver')).toBe(true);
    expect(mockDBGetColumns).toHaveBeenCalledWith(expect.anything(), 'LeYanERP', 'dbo.Orders');
    expect(mssqlMock.getValue()).toBe("SELECT * FROM LeYanERP.dbo.Orders WHERE order_no in('211143', '211251');");
  });

  it('resolves the nearest statement without semicolons, CTEs, subqueries, wrapped expressions, and keyword column names', () => {
    setSharedCurrentDb('app');
    setSharedTablesData([
      { dbName: 'app', tableName: 'numeric_tbl' },
      { dbName: 'app', tableName: 'string_tbl' },
    ]);
    setSharedAllColumnsData([
      { dbName: 'app', tableName: 'numeric_tbl', name: 'id', type: 'bigint' },
      { dbName: 'app', tableName: 'string_tbl', name: 'id', type: 'varchar(32)' },
      { dbName: 'app', tableName: 'string_tbl', name: 'group', type: 'varchar(32)' },
    ]);

    const rawValues = '211143\n211251';

    // 1) Multiple statements without semicolons must not be shadowed by an earlier statement's BIGINT id.
    const multiNoSemi = `SELECT * FROM numeric_tbl WHERE id = 1\n\nSELECT * FROM string_tbl WHERE id in(${rawValues})`;
    const mock1 = createMockEditor(multiNoSemi, multiNoSemi.indexOf(rawValues), multiNoSemi.indexOf(rawValues) + rawValues.length);
    expect(runQueryEditorJoinWithCommaAction(mock1.editor, 'mysql')).toBe(true);
    expect(mock1.getValue()).toContain("WHERE id in('211143', '211251')");

    // 2) Derived table alias `t` should fall back to underlying physical table `string_tbl`.
    const subquerySql = `SELECT * FROM (SELECT id FROM string_tbl) t WHERE t.id in(${rawValues})`;
    const mock2 = createMockEditor(subquerySql, subquerySql.indexOf(rawValues), subquerySql.indexOf(rawValues) + rawValues.length);
    expect(runQueryEditorJoinWithCommaAction(mock2.editor, 'mysql')).toBe(true);
    expect(mock2.getValue()).toBe("SELECT * FROM (SELECT id FROM string_tbl) t WHERE t.id in('211143', '211251')");

    // 3) CTE alias should resolve underlying physical table `string_tbl`.
    const cteSql = `WITH cte AS (SELECT id FROM string_tbl) SELECT * FROM cte WHERE cte.id in(${rawValues})`;
    const mock3 = createMockEditor(cteSql, cteSql.indexOf(rawValues), cteSql.indexOf(rawValues) + rawValues.length);
    expect(runQueryEditorJoinWithCommaAction(mock3.editor, 'mysql')).toBe(true);
    expect(mock3.getValue()).toBe("WITH cte AS (SELECT id FROM string_tbl) SELECT * FROM cte WHERE cte.id in('211143', '211251')");

    // 4) Wrapped expression `(id)` / `COALESCE(id, '')` / `TRIM(id)` / `CAST(id AS VARCHAR)` and quoted keyword column.
    const wrappedSql = `SELECT * FROM string_tbl WHERE COALESCE(id, '') in(${rawValues})`;
    const mock4 = createMockEditor(wrappedSql, wrappedSql.indexOf(rawValues), wrappedSql.indexOf(rawValues) + rawValues.length);
    expect(runQueryEditorJoinWithCommaAction(mock4.editor, 'mysql')).toBe(true);
    expect(mock4.getValue()).toBe("SELECT * FROM string_tbl WHERE COALESCE(id, '') in('211143', '211251')");

    const trimSql = `SELECT * FROM unknown_tbl WHERE TRIM(code) in(${rawValues})`;
    const mock5 = createMockEditor(trimSql, trimSql.indexOf(rawValues), trimSql.indexOf(rawValues) + rawValues.length);
    expect(runQueryEditorJoinWithCommaAction(mock5.editor, 'mysql')).toBe(true);
    expect(mock5.getValue()).toBe("SELECT * FROM unknown_tbl WHERE TRIM(code) in('211143', '211251')");

    const keywordColSql = `SELECT * FROM string_tbl WHERE \`group\` in(${rawValues})`;
    const mock6 = createMockEditor(keywordColSql, keywordColSql.indexOf(rawValues), keywordColSql.indexOf(rawValues) + rawValues.length);
    expect(runQueryEditorJoinWithCommaAction(mock6.editor, 'mysql')).toBe(true);
    expect(mock6.getValue()).toBe("SELECT * FROM string_tbl WHERE `group` in('211143', '211251')");

    const parenthesizedSql = `SELECT * FROM string_tbl s WHERE (s.id) in(${rawValues})`;
    const mock7 = createMockEditor(parenthesizedSql, parenthesizedSql.indexOf(rawValues), parenthesizedSql.indexOf(rawValues) + rawValues.length);
    expect(runQueryEditorJoinWithCommaAction(mock7.editor, 'mysql')).toBe(true);
    expect(mock7.getValue()).toBe("SELECT * FROM string_tbl s WHERE (s.id) in('211143', '211251')");

    const castSql = `SELECT * FROM numeric_tbl WHERE CAST(id AS VARCHAR(32)) in(${rawValues})`;
    const mock8 = createMockEditor(castSql, castSql.indexOf(rawValues), castSql.indexOf(rawValues) + rawValues.length);
    expect(runQueryEditorJoinWithCommaAction(mock8.editor, 'mysql')).toBe(true);
    expect(mock8.getValue()).toBe("SELECT * FROM numeric_tbl WHERE CAST(id AS VARCHAR(32)) in('211143', '211251')");

    const convertSql = `SELECT * FROM numeric_tbl WHERE CONVERT(VARCHAR(32), id) in(${rawValues})`;
    const mock9 = createMockEditor(convertSql, convertSql.indexOf(rawValues), convertSql.indexOf(rawValues) + rawValues.length);
    expect(runQueryEditorJoinWithCommaAction(mock9.editor, 'sqlserver')).toBe(true);
    expect(mock9.getValue()).toBe("SELECT * FROM numeric_tbl WHERE CONVERT(VARCHAR(32), id) in('211143', '211251')");
  });

  it('uses explicit tab context fallback when shared globals are empty and caches subsequent hits synchronously', async () => {
    setSharedConnections([{
      id: 'conn-tab',
      name: 'MySQL Tab',
      config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', database: 'default_shop' },
    } as any]);
    mockDBGetColumns.mockResolvedValueOnce({
      success: true,
      data: [{ name: 'biz_no', type: 'varchar(64)' }],
    });

    const selected = '211143\n211251';
    const sql = `SELECT * FROM t_bill WHERE biz_no in(${selected});`;
    const start = sql.indexOf(selected);
    const mock = createMockEditor(sql, start, start + selected.length);

    const result = await runQueryEditorJoinWithCommaAction(mock.editor, 'mysql', {
      connectionId: 'conn-tab',
      dbName: '',
      schemaName: '',
    });
    expect(result).toBe(true);
    expect(mockDBGetColumns).toHaveBeenCalledTimes(1);
    expect(mockDBGetColumns).toHaveBeenCalledWith(expect.anything(), 'default_shop', 't_bill');
    expect(mock.getValue()).toBe("SELECT * FROM t_bill WHERE biz_no in('211143', '211251');");

    // Second invocation on the same tab connection resolves synchronously from queryEditorColumnsCache.
    const mock2 = createMockEditor(sql, start, start + selected.length);
    expect(runQueryEditorJoinWithCommaAction(mock2.editor, 'mysql', {
      connectionId: 'conn-tab',
      dbName: '',
      schemaName: '',
    })).toBe(true);
    expect(mockDBGetColumns).toHaveBeenCalledTimes(1);
    expect(mock2.getValue()).toBe("SELECT * FROM t_bill WHERE biz_no in('211143', '211251');");
  });

  it('prefers current database/schema table over stale another-db table and lazy-fetches when preloaded column lacks type', async () => {
    setSharedCurrentConnectionId('conn-mysql');
    setSharedCurrentDb('prod_db');
    setSharedConnections([{
      id: 'conn-mysql',
      name: 'MySQL',
      config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', database: 'prod_db' },
    } as any]);
    setSharedTablesData([
      { dbName: 'archive_db', tableName: 'users' },
      { dbName: 'prod_db', tableName: 'users' },
    ]);
    // archive_db.users is preloaded with BIGINT code, while prod_db.users only has an untyped stub.
    setSharedAllColumnsData([
      { dbName: 'archive_db', tableName: 'users', name: 'code', type: 'bigint' },
      { dbName: 'prod_db', tableName: 'users', name: 'code', type: '' },
    ]);
    mockDBGetColumns.mockResolvedValueOnce({
      success: true,
      data: [{ name: 'code', type: 'varchar(32)' }],
    });

    const selected = '211143\n211251';
    const sql = `SELECT * FROM users WHERE code in(${selected});`;
    const start = sql.indexOf(selected);
    const mock = createMockEditor(sql, start, start + selected.length);

    expect(await runQueryEditorJoinWithCommaAction(mock.editor, 'mysql')).toBe(true);
    expect(mockDBGetColumns).toHaveBeenCalledWith(expect.anything(), 'prod_db', 'users');
    expect(mock.getValue()).toBe("SELECT * FROM users WHERE code in('211143', '211251');");
  });

  it('aborts async lazy edit when tab connection, database, or schema changes via live context getters', async () => {
    setSharedConnections([{
      id: 'conn-a',
      name: 'MySQL A',
      config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', database: 'db_a' },
    } as any]);

    let activeConnId = 'conn-a';
    let activeDb = 'db_a';
    let activeSchema = 'public';
    let resolveCols!: (value: unknown) => void;
    mockDBGetColumns.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCols = resolve;
    }));

    const selected = '211143\n211251';
    const sql = `SELECT * FROM orders WHERE code in(${selected});`;
    const start = sql.indexOf(selected);
    const mock = createMockEditor(sql, start, start + selected.length);

    const pending = runQueryEditorJoinWithCommaAction(mock.editor, 'mysql', {
      connectionId: activeConnId,
      dbName: activeDb,
      schemaName: activeSchema,
      getConnectionId: () => activeConnId,
      getDbName: () => activeDb,
      getSchemaName: () => activeSchema,
    });
    // Switch active tab database while DBGetColumns is still in flight.
    activeDb = 'db_b';
    resolveCols({ success: true, data: [{ name: 'code', type: 'varchar(32)' }] });
    expect(await pending).toBe(false);
    expect(mock.executeEdits).not.toHaveBeenCalled();

    // Also verify switching schema cancels in-flight edit.
    clearQueryEditorMetadataCaches();
    activeDb = 'db_a';
    mockDBGetColumns.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCols = resolve;
    }));
    const mock2 = createMockEditor(sql, start, start + selected.length);
    const pending2 = runQueryEditorJoinWithCommaAction(mock2.editor, 'mysql', {
      connectionId: activeConnId,
      dbName: activeDb,
      schemaName: activeSchema,
      getConnectionId: () => activeConnId,
      getDbName: () => activeDb,
      getSchemaName: () => activeSchema,
    });
    activeSchema = 'analytics';
    resolveCols({ success: true, data: [{ name: 'code', type: 'varchar(32)' }] });
    expect(await pending2).toBe(false);
    expect(mock2.executeEdits).not.toHaveBeenCalled();
  });

  it('keeps target table across upsert/MERGE clauses, SQL Server db..table, and PostgreSQL ::type casts', async () => {
    setSharedCurrentDb('app');
    setSharedTablesData([{ dbName: 'app', tableName: 'orders' }]);
    setSharedAllColumnsData([
      { dbName: 'app', tableName: 'orders', name: 'code', type: 'varchar(32)' },
      { dbName: 'app', tableName: 'orders', name: 'id', type: 'bigint' },
    ]);

    const selected = '211143\n211251';

    // 1) PostgreSQL ON CONFLICT ... DO UPDATE ... WHERE orders.code IN (...)
    const pgUpsert = `INSERT INTO orders (id, code) VALUES (1, '10') ON CONFLICT (id) DO UPDATE SET code = '20' WHERE orders.code IN (${selected});`;
    const mockUpsert = createMockEditor(pgUpsert, pgUpsert.indexOf(selected), pgUpsert.indexOf(selected) + selected.length);
    expect(runQueryEditorJoinWithCommaAction(mockUpsert.editor, 'postgres')).toBe(true);
    expect(mockUpsert.getValue()).toContain("WHERE orders.code IN ('211143', '211251')");

    // 2) MERGE INTO orders ... WHEN MATCHED THEN UPDATE ... WHERE t.code IN (...)
    const mergeSql = `MERGE INTO orders t USING src s ON t.id = s.id WHEN MATCHED THEN UPDATE SET t.code = s.code WHERE t.code IN (${selected});`;
    const mockMerge = createMockEditor(mergeSql, mergeSql.indexOf(selected), mergeSql.indexOf(selected) + selected.length);
    expect(runQueryEditorJoinWithCommaAction(mockMerge.editor, 'sqlserver')).toBe(true);
    expect(mockMerge.getValue()).toContain("WHERE t.code IN ('211143', '211251')");

    // 3) PostgreSQL ::type casts (varchar(32), character varying, bigint)
    const pgCastStr = `SELECT * FROM orders WHERE id::varchar(32) IN (${selected});`;
    const mockPgStr = createMockEditor(pgCastStr, pgCastStr.indexOf(selected), pgCastStr.indexOf(selected) + selected.length);
    expect(runQueryEditorJoinWithCommaAction(mockPgStr.editor, 'postgres')).toBe(true);
    expect(mockPgStr.getValue()).toBe("SELECT * FROM orders WHERE id::varchar(32) IN ('211143', '211251');");

    const pgCastCharVarying = `SELECT * FROM orders WHERE id::character varying IN (${selected});`;
    const mockPgCharVar = createMockEditor(pgCastCharVarying, pgCastCharVarying.indexOf(selected), pgCastCharVarying.indexOf(selected) + selected.length);
    expect(runQueryEditorJoinWithCommaAction(mockPgCharVar.editor, 'postgres')).toBe(true);
    expect(mockPgCharVar.getValue()).toBe("SELECT * FROM orders WHERE id::character varying IN ('211143', '211251');");

    const pgCastNum = `SELECT * FROM orders WHERE code::bigint IN (${selected});`;
    const mockPgNum = createMockEditor(pgCastNum, pgCastNum.indexOf(selected), pgCastNum.indexOf(selected) + selected.length);
    expect(runQueryEditorJoinWithCommaAction(mockPgNum.editor, 'postgres')).toBe(true);
    expect(mockPgNum.getValue()).toBe('SELECT * FROM orders WHERE code::bigint IN (211143, 211251);');

    // 4) SQL Server db..table omitted default schema syntax
    clearQueryEditorMetadataCaches();
    setSharedCurrentConnectionId('conn-mssql');
    setSharedCurrentDb('master');
    setSharedTablesData([]);
    setSharedAllColumnsData([]);
    setSharedConnections([{
      id: 'conn-mssql',
      name: 'MSSQL',
      config: { type: 'sqlserver', host: '127.0.0.1', port: 1433, user: 'sa', database: 'master' },
    } as any]);
    mockDBGetColumns.mockResolvedValueOnce({
      success: true,
      data: [{ name: 'dict_code', type: 'nvarchar(32)' }],
    });

    const mssqlDoubleDot = `SELECT * FROM LeYanERP..Tb_DictionaryType WHERE dict_code IN (${selected});`;
    const mockDoubleDot = createMockEditor(
      mssqlDoubleDot,
      mssqlDoubleDot.indexOf(selected),
      mssqlDoubleDot.indexOf(selected) + selected.length,
    );
    expect(await runQueryEditorJoinWithCommaAction(mockDoubleDot.editor, 'sqlserver')).toBe(true);
    expect(mockDBGetColumns).toHaveBeenCalledWith(expect.anything(), 'LeYanERP', 'Tb_DictionaryType');
    expect(mockDoubleDot.getValue()).toBe(
      "SELECT * FROM LeYanERP..Tb_DictionaryType WHERE dict_code IN ('211143', '211251');",
    );
  });
});
