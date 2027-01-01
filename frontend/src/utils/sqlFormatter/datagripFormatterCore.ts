import type { SqlLanguage } from 'sql-formatter';
import {
  NO_SPACE_BEFORE_PAREN_KEYWORDS,
  SPACE_BEFORE_PAREN_KEYWORDS,
} from './sqlKeywords';
import type { SqlToken } from './sqlTokenizer';
import {
  findMatchingRParen,
  measureRangeMetrics,
  needsSpaceBeforeLParen,
  nextSigIdx,
  shouldRecaseWord,
  type CreateObjectKind,
  type ParenKind,
} from './datagripBlockTracker';
import type { SqlFormatKeywordCase } from './types';

export type BlockKind =
  | 'begin'
  | 'try'
  | 'catch'
  | 'if_then'
  | 'single_stmt'
  | 'while_do'
  | 'loop'
  | 'repeat'
  | 'declare_section'
  | 'exception'
  | 'exception_when'
  | 'proc_case'
  | 'expr_case';

export interface BlockFrame {
  kind: BlockKind;
  baseIndent: number;
  contentIndent: number;
  seq: number;
  caseReturnIndent?: number;
}

export type QueryClause =
  | 'none'
  | 'cte'
  | 'select_single'
  | 'select_multi'
  | 'into'
  | 'from'
  | 'join'
  | 'on_inline'
  | 'on_multi'
  | 'where'
  | 'group_by'
  | 'having'
  | 'order_by'
  | 'update_head'
  | 'update_set'
  | 'insert_head'
  | 'values'
  | 'merge'
  | 'merge_action'
  | 'alter_ddl'
  | 'declare_stmt'
  | 'routine_head'
  | 'routine_tsql_params'
  | 'create_table_head'
  | 'standalone_set';

export interface QueryState {
  clause: QueryClause;
  baseIndent: number;
  wrapList: boolean;
  betweenPending: boolean;
}

export interface ParenFrame {
  kind: ParenKind;
  baseIndent: number;
  baseExtraSpaces: number;
  contentIndent: number;
  contentExtraSpaces: number;
  seq: number;
  savedQuery: QueryState;
  savedBetween: boolean;
}

export const INDENT_UNIT = '    ';

export const makeIndent = (level: number, extraSpaces = 0): string => (
  INDENT_UNIT.repeat(Math.max(0, level)) + ' '.repeat(Math.max(0, extraSpaces))
);

export const defaultQueryState = (baseIndent = 0): QueryState => ({
  clause: 'none',
  baseIndent,
  wrapList: false,
  betweenPending: false,
});

const NO_SPACE_BEFORE_KINDS = new Set(['comma', 'semicolon', 'rparen', 'rbracket', 'dot']);
const TIGHT_OPERATORS = new Set(['::', '->', '->>', '#>', '#>>']);

export class DataGripEmitState {
  readonly tokens: SqlToken[];
  readonly language: SqlLanguage;
  readonly keywordCase: SqlFormatKeywordCase;

  lines: string[] = [];
  currentLine = '';
  pendingLineIndent: number | null = null;
  pendingExtraSpaces = 0;

  blockStack: BlockFrame[] = [];
  parenStack: ParenFrame[] = [];
  bracketDepth = 0;
  seqCounter = 0;

  query: QueryState = defaultQueryState(0);
  prevSig: SqlToken | undefined = undefined;
  stmtStartLineIdx = 0;
  stmtEnded = false;
  lastStmtMultiline = false;
  atBlockStart = true;

  routineKind: CreateObjectKind | null = null;
  routineLanguage = '';
  expectingRoutineLanguage = false;
  pendingSelectDistinctTop = false;

  constructor(tokens: SqlToken[], language: SqlLanguage, keywordCase: SqlFormatKeywordCase) {
    this.tokens = tokens;
    this.language = language;
    this.keywordCase = keywordCase;
  }

  scopeIndent(): number {
    const topBlock = this.blockStack[this.blockStack.length - 1];
    let topMultiParen: ParenFrame | undefined;
    for (let i = this.parenStack.length - 1; i >= 0; i -= 1) {
      if (this.parenStack[i].kind !== 'inline') {
        topMultiParen = this.parenStack[i];
        break;
      }
    }
    if (topBlock && topMultiParen) {
      return topBlock.seq > topMultiParen.seq ? topBlock.contentIndent : topMultiParen.contentIndent;
    }
    if (topBlock) return topBlock.contentIndent;
    if (topMultiParen) return topMultiParen.contentIndent;
    return 0;
  }

