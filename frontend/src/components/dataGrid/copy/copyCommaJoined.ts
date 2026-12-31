import { joinValuesWithCommaForSql } from '../../../utils/sqlCommaJoin';

export interface BuildDataGridCommaJoinedTextInput {
  rows: ReadonlyArray<Record<string, unknown>>;
  columnOrder: readonly string[];
  rowKeyField: string;
  selectedCellKeys: ReadonlySet<string>;
  selectedRowKeys: readonly unknown[];
  contextRecord?: Record<string, unknown> | null;
  contextColumn?: string;
  forceColumnAllRows?: boolean;
  getColumnType?: (columnName: string) => string | undefined;
  formatCellValue?: (value: unknown, columnName: string) => unknown;
  dbType?: string;
  rowKeyStr: (key: unknown) => string;
  splitCellKey: (cellKey: string) => { rowKey: string; colName: string } | null;
}

const resolveValueItemsFromCells = (
  input: BuildDataGridCommaJoinedTextInput,
  parsedCells: Array<{ rowKey: string; colName: string }>,
): Array<{ value: unknown; columnType?: string }> => {
  const rowKeySet = new Set(parsedCells.map((cell) => cell.rowKey));
  const colSet = new Set(parsedCells.map((cell) => cell.colName));
  const cellKeySet = new Set(parsedCells.map((cell) => `${cell.rowKey}\u0000${cell.colName}`));
  const orderedCols = input.columnOrder.filter((col) => colSet.has(col));
  const orderedRows = input.rows.filter((row) => {
    const k = row?.[input.rowKeyField];
    return k !== undefined && k !== null && rowKeySet.has(input.rowKeyStr(k));
  });

  const items: Array<{ value: unknown; columnType?: string }> = [];
  for (const row of orderedRows) {
    const rKey = input.rowKeyStr(row[input.rowKeyField]);
    for (const colName of orderedCols) {
      if (!cellKeySet.has(`${rKey}\u0000${colName}`)) continue;
      const raw = row[colName];
      if (raw === null || raw === undefined) continue;
      const value = input.formatCellValue ? input.formatCellValue(raw, colName) : raw;
      items.push({ value, columnType: input.getColumnType?.(colName) });
    }
  }
  return items;
};

const resolveValueItemsFromColumnRows = (
  rows: ReadonlyArray<Record<string, unknown>>,
  columnName: string,
  input: BuildDataGridCommaJoinedTextInput,
): Array<{ value: unknown; columnType?: string }> => {
  const colType = input.getColumnType?.(columnName);
  const items: Array<{ value: unknown; columnType?: string }> = [];
  for (const row of rows) {
    const raw = row?.[columnName];
    if (raw === null || raw === undefined) continue;
    const value = input.formatCellValue ? input.formatCellValue(raw, columnName) : raw;
    items.push({ value, columnType: colType });
  }
  return items;
};

export const buildDataGridCommaJoinedText = (
  input: BuildDataGridCommaJoinedTextInput,
): string => {
  const contextColumn = String(input.contextColumn || '').trim();
  if (input.forceColumnAllRows) {
    if (!contextColumn) return '';
    const items = resolveValueItemsFromColumnRows(input.rows, contextColumn, input);
    return joinValuesWithCommaForSql(items, { dbType: input.dbType });
  }

  const parsedCells = Array.from(input.selectedCellKeys)
    .map((key) => input.splitCellKey(key))
    .filter((item): item is { rowKey: string; colName: string } => Boolean(item));

  const contextRowRawKey = input.contextRecord?.[input.rowKeyField];
  const contextRowKey = contextRowRawKey !== undefined && contextRowRawKey !== null
    ? input.rowKeyStr(contextRowRawKey)
    : '';
  const contextMatchesSingleSelectedCell = parsedCells.length === 1
    && parsedCells[0].rowKey === contextRowKey
    && parsedCells[0].colName === contextColumn;

  // Prefer active multi-cell box selection.
  if (parsedCells.length > 1) {
    const items = resolveValueItemsFromCells(input, parsedCells);
    return joinValuesWithCommaForSql(items, { dbType: input.dbType });
  }

  // When multiple rows are checked via checkboxes and there is no multi-cell box selection,
  // join the right-clicked column across all checked rows even if a single cell was focused.
  if (contextColumn && input.selectedRowKeys.length > 1) {
    const selectedRowKeySet = new Set(input.selectedRowKeys.map((key) => input.rowKeyStr(key)));
    const targetRows = input.rows.filter((row) => {
      const k = row?.[input.rowKeyField];
      return k !== undefined && k !== null && selectedRowKeySet.has(input.rowKeyStr(k));
    });
    if (targetRows.length > 0) {
      const items = resolveValueItemsFromColumnRows(targetRows, contextColumn, input);
      return joinValuesWithCommaForSql(items, { dbType: input.dbType });
    }
  }

  if (contextMatchesSingleSelectedCell) {
    const items = resolveValueItemsFromCells(input, parsedCells);
    return joinValuesWithCommaForSql(items, { dbType: input.dbType });
  }

  // Single checked row with a target column.
  if (contextColumn && input.selectedRowKeys.length > 0) {
    const selectedRowKeySet = new Set(input.selectedRowKeys.map((key) => input.rowKeyStr(key)));
    const targetRows = input.rows.filter((row) => {
      const k = row?.[input.rowKeyField];
      return k !== undefined && k !== null && selectedRowKeySet.has(input.rowKeyStr(k));
    });
    if (targetRows.length > 0) {
      const items = resolveValueItemsFromColumnRows(targetRows, contextColumn, input);
      return joinValuesWithCommaForSql(items, { dbType: input.dbType });
    }
  }

  // Finally, format the single right-clicked cell.
  if (input.contextRecord && contextColumn) {
    const items = resolveValueItemsFromColumnRows([input.contextRecord], contextColumn, input);
    return joinValuesWithCommaForSql(items, { dbType: input.dbType });
  }

  if (parsedCells.length === 1) {
    const items = resolveValueItemsFromCells(input, parsedCells);
    return joinValuesWithCommaForSql(items, { dbType: input.dbType });
  }

  return '';
};
