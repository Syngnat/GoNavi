import { escapeSqlStringLiteral, isBackslashEscapeDialect } from './sql';

export type SqlInColumnValueKind = 'numeric' | 'boolean' | 'string' | 'unknown';

const NUMERIC_SQL_BASE_TYPES = new Set([
  'int', 'integer', 'int2', 'int4', 'int8', 'int16', 'int32', 'int64', 'int128', 'int256',
  'uint', 'uint8', 'uint16', 'uint32', 'uint64', 'uint128', 'uint256',
  'tinyint', 'smallint', 'mediumint', 'bigint', 'hugeint', 'uhugeint',
  'utinyint', 'usmallint', 'uinteger', 'ubigint',
  'serial', 'smallserial', 'bigserial',
  'number', 'numeric', 'decimal', 'dec', 'decfloat', 'fixed',
  'float', 'float4', 'float8', 'float32', 'float64',
  'double', 'real', 'binary_float', 'binary_double',
  'money', 'smallmoney', 'year', 'oid',
]);

const BOOLEAN_SQL_BASE_TYPES = new Set(['bool', 'boolean']);

const NUMERIC_TYPE_MODIFIERS = new Set(['unsigned', 'signed', 'zerofill', 'precision']);

const SAFE_UNKNOWN_NUMERIC_LITERAL_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const NUMERIC_COLUMN_LITERAL_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const BOOLEAN_COLUMN_LITERAL_RE = /^(?:true|false|0|1)$/i;

const unwrapSqlColumnTypeWrappers = (rawType: string): string => {
  let current = rawType.trim();
  for (let depth = 0; depth < 6; depth += 1) {
    const simpleWrapper = current.match(/^(?:nullable|lowcardinality)\s*\(([\s\S]+)\)$/i);
    if (simpleWrapper) {
      current = simpleWrapper[1].trim();
      continue;
    }
    const aggWrapper = current.match(/^simpleaggregatefunction\s*\(([\s\S]+)\)$/i);
    if (aggWrapper) {
      const inner = aggWrapper[1];
      const lastComma = inner.lastIndexOf(',');
      if (lastComma >= 0) {
        current = inner.slice(lastComma + 1).trim();
        continue;
      }
    }
    break;
  }
  return current;
};

export const classifySqlColumnTypeForInList = (columnType?: string): SqlInColumnValueKind => {
  const raw = String(columnType || '').trim();
  if (!raw) return 'unknown';

  const unwrapped = unwrapSqlColumnTypeWrappers(raw).toLowerCase();
  if (!unwrapped) return 'unknown';

  const withoutParens = unwrapped.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!withoutParens) return 'unknown';

  const tokens = withoutParens.split(' ').filter(Boolean);
  const meaningfulTokens = tokens.filter((token) => !NUMERIC_TYPE_MODIFIERS.has(token));
  const baseToken = meaningfulTokens[0] || tokens[0] || '';

  if (meaningfulTokens.length === 1 && NUMERIC_SQL_BASE_TYPES.has(baseToken)) {
    return 'numeric';
  }
  if (meaningfulTokens.length === 1 && BOOLEAN_SQL_BASE_TYPES.has(baseToken)) {
    return 'boolean';
  }
  return 'string';
};

export const isNumericSqlColumnType = (columnType?: string): boolean => (
  classifySqlColumnTypeForInList(columnType) === 'numeric'
);

export const isAlreadySingleQuotedSqlLiteral = (text: string, dbType = ''): boolean => {
  if (text.length < 2 || text[0] !== '\'' || text[text.length - 1] !== '\'') {
    return false;
  }
  const allowBackslash = isBackslashEscapeDialect(dbType);
  let i = 1;
  while (i < text.length - 1) {
    const ch = text[i];
    if (allowBackslash && ch === '\\') {
      if (i + 1 >= text.length - 1) {
        return false;
      }
      i += 2;
      continue;
    }
    if (ch === '\'') {
      if (text[i + 1] === '\'' && i + 1 < text.length - 1) {
        i += 2;
        continue;
      }
      return false;
    }
    i += 1;
  }
  return true;
};

const stringifyRawValue = (rawValue: unknown): string => {
  if (typeof rawValue === 'string') return rawValue;
  if (typeof rawValue === 'number' || typeof rawValue === 'boolean' || typeof rawValue === 'bigint') {
    return String(rawValue);
  }
  try {
    const serialized = JSON.stringify(rawValue);
    if (typeof serialized === 'string') return serialized;
  } catch {
    // Fallback to String conversion below.
  }
  return String(rawValue);
};

export interface FormatSqlInListValueOptions {
  columnType?: string;
  dbType?: string;
  preserveAlreadyQuoted?: boolean;
}

export const formatSqlInListValue = (
  rawValue: unknown,
  options: FormatSqlInListValueOptions = {},
): string | null => {
  if (rawValue === null || rawValue === undefined) {
    return null;
  }
  const dbType = String(options.dbType || '');
  const str = stringifyRawValue(rawValue);
  const trimmed = str.trim();

  if (options.preserveAlreadyQuoted && isAlreadySingleQuotedSqlLiteral(trimmed, dbType)) {
    return trimmed;
  }

  const kind = classifySqlColumnTypeForInList(options.columnType);
  if (kind === 'numeric') {
    if (NUMERIC_COLUMN_LITERAL_RE.test(trimmed)) {
      return trimmed;
    }
    return `'${escapeSqlStringLiteral(dbType, str)}'`;
  }
  if (kind === 'boolean') {
    if (BOOLEAN_COLUMN_LITERAL_RE.test(trimmed)) {
      return trimmed;
    }
    return `'${escapeSqlStringLiteral(dbType, str)}'`;
  }
  if (kind === 'string') {
    return `'${escapeSqlStringLiteral(dbType, str)}'`;
  }

  if (SAFE_UNKNOWN_NUMERIC_LITERAL_RE.test(trimmed)) {
    return trimmed;
  }
  return `'${escapeSqlStringLiteral(dbType, str)}'`;
};

