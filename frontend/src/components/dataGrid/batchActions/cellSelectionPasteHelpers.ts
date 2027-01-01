import type React from 'react';
import {
  buildDataGridClipboardAppendedRows,
  buildDataGridClipboardPasteRows,
  type DataGridClipboardValue,
} from '../../dataGridClipboardPaste';
import {
  DATA_GRID_PASTE_OVERFLOW_MESSAGE_KEY,
  countDataGridPasteOverflow,
} from '../../dataGridClipboardPasteFeedback';
import { stripTruncatedPasteValues } from '../../../utils/dataGridTruncatedValue';

let clipboardAppendRowSequence = 0;

export const collectAddedRowKeySet = (
  addedRows: Array<Record<string, unknown>>,
  rowKeyField: string,
  rowKeyStr: (key: React.Key) => string,
): Set<string> => {
  const keys = new Set<string>();
  addedRows.forEach((row) => {
    const key = row?.[rowKeyField] as React.Key | undefined;
    if (key !== undefined && key !== null) keys.add(rowKeyStr(key));
  });
  return keys;
};

export const resolveAddedRowPasteFallbackAnchor = ({
  canModifyData,
  selectedRowKeys,
  recentAddedRowKey,
  addedRowKeys,
  rows,
  displayColumnNames,
  rowKeyField,
  rowKeyStr,
  isWritableColumn,
}: {
  canModifyData: boolean;
  selectedRowKeys: React.Key[];
  recentAddedRowKey?: string | null;
  addedRowKeys: Set<string>;
  rows: Array<Record<string, unknown>>;
  displayColumnNames: string[];
  rowKeyField: string;
  rowKeyStr: (key: React.Key) => string;
  isWritableColumn: (columnName: string) => boolean;
}): { rowKey: string; colName: string } | null => {
  if (!canModifyData || addedRowKeys.size === 0) return null;
  const writableColumn = displayColumnNames.find((columnName) => isWritableColumn(columnName));
  if (!writableColumn) return null;
  const visibleRowKeys = new Set<string>();
  rows.forEach((row) => {
    const key = row?.[rowKeyField] as React.Key | undefined;
    if (key !== undefined && key !== null) visibleRowKeys.add(rowKeyStr(key));
  });
  for (const selectedKey of selectedRowKeys) {
    const keyStr = rowKeyStr(selectedKey);
    if (addedRowKeys.has(keyStr) && visibleRowKeys.has(keyStr)) {
      return { rowKey: keyStr, colName: writableColumn };
    }
  }
  if (recentAddedRowKey && addedRowKeys.has(recentAddedRowKey) && visibleRowKeys.has(recentAddedRowKey)) {
    return { rowKey: recentAddedRowKey, colName: writableColumn };
  }
  return null;
};

export const resolveSelectedPasteTargetCells = ({
  matrix,
  currentSelection,
  currentRows,
  rowKeyField,
  rowKeyStr,
  columnIndexMap,
  splitCellKey,
}: {
  matrix: DataGridClipboardValue[][];
  currentSelection: Set<string>;
  currentRows: Array<Record<string, unknown>>;
  rowKeyField: string;
  rowKeyStr: (key: React.Key) => string;
  columnIndexMap: Map<string, number>;
  splitCellKey: (cellKey: string) => { rowKey: string; colName: string } | null;
}): Array<{ rowIndex: number; columnIndex: number }> | undefined => {
  if (matrix.length !== 1 || matrix[0]?.length !== 1 || currentSelection.size <= 1) {
    return undefined;
  }
  const rowIndexes = new Map<string, number>();
  currentRows.forEach((row, rowIndex) => {
    const key = row?.[rowKeyField] as React.Key | undefined;
    if (key !== undefined && key !== null) rowIndexes.set(rowKeyStr(key), rowIndex);
  });
  const selectedTargets = Array.from(currentSelection).flatMap((cellKey) => {
    const cell = splitCellKey(cellKey);
    if (!cell) return [];
    const rowIndex = rowIndexes.get(cell.rowKey);
    const columnIndex = columnIndexMap.get(cell.colName);
    return rowIndex === undefined || columnIndex === undefined ? [] : [{ rowIndex, columnIndex }];
  });
  return selectedTargets.length > 1 ? selectedTargets : undefined;
};

