import type { SqlLanguage } from 'sql-formatter';

export type SqlTokenKind =
  | 'word'
  | 'quoted'
  | 'string'
  | 'dollar_string'
  | 'number'
  | 'param'
  | 'line_comment'
  | 'block_comment'
  | 'lparen'
  | 'rparen'
  | 'lbracket'
  | 'rbracket'
  | 'comma'
  | 'semicolon'
  | 'dot'
  | 'operator';

export interface SqlToken {
  kind: SqlTokenKind;
  value: string;
  upper: string;
  hasLeadingNewline: boolean;
  leadingBlankLine: boolean;
}

const MULTI_CHAR_OPERATORS = [
  '->>', '#>>', '<=>', '||/', '!~*', '<>', '!=', '<=', '>=', ':=', '::', '||', '&&',
  '->', '#>', '?|', '?&', '@>', '<@', '@?', '@@', '|/', '+=', '-=', '*=', '/=', '%=', '<<', '>>', '!~', '~*',
];

const isWordStart = (ch: string): boolean => /[A-Za-z_\u00A0-\uFFFF]/.test(ch);
const isWordPart = (ch: string): boolean => /[A-Za-z0-9_$\u00A0-\uFFFF]/.test(ch);
const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
const isHex = (ch: string): boolean => /[0-9a-fA-F]/.test(ch);

const supportsHashLineComment = (language: SqlLanguage): boolean => (
  language === 'mysql' || language === 'mariadb'
);

const supportsBackslashStringEscape = (language: SqlLanguage): boolean => (
  language === 'mysql' || language === 'mariadb' || language === 'hive' || language === 'clickhouse'
);

const supportsBracketIdentifier = (language: SqlLanguage): boolean => (
  language === 'tsql' || language === 'transactsql' || language === 'sqlite'
);

