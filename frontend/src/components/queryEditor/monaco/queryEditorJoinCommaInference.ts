import { maskQueryEditorSqlLiteralsAndComments } from '../queryEditorSqlScan';
import type { QueryEditorTableReference } from '../queryEditorReferenceIdentity';

export interface InferredInColumnRef {
  qualifier?: string;
  column: string;
  forcedColumnType?: string;
}

const SQL_CLAUSE_KEYWORDS = new Set([
  'select', 'from', 'where', 'and', 'or', 'not', 'in', 'is', 'null', 'as',
  'join', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'on', 'using',
  'group', 'order', 'by', 'having', 'limit', 'offset', 'union', 'except', 'intersect',
  'case', 'when', 'then', 'else', 'end', 'exists', 'between', 'like', 'values', 'set',
]);

const STATEMENT_STARTER_KEYWORDS = new Set([
  'select', 'with', 'update', 'delete', 'insert', 'replace', 'merge',
]);

const STATEMENT_CONTINUATION_PREV_WORDS = new Set([
  'union', 'all', 'except', 'intersect', 'minus', 'as', 'into',
  'explain', 'analyze', 'format', 'extended', 'partitions',
]);

const STATEMENT_BODY_KEYWORDS = new Set([
  'from', 'where', 'set', 'values', 'limit', 'order', 'group', 'having', 'returning', 'join',
]);

const STRING_RETURNING_SQL_FUNCTIONS = new Set([
  'trim', 'ltrim', 'rtrim', 'btrim',
  'lower', 'lcase', 'upper', 'ucase',
  'substr', 'substring', 'left', 'right', 'mid',
  'concat', 'concat_ws', 'replace', 'translate',
  'to_char', 'lpad', 'rpad', 'char', 'nchar', 'varchar', 'varchar2', 'nvarchar', 'text', 'string',
  'format', 'regexp_replace', 'regexp_substr', 'split_part',
  'json_extract_path_text', 'json_unquote', 'json_value',
]);

const PASSTHROUGH_FIRST_ARG_FUNCTIONS = new Set([
  'coalesce', 'ifnull', 'nvl', 'nvl2', 'nullif', 'isnull', 'greatest', 'least',
]);

const normalizeKey = (value: unknown): string => String(value || '').trim().toLowerCase();

const stripIdentQuotes = (raw: string): string => {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed.slice(1, -1).replace(/""/g, '"').trim();
    }
    if (trimmed.startsWith('`') && trimmed.endsWith('`')) {
      return trimmed.slice(1, -1).replace(/``/g, '`').trim();
    }
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      return trimmed.slice(1, -1).replace(/\]\]/g, ']').trim();
    }
  }
  return trimmed;
};