export const buildOverflowAddedRowsForPaste = ({
  matrix,
  startRowKey,
  startRowIndex,
  startColumnIndex,
  existingRowCount,
  displayColumnNames,
  rowKeyField,
  addedRowKeys,
  hasTargetCells,
  isWritableColumn,
}: {
  matrix: DataGridClipboardValue[][];
  startRowKey: string;
  startRowIndex: number;
  startColumnIndex: number;
  existingRowCount: number;
  displayColumnNames: string[];
  rowKeyField: string;
  addedRowKeys: Set<string>;
  hasTargetCells: boolean;
  isWritableColumn: (columnName: string) => boolean;
}): { rows: Array<Record<string, unknown>>; appendedCellCount: number } => {
  if (hasTargetCells || !addedRowKeys.has(startRowKey) || startRowIndex + matrix.length <= existingRowCount) {
    return { rows: [], appendedCellCount: 0 };
  }
  return buildDataGridClipboardAppendedRows({
    matrix,
    columnNames: displayColumnNames,
    startRowIndex,
    startColumnIndex,
    existingRowCount,
    rowKeyField,
    isWritableColumn,
    createRowKey: (offset) => {
      clipboardAppendRowSequence += 1;
      return `paste-${Date.now()}-${clipboardAppendRowSequence}-${offset}`;
    },
  });
};

export const buildDataGridPasteCommitPlan = ({
  matrix,
  startRowKey,
  startRowIndex,
  startColumnIndex,
  currentRows,
  displayColumnNames,
  targetCells,
  rowKeyField,
  addedRowKeys,
  modifiedRows,
  deletedRowKeys,
  rowKeyStr,
  isWritableColumn,
  isValueEqual,
}: {
  matrix: DataGridClipboardValue[][];
  startRowKey: string;
  startRowIndex: number;
  startColumnIndex: number;
  currentRows: Array<Record<string, unknown>>;
  displayColumnNames: string[];
  targetCells?: Array<{ rowIndex: number; columnIndex: number }>;
  rowKeyField: string;
  addedRowKeys: Set<string>;
  modifiedRows: Record<string, Record<string, unknown>>;
  deletedRowKeys: Set<string>;
  rowKeyStr: (key: React.Key) => string;
  isWritableColumn: (columnName: string) => boolean;
  isValueEqual: (left: unknown, right: unknown, columnName?: string) => boolean;
}) => {
  const result = buildDataGridClipboardPasteRows({
    matrix,
    rows: currentRows,
    columnNames: displayColumnNames,
    startRowIndex,
    startColumnIndex,
    targetCells,
    rowKeyField,
    addedRowKeys,
    modifiedRows,
    deletedRowKeys,
    isWritableColumn,
    isValueEqual,
  });

  const appended = buildOverflowAddedRowsForPaste({
    matrix,
    startRowKey,
    startRowIndex,
    startColumnIndex,
    existingRowCount: currentRows.length,
    displayColumnNames,
    rowKeyField,
    addedRowKeys,
    hasTargetCells: !!targetCells,
    isWritableColumn,
  });

  const rowsByKey = new Map<string, Record<string, unknown>>();
  currentRows.forEach((row) => {
    const key = row?.[rowKeyField] as React.Key | undefined;
    if (key !== undefined && key !== null) rowsByKey.set(rowKeyStr(key), row);
  });

  const stripped = stripTruncatedPasteValues(
    result,
    (rowKey, column) => {
      if (addedRowKeys.has(rowKey)) return rowsByKey.get(rowKey)?.[column];
      const existing = modifiedRows[rowKey];
      if (existing && Object.prototype.hasOwnProperty.call(existing, column)) return existing[column];
      return rowsByKey.get(rowKey)?.[column];
    },
  );

  return {
    stripped,
    appended,
    totalUpdatedCells: stripped.updatedCellCount + appended.appendedCellCount,
    totalUpdatedRows: stripped.rows.length + appended.rows.length,
  };
};

