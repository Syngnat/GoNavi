import {
  CLAUSE_END_KEYWORDS,
  CONTEXTUAL_TYPE_KEYWORDS,
  DDL_IF_PREFIX_KEYWORDS,
  KEYWORD_PRECEDES_KEY,
  NO_SPACE_BEFORE_PAREN_KEYWORDS,
  ROUTINE_OBJECT_KEYWORDS,
  SPACE_BEFORE_PAREN_KEYWORDS,
  SQL_CASE_KEYWORDS,
  SQL_TYPE_KEYWORDS,
  STATEMENT_STARTER_KEYWORDS,
} from './sqlKeywords';
import type { SqlToken } from './sqlTokenizer';

export type ParenKind =
  | 'subquery'
  | 'cte'
  | 'create_table'
  | 'routine_params'
  | 'group_cond'
  | 'inline';

export type CreateObjectKind =
  | 'procedure'
  | 'function'
  | 'trigger'
  | 'package'
  | 'table'
  | 'view'
  | 'other';

export type ControlIfStyle = 'none' | 'then' | 'tsql_block' | 'tsql_single';
export type ControlWhileStyle = 'do' | 'loop' | 'tsql_block' | 'tsql_single';

export const isCommentToken = (token?: SqlToken): boolean => (
  token?.kind === 'line_comment' || token?.kind === 'block_comment'
);

export const nextSigIdx = (tokens: SqlToken[], start: number): number => {
  for (let i = start; i < tokens.length; i += 1) {
    if (!isCommentToken(tokens[i])) return i;
  }
  return -1;
};

export const prevSigIdx = (tokens: SqlToken[], start: number): number => {
  for (let i = start; i >= 0; i -= 1) {
    if (!isCommentToken(tokens[i])) return i;
  }
  return -1;
};

export const findMatchingRParen = (tokens: SqlToken[], openIdx: number): number => {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.kind === 'lparen') depth += 1;
    else if (t.kind === 'rparen') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
};

export const isTableHintWith = (tokens: SqlToken[], withIdx: number): boolean => {
  const next = nextSigIdx(tokens, withIdx + 1);
  return next >= 0 && tokens[next].kind === 'lparen';
};

export const isCteWith = (tokens: SqlToken[], withIdx: number): boolean => {
  let idx = nextSigIdx(tokens, withIdx + 1);
  if (idx < 0) return false;
  if (tokens[idx].kind === 'word' && tokens[idx].upper === 'RECURSIVE') {
    idx = nextSigIdx(tokens, idx + 1);
  }
  if (idx < 0 || (tokens[idx].kind !== 'word' && tokens[idx].kind !== 'quoted')) {
    return false;
  }
  idx = nextSigIdx(tokens, idx + 1);
  if (idx >= 0 && tokens[idx].kind === 'lparen') {
    const close = findMatchingRParen(tokens, idx);
    if (close < 0) return false;
    idx = nextSigIdx(tokens, close + 1);
  }
  if (idx < 0 || tokens[idx].kind !== 'word' || tokens[idx].upper !== 'AS') {
    return false;
  }
  idx = nextSigIdx(tokens, idx + 1);
  if (idx >= 0 && tokens[idx].kind === 'word' && (tokens[idx].upper === 'NOT' || tokens[idx].upper === 'MATERIALIZED')) {
    if (tokens[idx].upper === 'NOT') {
      idx = nextSigIdx(tokens, idx + 1);
    }
    if (idx >= 0 && tokens[idx].kind === 'word' && tokens[idx].upper === 'MATERIALIZED') {
      idx = nextSigIdx(tokens, idx + 1);
    }
  }
  return idx >= 0 && tokens[idx].kind === 'lparen';
};

export const isBeginTransaction = (tokens: SqlToken[], beginIdx: number): boolean => {
  const n1 = nextSigIdx(tokens, beginIdx + 1);
  if (n1 < 0 || tokens[n1].kind !== 'word') return false;
  const u1 = tokens[n1].upper;
  return (
    u1 === 'TRAN'
    || u1 === 'TRANSACTION'
    || u1 === 'WORK'
    || u1 === 'DISTRIBUTED'
    || u1 === 'CONVERSATION'
    || u1 === 'DIALOG'
  );
};

