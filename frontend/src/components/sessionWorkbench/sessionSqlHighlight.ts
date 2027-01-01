export type SqlHighlightKind = 'plain' | 'keyword' | 'string' | 'number' | 'comment';

export interface SqlHighlightToken {
  kind: SqlHighlightKind;
  text: string;
}

const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'UPDATE', 'SET', 'INSERT', 'INTO', 'VALUES', 'DELETE',
  'CREATE', 'ALTER', 'DROP', 'TABLE', 'INDEX', 'VIEW', 'DATABASE', 'DATABASES',
  'SHOW', 'FULL', 'PROCESSLIST', 'TABLES', 'GLOBAL', 'SESSION',
  'JOIN', 'INNER', 'LEFT', 'RIGHT', 'OUTER', 'CROSS', 'ON', 'USING',
  'GROUP', 'ORDER', 'BY', 'HAVING', 'LIMIT', 'OFFSET', 'FETCH', 'ROWS', 'ONLY',
  'AS', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'TRUE', 'FALSE', 'LIKE', 'ILIKE', 'BETWEEN',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'DISTINCT', 'ALL', 'UNION', 'EXCEPT', 'INTERSECT',
  'BEGIN', 'START', 'TRANSACTION', 'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'LOCK', 'UNLOCK',
  'FOR', 'NOWAIT', 'SKIP', 'LOCKED', 'ASC', 'DESC', 'EXPLAIN', 'ANALYZE',
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'NOW', 'CURRENT_TIMESTAMP', 'COALESCE',
]);

// Tokenize SQL into safe React text runs: comments, quoted strings, numbers, identifiers/keywords.
const SQL_TOKEN_PATTERN = /(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

export const tokenizeSqlForHighlight = (sql: string): SqlHighlightToken[] => {
  if (!sql) return [];
  const tokens: SqlHighlightToken[] = [];
  let cursor = 0;

  for (const match of sql.matchAll(SQL_TOKEN_PATTERN)) {
    const start = match.index ?? 0;
    const raw = match[0];
    if (start > cursor) {
      tokens.push({ kind: 'plain', text: sql.slice(cursor, start) });
    }
    let kind: SqlHighlightKind = 'plain';
    if (raw.startsWith('--') || raw.startsWith('/*')) {
      kind = 'comment';
    } else if (raw.startsWith("'") || raw.startsWith('"')) {
      kind = 'string';
    } else if (/^\d/.test(raw)) {
      kind = 'number';
    } else if (SQL_KEYWORDS.has(raw.toUpperCase())) {
      kind = 'keyword';
    }
    tokens.push({ kind, text: raw });
    cursor = start + raw.length;
  }

  if (cursor < sql.length) {
    tokens.push({ kind: 'plain', text: sql.slice(cursor) });
  }
  return tokens;
};