  isInsideInlineParen(): boolean {
    if (this.bracketDepth > 0) return true;
    const top = this.parenStack[this.parenStack.length - 1];
    return Boolean(top && top.kind === 'inline');
  }

  topBlock(): BlockFrame | undefined {
    return this.blockStack[this.blockStack.length - 1];
  }

  pushBlock(kind: BlockKind, baseIndent: number, contentIndent = baseIndent + 1): BlockFrame {
    this.seqCounter += 1;
    const frame: BlockFrame = { kind, baseIndent, contentIndent, seq: this.seqCounter };
    this.blockStack.push(frame);
    return frame;
  }

  popBlocksMatching(predicate: (b: BlockFrame) => boolean): BlockFrame | undefined {
    for (let i = this.blockStack.length - 1; i >= 0; i -= 1) {
      if (predicate(this.blockStack[i])) {
        const target = this.blockStack[i];
        this.blockStack.length = i;
        return target;
      }
    }
    return undefined;
  }

  flushLine(): void {
    if (this.currentLine.trim().length > 0) {
      this.lines.push(this.currentLine.trimEnd());
    }
    this.currentLine = '';
    this.pendingLineIndent = null;
    this.pendingExtraSpaces = 0;
  }

  ensureBlankLine(): void {
    this.flushLine();
    if (this.lines.length > 0 && this.lines[this.lines.length - 1] !== '') {
      this.lines.push('');
    }
  }

  startLine(level: number, extraSpaces = 0): void {
    this.flushLine();
    this.pendingLineIndent = Math.max(0, level);
    this.pendingExtraSpaces = Math.max(0, extraSpaces);
  }

  isAtLineStart(): boolean {
    return this.currentLine.trim().length === 0;
  }

  formatWord(tok: SqlToken, nextSig?: SqlToken): string {
    if (!shouldRecaseWord(tok, this.prevSig, nextSig)) {
      return tok.value;
    }
    return this.keywordCase === 'lower' ? tok.value.toLowerCase() : tok.upper;
  }

  private isUnarySign(tok: SqlToken): boolean {
    if (tok.kind !== 'operator' || (tok.value !== '-' && tok.value !== '+')) {
      return false;
    }
    const p = this.prevSig;
    if (!p) return true;
    if (p.kind === 'operator' || p.kind === 'lparen' || p.kind === 'comma' || p.kind === 'semicolon') {
      return true;
    }
    if (p.kind === 'word') {
      const u = p.upper;
      return (
        u === 'RETURN' || u === 'DEFAULT' || u === 'THEN' || u === 'ELSE'
        || u === 'WHEN' || u === 'AND' || u === 'OR' || u === 'NOT'
        || u === 'SELECT' || u === 'VALUES' || u === 'SET' || u === 'BY'
        || u === 'IN' || u === 'BETWEEN' || u === 'CASE' || u === 'OFFSET'
      );
    }
    return false;
  }

  private isWildcardStar(tok: SqlToken): boolean {
    if (tok.kind !== 'operator' || tok.value !== '*') return false;
    const p = this.prevSig;
    if (!p) return true;
    if (p.kind === 'dot' || p.kind === 'lparen' || p.kind === 'comma') return true;
    if (p.kind === 'word') {
      return p.upper === 'SELECT' || p.upper === 'DISTINCT' || p.upper === 'ALL' || p.upper === 'TOP';
    }
    return false;
  }

  private computeSpaceBefore(tok: SqlToken, nextSig?: SqlToken): boolean {
    const p = this.prevSig;
    if (!p) return false;
    if (NO_SPACE_BEFORE_KINDS.has(tok.kind)) return false;
    if (p.kind === 'lparen' || p.kind === 'lbracket' || p.kind === 'dot') return false;
    if (tok.kind === 'lbracket') {
      if (p.kind === 'operator' || p.kind === 'comma') return true;
      if (p.kind === 'word') return p.upper !== 'ARRAY' && !NO_SPACE_BEFORE_PAREN_KEYWORDS.has(p.upper) && SPACE_BEFORE_PAREN_KEYWORDS.has(p.upper);
      return false;
    }
    if (tok.kind === 'operator' && TIGHT_OPERATORS.has(tok.value)) return false;
    if (p.kind === 'operator' && TIGHT_OPERATORS.has(p.value)) return false;
    if (p.kind === 'operator' && (p.value === '-' || p.value === '+') && this.wasPrevUnarySign) {
      return false;
    }
    if (tok.kind === 'lparen') {
      return needsSpaceBeforeLParen(p, 'inline');
    }
    // Keep unary sign spaced from preceding word/operator, tight to following number/ident
    if (tok.kind === 'operator' && this.isUnarySign(tok)) {
      return true;
    }
    if (tok.kind === 'operator' && this.isWildcardStar(tok)) {
      return true;
    }
    void nextSig;
    return true;
  }