export const isSelectSingleLine = (tokens: SqlToken[], selectIdx: number): boolean => {
  let idx = nextSigIdx(tokens, selectIdx + 1);
  // Skip DISTINCT / ALL / TOP N [PERCENT] [WITH TIES]
  while (idx >= 0 && tokens[idx].kind === 'word' && (tokens[idx].upper === 'DISTINCT' || tokens[idx].upper === 'ALL')) {
    idx = nextSigIdx(tokens, idx + 1);
  }
  if (idx >= 0 && tokens[idx].kind === 'word' && tokens[idx].upper === 'TOP') {
    idx = nextSigIdx(tokens, idx + 1);
    if (idx >= 0 && tokens[idx].kind === 'lparen') {
      const close = findMatchingRParen(tokens, idx);
      idx = close >= 0 ? nextSigIdx(tokens, close + 1) : -1;
    } else if (idx >= 0) {
      idx = nextSigIdx(tokens, idx + 1);
    }
    if (idx >= 0 && tokens[idx].kind === 'word' && tokens[idx].upper === 'PERCENT') {
      idx = nextSigIdx(tokens, idx + 1);
    }
    if (idx >= 0 && tokens[idx].kind === 'word' && tokens[idx].upper === 'WITH') {
      const ties = nextSigIdx(tokens, idx + 1);
      if (ties >= 0 && tokens[ties].upper === 'TIES') {
        idx = nextSigIdx(tokens, ties + 1);
      }
    }
  }
  if (idx < 0) return true;

  let depth = 0;
  let width = 8;
  for (let i = idx; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (isCommentToken(t)) return false;
    if (t.kind === 'lparen') {
      const next = nextSigIdx(tokens, i + 1);
      if (next >= 0 && tokens[next].kind === 'word' && (tokens[next].upper === 'SELECT' || tokens[next].upper === 'WITH')) {
        return false;
      }
      depth += 1;
    } else if (t.kind === 'rparen') {
      if (depth === 0) break;
      depth -= 1;
    } else if (depth === 0) {
      if (t.kind === 'comma') return false;
      if (t.kind === 'semicolon') break;
      if (t.kind === 'word' && (t.upper === 'CASE' || t.upper === 'SELECT')) return false;
      if (t.kind === 'word' && CLAUSE_END_KEYWORDS.has(t.upper)) break;
    }
    width += t.value.length + 1;
    if (width > 72) return false;
  }
  return true;
};

export interface ClauseMetrics {
  width: number;
  hasTopComma: boolean;
  hasTopLogical: boolean;
  hasSubquery: boolean;
  hasComment: boolean;
}

export const measureRangeMetrics = (
  tokens: SqlToken[],
  startIdx: number,
  endExclusive: number,
): ClauseMetrics => {
  let depth = 0;
  let width = 0;
  let hasTopComma = false;
  let hasTopLogical = false;
  let hasSubquery = false;
  let hasComment = false;
  let betweenPending = false;

  for (let i = startIdx; i < endExclusive && i < tokens.length; i += 1) {
    const t = tokens[i];
    if (isCommentToken(t)) {
      hasComment = true;
      continue;
    }
    if (t.kind === 'lparen') {
      const next = nextSigIdx(tokens, i + 1);
      if (next >= 0 && tokens[next].kind === 'word' && (tokens[next].upper === 'SELECT' || tokens[next].upper === 'WITH')) {
        hasSubquery = true;
      }
      depth += 1;
    } else if (t.kind === 'rparen') {
      if (depth === 0) break;
      depth -= 1;
    } else if (depth === 0) {
      if (t.kind === 'comma') hasTopComma = true;
      if (t.kind === 'word') {
        if (t.upper === 'BETWEEN') {
          betweenPending = true;
        } else if (t.upper === 'AND') {
          if (betweenPending) {
            betweenPending = false;
          } else {
            hasTopLogical = true;
          }
        } else if (t.upper === 'OR') {
          hasTopLogical = true;
        }
      }
    }
    width += t.value.length + 1;
  }

  return { width, hasTopComma, hasTopLogical, hasSubquery, hasComment };
};

