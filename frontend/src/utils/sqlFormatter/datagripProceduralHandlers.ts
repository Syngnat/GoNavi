import { STATEMENT_STARTER_KEYWORDS } from './sqlKeywords';
import type { SqlToken } from './sqlTokenizer';
import {
  detectControlIfStyle,
  detectControlWhileStyle,
  isBeginTransaction,
  isCommentToken,
  nextSigIdx,
} from './datagripBlockTracker';
import { DataGripEmitState, defaultQueryState } from './datagripFormatterCore';

const COMPOUND_END_TARGETS: Record<string, string[]> = {
  IF: ['if_then'],
  LOOP: ['loop'],
  WHILE: ['while_do'],
  REPEAT: ['repeat'],
  CASE: ['proc_case', 'expr_case'],
  TRY: ['try'],
  CATCH: ['catch'],
};

const handleBeginToken = (st: DataGripEmitState, idx: number, tok: SqlToken): number => {
  const nextIdx = nextSigIdx(st.tokens, idx + 1);
  const nextTok = nextIdx >= 0 ? st.tokens[nextIdx] : undefined;

  if (isBeginTransaction(st.tokens, idx)) {
    st.beginStatementIfNeeded(false);
    st.emitToken(tok, nextTok);
    return idx;
  }

  if (st.topBlock()?.kind === 'declare_section') {
    st.blockStack.pop();
    st.stmtEnded = false;
  }

  if (nextTok?.kind === 'word' && (nextTok.upper === 'TRY' || nextTok.upper === 'CATCH')) {
    if (nextTok.upper === 'TRY') st.beginStatementIfNeeded(true);
    else st.stmtEnded = false;
    const base = st.scopeIndent();
    st.startLine(base);
    st.emitToken(tok, nextTok);
    st.emitToken(nextTok);
    st.flushLine();
    st.pushBlock(nextTok.upper === 'TRY' ? 'try' : 'catch', base, base + 1);
    st.atBlockStart = true;
    st.query = defaultQueryState(st.scopeIndent());
    st.stmtStartLineIdx = st.lines.length;
    return nextIdx;
  }

  if (st.stmtEnded && st.routineKind === null) st.beginStatementIfNeeded(true);
  else st.stmtEnded = false;

  const base = st.scopeIndent();
  st.startLine(base);
  st.emitToken(tok, nextTok);
  let consumed = idx;
  if (nextTok?.kind === 'word' && nextTok.upper === 'ATOMIC') {
    st.emitToken(nextTok);
    consumed = nextIdx;
  }
  st.flushLine();
  st.pushBlock('begin', base, base + 1);
  st.atBlockStart = true;
  st.query = defaultQueryState(st.scopeIndent());
  st.stmtStartLineIdx = st.lines.length;
  return consumed;
};

const handleEndToken = (st: DataGripEmitState, idx: number, tok: SqlToken): number => {
  const nextIdx = nextSigIdx(st.tokens, idx + 1);
  const nextTok = nextIdx >= 0 ? st.tokens[nextIdx] : undefined;
  const nextUpper = nextTok?.kind === 'word' ? nextTok.upper : '';

  while (st.topBlock()?.kind === 'single_stmt') {
    st.blockStack.pop();
  }

  if (nextUpper && COMPOUND_END_TARGETS[nextUpper]) {
    const popped = st.popBlocksMatching((b) => COMPOUND_END_TARGETS[nextUpper].includes(b.kind));
    const base = popped ? popped.baseIndent : Math.max(0, st.scopeIndent() - 1);
    st.stmtEnded = false;
    st.startLine(base);
    st.emitToken(tok, nextTok);
    st.emitToken(nextTok!);
    st.query = defaultQueryState(st.scopeIndent());
    if (nextUpper === 'TRY' || nextUpper === 'CATCH') {
      st.flushLine();
      st.lastStmtMultiline = true;
      st.stmtEnded = nextUpper === 'CATCH';
    }
    return nextIdx;
  }

  if (st.topBlock()?.kind === 'expr_case') {
    const popped = st.blockStack.pop()!;
    st.startLine(popped.baseIndent);
    st.emitToken(tok, nextTok);
    return idx;
  }

  if (st.topBlock()?.kind === 'exception_when') st.blockStack.pop();
  if (st.topBlock()?.kind === 'exception') st.blockStack.pop();
  const poppedBegin = st.popBlocksMatching((b) => b.kind === 'begin');
  const base = poppedBegin ? poppedBegin.baseIndent : Math.max(0, st.scopeIndent() - 1);
  st.stmtEnded = false;
  st.startLine(base);
  st.emitToken(tok, nextTok);
  st.query = defaultQueryState(st.scopeIndent());

  const isNamedEnd = nextTok && (nextTok.kind === 'word' || nextTok.kind === 'quoted')
    && !STATEMENT_STARTER_KEYWORDS.has(nextTok.upper)
    && nextTok.upper !== 'ELSE'
    && nextTok.upper !== 'ELSIF'
    && nextTok.upper !== 'ELSEIF';
  if (nextTok?.kind !== 'semicolon' && !isNamedEnd) {
    st.flushLine();
    st.lastStmtMultiline = true;
    st.stmtEnded = true;
  }
  return idx;
};

