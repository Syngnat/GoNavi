import { JOIN_MODIFIER_KEYWORDS } from './sqlKeywords';
import type { SqlToken } from './sqlTokenizer';
import {
  detectCreateObjectKind,
  isCteWith,
  isSelectSingleLine,
  isTableHintWith,
  measureClauseUntil,
  nextSigIdx,
} from './datagripBlockTracker';
import { DataGripEmitState, defaultQueryState, type QueryClause } from './datagripFormatterCore';

const ON_STOP_WORDS = new Set([
  'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'NATURAL', 'STRAIGHT_JOIN',
  'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH', 'UNION',
  'INTERSECT', 'EXCEPT', 'QUALIFY', 'WINDOW', 'OPTION', 'FOR', 'SET', 'END', 'GO', 'WHEN',
]);

const GROUP_ORDER_STOP_WORDS = new Set([
  'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH', 'UNION', 'INTERSECT', 'EXCEPT',
  'QUALIFY', 'WINDOW', 'OPTION', 'FOR', 'END', 'GO',
]);

const VALUES_STOP_WORDS = new Set(['ON', 'RETURNING', 'OUTPUT', 'END', 'GO', 'WHEN']);
const SELECT_MODIFIER_WORDS = new Set(['DISTINCT', 'ALL', 'TOP', 'PERCENT', 'TIES']);

const STANDALONE_IMPLICIT_STARTERS = new Set([
  'TRUNCATE', 'DROP', 'ALTER', 'EXEC', 'EXECUTE', 'USE', 'PRINT', 'DBCC',
  'RAISERROR', 'THROW', 'COMMIT', 'ROLLBACK', 'GRANT', 'REVOKE', 'DENY', 'WAITFOR',
]);

const COMPLETED_QUERY_CLAUSES = new Set<QueryClause>([
  'from', 'join', 'on_inline', 'on_multi', 'where', 'group_by', 'having',
  'order_by', 'into', 'update_set', 'values', 'merge_action',
]);

const separateImplicitNewStatement = (st: DataGripEmitState, addBlankLine: boolean): void => {
  if (st.stmtEnded || st.parenStack.length > 0) return;
  const inCompletedQuery = COMPLETED_QUERY_CLAUSES.has(st.query.clause);
  if (!inCompletedQuery && st.isAtLineStart()) return;
  st.flushLine();
  if (
    addBlankLine
    && inCompletedQuery
    && !st.atBlockStart
    && st.lines.length > 0
    && st.lines[st.lines.length - 1] !== ''
  ) {
    st.lines.push('');
  }
  st.query = defaultQueryState(st.scopeIndent());
  st.stmtStartLineIdx = st.lines.length;
};