  wasPrevUnarySign = false;

  emitRaw(text: string, spaceBefore: boolean): void {
    if (this.currentLine.trim().length === 0) {
      const level = this.pendingLineIndent !== null ? this.pendingLineIndent : this.scopeIndent();
      this.currentLine = makeIndent(level, this.pendingExtraSpaces) + text;
      this.pendingLineIndent = null;
      this.pendingExtraSpaces = 0;
      return;
    }
    this.currentLine += (spaceBefore ? ' ' : '') + text;
  }

  emitToken(tok: SqlToken, nextSig?: SqlToken, forceSpaceBefore?: boolean): void {
    const text = tok.kind === 'word' ? this.formatWord(tok, nextSig) : tok.value;
    const space = forceSpaceBefore !== undefined
      ? forceSpaceBefore
      : this.computeSpaceBefore(tok, nextSig);
    this.wasPrevUnarySign = this.isUnarySign(tok);
    this.emitRaw(text, space);
    if (tok.kind === 'lbracket') this.bracketDepth += 1;
    else if (tok.kind === 'rbracket' && this.bracketDepth > 0) this.bracketDepth -= 1;
    this.prevSig = tok;
    this.atBlockStart = false;
  }

  emitComment(tok: SqlToken): void {
    if (!tok.hasLeadingNewline) {
      if (!this.isAtLineStart()) {
        this.currentLine += ` ${tok.value}`;
        if (tok.kind === 'line_comment') {
          this.flushLine();
        }
        return;
      }
      if (this.lines.length > 0 && this.lines[this.lines.length - 1].trim().length > 0) {
        this.lines[this.lines.length - 1] += ` ${tok.value}`;
        return;
      }
    }
    const level = this.pendingLineIndent !== null ? this.pendingLineIndent : this.scopeIndent();
    if (tok.leadingBlankLine || (this.stmtEnded && level === 0)) {
      this.ensureBlankLine();
    } else if (this.stmtEnded && !this.atBlockStart && this.lastStmtMultiline) {
      this.ensureBlankLine();
    } else {
      this.flushLine();
    }
    if (tok.kind === 'block_comment' && tok.value.includes('\n')) {
      const commentLines = tok.value.split('\n');
      commentLines.forEach((line, idx) => {
        const trimmed = idx === 0 ? line.trimEnd() : line.trim();
        this.lines.push(makeIndent(level) + trimmed);
      });
    } else {
      this.lines.push(makeIndent(level) + tok.value.trim());
    }
    this.pendingLineIndent = null;
    this.pendingExtraSpaces = 0;
    // Attach the statement immediately following a standalone comment without an extra blank line.
    if (this.stmtEnded) {
      this.stmtEnded = false;
      this.stmtStartLineIdx = this.lines.length;
    }
  }

  classifyLParen(openIdx: number): ParenKind {
    const nextIdx = nextSigIdx(this.tokens, openIdx + 1);
    const nextTok = nextIdx >= 0 ? this.tokens[nextIdx] : undefined;
    if (nextTok?.kind === 'word' && (nextTok.upper === 'SELECT' || nextTok.upper === 'WITH')) {
      if (this.query.clause === 'cte' && this.prevSig?.kind === 'word' && this.prevSig.upper === 'AS') {
        return 'cte';
      }
      return 'subquery';
    }
    if (this.query.clause === 'create_table_head' && this.parenStack.length === 0) {
      return 'create_table';
    }
    if (this.query.clause === 'declare_stmt' && this.prevSig?.kind === 'word' && this.prevSig.upper === 'TABLE') {
      return 'create_table';
    }
    const closeIdx = findMatchingRParen(this.tokens, openIdx);
    if (this.query.clause === 'routine_head' && this.parenStack.length === 0 && closeIdx > openIdx) {
      const m = measureRangeMetrics(this.tokens, openIdx + 1, closeIdx);
      if (m.hasTopComma || m.width > 65) {
        return 'routine_params';
      }
      return 'inline';
    }
    if (
      closeIdx > openIdx
      && (this.query.clause === 'where' || this.query.clause === 'having' || this.query.clause === 'on_inline' || this.query.clause === 'on_multi')
    ) {
      const m = measureRangeMetrics(this.tokens, openIdx + 1, closeIdx);
      if (!m.hasSubquery && m.hasTopLogical && m.width > 65) {
        return 'group_cond';
      }
    }
    return 'inline';
  }