const handleIfThenElseKeyword = (
  st: DataGripEmitState,
  idx: number,
  tok: SqlToken,
  nextSig?: SqlToken,
): number | null => {
  const u = tok.upper;
  if (u === 'IF') {
    const style = detectControlIfStyle(st.tokens, idx, st.prevSig);
    if (style === 'none') {
      st.emitToken(tok, nextSig);
      return idx;
    }
    const isElseIf = st.prevSig?.kind === 'word' && st.prevSig.upper === 'ELSE' && !st.isAtLineStart();
    if (!isElseIf) {
      st.beginStatementIfNeeded(true);
      st.startLine(st.scopeIndent());
    }
    st.emitToken(tok, nextSig);
    if (style === 'tsql_single') {
      st.pushBlock('single_stmt', st.scopeIndent(), st.scopeIndent() + 1);
    }
    return idx;
  }

  if (u === 'THEN') {
    if (st.topBlock()?.kind === 'expr_case') {
      st.emitToken(tok, nextSig);
      return idx;
    }
    if (st.query.clause === 'merge') {
      st.emitToken(tok, nextSig);
      st.query.clause = 'merge_action';
      st.startLine(st.query.baseIndent + 1);
      return idx;
    }
    st.emitToken(tok, nextSig);
    st.flushLine();
    const top = st.topBlock();
    if (top?.kind !== 'exception_when' && top?.kind !== 'if_then' && top?.kind !== 'proc_case') {
      const base = st.scopeIndent();
      st.pushBlock('if_then', base, base + 1);
    }
    st.atBlockStart = true;
    st.stmtStartLineIdx = st.lines.length;
    return idx;
  }

  if (u === 'ELSIF' || u === 'ELSEIF') {
    const frame = st.topBlock()?.kind === 'if_then' ? st.topBlock()! : undefined;
    st.stmtEnded = false;
    st.startLine(frame ? frame.baseIndent : Math.max(0, st.scopeIndent() - 1));
    st.emitToken(tok, nextSig);
    return idx;
  }

  if (u === 'ELSE') {
    while (st.topBlock()?.kind === 'single_stmt') st.blockStack.pop();
    const top = st.topBlock();
    if (top?.kind === 'expr_case') {
      st.startLine(top.contentIndent);
      st.emitToken(tok, nextSig);
      return idx;
    }
    if (top?.kind === 'if_then' || top?.kind === 'proc_case') {
      st.stmtEnded = false;
      st.startLine(top.baseIndent);
      st.emitToken(tok, nextSig);
      st.flushLine();
      st.atBlockStart = true;
      st.stmtStartLineIdx = st.lines.length;
      return idx;
    }
    const base = st.scopeIndent();
    st.stmtEnded = false;
    st.startLine(base);
    st.emitToken(tok, nextSig);
    if (nextSig?.kind === 'word' && nextSig.upper === 'IF') return idx;
    st.flushLine();
    if (!(nextSig?.kind === 'word' && nextSig.upper === 'BEGIN')) {
      st.pushBlock('single_stmt', base, base + 1);
    }
    st.atBlockStart = true;
    st.stmtStartLineIdx = st.lines.length;
    return idx;
  }

  return null;
};