const isIdentBodyChar = (ch: string): boolean => /[A-Za-z0-9_$#\u0080-\uffff]/.test(ch);

const readBackwardIdentToken = (
  rawSql: string,
  maskedSql: string,
  endIdx: number,
): { value: string; startIdx: number; quoted: boolean } | null => {
  let pos = endIdx;
  while (pos >= 0 && /\s/.test(maskedSql[pos])) {
    pos -= 1;
  }
  if (pos < 0) return null;

  const ch = rawSql[pos];
  if (ch === '"' || ch === '`' || ch === ']') {
    const openChar = ch === ']' ? '[' : ch;
    let i = pos - 1;
    while (i >= 0) {
      if (rawSql[i] === openChar) {
        if (openChar !== '[' && i > 0 && rawSql[i - 1] === openChar) {
          i -= 2;
          continue;
        }
        return {
          value: stripIdentQuotes(rawSql.slice(i, pos + 1)),
          startIdx: i,
          quoted: true,
        };
      }
      i -= 1;
    }
    return null;
  }

  if (!isIdentBodyChar(maskedSql[pos])) return null;
  let start = pos;
  while (start > 0 && isIdentBodyChar(maskedSql[start - 1])) {
    start -= 1;
  }
  return {
    value: rawSql.slice(start, pos + 1),
    startIdx: start,
    quoted: false,
  };
};

const findMatchingOpenParenBackward = (maskedSql: string, closeParenIdx: number): number => {
  let depth = 0;
  for (let i = closeParenIdx; i >= 0; i -= 1) {
    const ch = maskedSql[i];
    if (ch === ')') {
      depth += 1;
    } else if (ch === '(') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
};

const splitTopLevelCommaArgs = (rawText: string, maskedText: string): string[] => {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < maskedText.length; i += 1) {
    const ch = maskedText[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(rawText.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(rawText.slice(start));
  return parts;
};

const parseSimpleColumnRefExpression = (
  rawExpr: string,
  dialect: string,
): InferredInColumnRef | null => {
  const trimmed = rawExpr.trim();
  if (!trimmed) return null;
  const masked = maskQueryEditorSqlLiteralsAndComments(trimmed, dialect);
  return parseColumnRefBeforeOffset(trimmed, masked, trimmed.length - 1, dialect, 0);
};

const parseCastTypeHint = (rawInner: string, maskedInner: string): string | undefined => {
  let depth = 0;
  const regex = /\bAS\b/gi;
  let match: RegExpExecArray | null;
  let asEnd = -1;
  while ((match = regex.exec(maskedInner)) !== null) {
    const idx = match.index;
    depth = 0;
    for (let i = 0; i < idx; i += 1) {
      if (maskedInner[i] === '(') depth += 1;
      else if (maskedInner[i] === ')') depth = Math.max(0, depth - 1);
    }
    if (depth === 0) {
      asEnd = idx + match[0].length;
    }
  }
  if (asEnd < 0) return undefined;
  const typeText = rawInner.slice(asEnd).trim();
  return typeText || undefined;
};

const parseConvertTypeHint = (rawInner: string, maskedInner: string): string | undefined => {
  const args = splitTopLevelCommaArgs(rawInner, maskedInner).map((arg) => arg.trim()).filter(Boolean);
  if (args.length < 2) return undefined;
  // MySQL: CONVERT(expr, CHAR/SIGNED/...) ; SQL Server: CONVERT(VARCHAR(32), expr [, style])
  const looksLikeType = (candidate: string) => (
    /^(?:n?var)?char|text|string|clob|int|bigint|smallint|tinyint|decimal|numeric|number|float|double|real|signed|unsigned|date|time|datetime|timestamp/i
      .test(candidate.trim())
  );
  if (looksLikeType(args[0])) return args[0];
  if (looksLikeType(args[1])) return args[1];
  return undefined;
};

const parsePostgresCastSuffix = (
  rawSql: string,
  maskedSql: string,
  endIdx: number,
): string | undefined => {
  let cursor = endIdx;
  if (maskedSql[cursor] === ')') {
    const openIdx = findMatchingOpenParenBackward(maskedSql, cursor);
    if (openIdx < 0) return undefined;
    cursor = openIdx - 1;
  }

  let typeStart = -1;
  for (let count = 0; count < 2; count += 1) {
    const token = readBackwardIdentToken(rawSql, maskedSql, cursor);
    if (!token || token.quoted || !token.value) break;
    typeStart = token.startIdx;
    let probe = token.startIdx - 1;
    while (probe >= 0 && /\s/.test(maskedSql[probe])) {
      probe -= 1;
    }
    if (probe >= 1 && maskedSql[probe] === ':' && maskedSql[probe - 1] === ':') {
      const castType = rawSql.slice(typeStart, endIdx + 1).trim();
      return castType || undefined;
    }
    cursor = probe;
  }
  return undefined;
};

const parseColumnRefBeforeOffset = (
  rawSql: string,
  maskedSql: string,
  endIdx: number,
  dialect: string,
  depth: number,
): InferredInColumnRef | null => {
  if (depth > 4) return null;
  let pos = endIdx;
  while (pos >= 0 && /\s/.test(maskedSql[pos])) {
    pos -= 1;
  }
  if (pos < 0) return null;

  const pgCastType = parsePostgresCastSuffix(rawSql, maskedSql, pos);
  if (pgCastType) {
    return { column: '__expr__', forcedColumnType: pgCastType };
  }

  if (maskedSql[pos] === ')') {
    const openIdx = findMatchingOpenParenBackward(maskedSql, pos);
    if (openIdx < 0) return null;
    const fnToken = readBackwardIdentToken(rawSql, maskedSql, openIdx - 1);
    const fnName = fnToken && !fnToken.quoted ? normalizeKey(fnToken.value) : '';
    const rawInner = rawSql.slice(openIdx + 1, pos);
    const maskedInner = maskedSql.slice(openIdx + 1, pos);

    if (!fnName || SQL_CLAUSE_KEYWORDS.has(fnName)) {
      return parseSimpleColumnRefExpression(rawInner, dialect);
    }
    if (STRING_RETURNING_SQL_FUNCTIONS.has(fnName)) {
      return { column: '__expr__', forcedColumnType: 'varchar' };
    }
    if (fnName === 'cast') {
      const castType = parseCastTypeHint(rawInner, maskedInner);
      return castType ? { column: '__expr__', forcedColumnType: castType } : null;
    }
    if (fnName === 'convert') {
      const convertType = parseConvertTypeHint(rawInner, maskedInner);
      return convertType ? { column: '__expr__', forcedColumnType: convertType } : null;
    }
    if (PASSTHROUGH_FIRST_ARG_FUNCTIONS.has(fnName)) {
      const firstArg = splitTopLevelCommaArgs(rawInner, maskedInner)[0] || '';
      return parseSimpleColumnRefExpression(firstArg, dialect);
    }
    return null;
  }

  const columnToken = readBackwardIdentToken(rawSql, maskedSql, pos);
  if (!columnToken || !columnToken.value) return null;

  let dotPos = columnToken.startIdx - 1;
  while (dotPos >= 0 && /\s/.test(maskedSql[dotPos])) {
    dotPos -= 1;
  }
  if (dotPos >= 0 && maskedSql[dotPos] === '.') {
    const qualifierToken = readBackwardIdentToken(rawSql, maskedSql, dotPos - 1);
    if (qualifierToken?.value) {
      return { qualifier: qualifierToken.value, column: columnToken.value };
    }
  }

  if (!columnToken.quoted && SQL_CLAUSE_KEYWORDS.has(normalizeKey(columnToken.value))) {
    return null;
  }
  return { column: columnToken.value };
};

const isolateTopLevelStatementRange = (
  maskedChunk: string,
  relativeOffset: number,
): { start: number; end: number } => {
  let parenDepth = 0;
  let stmtStart = 0;
  let stmtKind = '';
  let hasBodyClause = false;
  let inWithHeader = false;
  let prevWord = '';
  let i = 0;

  while (i < maskedChunk.length) {
    const ch = maskedChunk[i];
    if (ch === '(') {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      i += 1;
      continue;
    }
    if (parenDepth === 0 && isIdentBodyChar(ch)) {
      const wordStart = i;
      while (i < maskedChunk.length && isIdentBodyChar(maskedChunk[i])) {
        i += 1;
      }
      const word = maskedChunk.slice(wordStart, i).toLowerCase();
      if (STATEMENT_STARTER_KEYWORDS.has(word)) {
        const continuesWith = inWithHeader && word !== 'with';
        const continuesInsertSelect = (stmtKind === 'insert' || stmtKind === 'replace')
          && word === 'select'
          && !hasBodyClause;
        const continuesUpsertUpdate = (stmtKind === 'insert' || stmtKind === 'replace')
          && word === 'update'
          && (prevWord === 'do' || prevWord === 'key');
        const continuesMergeAction = stmtKind === 'merge'
          && prevWord === 'then'
          && (word === 'update' || word === 'insert' || word === 'delete');
        const continuesClause = STATEMENT_CONTINUATION_PREV_WORDS.has(prevWord);

        if (continuesWith) {
          inWithHeader = false;
          stmtKind = word;
        } else if (continuesInsertSelect || continuesUpsertUpdate || continuesMergeAction || continuesClause) {
          // Part of the same statement.
        } else if (stmtKind && (hasBodyClause || word !== 'select' || prevWord !== '')) {
          if (relativeOffset < wordStart) {
            return { start: stmtStart, end: wordStart };
          }
          stmtStart = wordStart;
          stmtKind = word;
          hasBodyClause = false;
          inWithHeader = word === 'with';
        } else if (!stmtKind) {
          stmtKind = word;
          inWithHeader = word === 'with';
        }
      } else if (STATEMENT_BODY_KEYWORDS.has(word)) {
        hasBodyClause = true;
      }
      prevWord = word;
      continue;
    }
    i += 1;
  }

  return { start: stmtStart, end: maskedChunk.length };
};

export const extractEnclosingSqlStatementWithRange = (
  fullSql: string,
  offset: number,
  dialect = '',
): { statement: string; startOffset: number; endOffset: number } => {
  const source = String(fullSql || '');
  if (!source) return { statement: '', startOffset: 0, endOffset: 0 };
  const safeOffset = Math.max(0, Math.min(offset, source.length));
  const masked = maskQueryEditorSqlLiteralsAndComments(source, dialect);

  let semiStart = 0;
  for (let i = safeOffset - 1; i >= 0; i -= 1) {
    if (masked[i] === ';') {
      semiStart = i + 1;
      break;
    }
  }
  let semiEnd = source.length;
  for (let i = safeOffset; i < source.length; i += 1) {
    if (masked[i] === ';') {
      semiEnd = i;
      break;
    }
  }

  const maskedChunk = masked.slice(semiStart, semiEnd);
  const sub = isolateTopLevelStatementRange(maskedChunk, safeOffset - semiStart);
  const startOffset = semiStart + sub.start;
  const endOffset = semiStart + sub.end;
  return {
    statement: source.slice(startOffset, endOffset),
    startOffset,
    endOffset,
  };
};

export const extractEnclosingSqlStatement = (
  fullSql: string,
  offset: number,
  dialect = '',
): string => extractEnclosingSqlStatementWithRange(fullSql, offset, dialect).statement;

export const inferEnclosingInColumnRef = (
  fullSql: string,
  selectionStartOffset: number,
  dialect = '',
): InferredInColumnRef | null => {
  const source = String(fullSql || '');
  if (!source || selectionStartOffset <= 0) return null;

  const safeOffset = Math.min(selectionStartOffset, source.length);
  const { statement, startOffset } = extractEnclosingSqlStatementWithRange(source, safeOffset, dialect);
  if (!statement) return null;

  const relOffset = Math.max(0, Math.min(safeOffset - startOffset, statement.length));
  const maskedStmt = maskQueryEditorSqlLiteralsAndComments(statement, dialect);

  // Locate the nearest enclosing unmatched `(` before the selection start.
  let openParenIdx = -1;
  let parenDepth = 0;
  const scanStart = maskedStmt[relOffset] === '(' ? relOffset : relOffset - 1;
  for (let i = scanStart; i >= 0; i -= 1) {
    const ch = maskedStmt[i];
    if (ch === ';') return null;
    if (ch === ')') {
      parenDepth += 1;
      continue;
    }
    if (ch === '(') {
      if (parenDepth === 0) {
        openParenIdx = i;
        break;
      }
      parenDepth -= 1;
    }
  }
  if (openParenIdx < 0) return null;

  const inToken = readBackwardIdentToken(statement, maskedStmt, openParenIdx - 1);
  if (!inToken || inToken.quoted || normalizeKey(inToken.value) !== 'in') return null;

  let cursor = inToken.startIdx - 1;
  const maybeNot = readBackwardIdentToken(statement, maskedStmt, cursor);
  if (maybeNot && !maybeNot.quoted && normalizeKey(maybeNot.value) === 'not') {
    cursor = maybeNot.startIdx - 1;
  }

  return parseColumnRefBeforeOffset(statement, maskedStmt, cursor, dialect, 0);
};

export const collectStatementCteNames = (statementSql: string, dialect = ''): Set<string> => {
  const cteNames = new Set<string>();
  const source = String(statementSql || '');
  if (!source) return cteNames;
  const masked = maskQueryEditorSqlLiteralsAndComments(source, dialect);
  const regex = /\b(?:WITH(?:\s+RECURSIVE)?|,)\s*(`[^`]+`|"[^"]+"|\[[^\]]+\]|[A-Za-z_#\u0080-\uffff][A-Za-z0-9_$#\u0080-\uffff]*)\s*(?:\([^)]*\)\s*)?\bAS\s*\(/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(masked)) !== null) {
    const rawName = source.slice(match.index, match.index + match[0].length);
    const nameMatch = rawName.match(/(?:WITH(?:\s+RECURSIVE)?|,)\s*(`[^`]+`|"[^"]+"|\[[^\]]+\]|[A-Za-z_#\u0080-\uffff][A-Za-z0-9_$#\u0080-\uffff]*)/i);
    const name = nameMatch ? normalizeKey(stripIdentQuotes(nameMatch[1])) : '';
    if (name && !SQL_CLAUSE_KEYWORDS.has(name)) {
      cteNames.add(name);
    }
  }
  return cteNames;
};

export const resolveCandidateTableReferences = (
  references: QueryEditorTableReference[],
  columnRef: InferredInColumnRef,
  cteNames: ReadonlySet<string>,
): QueryEditorTableReference[] => {
  const isCteRef = (ref: QueryEditorTableReference): boolean => {
    const parts = (ref.parts || []).filter(Boolean);
    return parts.length === 1 && cteNames.has(normalizeKey(parts[0]));
  };
  const physicalRefs = references.filter((ref) => !isCteRef(ref));
  const pool = physicalRefs.length > 0 ? physicalRefs : references;

  if (!columnRef.qualifier) return pool;
  const qualKey = normalizeKey(columnRef.qualifier);
  const aliasMatches = pool.filter((ref) => normalizeKey(ref.alias) === qualKey);
  if (aliasMatches.length > 0) return aliasMatches;
  const bareMatches = pool.filter((ref) => {
    const parts = ref.parts || [];
    const bare = parts[parts.length - 1] || ref.tableIdent;
    return normalizeKey(bare) === qualKey;
  });
  if (bareMatches.length > 0) return bareMatches;

  // Derived table or CTE alias (e.g. `FROM (SELECT ... FROM users) t WHERE t.id IN (...)`):
  // fall back to all physical table references inside the enclosing statement.
  return pool;
};