  handleLParen(openIdx: number): void {
    const tok = this.tokens[openIdx];
    const kind = this.classifyLParen(openIdx);
    const spaceBefore = this.query.clause === 'insert_head' && this.parenStack.length === 0
      ? true
      : needsSpaceBeforeLParen(this.prevSig, kind);
    const baseIndent = this.query.clause === 'select_multi'
      ? this.query.baseIndent + 1
      : this.query.clause === 'where' || this.query.clause === 'having'
        ? this.query.baseIndent
        : this.scopeIndent();
    const baseExtraSpaces = kind === 'group_cond' && (this.query.clause === 'where' || this.query.clause === 'having')
      ? (this.prevSig?.kind === 'word' && this.prevSig.upper === 'OR' ? 3 : 2)
      : 0;

    this.seqCounter += 1;
    const savedQuery = { ...this.query };
    const savedBetween = this.query.betweenPending;

    if (kind === 'inline') {
      this.parenStack.push({
        kind,
        baseIndent,
        baseExtraSpaces: 0,
        contentIndent: baseIndent,
        contentExtraSpaces: 0,
        seq: this.seqCounter,
        savedQuery,
        savedBetween,
      });
      this.emitToken(tok, undefined, spaceBefore);
      return;
    }

    const contentIndent = baseIndent + 1;
    const contentExtraSpaces = baseExtraSpaces;
    if (kind === 'subquery' && this.query.clause === 'select_multi' && !this.isAtLineStart()) {
      this.startLine(baseIndent);
    }
    this.emitToken(tok, undefined, spaceBefore);
    this.parenStack.push({
      kind,
      baseIndent,
      baseExtraSpaces,
      contentIndent,
      contentExtraSpaces,
      seq: this.seqCounter,
      savedQuery,
      savedBetween,
    });
    if (kind === 'subquery' || kind === 'cte') {
      this.query = defaultQueryState(contentIndent);
    }
    this.startLine(contentIndent, contentExtraSpaces);
  }

  handleRParen(tok: SqlToken): void {
    const frame = this.parenStack.pop();
    if (!frame) {
      this.emitToken(tok, undefined, false);
      return;
    }
    if (frame.kind === 'inline') {
      this.emitToken(tok, undefined, false);
      return;
    }
    // Close any unclosed expr_case inside this paren
    while (this.topBlock()?.kind === 'expr_case' && this.topBlock()!.seq > frame.seq) {
      this.blockStack.pop();
    }
    this.startLine(frame.baseIndent, frame.baseExtraSpaces);
    this.emitToken(tok, undefined, false);
    this.query = frame.savedQuery;
    this.query.betweenPending = frame.savedBetween;
    if (frame.kind === 'routine_params' || frame.kind === 'create_table') {
      this.query.clause = frame.kind === 'routine_params' ? 'routine_head' : 'none';
    }
  }

  beginStatementIfNeeded(isCompoundStarter: boolean): void {
    if (!this.stmtEnded) return;
    this.stmtEnded = false;
    const indent = this.scopeIndent();
    if (indent === 0) {
      this.ensureBlankLine();
    } else if (!this.atBlockStart && (this.lastStmtMultiline || isCompoundStarter)) {
      this.ensureBlankLine();
    } else {
      this.startLine(indent);
    }
    this.stmtStartLineIdx = this.lines.length;
  }

  markStatementEnd(tok: SqlToken): void {
    this.emitToken(tok, undefined, false);
    const spanLines = this.lines.length - this.stmtStartLineIdx;
    this.flushLine();
    this.lastStmtMultiline = spanLines >= 1;
    this.stmtEnded = true;
    this.query = defaultQueryState(this.scopeIndent());
    this.pendingSelectDistinctTop = false;
    while (this.topBlock()?.kind === 'single_stmt') {
      this.blockStack.pop();
    }
  }
}