export const measureClauseUntil = (
  tokens: SqlToken[],
  startIdx: number,
  stopWords: ReadonlySet<string>,
): ClauseMetrics => {
  let depth = 0;
  let end = tokens.length;
  for (let i = startIdx; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (isCommentToken(t)) continue;
    if (t.kind === 'lparen') {
      depth += 1;
    } else if (t.kind === 'rparen') {
      if (depth === 0) { end = i; break; }
      depth -= 1;
    } else if (depth === 0) {
      if (t.kind === 'semicolon') { end = i; break; }
      if (t.kind === 'word' && stopWords.has(t.upper)) { end = i; break; }
    }
  }
  return measureRangeMetrics(tokens, startIdx, end);
};

export const detectCreateObjectKind = (tokens: SqlToken[], createIdx: number): CreateObjectKind => {
  let idx = nextSigIdx(tokens, createIdx + 1);
  for (let step = 0; step < 8 && idx >= 0; step += 1) {
    const t = tokens[idx];
    if (t.kind === 'word') {
      const u = t.upper;
      if (u === 'PROCEDURE' || u === 'PROC') return 'procedure';
      if (u === 'FUNCTION') return 'function';
      if (u === 'TRIGGER') return 'trigger';
      if (u === 'PACKAGE') return 'package';
      if (u === 'TABLE') return 'table';
      if (u === 'VIEW') return 'view';
      if (u === 'INDEX' || u === 'DATABASE' || u === 'SCHEMA' || u === 'TYPE' || u === 'SEQUENCE') return 'other';
      if (u === 'DEFINER') {
        idx = nextSigIdx(tokens, idx + 1);
        if (idx >= 0 && tokens[idx].value === '=') {
          idx = nextSigIdx(tokens, idx + 1);
          // Skip user@host
          while (idx >= 0 && tokens[idx].kind !== 'word') idx = nextSigIdx(tokens, idx + 1);
          idx = nextSigIdx(tokens, idx + 1);
          if (idx >= 0 && (tokens[idx].kind === 'param' || tokens[idx].value === '@')) {
            idx = nextSigIdx(tokens, idx + 1);
          }
          continue;
        }
      }
    }
    idx = nextSigIdx(tokens, idx + 1);
  }
  return 'other';
};

export const detectControlIfStyle = (
  tokens: SqlToken[],
  ifIdx: number,
  prevTok?: SqlToken,
): ControlIfStyle => {
  if (prevTok && prevTok.kind === 'word' && DDL_IF_PREFIX_KEYWORDS.has(prevTok.upper)) {
    return 'none';
  }
  const next = nextSigIdx(tokens, ifIdx + 1);
  if (next < 0) return 'none';
  // MySQL IF(cond, true_val, false_val) function expression
  if (tokens[next].kind === 'lparen') {
    const close = findMatchingRParen(tokens, next);
    if (close > next) {
      const m = measureRangeMetrics(tokens, next + 1, close);
      if (m.hasTopComma) return 'none';
    }
  }

  let depth = 0;
  for (let i = next; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (isCommentToken(t)) continue;
    if (t.kind === 'lparen') { depth += 1; continue; }
    if (t.kind === 'rparen') {
      if (depth === 0) return 'none';
      depth -= 1;
      continue;
    }
    if (depth > 0) continue;
    if (t.kind === 'semicolon') return 'tsql_single';
    if (t.kind === 'word') {
      if (t.upper === 'THEN') return 'then';
      if (t.upper === 'BEGIN') return 'tsql_block';
      if (t.upper === 'END' || t.upper === 'GO') return 'tsql_single';
      if (
        i > next
        && STATEMENT_STARTER_KEYWORDS.has(t.upper)
        && t.upper !== 'EXISTS'
        && t.upper !== 'SELECT'
      ) {
        return 'tsql_single';
      }
    }
  }
  return 'tsql_single';
};

