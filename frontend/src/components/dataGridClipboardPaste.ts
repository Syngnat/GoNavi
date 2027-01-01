import {
  DATA_GRID_IN_APP_HTML_ATTR,
  DATA_GRID_IN_APP_JSON_MARKER,
  DATA_GRID_IN_APP_NULL_ATTR,
} from './dataGridClipboardPayload';

export type DataGridClipboardValue = string | null;

export interface DataGridClipboardDataReader {
  types?: readonly string[] | DOMStringList;
  getData: (format: string) => string;
}

export interface DataGridClipboardPasteRow {
  rowKey: string;
  values: Record<string, DataGridClipboardValue>;
  modifiedValues: Record<string, any>;
  modifiedColumnNames: string[];
  isAdded: boolean;
}

const toClipboardValue = (value: string): DataGridClipboardValue => (
  value === 'NULL' ? null : value
);

const toPlainTextClipboardValue = (value: string, quoted: boolean): DataGridClipboardValue => (
  !quoted && value === 'NULL' ? null : value
);

const parseDelimitedClipboardText = (
  text: string,
  delimiter: ',' | '\t',
  toValue: (value: string, quoted: boolean) => DataGridClipboardValue,
): DataGridClipboardValue[][] => {
  const normalized = text.replace(/\r\n?/g, '\n');
  const content = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  const rows: DataGridClipboardValue[][] = [];
  let row: DataGridClipboardValue[] = [];
  let cell = '';
  let quoted = false;
  let cellWasQuoted = false;

  const appendCell = () => {
    row.push(toValue(cell, cellWasQuoted));
    cell = '';
    cellWasQuoted = false;
  };

  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    if (quoted) {
      if (char === '"') {
        if (content[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"' && cell === '') {
      quoted = true;
      cellWasQuoted = true;
      continue;
    }
    if (char === delimiter) {
      appendCell();
      continue;
    }
    if (char === '\n') {
      appendCell();
      rows.push(row);
      row = [];
      continue;
    }
    cell += char;
  }

  appendCell();
  rows.push(row);
  return rows;
};

export const parseDataGridClipboardText = (text: string): DataGridClipboardValue[][] => (
  parseDelimitedClipboardText(text, '\t', toPlainTextClipboardValue)
);

export const parseDataGridClipboardCsv = (text: string): DataGridClipboardValue[][] => (
  parseDelimitedClipboardText(text, ',', (value) => toClipboardValue(value))
);

const decodeHtmlEntities = (text: string): string => (
  text
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
);

const normalizeHtmlCellContent = (html: string): string => (
  decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]*>/g, '')
  )
);

const isInAppClipboardHtml = (html: string): boolean => (
  new RegExp(`\\b${DATA_GRID_IN_APP_HTML_ATTR}\\b`).test(html)
);

const hasInAppNullAttr = (attrs: string): boolean => (
  new RegExp(`\\b${DATA_GRID_IN_APP_NULL_ATTR}\\b`).test(attrs)
);

const toHtmlClipboardValue = (
  attrs: string,
  rawContent: string,
  inAppClipboard: boolean,
): DataGridClipboardValue => {
  if (hasInAppNullAttr(attrs)) return null;
  const text = normalizeHtmlCellContent(rawContent);
  return inAppClipboard ? text : toClipboardValue(text);
};