export const applyDataGridPasteCommitPlan = ({
  plan,
  rowKeyField,
  rowKeyStr,
  setAddedRows,
  setModifiedRows,
  setModifiedColumns,
}: {
  plan: ReturnType<typeof buildDataGridPasteCommitPlan>;
  rowKeyField: string;
  rowKeyStr: (key: React.Key) => string;
  setAddedRows: React.Dispatch<React.SetStateAction<Array<Record<string, unknown>>>>;
  setModifiedRows: React.Dispatch<React.SetStateAction<Record<string, Record<string, unknown>>>>;
  setModifiedColumns: React.Dispatch<React.SetStateAction<Record<string, Set<string>>>>;
}): void => {
  const pasteRowsByKey = new Map(plan.stripped.rows.map((row) => [row.rowKey, row]));
  setAddedRows((prev) => {
    const updated = prev.map((row) => {
      const key = row?.[rowKeyField] as React.Key | undefined;
      if (key === undefined || key === null) return row;
      const pasteRow = pasteRowsByKey.get(rowKeyStr(key));
      return pasteRow?.isAdded ? { ...row, ...pasteRow.values } : row;
    });
    return plan.appended.rows.length > 0 ? [...updated, ...plan.appended.rows] : updated;
  });
  setModifiedRows((prev) => {
    const next = { ...prev };
    plan.stripped.rows.forEach((row) => {
      if (row.isAdded) return;
      if (Object.keys(row.modifiedValues).length === 0) delete next[row.rowKey];
      else next[row.rowKey] = row.modifiedValues;
    });
    return next;
  });
  setModifiedColumns((prev) => {
    const next = { ...prev };
    plan.stripped.rows.forEach((row) => {
      if (row.isAdded) return;
      if (row.modifiedColumnNames.length === 0) delete next[row.rowKey];
      else next[row.rowKey] = new Set(row.modifiedColumnNames);
    });
    return next;
  });
};

export const DATA_GRID_NATIVE_PASTE_GUARD = 'input, textarea, select, [contenteditable="true"], .ant-modal, .ant-dropdown, .ant-select-dropdown, .ant-picker-dropdown, .ant-popover';
const DATA_GRID_NATIVE_OVERLAY_GUARD = '.ant-modal, .ant-dropdown, .ant-select-dropdown, .ant-picker-dropdown, .ant-popover';

export const isNativeEditablePasteTarget = (el: HTMLElement | null): boolean => {
  if (!el) return false;
  const matched = el.closest(DATA_GRID_NATIVE_PASTE_GUARD) as HTMLElement | null;
  if (!matched) return false;
  if (typeof matched.tagName === 'string' && matched.tagName.toUpperCase() === 'INPUT') {
    const inputType = String((matched as HTMLInputElement).type || '').toLowerCase();
    if ((inputType === 'checkbox' || inputType === 'radio') && !el.closest(DATA_GRID_NATIVE_OVERLAY_GUARD)) {
      return false;
    }
  }
  return true;
};

export const computeAdjustedPasteOverflow = ({
  matrix,
  startRowIndex,
  startColumnIndex,
  rowCount,
  columnCount,
  appendedRowCount,
  hasTargetCells,
}: {
  matrix: DataGridClipboardValue[][];
  startRowIndex: number;
  startColumnIndex: number;
  rowCount: number;
  columnCount: number;
  appendedRowCount: number;
  hasTargetCells: boolean;
}): { rows: number; columns: number; messageKey: typeof DATA_GRID_PASTE_OVERFLOW_MESSAGE_KEY } => {
  const rawOverflow = hasTargetCells ? { rows: 0, columns: 0 } : countDataGridPasteOverflow({
    matrix,
    startRowIndex,
    startColumnIndex,
    rowCount,
    columnCount,
  });
  return {
    rows: Math.max(0, rawOverflow.rows - appendedRowCount),
    columns: rawOverflow.columns,
    messageKey: DATA_GRID_PASTE_OVERFLOW_MESSAGE_KEY,
  };
};

export interface ScrollableDataGridTableInstance {
  scrollTo?: (config: { top?: number; index?: number; align?: 'top' | 'bottom' | 'auto' }) => void;
}

export const scrollDataGridToBottom = (
  container: HTMLElement | null,
  tableInstance?: ScrollableDataGridTableInstance | null,
  lastIndex = -1,
): void => {
  if (!container) return;
  const target = (
    container.querySelector('.ant-table-tbody-virtual-holder')
    || container.querySelector('.rc-virtual-list-holder')
    || container.querySelector('.ant-table-body')
  ) as HTMLElement | null;
  if (tableInstance && typeof tableInstance.scrollTo === 'function') {
    if (target && target.scrollHeight > 0) {
      // Prefer synchronous numeric scrollTo({ top }) over async { index, align }
      // so rc-virtual-list mounts the bottom window immediately without a delayed
      // useScrollTo layout effect pulling scrollTop back above bottom padding.
      tableInstance.scrollTo({ top: target.scrollHeight });
    } else if (lastIndex >= 0) {
      tableInstance.scrollTo({ index: lastIndex, align: 'bottom' });
    }
  }
  if (target) {
    target.scrollTop = target.scrollHeight;
  }
};