const handleCreateAndDeclareKeyword = (
  st: DataGripEmitState,
  idx: number,
  tok: SqlToken,
  nextSig?: SqlToken,
): number | null => {
  const u = tok.upper;
  if (u === 'CREATE' && st.parenStack.length === 0) {
    separateImplicitNewStatement(st, true);
    st.beginStatementIfNeeded(true);
    st.startLine(st.scopeIndent());
    const objKind = detectCreateObjectKind(st.tokens, idx);
    st.routineKind = (objKind === 'procedure' || objKind === 'function' || objKind === 'trigger' || objKind === 'package')
      ? objKind
      : null;
    st.routineLanguage = '';
    st.query = {
      clause: objKind === 'table' ? 'create_table_head' : st.routineKind ? 'routine_head' : 'none',
      baseIndent: st.scopeIndent(),
      wrapList: false,
      betweenPending: false,
    };
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (st.query.clause === 'routine_head' || st.query.clause === 'routine_tsql_params') {
    if ((u === 'RETURNS' || u === 'LANGUAGE') && st.parenStack.length === 0) {
      st.startLine(st.query.baseIndent);
      st.emitToken(tok, nextSig);
      if (u === 'LANGUAGE') st.expectingRoutineLanguage = true;
      return idx;
    }
    if ((u === 'AS' || u === 'IS') && st.parenStack.length === 0) {
      st.startLine(st.query.baseIndent);
      st.emitToken(tok, nextSig);
      if (nextSig?.kind === 'dollar_string') return idx;
      st.flushLine();
      st.query = defaultQueryState(st.query.baseIndent);
      if (nextSig?.kind === 'word' && nextSig.upper !== 'BEGIN' && nextSig.upper !== 'SELECT' && nextSig.upper !== 'WITH') {
        st.pushBlock('declare_section', st.query.baseIndent, st.query.baseIndent + 1);
        st.atBlockStart = true;
      }
      return idx;
    }
  }

  if (u === 'DECLARE') {
    const isSectionDeclare = (
      st.language === 'postgresql'
      || st.language === 'plsql'
      || (nextSig?.kind === 'word' && !nextSig.value.startsWith('@') && st.language !== 'mysql' && st.language !== 'mariadb' && st.language !== 'transactsql')
    );
    if (isSectionDeclare && st.blockStack.length === 0) {
      separateImplicitNewStatement(st, true);
      st.beginStatementIfNeeded(true);
      const base = st.scopeIndent();
      st.startLine(base);
      st.emitToken(tok, nextSig);
      st.flushLine();
      st.pushBlock('declare_section', base, base + 1);
      st.atBlockStart = true;
      return idx;
    }
    separateImplicitNewStatement(st, true);
    st.beginStatementIfNeeded(false);
    const base = st.scopeIndent();
    st.startLine(base);
    st.query = { clause: 'declare_stmt', baseIndent: base, wrapList: false, betweenPending: false };
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (STANDALONE_IMPLICIT_STARTERS.has(u) && st.parenStack.length === 0) {
    if (u === 'ALTER' && st.prevSig?.kind === 'word' && st.prevSig.upper === 'OR') {
      st.emitToken(tok, nextSig);
      return idx;
    }
    if ((u === 'DROP' || u === 'ALTER') && st.query.clause === 'alter_ddl') {
      st.emitToken(tok, nextSig);
      return idx;
    }
    if ((u === 'EXEC' || u === 'EXECUTE') && st.prevSig?.kind === 'word' && st.prevSig.upper === 'WITH') {
      st.emitToken(tok, nextSig);
      return idx;
    }
    if (u === 'USE' && st.prevSig?.kind === 'word' && (st.prevSig.upper === 'FORCE' || st.prevSig.upper === 'IGNORE')) {
      st.emitToken(tok, nextSig);
      return idx;
    }
    separateImplicitNewStatement(st, true);
    st.beginStatementIfNeeded(u === 'ALTER');
    const base = st.scopeIndent();
    st.startLine(base);
    const alterObjKind = u === 'ALTER' ? detectCreateObjectKind(st.tokens, idx) : 'other';
    if (u === 'ALTER' && (alterObjKind === 'procedure' || alterObjKind === 'function' || alterObjKind === 'trigger' || alterObjKind === 'package')) {
      st.routineKind = alterObjKind;
      st.routineLanguage = '';
      st.query = { clause: 'routine_head', baseIndent: base, wrapList: false, betweenPending: false };
    } else {
      st.query = {
        clause: u === 'ALTER' ? 'alter_ddl' : 'none',
        baseIndent: base,
        wrapList: false,
        betweenPending: false,
      };
    }
    st.emitToken(tok, nextSig);
    return idx;
  }

  return null;
};

const handleWithAndSelectKeyword = (
  st: DataGripEmitState,
  idx: number,
  tok: SqlToken,
  nextSig?: SqlToken,
): number | null => {
  const u = tok.upper;

  if (u === 'WITH') {
    if (isTableHintWith(st.tokens, idx) || !isCteWith(st.tokens, idx)) {
      st.emitToken(tok, nextSig);
      return idx;
    }
    separateImplicitNewStatement(st, true);
    st.beginStatementIfNeeded(true);
    const base = st.scopeIndent();
    st.startLine(base);
    st.query = { clause: 'cte', baseIndent: base, wrapList: false, betweenPending: false };
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'SELECT') {
    const isAfterCte = st.query.clause === 'cte';
    const isSetOpCont = st.prevSig?.kind === 'word'
      && (st.prevSig.upper === 'UNION' || st.prevSig.upper === 'ALL' || st.prevSig.upper === 'DISTINCT'
        || st.prevSig.upper === 'INTERSECT' || st.prevSig.upper === 'EXCEPT');
    const isInsertOrViewCont = st.query.clause === 'insert_head'
      || (st.prevSig?.kind === 'word' && (st.prevSig.upper === 'AS' || st.prevSig.upper === 'IS'));
    if (!isAfterCte && !isSetOpCont && !isInsertOrViewCont) {
      separateImplicitNewStatement(st, true);
      st.beginStatementIfNeeded(true);
    }
    const base = isAfterCte ? st.query.baseIndent : st.scopeIndent();
    if (!st.isAtLineStart()) st.startLine(base);
    else st.pendingLineIndent = base;
    const singleLine = isSelectSingleLine(st.tokens, idx);
    st.query = {
      clause: singleLine ? 'select_single' : 'select_multi',
      baseIndent: base,
      wrapList: false,
      betweenPending: false,
    };
    st.emitToken(tok, nextSig);
    st.pendingSelectDistinctTop = !singleLine;
    return idx;
  }

  if (st.pendingSelectDistinctTop) {
    if (SELECT_MODIFIER_WORDS.has(u) || (u === 'WITH' && nextSig?.upper === 'TIES')) {
      st.emitToken(tok, nextSig);
      if (u === 'TOP' && nextSig && (nextSig.kind === 'number' || nextSig.kind === 'param')) {
        const argIdx = nextSigIdx(st.tokens, idx + 1);
        st.emitToken(st.tokens[argIdx]);
        return argIdx;
      }
      return idx;
    }
    st.pendingSelectDistinctTop = false;
    st.startLine(st.query.baseIndent + 1);
    return null;
  }

  return null;
};

const handleDmlMutationKeyword = (
  st: DataGripEmitState,
  idx: number,
  tok: SqlToken,
  nextSig?: SqlToken,
): number | null => {
  const u = tok.upper;

  if (u === 'UPDATE' || u === 'INSERT' || u === 'DELETE' || u === 'MERGE') {
    const isTriggerEvent = st.routineKind === 'trigger' && st.query.clause === 'routine_head';
    const isClauseModifier = st.prevSig?.kind === 'word'
      && (st.prevSig.upper === 'FOR' || st.prevSig.upper === 'ON'
        || st.prevSig.upper === 'AFTER' || st.prevSig.upper === 'BEFORE' || st.prevSig.upper === 'OF');
    if (isTriggerEvent || isClauseModifier) {
      st.emitToken(tok, nextSig);
      return idx;
    }
    if (st.query.clause === 'merge_action') {
      st.startLine(st.query.baseIndent + 1);
      st.emitToken(tok, nextSig);
      return idx;
    }
    const isAfterCte = st.query.clause === 'cte';
    if (!isAfterCte) {
      separateImplicitNewStatement(st, true);
      st.beginStatementIfNeeded(true);
    }
    const base = isAfterCte ? st.query.baseIndent : st.scopeIndent();
    st.startLine(base);
    const nextClause: QueryClause = u === 'UPDATE'
      ? 'update_head'
      : u === 'INSERT'
        ? 'insert_head'
        : u === 'MERGE'
          ? 'merge'
          : 'from';
    st.query = { clause: nextClause, baseIndent: base, wrapList: false, betweenPending: false };
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'USING' && st.query.clause === 'merge') {
    st.startLine(st.query.baseIndent);
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'SET') {
    if (st.query.clause === 'merge_action') {
      st.startLine(st.query.baseIndent + 1);
      st.emitToken(tok, nextSig);
      return idx;
    }
    if (st.query.clause === 'update_head' || st.query.clause === 'from') {
      st.startLine(st.query.baseIndent);
      st.query.clause = 'update_set';
      st.emitToken(tok, nextSig);
      return idx;
    }
    separateImplicitNewStatement(st, true);
    st.beginStatementIfNeeded(false);
    const base = st.scopeIndent();
    st.startLine(base);
    st.query = { clause: 'standalone_set', baseIndent: base, wrapList: false, betweenPending: false };
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'INTO') {
    if (st.query.clause === 'select_single' || st.query.clause === 'select_multi') {
      st.pendingSelectDistinctTop = false;
      st.startLine(st.query.baseIndent);
      st.query.clause = 'into';
    }
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'VALUES') {
    const isMergeInsert = st.query.clause === 'merge_action';
    st.startLine(isMergeInsert ? st.query.baseIndent + 1 : st.query.baseIndent);
    if (!isMergeInsert) st.query.clause = 'values';
    st.emitToken(tok, nextSig);
    const metrics = measureClauseUntil(st.tokens, idx + 1, VALUES_STOP_WORDS);
    if (metrics.hasTopComma) {
      st.startLine(isMergeInsert ? st.query.baseIndent + 2 : st.query.baseIndent + 1);
    }
    return idx;
  }

  return null;
};

const handleFromJoinOnKeyword = (
  st: DataGripEmitState,
  idx: number,
  tok: SqlToken,
  nextSig?: SqlToken,
): number | null => {
  const u = tok.upper;

  if (u === 'ON' && nextSig?.kind === 'word' && (nextSig.upper === 'CONFLICT' || nextSig.upper === 'DUPLICATE')) {
    st.startLine(st.query.baseIndent);
    st.query.clause = 'none';
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'FROM') {
    if (st.prevSig?.kind === 'word' && st.prevSig.upper === 'DELETE') {
      st.emitToken(tok, nextSig);
      return idx;
    }
    st.pendingSelectDistinctTop = false;
    st.startLine(st.query.baseIndent);
    st.query.clause = 'from';
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'JOIN' || JOIN_MODIFIER_KEYWORDS.has(u)) {
    const isJoinStart = (
      u === 'JOIN'
      || u === 'STRAIGHT_JOIN'
      || (nextSig?.kind === 'word' && (nextSig.upper === 'JOIN' || nextSig.upper === 'OUTER' || nextSig.upper === 'APPLY'))
    );
    if (isJoinStart) {
      const prevIsJoinMod = st.prevSig?.kind === 'word' && JOIN_MODIFIER_KEYWORDS.has(st.prevSig.upper);
      if (!prevIsJoinMod) st.startLine(st.query.baseIndent + 1);
      st.query.clause = 'join';
      st.emitToken(tok, nextSig);
      return idx;
    }
  }

  if (u === 'ON' && (st.query.clause === 'join' || st.query.clause === 'merge')) {
    const metrics = measureClauseUntil(st.tokens, idx + 1, ON_STOP_WORDS);
    const fitsInline = !metrics.hasTopLogical && !metrics.hasSubquery && !metrics.hasComment && (st.currentLine.length + metrics.width + 4 <= 104);
    if (st.query.clause === 'merge') {
      if (!fitsInline) st.startLine(st.query.baseIndent + 1);
    } else if (fitsInline) {
      st.query.clause = 'on_inline';
    } else {
      st.startLine(st.query.baseIndent + 2);
      st.query.clause = 'on_multi';
    }
    st.emitToken(tok, nextSig);
    return idx;
  }

  return null;
};

const handleWhereOrderTailKeyword = (
  st: DataGripEmitState,
  idx: number,
  tok: SqlToken,
  nextSig?: SqlToken,
): number | null => {
  const u = tok.upper;

  if (u === 'WHERE' || u === 'HAVING') {
    st.pendingSelectDistinctTop = false;
    st.startLine(st.query.baseIndent);
    st.query.clause = u === 'WHERE' ? 'where' : 'having';
    st.query.betweenPending = false;
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'BETWEEN') {
    st.query.betweenPending = true;
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'AND' || u === 'OR') {
    if (u === 'AND' && st.query.betweenPending) {
      st.query.betweenPending = false;
      st.emitToken(tok, nextSig);
      return idx;
    }
    const topParen = st.parenStack[st.parenStack.length - 1];
    if (topParen?.kind === 'group_cond') {
      st.startLine(topParen.contentIndent, topParen.contentExtraSpaces);
      st.emitToken(tok, nextSig);
      return idx;
    }
    if (st.query.clause === 'where' || st.query.clause === 'having') {
      const pad = st.query.clause === 'where' ? (u === 'AND' ? 2 : 3) : (u === 'AND' ? 3 : 4);
      st.startLine(st.query.baseIndent, pad);
      st.emitToken(tok, nextSig);
      return idx;
    }
    if (st.query.clause === 'on_multi') {
      st.startLine(st.query.baseIndent + 2);
      st.emitToken(tok, nextSig);
      return idx;
    }
  }

  if ((u === 'GROUP' || u === 'ORDER') && nextSig?.kind === 'word' && nextSig.upper === 'BY') {
    const byIdx = nextSigIdx(st.tokens, idx + 1);
    const metrics = measureClauseUntil(st.tokens, byIdx + 1, GROUP_ORDER_STOP_WORDS);
    st.startLine(st.query.baseIndent);
    st.query.clause = u === 'GROUP' ? 'group_by' : 'order_by';
    st.query.wrapList = metrics.hasTopComma && metrics.width > 80;
    st.emitToken(tok, nextSig);
    st.emitToken(st.tokens[byIdx]);
    if (st.query.wrapList) st.startLine(st.query.baseIndent + 1);
    return byIdx;
  }

  if (u === 'LIMIT' || u === 'OFFSET' || u === 'QUALIFY' || u === 'WINDOW' || u === 'OPTION' || u === 'RETURNING') {
    st.startLine(st.query.baseIndent);
    st.query.clause = 'none';
    st.emitToken(tok, nextSig);
    return idx;
  }
  if (u === 'FETCH' && nextSig?.kind === 'word' && (nextSig.upper === 'NEXT' || nextSig.upper === 'FIRST')) {
    st.startLine(st.query.baseIndent);
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'UNION' || u === 'INTERSECT' || u === 'EXCEPT') {
    st.startLine(st.query.baseIndent);
    st.emitToken(tok, nextSig);
    if (nextSig?.kind === 'word' && (nextSig.upper === 'ALL' || nextSig.upper === 'DISTINCT')) {
      const allIdx = nextSigIdx(st.tokens, idx + 1);
      st.emitToken(st.tokens[allIdx]);
      st.startLine(st.query.baseIndent);
      return allIdx;
    }
    st.startLine(st.query.baseIndent);
    return idx;
  }

  return null;
};

export const handleQueryClauseKeyword = (
  st: DataGripEmitState,
  idx: number,
  tok: SqlToken,
  nextSig?: SqlToken,
): number | null => {
  const createRes = handleCreateAndDeclareKeyword(st, idx, tok, nextSig);
  if (createRes !== null) return createRes;

  const selectRes = handleWithAndSelectKeyword(st, idx, tok, nextSig);
  if (selectRes !== null) return selectRes;

  const dmlRes = handleDmlMutationKeyword(st, idx, tok, nextSig);
  if (dmlRes !== null) return dmlRes;

  const fromJoinRes = handleFromJoinOnKeyword(st, idx, tok, nextSig);
  if (fromJoinRes !== null) return fromJoinRes;

  return handleWhereOrderTailKeyword(st, idx, tok, nextSig);
};

export const handleCommaToken = (st: DataGripEmitState, tok: SqlToken): void => {
  st.emitToken(tok, undefined, false);
  if (st.bracketDepth > 0) {
    return;
  }
  const topParen = st.parenStack[st.parenStack.length - 1];
  if (topParen) {
    if (topParen.kind === 'create_table' || topParen.kind === 'routine_params') {
      st.startLine(topParen.contentIndent);
      return;
    }
    if (topParen.kind === 'inline' || topParen.kind === 'group_cond') {
      return;
    }
  }

  switch (st.query.clause) {
    case 'select_multi':
    case 'update_set':
    case 'routine_tsql_params':
    case 'values':
      st.startLine(st.query.baseIndent + 1);
      break;
    case 'declare_stmt':
      st.startLine(st.query.baseIndent + 2);
      break;
    case 'cte':
      st.startLine(st.query.baseIndent);
      break;
    case 'group_by':
    case 'order_by':
      if (st.query.wrapList) st.startLine(st.query.baseIndent + 1);
      break;
    default:
      break;
  }
};