const splitUnquotedByDelimiter = (text: string, delimiter: string, dbType: string): string[] => {
  const allowBackslash = isBackslashEscapeDialect(dbType);
  const parts: string[] = [];
  let start = 0;
  let inSingleQuote = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inSingleQuote) {
      if (allowBackslash && ch === '\\' && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === '\'') {
        if (text[i + 1] === '\'') {
          i += 1;
          continue;
        }
        inSingleQuote = false;
      }
      continue;
    }
    if (ch === '\'') {
      inSingleQuote = true;
      continue;
    }
    if (ch === delimiter) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
};

const splitUnquotedWhitespace = (text: string, dbType: string): string[] => {
  const allowBackslash = isBackslashEscapeDialect(dbType);
  const parts: string[] = [];
  let tokenStart = -1;
  let inSingleQuote = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inSingleQuote) {
      if (allowBackslash && ch === '\\' && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === '\'') {
        if (text[i + 1] === '\'') {
          i += 1;
          continue;
        }
        inSingleQuote = false;
      }
      continue;
    }
    if (/\s/.test(ch)) {
      if (tokenStart >= 0) {
        parts.push(text.slice(tokenStart, i));
        tokenStart = -1;
      }
      continue;
    }
    if (tokenStart < 0) tokenStart = i;
    if (ch === '\'') inSingleQuote = true;
  }
  if (tokenStart >= 0) {
    parts.push(text.slice(tokenStart));
  }
  return parts;
};

const hasUnquotedDelimiter = (text: string, delimiter: string, dbType: string): boolean => (
  splitUnquotedByDelimiter(text, delimiter, dbType).length > 1
);

const stripEdgeCommas = (line: string, dbType: string): string => {
  let current = line.trim();
  if (current.startsWith(',')) {
    current = current.slice(1).trim();
  }
  if (current.endsWith(',') && !isAlreadySingleQuotedSqlLiteral(current, dbType)) {
    current = current.slice(0, -1).trim();
  }
  return current;
};

export const splitEditorTextForCommaJoin = (selectedText: string, dbType = ''): string[] => {
  const raw = String(selectedText || '');
  if (!raw.trim()) return [];

  if (/[\r\n]/.test(raw)) {
    const tokens: string[] = [];
    for (const rawLine of raw.split(/\r?\n/)) {
      const cleanedLine = stripEdgeCommas(rawLine, dbType);
      if (!cleanedLine) continue;
      if (hasUnquotedDelimiter(cleanedLine, ',', dbType)) {
        for (const piece of splitUnquotedByDelimiter(cleanedLine, ',', dbType)) {
          const item = piece.trim();
          if (item) tokens.push(item);
        }
      } else if (hasUnquotedDelimiter(cleanedLine, '\t', dbType)) {
        for (const piece of splitUnquotedByDelimiter(cleanedLine, '\t', dbType)) {
          const item = piece.trim();
          if (item) tokens.push(item);
        }
      } else {
        tokens.push(cleanedLine);
      }
    }
    return tokens;
  }

  const trimmed = stripEdgeCommas(raw, dbType);
  if (!trimmed) return [];
  if (isAlreadySingleQuotedSqlLiteral(trimmed, dbType)) {
    return [trimmed];
  }
  if (hasUnquotedDelimiter(trimmed, '\t', dbType)) {
    return splitUnquotedByDelimiter(trimmed, '\t', dbType).map((item) => item.trim()).filter(Boolean);
  }
  if (hasUnquotedDelimiter(trimmed, ',', dbType)) {
    return splitUnquotedByDelimiter(trimmed, ',', dbType).map((item) => item.trim()).filter(Boolean);
  }
  return splitUnquotedWhitespace(trimmed, dbType);
};

export interface JoinValuesWithCommaOptions {
  dbType?: string;
  preserveAlreadyQuoted?: boolean;
  separator?: string;
}

export const joinValuesWithCommaForSql = (
  items: ReadonlyArray<{ value: unknown; columnType?: string }>,
  options: JoinValuesWithCommaOptions = {},
): string => {
  const formatted: string[] = [];
  for (const item of items) {
    const token = formatSqlInListValue(item.value, {
      columnType: item.columnType,
      dbType: options.dbType,
      preserveAlreadyQuoted: options.preserveAlreadyQuoted,
    });
    if (token !== null) {
      formatted.push(token);
    }
  }
  return formatted.join(options.separator ?? ', ');
};

export const formatEditorSelectionWithComma = (
  selectedText: string,
  options: { columnType?: string; dbType?: string; separator?: string } = {},
): string => {
  const dbType = String(options.dbType || '');
  const tokens = splitEditorTextForCommaJoin(selectedText, dbType);
  if (tokens.length === 0) return '';
  return joinValuesWithCommaForSql(
    tokens.map((token) => ({ value: token, columnType: options.columnType })),
    {
      dbType,
      preserveAlreadyQuoted: true,
      separator: options.separator ?? ', ',
    },
  );
};
