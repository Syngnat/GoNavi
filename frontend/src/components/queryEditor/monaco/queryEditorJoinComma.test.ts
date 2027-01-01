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
});
