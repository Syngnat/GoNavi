import type { SqlLanguage } from 'sql-formatter';
import { STATEMENT_STARTER_KEYWORDS } from './sqlKeywords';
import { tokenizeSql, type SqlToken } from './sqlTokenizer';
import { isCommentToken, nextSigIdx } from './datagripBlockTracker';
import { DataGripEmitState, makeIndent } from './datagripFormatterCore';
import { handleProceduralKeyword } from './datagripProceduralHandlers';
import { handleCommaToken, handleQueryClauseKeyword } from './datagripClauseHandlers';
import type { SqlFormatKeywordCase } from './types';

export interface DataGripFormatOptions {
  language: SqlLanguage;
  keywordCase: SqlFormatKeywordCase;
}

const COMPOUND_STATEMENT_STARTERS = new Set([
  'SELECT', 'WITH', 'UPDATE', 'INSERT', 'DELETE', 'MERGE', 'CREATE', 'ALTER',
  'IF', 'WHILE', 'FOR', 'LOOP', 'REPEAT', 'BEGIN', 'CASE',
]);

const parseDollarString = (raw: string): { tag: string; body: string } | null => {
  const match = raw.match(/^(\$[A-Za-z_0-9]*\$)([\s\S]*)\1$/);
  return match ? { tag: match[1], body: match[2] } : null;
};

const isFormattablePgRoutineLanguage = (lang: string): boolean => {
  const normalized = lang.trim().toLowerCase();
  return normalized === '' || normalized === 'plpgsql' || normalized === 'sql';
};

const peekPgLanguageAfterBody = (tokens: SqlToken[], afterIdx: number): string => {
  for (let i = afterIdx; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (isCommentToken(t)) continue;
    if (t.kind === 'semicolon') break;
    if (t.kind === 'word' && t.upper === 'LANGUAGE') {
      const next = nextSigIdx(tokens, i + 1);
      if (next >= 0) return tokens[next].value.replace(/^['"]|['"]$/g, '').toLowerCase();
    }
  }
  return '';
};

const handleDollarString = (st: DataGripEmitState, idx: number, tok: SqlToken): void => {
  const parsed = parseDollarString(tok.value);
  const isPgDoBlock = st.prevSig?.kind === 'word' && st.prevSig.upper === 'DO';
  const isPgRoutineAs = (
    (st.routineKind === 'function' || st.routineKind === 'procedure')
    && st.prevSig?.kind === 'word'
    && st.prevSig.upper === 'AS'
  );
  const canFormatBody = Boolean(
    parsed
    && (isPgDoBlock || isPgRoutineAs)
    && isFormattablePgRoutineLanguage(st.routineLanguage || peekPgLanguageAfterBody(st.tokens, idx + 1)),
  );
  if (!canFormatBody || !parsed) {
    st.emitToken(tok);
    return;
  }
  const innerFormatted = formatSqlDataGrip(parsed.body, {
    language: st.language,
    keywordCase: st.keywordCase,
  });
  st.emitRaw(parsed.tag, true);
  st.flushLine();
  if (innerFormatted) {
    const base = st.query.baseIndent;
    for (const line of innerFormatted.split('\n')) {
      st.lines.push(line.length > 0 ? makeIndent(base) + line : '');
    }
  }
  st.startLine(st.query.baseIndent);
  st.emitRaw(parsed.tag, false);
  st.prevSig = tok;
};

export const formatSqlDataGrip = (
  sourceSql: string,
  options: DataGripFormatOptions,
): string => {
  const trimmed = sourceSql.trim();
  if (!trimmed) return '';

  const tokens = tokenizeSql(sourceSql, options.language);
  if (tokens.length === 0) return trimmed;

  const st = new DataGripEmitState(tokens, options.language, options.keywordCase);

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (isCommentToken(tok)) {
      st.emitComment(tok);
      continue;
    }

    const nextIdx = nextSigIdx(tokens, i + 1);
    const nextSig = nextIdx >= 0 ? tokens[nextIdx] : undefined;

    if (tok.kind === 'semicolon') { st.markStatementEnd(tok); continue; }
    if (tok.kind === 'rparen') { st.handleRParen(tok); continue; }
    if (tok.kind === 'comma') { handleCommaToken(st, tok); continue; }
    if (tok.kind === 'dollar_string') { handleDollarString(st, i, tok); continue; }
    if (tok.kind === 'lparen') {
      if (st.pendingSelectDistinctTop) {
        st.pendingSelectDistinctTop = false;
        st.startLine(st.query.baseIndent + 1);
      }
      st.handleLParen(i);
      continue;
    }

    if (
      tok.kind === 'operator'
      && tok.value === '/'
      && tok.hasLeadingNewline
      && st.scopeIndent() === 0
      && st.parenStack.length === 0
      && st.stmtEnded
    ) {
      st.flushLine();
      st.lines.push('/');
      st.stmtEnded = true;
      st.lastStmtMultiline = true;
      continue;
    }

    if (
      tok.kind === 'param'
      && tok.value.startsWith('@')
      && st.query.clause === 'routine_head'
      && st.parenStack.length === 0
    ) {
      st.query.clause = 'routine_tsql_params';
      st.startLine(st.query.baseIndent + 1);
      st.emitToken(tok, nextSig);
      continue;
    }

    if (st.expectingRoutineLanguage) {
      st.routineLanguage = tok.value.replace(/^['"]|['"]$/g, '').toLowerCase();
      st.expectingRoutineLanguage = false;
    }

    if (tok.kind === 'word') {
      if (!st.isInsideInlineParen()) {
        const procHandled = handleProceduralKeyword(st, i, tok, nextSig);
        if (procHandled !== null) { i = procHandled; continue; }
        const clauseHandled = handleQueryClauseKeyword(st, i, tok, nextSig);
        if (clauseHandled !== null) { i = clauseHandled; continue; }
      }
      if (st.pendingSelectDistinctTop) {
        st.pendingSelectDistinctTop = false;
        st.startLine(st.query.baseIndent + 1);
      } else if (st.stmtEnded) {
        st.beginStatementIfNeeded(COMPOUND_STATEMENT_STARTERS.has(tok.upper));
      } else if (
        st.topBlock()?.kind === 'single_stmt'
        && STATEMENT_STARTER_KEYWORDS.has(tok.upper)
        && !st.isAtLineStart()
        && st.prevSig?.upper !== 'ELSE'
        && st.prevSig?.upper !== 'IF'
        && st.prevSig?.upper !== 'NOT'
      ) {
        st.startLine(st.scopeIndent());
      }
      st.emitToken(tok, nextSig);
      continue;
    }

    if (st.pendingSelectDistinctTop) {
      st.pendingSelectDistinctTop = false;
      st.startLine(st.query.baseIndent + 1);
    } else if (st.stmtEnded) {
      st.beginStatementIfNeeded(false);
    }
    st.emitToken(tok, nextSig);
  }

  st.flushLine();
  return st.lines.join('\n').trimEnd();
};
