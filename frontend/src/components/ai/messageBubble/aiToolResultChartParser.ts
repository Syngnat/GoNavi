import {
  inferResultChartColumns,
  suggestResultChartConfig,
  type ResultChartRow,
} from '../../dataGrid/chart/resultChartModel';

export interface ParsedToolChartDataset {
  columns: string[];
  rows: ResultChartRow[];
}

const MAX_PARSE_LENGTH = 512_000;
const MAX_CHART_ROWS = 500;

const coerceScalarValue = (raw: string): unknown => {
  const trimmed = raw.trim();
  if (trimmed === '' || /^null$/iu.test(trimmed)) return null;
  if (/^-?\d+(?:\.\d+)?$/u.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isSafeInteger(num) || !Number.isNaN(num)) return num;
  }
  return trimmed;
};

const normalizeRowsFromObjects = (
  rawRows: unknown[],
  explicitColumns?: unknown[],
): ParsedToolChartDataset | null => {
  const objectRows: ResultChartRow[] = [];
  const columnSet = new Set<string>();
  if (Array.isArray(explicitColumns)) {
    for (const col of explicitColumns) {
      if (typeof col === 'string' && col.trim()) columnSet.add(col.trim());
    }
  }
  for (const item of rawRows.slice(0, MAX_CHART_ROWS)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const normalizedRow: ResultChartRow = {};
    for (const [k, v] of Object.entries(record)) {
      if (!k.trim()) continue;
      columnSet.add(k);
      normalizedRow[k] = typeof v === 'string' && /^-?\d+(?:\.\d+)?$/u.test(v.trim())
        ? Number(v.trim())
        : v;
    }
    if (Object.keys(normalizedRow).length > 0) {
      objectRows.push(normalizedRow);
    }
  }
  const columns = [...columnSet];
  if (columns.length === 0 || objectRows.length < 2) return null;
  const inferred = inferResultChartColumns(objectRows, columns);
  if (!suggestResultChartConfig(inferred)) return null;
  return { columns, rows: objectRows };
};

const extractDatasetFromJson = (parsed: unknown): ParsedToolChartDataset | null => {
  if (Array.isArray(parsed)) {
    return normalizeRowsFromObjects(parsed);
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;

  if (Array.isArray(obj.results)) {
    for (const resultSet of obj.results) {
      if (!resultSet || typeof resultSet !== 'object') continue;
      const rs = resultSet as Record<string, unknown>;
      if (Array.isArray(rs.rows)) {
        const candidate = normalizeRowsFromObjects(
          rs.rows,
          Array.isArray(rs.columns) ? rs.columns : undefined,
        );
        if (candidate) return candidate;
      }
    }
  }

  if (Array.isArray(obj.rows)) {
    const candidate = normalizeRowsFromObjects(
      obj.rows,
      Array.isArray(obj.columns) ? obj.columns : (Array.isArray(obj.fields) ? obj.fields : undefined),
    );
    if (candidate) return candidate;
  }

  if (Array.isArray(obj.sampleRows)) {
    const candidate = normalizeRowsFromObjects(obj.sampleRows);
    if (candidate) return candidate;
  }

  if (Array.isArray(obj.data)) {
    const candidate = normalizeRowsFromObjects(
      obj.data,
      Array.isArray(obj.fields) ? obj.fields : undefined,
    );
    if (candidate) return candidate;
  }

  return null;
};

const splitMarkdownTableRow = (line: string): string[] => {
  const trimmed = line.trim().replace(/^\|/u, '').replace(/\|$/u, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += trimmed[i];
  }
  cells.push(current.trim());
  return cells;
};

const extractDatasetFromMarkdown = (raw: string): ParsedToolChartDataset | null => {
  const lines = raw.split(/\r?\n/u);
  for (let idx = 0; idx + 2 < lines.length; idx += 1) {
    const headerLine = lines[idx].trim();
    const sepLine = lines[idx + 1].trim();
    if (!headerLine.startsWith('|') || !sepLine.startsWith('|') || !/^\|[\s:|-]+\|$/u.test(sepLine)) {
      continue;
    }
    const headers = splitMarkdownTableRow(headerLine).filter(Boolean);
    if (headers.length === 0) continue;
    const rows: ResultChartRow[] = [];
    for (let r = idx + 2; r < lines.length && rows.length < MAX_CHART_ROWS; r += 1) {
      const rowLine = lines[r].trim();
      if (!rowLine.startsWith('|')) break;
      const cells = splitMarkdownTableRow(rowLine);
      if (cells.length < headers.length) continue;
      const rowObj: ResultChartRow = {};
      headers.forEach((col, colIdx) => {
        rowObj[col] = coerceScalarValue(cells[colIdx] ?? '');
      });
      rows.push(rowObj);
    }
    const dataset = normalizeRowsFromObjects(rows, headers);
    if (dataset) return dataset;
  }
  return null;
};

export const parseChartableToolResult = (
  toolName: string,
  rawContent: string | undefined,
): ParsedToolChartDataset | null => {
  const content = String(rawContent || '').trim();
  if (!content || content.length > MAX_PARSE_LENGTH) return null;
  const normalizedTool = String(toolName || '').toLowerCase();
  const isLikelyTabularTool = normalizedTool.includes('sql')
    || normalizedTool.includes('query')
    || normalizedTool.includes('profile_table')
    || normalizedTool.includes('mcp');
  if (!isLikelyTabularTool) return null;

  const first = content[0];
  if (first === '{' || first === '[') {
    try {
      const dataset = extractDatasetFromJson(JSON.parse(content));
      if (dataset) return dataset;
    } catch {
      // Continue to markdown table fallback.
    }
  }
  if (content.includes('| --- |') || content.includes('|---|')) {
    return extractDatasetFromMarkdown(content);
  }
  return null;
};