export const parseDataGridClipboardHtml = (html: string): DataGridClipboardValue[][] => {
  if (!String(html || '').trim()) return [];
  const rows: DataGridClipboardValue[][] = [];
  const inAppClipboard = isInAppClipboardHtml(html);
  const occupiedUntil = new Map<number, number>();
  const rowPattern = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowPattern.exec(html)) !== null) {
    const rowHtml = rowMatch[1] || '';
    const cells: DataGridClipboardValue[] = [];
    // 合并区只写左上角。稀疏位置会被粘贴计划的 forEach 跳过，真实空单元格仍写入空字符串。
    const skipCoveredColumns = () => {
      while ((occupiedUntil.get(cells.length) ?? 0) > rows.length) cells.length += 1;
    };
    skipCoveredColumns();
    const cellPattern = /<t[hd]\b([^>]*)>([\s\S]*?)<\/t[hd]>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellPattern.exec(rowHtml)) !== null) {
      const attrs = cellMatch[1] || '';
      const colSpan = Math.min(1000, Number(/\scolspan\s*=\s*["']?(\d+)/i.exec(attrs)?.[1]) || 1);
      const rowSpan = Number(/\srowspan\s*=\s*["']?(\d+)/i.exec(attrs)?.[1] ?? 1);
      if (rowSpan !== 1) {
        const end = rowSpan === 0 ? Infinity : rows.length + rowSpan;
        for (let col = cells.length; col < cells.length + colSpan; col += 1) {
          occupiedUntil.set(col, end);
        }
      }
      cells.push(toHtmlClipboardValue(attrs, cellMatch[2] || '', inAppClipboard));
      cells.length += colSpan - 1;
      skipCoveredColumns();
    }
    if (cells.length > 0) rows.push(cells);
  }

  return rows;
};

const isClipboardCell = (value: unknown): value is DataGridClipboardValue => (
  value === null || typeof value === 'string'
);

const parseDataGridClipboardInAppJson = (text: string): DataGridClipboardValue[][] => {
  try {
    const parsed = JSON.parse(text) as { [DATA_GRID_IN_APP_JSON_MARKER]?: unknown; values?: unknown };
    if (parsed?.[DATA_GRID_IN_APP_JSON_MARKER] !== 1 || !Array.isArray(parsed.values)) return [];
    if (!parsed.values.every((row) => Array.isArray(row) && row.every(isClipboardCell))) return [];
    return parsed.values as DataGridClipboardValue[][];
  } catch {
    return [];
  }
};

const getClipboardTypes = (clipboardData: DataGridClipboardDataReader): string[] => (
  Array.from(clipboardData.types || [])
);

const hasClipboardType = (clipboardData: DataGridClipboardDataReader, type: string): boolean => (
  getClipboardTypes(clipboardData).includes(type)
);

const hasPasteMatrixValues = (matrix: DataGridClipboardValue[][]): boolean => (
  matrix.length > 0 && matrix.some((row) => row.length > 0)
);

export const parseDataGridClipboardData = (
  clipboardData: DataGridClipboardDataReader | null | undefined,
): DataGridClipboardValue[][] => {
  if (!clipboardData) return [];

  if (hasClipboardType(clipboardData, 'application/json')) {
    const matrix = parseDataGridClipboardInAppJson(clipboardData.getData('application/json'));
    if (hasPasteMatrixValues(matrix)) return matrix;
  }

  if (hasClipboardType(clipboardData, 'text/html')) {
    const matrix = parseDataGridClipboardHtml(clipboardData.getData('text/html'));
    if (hasPasteMatrixValues(matrix)) return matrix;
  }

  if (hasClipboardType(clipboardData, 'text/csv')) {
    const matrix = parseDataGridClipboardCsv(clipboardData.getData('text/csv'));
    if (hasPasteMatrixValues(matrix)) return matrix;
  }

  if (hasClipboardType(clipboardData, 'text/plain')) {
    return parseDataGridClipboardText(clipboardData.getData('text/plain'));
  }

  return [];
};

export const buildDataGridClipboardPasteRows = ({
  matrix,
  rows,
  columnNames,
  startRowIndex,
  startColumnIndex,
  targetCells,
  rowKeyField,
  addedRowKeys,
  modifiedRows,
  deletedRowKeys,
  isWritableColumn,
  isValueEqual,
}: {
  matrix: DataGridClipboardValue[][];
  rows: Array<Record<string, any>>;
  columnNames: string[];
  startRowIndex: number;
  startColumnIndex: number;
  targetCells?: Array<{ rowIndex: number; columnIndex: number }>;
  rowKeyField: string;
  addedRowKeys: Set<string>;
  modifiedRows: Record<string, any>;
  deletedRowKeys: Set<string>;
  isWritableColumn: (columnName: string) => boolean;
  isValueEqual: (left: any, right: any, columnName?: string) => boolean;
}): { rows: DataGridClipboardPasteRow[]; updatedCellCount: number } => {
  if (!matrix.length || startRowIndex < 0 || startColumnIndex < 0) {
    return { rows: [], updatedCellCount: 0 };
  }

  const valuesByRowIndex = new Map<number, Array<{ columnIndex: number; value: DataGridClipboardValue }>>();
  const appendValue = (rowIndex: number, columnIndex: number, value: DataGridClipboardValue) => {
    const rowValues = valuesByRowIndex.get(rowIndex) || [];
    rowValues.push({ columnIndex, value });
    valuesByRowIndex.set(rowIndex, rowValues);
  };

  if (targetCells && matrix.length === 1 && matrix[0]?.length === 1) {
    targetCells.forEach(({ rowIndex, columnIndex }) => appendValue(rowIndex, columnIndex, matrix[0][0]));
  } else {
    matrix.forEach((sourceValues, sourceRowIndex) => {
      sourceValues.forEach((value, sourceColumnIndex) => {
        appendValue(startRowIndex + sourceRowIndex, startColumnIndex + sourceColumnIndex, value);
      });
    });
  }

  const pasteRows: DataGridClipboardPasteRow[] = [];
  let updatedCellCount = 0;

  valuesByRowIndex.forEach((targetValues, targetRowIndex) => {
    const baseRow = rows[targetRowIndex];
    const rowKeyValue = baseRow?.[rowKeyField];
    if (rowKeyValue === undefined || rowKeyValue === null) return;

    const rowKey = String(rowKeyValue);
    if (deletedRowKeys.has(rowKey)) return;

    const existing = modifiedRows[rowKey] || {};
    const currentRow = addedRowKeys.has(rowKey) ? baseRow : { ...baseRow, ...existing };
    const values: Record<string, DataGridClipboardValue> = {};

    targetValues.forEach(({ columnIndex, value }) => {
      const columnName = columnNames[columnIndex];
      if (!columnName || !isWritableColumn(columnName)) return;
      if (isValueEqual(currentRow?.[columnName], value, columnName)) return;
      values[columnName] = value;
      updatedCellCount += 1;
    });

    if (Object.keys(values).length === 0) return;

    const modifiedValues: Record<string, any> = {};
    const modifiedColumnNames: string[] = [];
    if (!addedRowKeys.has(rowKey)) {
      const candidateValues = { ...existing, ...values };
      Object.keys(candidateValues).forEach((columnName) => {
        if (!isValueEqual(baseRow?.[columnName], candidateValues[columnName], columnName)) {
          modifiedValues[columnName] = candidateValues[columnName];
          modifiedColumnNames.push(columnName);
        }
      });
    }

    pasteRows.push({
      rowKey,
      values,
      modifiedValues,
      modifiedColumnNames,
      isAdded: addedRowKeys.has(rowKey),
    });
  });

  return { rows: pasteRows, updatedCellCount };
};

export const buildDataGridClipboardAppendedRows = ({
  matrix,
  columnNames,
  startRowIndex,
  startColumnIndex,
  existingRowCount,
  rowKeyField,
  isWritableColumn,
  createRowKey,
}: {
  matrix: DataGridClipboardValue[][];
  columnNames: string[];
  startRowIndex: number;
  startColumnIndex: number;
  existingRowCount: number;
  rowKeyField: string;
  isWritableColumn: (columnName: string) => boolean;
  createRowKey: (offset: number) => string;
}): { rows: Array<Record<string, unknown>>; appendedCellCount: number } => {
  if (!matrix.length || startRowIndex < 0 || startColumnIndex < 0) {
    return { rows: [], appendedCellCount: 0 };
  }
  const appendedRows: Array<Record<string, unknown>> = [];
  let appendedCellCount = 0;

  matrix.forEach((sourceValues, sourceRowIndex) => {
    const targetRowIndex = startRowIndex + sourceRowIndex;
    if (targetRowIndex < existingRowCount) return;

    const rowValues: Record<string, unknown> = {
      [rowKeyField]: createRowKey(appendedRows.length),
    };
    columnNames.forEach((columnName) => {
      if (isWritableColumn(columnName)) rowValues[columnName] = '';
    });

    let writtenCells = 0;
    sourceValues.forEach((value, sourceColumnIndex) => {
      const columnName = columnNames[startColumnIndex + sourceColumnIndex];
      if (!columnName || !isWritableColumn(columnName)) return;
      rowValues[columnName] = value;
      writtenCells += 1;
    });

    if (writtenCells === 0) return;
    appendedRows.push(rowValues);
    appendedCellCount += writtenCells;
  });

  return { rows: appendedRows, appendedCellCount };
};