const handleLoopAndBatchKeyword = (
  st: DataGripEmitState,
  idx: number,
  tok: SqlToken,
  nextSig?: SqlToken,
): number | null => {
  const u = tok.upper;
  if (u === 'WHILE') {
    const style = detectControlWhileStyle(st.tokens, idx);
    st.beginStatementIfNeeded(true);
    st.startLine(st.scopeIndent());
    st.emitToken(tok, nextSig);
    if (style === 'tsql_single') {
      st.pushBlock('single_stmt', st.scopeIndent(), st.scopeIndent() + 1);
    }
    return idx;
  }
  if (u === 'DO' && st.parenStack.length === 0) {
    if (nextSig?.kind === 'word' && (nextSig.upper === 'NOTHING' || nextSig.upper === 'UPDATE')) {
      st.emitToken(tok, nextSig);
      return idx;
    }
    if (nextSig?.kind === 'dollar_string') {
      st.beginStatementIfNeeded(true);
      st.startLine(st.scopeIndent());
      st.emitToken(tok, nextSig);
      return idx;
    }
    const base = st.scopeIndent();
    st.emitToken(tok, nextSig);
    st.flushLine();
    st.pushBlock('while_do', base, base + 1);
    st.atBlockStart = true;
    st.stmtStartLineIdx = st.lines.length;
    return idx;
  }
  if (u === 'LOOP' && st.parenStack.length === 0) {
    const base = st.scopeIndent();
    st.emitToken(tok, nextSig);
    st.flushLine();
    st.pushBlock('loop', base, base + 1);
    st.atBlockStart = true;
    st.stmtStartLineIdx = st.lines.length;
    return idx;
  }
  if (u === 'REPEAT' && st.parenStack.length === 0) {
    const base = st.scopeIndent();
    st.beginStatementIfNeeded(true);
    st.startLine(base);
    st.emitToken(tok, nextSig);
    st.flushLine();
    st.pushBlock('repeat', base, base + 1);
    st.atBlockStart = true;
    return idx;
  }
  if (u === 'UNTIL' && st.topBlock()?.kind === 'repeat') {
    st.stmtEnded = false;
    st.startLine(st.topBlock()!.baseIndent);
    st.emitToken(tok, nextSig);
    return idx;
  }
  if (u === 'GO' && st.parenStack.length === 0) {
    st.flushLine();
    st.blockStack.length = 0;
    st.query = defaultQueryState(0);
    st.routineKind = null;
    st.routineLanguage = '';
    st.startLine(0);
    st.emitToken(tok, nextSig);
    st.flushLine();
    st.stmtEnded = true;
    st.lastStmtMultiline = true;
    return idx;
  }
  if (u === 'DELIMITER' && st.parenStack.length === 0) {
    st.flushLine();
    st.startLine(0);
    st.emitToken(tok, nextSig);
    let cursor = idx + 1;
    let sep = '';
    while (cursor < st.tokens.length && !st.tokens[cursor].hasLeadingNewline && !isCommentToken(st.tokens[cursor])) {
      sep += st.tokens[cursor].value;
      cursor += 1;
    }
    if (sep) st.emitRaw(sep, true);
    st.flushLine();
    st.stmtEnded = true;
    return cursor - 1;
  }
  return null;
};

const handleExceptionAndCaseKeyword = (
  st: DataGripEmitState,
  idx: number,
  tok: SqlToken,
  nextSig?: SqlToken,
): number | null => {
  const u = tok.upper;
  if (u === 'EXCEPTION' && st.parenStack.length === 0) {
    const beginFrame = st.blockStack.slice().reverse().find((b) => b.kind === 'begin');
    const base = beginFrame ? beginFrame.baseIndent : 0;
    st.stmtEnded = false;
    st.startLine(base);
    st.emitToken(tok, nextSig);
    st.flushLine();
    st.pushBlock('exception', base, base + 1);
    st.atBlockStart = true;
    return idx;
  }
  if (u === 'CASE') {
    const isProcedural = st.isAtLineStart() && st.query.clause === 'none' && st.parenStack.length === 0;
    if (isProcedural) {
      const base = st.scopeIndent();
      st.beginStatementIfNeeded(true);
      st.startLine(base);
      st.emitToken(tok, nextSig);
      st.flushLine();
      st.pushBlock('proc_case', base, base + 1);
      st.atBlockStart = true;
      return idx;
    }
    const base = st.query.clause === 'select_multi' ? st.query.baseIndent + 1 : st.scopeIndent();
    st.emitToken(tok, nextSig);
    st.pushBlock('expr_case', base, base + 1);
    return idx;
  }
  if (u === 'WHEN') {
    if (st.query.clause === 'merge' || st.query.clause === 'merge_action') {
      st.query.clause = 'merge';
      st.startLine(st.query.baseIndent);
      st.emitToken(tok, nextSig);
      return idx;
    }
    const top = st.topBlock();
    if (top?.kind === 'expr_case') {
      st.startLine(top.contentIndent);
      st.emitToken(tok, nextSig);
      return idx;
    }
    if (top?.kind === 'exception_when') st.blockStack.pop();
    if (st.topBlock()?.kind === 'exception') {
      const whenBase = st.topBlock()!.contentIndent;
      st.stmtEnded = false;
      st.startLine(whenBase);
      st.emitToken(tok, nextSig);
      st.pushBlock('exception_when', whenBase, whenBase + 1);
      return idx;
    }
    if (st.topBlock()?.kind === 'proc_case') {
      st.stmtEnded = false;
      st.startLine(st.topBlock()!.contentIndent);
      st.emitToken(tok, nextSig);
      return idx;
    }
  }
  return null;
};

export const handleProceduralKeyword = (
  st: DataGripEmitState,
  idx: number,
  tok: SqlToken,
  nextSig?: SqlToken,
): number | null => {
  if (tok.upper === 'BEGIN') return handleBeginToken(st, idx, tok);
  if (tok.upper === 'END') return handleEndToken(st, idx, tok);

  const ifResult = handleIfThenElseKeyword(st, idx, tok, nextSig);
  if (ifResult !== null) return ifResult;

  const loopResult = handleLoopAndBatchKeyword(st, idx, tok, nextSig);
  if (loopResult !== null) return loopResult;

  return handleExceptionAndCaseKeyword(st, idx, tok, nextSig);
};
