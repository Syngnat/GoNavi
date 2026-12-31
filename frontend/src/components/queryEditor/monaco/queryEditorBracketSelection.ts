export interface TextPositionLike {
  lineNumber: number;
  column: number;
}

export interface TextRangeLike {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export interface BracketPairOffsets {
  openOffset: number;
  closeOffset: number;
  innerStartOffset: number;
  innerEndOffset: number;
  outerStartOffset: number;
  outerEndOffset: number;
  openChar: '(' | '[' | '{';
  closeChar: ')' | ']' | '}';
}

export interface FindBracketPairOptions {
  dialect?: string;
}

export const MAX_BRACKET_SCAN_LENGTH = 512 * 1024;

const OPEN_TO_CLOSE: Record<string, ')' | ']' | '}'> = {
  '(': ')',
  '[': ']',
  '{': '}',
};

const CLOSE_CHARS = new Set([')', ']', '}']);

const HASH_COMMENT_DIALECTS = new Set([
  'mysql',
  'mariadb',
  'tidb',
  'goldendb',
  'oceanbase',
  'diros',
  'doris',
  'starrocks',
  'clickhouse',
  'tdengine',
]);

const BACKSLASH_STRING_DIALECTS = new Set([
  'mysql',
  'mariadb',
  'tidb',
  'goldendb',
  'oceanbase',
  'diros',
  'doris',
  'starrocks',
  'clickhouse',
  'hive',
]);

const NESTED_BLOCK_COMMENT_DIALECTS = new Set([
  'postgres',
  'postgresql',
  'pg',
  'kingbase',
  'highgo',
  'vastbase',
  'opengauss',
  'gaussdb',
  'gbase8c',
  'cockroachdb',
  'timescaledb',
  'duckdb',
]);

const SQLSERVER_DIALECTS = new Set(['sqlserver', 'mssql', 'sql_server', 'sql-server']);

export const isBracketChar = (ch: string): boolean => (
  ch === '(' || ch === ')' || ch === '[' || ch === ']' || ch === '{' || ch === '}'
);

const isOpenBracketChar = (ch: string): boolean => (
  ch === '(' || ch === '[' || ch === '{'
);

const isCloseBracketChar = (ch: string): boolean => (
  ch === ')' || ch === ']' || ch === '}'
);

/**
 * Returns candidate bracket offsets adjacent to `caretOffset` in priority order:
 * 1) closing bracket immediately before caret (`(a)|` / `((a)|)`)
 * 2) opening bracket immediately after caret (`|(a)` / `(|(a))`)
 * 3) opening bracket immediately before caret (`in(|'1','2')`)
 * 4) closing bracket immediately after caret (`('1'|)`)
 */
export const resolveCaretBracketCandidateOffsets = (
  text: string,
  caretOffset: number,
): number[] => {
  if (!text) return [];
  const leftOffset = caretOffset - 1;
  const rightOffset = caretOffset;
  const leftChar = leftOffset >= 0 && leftOffset < text.length ? text[leftOffset] : '';
  const rightChar = rightOffset >= 0 && rightOffset < text.length ? text[rightOffset] : '';

  const ordered: number[] = [];
  const pushUnique = (offset: number) => {
    if (!ordered.includes(offset)) ordered.push(offset);
  };

  if (isCloseBracketChar(leftChar)) pushUnique(leftOffset);
  if (isOpenBracketChar(rightChar)) pushUnique(rightOffset);
  if (isOpenBracketChar(leftChar)) pushUnique(leftOffset);
  if (isCloseBracketChar(rightChar)) pushUnique(rightOffset);

  return ordered;
};

export const findSqlBracketPairAtCaret = (
  text: string,
  caretOffset: number,
  options?: FindBracketPairOptions,
): BracketPairOffsets | null => {
  const candidates = resolveCaretBracketCandidateOffsets(text, caretOffset);
  for (const offset of candidates) {
    const pair = findSqlBracketPairAtOffset(text, offset, options);
    if (pair) return pair;
  }
  return findEnclosingSqlBracketPairAtOffset(text, caretOffset, options);
};

const isWordChar = (ch: string): boolean => /[A-Za-z0-9_$]/.test(ch);

/**
 * Resolves the 1-based column of a clicked bracket character on a single line.
 * Prefers Monaco's exact 1-character hit-test cell `targetRange` so clicking the
 * right half of `(` in `from (select` hits `(` while clicking `s` keeps native word selection.
 */
export const resolveClickedBracketColumn = (
  lineContent: string,
  targetRange: TextRangeLike | null | undefined,
  targetPosition: TextPositionLike | null | undefined,
): number | null => {
  if (!lineContent) return null;
  if (
    targetRange
    && targetRange.startLineNumber === targetRange.endLineNumber
    && targetRange.endColumn === targetRange.startColumn + 1
  ) {
    const col = targetRange.startColumn;
    if (col >= 1 && col <= lineContent.length && isBracketChar(lineContent[col - 1])) {
      return col;
    }
    return null;
  }
  if (!targetPosition) return null;
  const col = targetPosition.column;
  if (col >= 1 && col <= lineContent.length && isBracketChar(lineContent[col - 1])) {
    return col;
  }
  if (col > 1 && col - 1 <= lineContent.length && isBracketChar(lineContent[col - 2])) {
    const rightChar = col <= lineContent.length ? lineContent[col - 1] : '';
    if (!isWordChar(rightChar)) {
      return col - 1;
    }
  }
  return null;
};

const oracleQuoteClosingChar = (open: string): string => {
  if (open === '[') return ']';
  if (open === '(') return ')';
  if (open === '{') return '}';
  if (open === '<') return '>';
  return open;
};

const skipSingleQuoted = (text: string, start: number, allowBackslash: boolean): number => {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (allowBackslash && ch === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === '\'') {
      if (text[i + 1] === '\'') {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return text.length;
};

const ORACLE_ALT_QUOTE_DIALECTS = new Set(['oracle', 'oceanbase', 'dm', 'dameng']);

const skipOracleAltQuote = (text: string, start: number, dialect: string): number => {
  if (dialect && !ORACLE_ALT_QUOTE_DIALECTS.has(dialect)) return -1;
  let idx = start;
  const c0 = text[idx];
  if (c0 === 'n' || c0 === 'N') {
    idx += 1;
  }
  const q = text[idx];
  if ((q !== 'q' && q !== 'Q') || text[idx + 1] !== '\'' || idx + 2 >= text.length) {
    return -1;
  }
  if (start > 0 && isWordChar(text[start - 1])) {
    return -1;
  }
  const delim = text[idx + 2];
  if (/\s/.test(delim)) return -1;
  const closeDelim = oracleQuoteClosingChar(delim);
  let i = idx + 3;
  while (i + 1 < text.length) {
    if (text[i] === closeDelim && text[i + 1] === '\'') {
      return i + 2;
    }
    i += 1;
  }
  // Do not swallow the remainder of the document when unclosed.
  return -1;
};

const skipDollarQuote = (text: string, start: number): number => {
  if (text[start] !== '$') return -1;
  let endTag = start + 1;
  if (endTag < text.length && /[A-Za-z_]/.test(text[endTag])) {
    endTag += 1;
    while (endTag < text.length && /[A-Za-z0-9_]/.test(text[endTag])) {
      endTag += 1;
    }
  }
  if (endTag >= text.length || text[endTag] !== '$') {
    return -1;
  }
  const tag = text.slice(start, endTag + 1);
  const closeIdx = text.indexOf(tag, endTag + 1);
  // Only consume a dollar-quoted string when a closing tag exists ahead.
  return closeIdx >= 0 ? closeIdx + tag.length : -1;
};

const skipDelimitedQuote = (text: string, start: number, quote: string, allowBackslash: boolean): number => {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (allowBackslash && quote === '"' && ch === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === quote) {
      if (text[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return text.length;
};

const skipBlockComment = (text: string, start: number, nested: boolean): number => {
  let i = start + 2;
  let depth = 1;
  while (i + 1 < text.length && depth > 0) {
    if (nested && text[i] === '/' && text[i + 1] === '*') {
      depth += 1;
      i += 2;
      continue;
    }
    if (text[i] === '*' && text[i + 1] === '/') {
      depth -= 1;
      i += 2;
      continue;
    }
    i += 1;
  }
  return depth === 0 ? i : text.length;
};

const scanSqlServerBracketIdent = (text: string, start: number): number => {
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === ']') {
      if (text[i + 1] === ']') {
        i += 2;
        continue;
      }
      return i;
    }
    if (text[i] === '\n' || text[i] === '\r') {
      return -1;
    }
    i += 1;
  }
  return -1;
};

const makeBracketPair = (
  openOffset: number,
  closeOffset: number,
  openChar: '(' | '[' | '{',
  closeChar: ')' | ']' | '}',
): BracketPairOffsets => ({
  openOffset,
  closeOffset,
  innerStartOffset: openOffset + 1,
  innerEndOffset: closeOffset,
  outerStartOffset: openOffset,
  outerEndOffset: closeOffset + 1,
  openChar,
  closeChar,
});

const scanSqlBracketPair = (
  text: string,
  mode: 'exact' | 'enclosing',
  targetOffset: number,
  options?: FindBracketPairOptions,
): BracketPairOffsets | null => {
  if (!text || text.length > MAX_BRACKET_SCAN_LENGTH) return null;
  if (mode === 'exact') {
    if (targetOffset < 0 || targetOffset >= text.length || !isBracketChar(text[targetOffset])) {
      return null;
    }
  } else if (targetOffset <= 0 || targetOffset >= text.length) {
    return null;
  }

  const dialect = String(options?.dialect || '').trim().toLowerCase();
  const allowHashComment = HASH_COMMENT_DIALECTS.has(dialect);
  const allowBackslash = BACKSLASH_STRING_DIALECTS.has(dialect);
  const nestedBlockComment = NESTED_BLOCK_COMMENT_DIALECTS.has(dialect);
  const sqlServerBracketIdent = SQLSERVER_DIALECTS.has(dialect);

  const matchesPair = (openOffset: number, closeOffset: number): boolean => (
    mode === 'exact'
      ? openOffset === targetOffset || closeOffset === targetOffset
      : openOffset < targetOffset && targetOffset <= closeOffset
  );

  const stack: Array<{ offset: number; openChar: '(' | '[' | '{'; closeChar: ')' | ']' | '}' }> = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1] || '';

    if (ch === '-' && next === '-') {
      const eol = text.indexOf('\n', i + 2);
      i = eol >= 0 ? eol + 1 : text.length;
      continue;
    }
    if (allowHashComment && ch === '#') {
      const eol = text.indexOf('\n', i + 1);
      i = eol >= 0 ? eol + 1 : text.length;
      continue;
    }
    if (ch === '/' && next === '*') {
      i = skipBlockComment(text, i, nestedBlockComment);
      continue;
    }
    if (ch === 'q' || ch === 'Q' || ch === 'n' || ch === 'N') {
      const afterOracleQuote = skipOracleAltQuote(text, i, dialect);
      if (afterOracleQuote >= 0) {
        i = afterOracleQuote;
        continue;
      }
    }
    if (ch === '$') {
      const afterDollar = skipDollarQuote(text, i);
      if (afterDollar >= 0) {
        i = afterDollar;
        continue;
      }
    }
    if (ch === '\'') {
      i = skipSingleQuoted(text, i, allowBackslash);
      continue;
    }
    if (ch === '"' || ch === '`') {
      i = skipDelimitedQuote(text, i, ch, allowBackslash);
      continue;
    }
    if (sqlServerBracketIdent && ch === '[') {
      const closeIdx = scanSqlServerBracketIdent(text, i);
      if (closeIdx >= 0) {
        if (matchesPair(i, closeIdx)) {
          return makeBracketPair(i, closeIdx, '[', ']');
        }
        i = closeIdx + 1;
        continue;
      }
    }

    const expectedClose = OPEN_TO_CLOSE[ch];
    if (expectedClose) {
      stack.push({ offset: i, openChar: ch as '(' | '[' | '{', closeChar: expectedClose });
      i += 1;
      continue;
    }
    if (CLOSE_CHARS.has(ch)) {
      let matchIdx = -1;
      for (let j = stack.length - 1; j >= 0; j -= 1) {
        if (stack[j].closeChar === ch) {
          matchIdx = j;
          break;
        }
      }
      if (matchIdx >= 0) {
        const opened = stack[matchIdx];
        stack.length = matchIdx;
        if (matchesPair(opened.offset, i)) {
          return makeBracketPair(opened.offset, i, opened.openChar, opened.closeChar);
        }
      }
    }
    i += 1;
  }

  return null;
};

/**
 * Finds the matching bracket pair `( ... )`, `[ ... ]`, or `{ ... }` when
 * `targetOffset` points at either its opening or closing bracket, ignoring
 * brackets inside SQL comments, string literals, and quoted identifiers.
 */
export const findSqlBracketPairAtOffset = (
  text: string,
  targetOffset: number,
  options?: FindBracketPairOptions,
): BracketPairOffsets | null => scanSqlBracketPair(text, 'exact', targetOffset, options);

/**
 * Finds the innermost matched bracket pair enclosing `targetOffset`
 * (`openOffset < targetOffset <= closeOffset`), ignoring brackets inside
 * SQL comments, string literals, and quoted identifiers.
 */
export const findEnclosingSqlBracketPairAtOffset = (
  text: string,
  targetOffset: number,
  options?: FindBracketPairOptions,
): BracketPairOffsets | null => scanSqlBracketPair(text, 'enclosing', targetOffset, options);

export const normalizeSelectionRange = (range: TextRangeLike | null | undefined): TextRangeLike | null => {
  if (!range) return null;
  const { startLineNumber, startColumn, endLineNumber, endColumn } = range;
  if (
    startLineNumber < endLineNumber
    || (startLineNumber === endLineNumber && startColumn <= endColumn)
  ) {
    return { startLineNumber, startColumn, endLineNumber, endColumn };
  }
  return {
    startLineNumber: endLineNumber,
    startColumn: endColumn,
    endLineNumber: startLineNumber,
    endColumn: startColumn,
  };
};

export const areSelectionRangesEqual = (
  a: TextRangeLike | null | undefined,
  b: TextRangeLike | null | undefined,
): boolean => {
  const na = normalizeSelectionRange(a);
  const nb = normalizeSelectionRange(b);
  if (!na || !nb) return false;
  return na.startLineNumber === nb.startLineNumber
    && na.startColumn === nb.startColumn
    && na.endLineNumber === nb.endLineNumber
    && na.endColumn === nb.endColumn;
};

export const resolveNextBracketSelectionRange = (
  innerRange: TextRangeLike,
  outerRange: TextRangeLike,
  preClickSelection: TextRangeLike | null | undefined,
): TextRangeLike => {
  const isEmptyInner = innerRange.startLineNumber === innerRange.endLineNumber
    && innerRange.startColumn === innerRange.endColumn;
  if (isEmptyInner) {
    return outerRange;
  }
  if (areSelectionRangesEqual(preClickSelection, innerRange)) {
    return outerRange;
  }
  return innerRange;
};
