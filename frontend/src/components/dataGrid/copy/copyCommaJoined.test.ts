import { describe, expect, it } from 'vitest';
import { GONAVI_ROW_KEY, makeCellKey, splitCellKey } from '../core/dataGridCellKeys';
import { buildDataGridCommaJoinedText } from './copyCommaJoined';

describe('buildDataGridCommaJoinedText', () => {
  const rows = [
    { [GONAVI_ROW_KEY]: 'r1', ID: 101, REC_REVISE_TIME: '20210325213813', CODE: '4D0415B280' },
    { [GONAVI_ROW_KEY]: 'r2', ID: 102, REC_REVISE_TIME: '20210329112409', CODE: null },
    { [GONAVI_ROW_KEY]: 'r3', ID: 103, REC_REVISE_TIME: '20210329112522', CODE: '4D04160180' },
  ];
  const columnTypes: Record<string, string> = {
    ID: 'NUMBER(10)',
    REC_REVISE_TIME: 'VARCHAR2(14 BYTE)',
    CODE: 'VARCHAR2(32 BYTE)',
  };
  const baseInput = {
    rows,
    columnOrder: ['ID', 'REC_REVISE_TIME', 'CODE'],
    rowKeyField: GONAVI_ROW_KEY,
    selectedRowKeys: [] as unknown[],
    getColumnType: (col: string) => columnTypes[col],
    dbType: 'oracle',
    rowKeyStr: (key: unknown) => String(key),
    splitCellKey,
  };

  it('quotes pure-digit VARCHAR2 cells in multi-cell selection', () => {
    const selectedCellKeys = new Set([
      makeCellKey('r1', 'REC_REVISE_TIME'),
      makeCellKey('r2', 'REC_REVISE_TIME'),
      makeCellKey('r3', 'REC_REVISE_TIME'),
    ]);
    const text = buildDataGridCommaJoinedText({
      ...baseInput,
      selectedCellKeys,
      contextRecord: rows[0],
      contextColumn: 'REC_REVISE_TIME',
    });
    expect(text).toBe("'20210325213813', '20210329112409', '20210329112522'");
  });

  it('keeps numeric NUMBER/BIGINT cells unquoted', () => {
    const selectedCellKeys = new Set([
      makeCellKey('r1', 'ID'),
      makeCellKey('r3', 'ID'),
    ]);
    const text = buildDataGridCommaJoinedText({
      ...baseInput,
      selectedCellKeys,
      contextRecord: rows[0],
      contextColumn: 'ID',
    });
    expect(text).toBe('101, 103');
  });

  it('skips NULL cells and joins checkbox-selected rows for the right-clicked column', () => {
    const text = buildDataGridCommaJoinedText({
      ...baseInput,
      selectedCellKeys: new Set<string>(),
      selectedRowKeys: ['r1', 'r2', 'r3'],
      contextRecord: rows[0],
      contextColumn: 'CODE',
    });
    expect(text).toBe("'4D0415B280', '4D04160180'");
  });

  it('uses the right-clicked cell instead of a stale single focused cell elsewhere', () => {
    const text = buildDataGridCommaJoinedText({
      ...baseInput,
      selectedCellKeys: new Set([makeCellKey('r1', 'ID')]),
      contextRecord: rows[2],
      contextColumn: 'REC_REVISE_TIME',
    });
    expect(text).toBe("'20210329112522'");
  });

  it('joins all non-null values in a column when triggered from column header', () => {
    const text = buildDataGridCommaJoinedText({
      ...baseInput,
      selectedCellKeys: new Set([makeCellKey('r1', 'ID')]),
      contextColumn: 'CODE',
      forceColumnAllRows: true,
    });
    expect(text).toBe("'4D0415B280', '4D04160180'");
  });

  it('prioritizes multiple checkbox-selected rows even when a single cell is focused', () => {
    const text = buildDataGridCommaJoinedText({
      ...baseInput,
      selectedCellKeys: new Set([makeCellKey('r1', 'REC_REVISE_TIME')]),
      selectedRowKeys: ['r1', 'r2', 'r3'],
      contextRecord: rows[0],
      contextColumn: 'REC_REVISE_TIME',
    });
    expect(text).toBe("'20210325213813', '20210329112409', '20210329112522'");
  });

  it('preserves display column order across multi-column selections and applies formatCellValue', () => {
    const selectedCellKeys = new Set([
      makeCellKey('r1', 'CODE'),
      makeCellKey('r1', 'ID'),
    ]);
    const text = buildDataGridCommaJoinedText({
      ...baseInput,
      selectedCellKeys,
      contextRecord: rows[0],
      contextColumn: 'CODE',
      formatCellValue: (value, colName) => (colName === 'CODE' ? `fmt-${String(value)}` : value),
    });
    expect(text).toBe("101, 'fmt-4D0415B280'");
  });
});