const readQuotedString = (
  sql: string,
  start: number,
  quote: string,
  allowBackslashEscape: boolean,
): number => {
  let i = start + 1;
  while (i < sql.length) {
    const ch = sql[i];
    if (allowBackslashEscape && ch === '\\' && i + 1 < sql.length) {
      i += 2;
      continue;
    }
    if (ch === quote) {
      if (sql[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return sql.length;
};

const readDollarTag = (sql: string, start: number): string | null => {
  if (sql[start] !== '$') return null;
  let i = start + 1;
  if (sql[i] === '$') return '$$';
  if (i >= sql.length || !/[A-Za-z_]/.test(sql[i])) return null;
  while (i < sql.length && /[A-Za-z0-9_]/.test(sql[i])) i += 1;
  if (sql[i] === '$') {
    return sql.slice(start, i + 1);
  }
  return null;
};

const readTemplateParamEnd = (sql: string, start: number): number => {
  const closeIdx = sql.indexOf('}', start + 2);
  return closeIdx >= 0 ? closeIdx + 1 : -1;
};

const readBracketIdentifierEnd = (sql: string, start: number): number => {
  let i = start + 1;
  while (i < sql.length) {
    if (sql[i] === ']') {
      if (sql[i + 1] === ']') {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return sql.length;
};

const readNumberEnd = (sql: string, start: number): number => {
  let i = start;
  if (sql[i] === '0' && (sql[i + 1] === 'x' || sql[i + 1] === 'X')) {
    i += 2;
    while (i < sql.length && isHex(sql[i])) i += 1;
    return i;
  }
  while (i < sql.length && isDigit(sql[i])) i += 1;
  if (sql[i] === '.' && sql[i + 1] !== '.' && isDigit(sql[i + 1] || '')) {
    i += 1;
    while (i < sql.length && isDigit(sql[i])) i += 1;
  }
  if ((sql[i] === 'e' || sql[i] === 'E') && (isDigit(sql[i + 1] || '') || ((sql[i + 1] === '+' || sql[i + 1] === '-') && isDigit(sql[i + 2] || '')))) {
    i += 1;
    if (sql[i] === '+' || sql[i] === '-') i += 1;
    while (i < sql.length && isDigit(sql[i])) i += 1;
  }
  return i;
};

interface ScannedToken {
  kind: SqlTokenKind;
  value: string;
  nextIndex: number;
}

const scanCommentOrString = (
  sql: string,
  i: number,
  hashComments: boolean,
  backslashEscape: boolean,
  bracketIdentifiers: boolean,
): ScannedToken | null => {
  const ch = sql[i];
  const next = sql[i + 1] || '';

  if ((ch === '-' && next === '-') || (hashComments && ch === '#' && next !== '{')) {
    const nl = sql.indexOf('\n', i);
    const end = nl >= 0 ? nl : sql.length;
    return { kind: 'line_comment', value: sql.slice(i, end).trimEnd(), nextIndex: end };
  }
  if (ch === '/' && next === '*') {
    const closeIdx = sql.indexOf('*/', i + 2);
    const end = closeIdx >= 0 ? closeIdx + 2 : sql.length;
    return { kind: 'block_comment', value: sql.slice(i, end), nextIndex: end };
  }
  if ((ch === '#' || ch === '$') && next === '{') {
    const end = readTemplateParamEnd(sql, i);
    if (end > 0) return { kind: 'param', value: sql.slice(i, end), nextIndex: end };
  }
  if (/[nNeEbBxX]/.test(ch) && next === "'") {
    const allowBs = ch === 'e' || ch === 'E' || backslashEscape;
    const end = readQuotedString(sql, i + 1, "'", allowBs);
    return { kind: 'string', value: sql.slice(i, end), nextIndex: end };
  }
  if ((ch === 'u' || ch === 'U') && next === '&' && sql[i + 2] === "'") {
    const end = readQuotedString(sql, i + 2, "'", backslashEscape);
    return { kind: 'string', value: sql.slice(i, end), nextIndex: end };
  }
  if (ch === "'") {
    const end = readQuotedString(sql, i, "'", backslashEscape);
    return { kind: 'string', value: sql.slice(i, end), nextIndex: end };
  }
  if (ch === '"' || ch === '`') {
    const end = readQuotedString(sql, i, ch, false);
    return { kind: 'quoted', value: sql.slice(i, end), nextIndex: end };
  }
  if (bracketIdentifiers && ch === '[') {
    const end = readBracketIdentifierEnd(sql, i);
    return { kind: 'quoted', value: sql.slice(i, end), nextIndex: end };
  }
  if (ch === '$') {
    const tag = readDollarTag(sql, i);
    if (tag) {
      const closeIdx = sql.indexOf(tag, i + tag.length);
      const end = closeIdx >= 0 ? closeIdx + tag.length : sql.length;
      return { kind: 'dollar_string', value: sql.slice(i, end), nextIndex: end };
    }
    if (isDigit(next)) {
      let end = i + 1;
      while (end < sql.length && isDigit(sql[end])) end += 1;
      return { kind: 'param', value: sql.slice(i, end), nextIndex: end };
    }
  }
  return null;
};

const scanWordParamOrPunctuation = (
  sql: string,
  i: number,
  hashComments: boolean,
): ScannedToken => {
  const ch = sql[i];
  const next = sql[i + 1] || '';

  if (ch === '@' && (next === '@' || isWordStart(next))) {
    let end = i + (next === '@' ? 2 : 1);
    while (end < sql.length && isWordPart(sql[end])) end += 1;
    return { kind: 'param', value: sql.slice(i, end), nextIndex: end };
  }
  if (!hashComments && ch === '#' && (next === '#' || isWordStart(next))) {
    let end = i + (next === '#' ? 2 : 1);
    while (end < sql.length && isWordPart(sql[end])) end += 1;
    return { kind: 'param', value: sql.slice(i, end), nextIndex: end };
  }
  if (ch === ':' && next !== ':' && next !== '=' && isWordStart(next)) {
    let end = i + 1;
    while (end < sql.length && isWordPart(sql[end])) end += 1;
    return { kind: 'param', value: sql.slice(i, end), nextIndex: end };
  }
  if (ch === '?' && next !== '|' && next !== '&') return { kind: 'param', value: '?', nextIndex: i + 1 };
  if (ch === '(') return { kind: 'lparen', value: '(', nextIndex: i + 1 };
  if (ch === ')') return { kind: 'rparen', value: ')', nextIndex: i + 1 };
  if (ch === '[') return { kind: 'lbracket', value: '[', nextIndex: i + 1 };
  if (ch === ']') return { kind: 'rbracket', value: ']', nextIndex: i + 1 };
  if (ch === ',') return { kind: 'comma', value: ',', nextIndex: i + 1 };
  if (ch === ';') return { kind: 'semicolon', value: ';', nextIndex: i + 1 };
  if (ch === '.') {
    if (next === '.') return { kind: 'dot', value: '..', nextIndex: i + 2 };
    if (isDigit(next)) {
      const end = readNumberEnd(sql, i);
      return { kind: 'number', value: sql.slice(i, end), nextIndex: end };
    }
    return { kind: 'dot', value: '.', nextIndex: i + 1 };
  }
  if (isDigit(ch)) {
    const end = readNumberEnd(sql, i);
    return { kind: 'number', value: sql.slice(i, end), nextIndex: end };
  }
  if (isWordStart(ch)) {
    let end = i + 1;
    while (end < sql.length && isWordPart(sql[end])) end += 1;
    return { kind: 'word', value: sql.slice(i, end), nextIndex: end };
  }
  for (const op of MULTI_CHAR_OPERATORS) {
    if (sql.startsWith(op, i)) {
      return { kind: 'operator', value: op, nextIndex: i + op.length };
    }
  }
  return { kind: 'operator', value: ch, nextIndex: i + 1 };
};

export const tokenizeSql = (source: string, language: SqlLanguage): SqlToken[] => {
  const sql = source.replace(/\r\n?/g, '\n');
  const tokens: SqlToken[] = [];
  const hashComments = supportsHashLineComment(language);
  const backslashEscape = supportsBackslashStringEscape(language);
  const bracketIdentifiers = supportsBracketIdentifier(language);
  let i = 0;

  while (i < sql.length) {
    let newlineCount = 0;
    while (i < sql.length && /\s/.test(sql[i])) {
      if (sql[i] === '\n') newlineCount += 1;
      i += 1;
    }
    if (i >= sql.length) break;

    const scanned = scanCommentOrString(sql, i, hashComments, backslashEscape, bracketIdentifiers)
      ?? scanWordParamOrPunctuation(sql, i, hashComments);
    tokens.push({
      kind: scanned.kind,
      value: scanned.value,
      upper: scanned.kind === 'word' ? scanned.value.toUpperCase() : scanned.value,
      hasLeadingNewline: newlineCount > 0,
      leadingBlankLine: newlineCount >= 2,
    });
    i = scanned.nextIndex;
  }

  return tokens;
};