export const detectControlWhileStyle = (tokens: SqlToken[], whileIdx: number): ControlWhileStyle => {
  let depth = 0;
  for (let i = whileIdx + 1; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (isCommentToken(t)) continue;
    if (t.kind === 'lparen') { depth += 1; continue; }
    if (t.kind === 'rparen') {
      if (depth === 0) return 'tsql_single';
      depth -= 1;
      continue;
    }
    if (depth > 0) continue;
    if (t.kind === 'semicolon') return 'tsql_single';
    if (t.kind === 'word') {
      if (t.upper === 'DO') return 'do';
      if (t.upper === 'LOOP') return 'loop';
      if (t.upper === 'BEGIN') return 'tsql_block';
      if (t.upper === 'END' || t.upper === 'GO') return 'tsql_single';
    }
  }
  return 'tsql_single';
};

export const hasRoutineSignatureHeader = (tokens: SqlToken[], createIdx: number): boolean => {
  const kind = detectCreateObjectKind(tokens, createIdx);
  return kind === 'procedure' || kind === 'function' || kind === 'trigger' || kind === 'package';
};

export const shouldRecaseWord = (
  token: SqlToken,
  prevSig?: SqlToken,
  nextSig?: SqlToken,
): boolean => {
  if (token.kind !== 'word') return false;
  if (prevSig?.kind === 'dot' || nextSig?.kind === 'dot') return false;
  const u = token.upper;

  // Preserve alias identifier casing right after AS (e.g. SELECT x AS order_id)
  if (prevSig?.kind === 'word' && prevSig.upper === 'AS') {
    if (SQL_TYPE_KEYWORDS.has(u) || CONTEXTUAL_TYPE_KEYWORDS.has(u)) {
      return true;
    }
    return u === 'BEGIN' || u === 'SELECT' || u === 'WITH' || u === 'DECLARE' || u === 'TABLE';
  }

  // Context-sensitive KEY (PRIMARY KEY / FOREIGN KEY / UNIQUE KEY)
  if (u === 'KEY') {
    return Boolean(prevSig?.kind === 'word' && KEYWORD_PRECEDES_KEY.has(prevSig.upper));
  }

  // PostgreSQL / ClickHouse / DuckDB ARRAY[...] constructor keyword
  if (u === 'ARRAY' && nextSig?.kind === 'lbracket') {
    return true;
  }

  // Soft type keywords (DATE, TIME, TEXT, NUMBER, YEAR)
  if (CONTEXTUAL_TYPE_KEYWORDS.has(u)) {
    if (prevSig?.kind === 'operator' && prevSig.value === '::') return true;
    if (prevSig?.kind === 'param') return true;
    if (prevSig?.kind === 'word') {
      const pu = prevSig.upper;
      if (pu === 'IN' || pu === 'OUT' || pu === 'INOUT' || pu === 'RETURNS' || pu === 'RETURN') {
        return true;
      }
      if (!SQL_CASE_KEYWORDS.has(pu)) return true;
    }
    if (prevSig?.kind === 'quoted') return true;
    return false;
  }

  // If followed by "(", only recase SQL keyword expressions and parameterized types
  if (nextSig?.kind === 'lparen') {
    return (
      SPACE_BEFORE_PAREN_KEYWORDS.has(u)
      || NO_SPACE_BEFORE_PAREN_KEYWORDS.has(u)
      || ROUTINE_OBJECT_KEYWORDS.has(u)
    );
  }

  return SQL_CASE_KEYWORDS.has(u) || SQL_TYPE_KEYWORDS.has(u);
};

export const needsSpaceBeforeLParen = (
  prevSig: SqlToken | undefined,
  parenKind: ParenKind,
): boolean => {
  if (!prevSig) return false;
  if (prevSig.kind === 'lparen' || prevSig.kind === 'dot') return false;
  if (prevSig.kind === 'operator') return true;
  if (prevSig.kind === 'comma') return true;
  if (parenKind === 'create_table') return true;
  if (parenKind === 'routine_params') return false;
  if (prevSig.kind === 'word') {
    const u = prevSig.upper;
    if (NO_SPACE_BEFORE_PAREN_KEYWORDS.has(u)) return false;
    if (SPACE_BEFORE_PAREN_KEYWORDS.has(u)) return true;
    if (u === 'IF') return false;
    return false;
  }
  return false;
};
