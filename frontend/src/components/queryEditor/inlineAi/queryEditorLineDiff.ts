import { parseSqlExecutionErrorLocation } from '../queryEditorErrorLocation';

export type SqlDiffLineKind = 'context' | 'removed' | 'added';

export interface SqlDiffLine {
  kind: SqlDiffLineKind;
  oldLineNo?: number;
  newLineNo?: number;
  text: string;
}

export interface SqlLineDiffSummary {
  lines: SqlDiffLine[];
  addedCount: number;
  removedCount: number;
  hasChanges: boolean;
}

export type InlineAiTargetMode = 'selection' | 'statement' | 'insert';

export interface InlineAiTextRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export interface InlineAiTargetResolution {
  mode: InlineAiTargetMode;
  range: InlineAiTextRange;
  originalText: string;
}

const splitNormalizedLines = (value: string): string[] => {
  const normalized = String(value ?? '').replace(/\r\n/g, '\n');
  return normalized === '' ? [] : normalized.split('\n');
};

export const computeSqlLineDiff = (beforeText: string, afterText: string): SqlLineDiffSummary => {
  const oldLines = splitNormalizedLines(beforeText);
  const newLines = splitNormalizedLines(afterText);
  const m = oldLines.length;
  const n = newLines.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = oldLines[i] === newLines[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lines: SqlDiffLine[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      lines.push({ kind: 'context', oldLineNo: i + 1, newLineNo: j + 1, text: oldLines[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ kind: 'removed', oldLineNo: i + 1, text: oldLines[i] });
      removedCount += 1;
      i += 1;
    } else {
      lines.push({ kind: 'added', newLineNo: j + 1, text: newLines[j] });
      addedCount += 1;
      j += 1;
    }
  }
  while (i < m) {
    lines.push({ kind: 'removed', oldLineNo: i + 1, text: oldLines[i] });
    removedCount += 1;
    i += 1;
  }
  while (j < n) {
    lines.push({ kind: 'added', newLineNo: j + 1, text: newLines[j] });
    addedCount += 1;
    j += 1;
  }

  return {
    lines,
    addedCount,
    removedCount,
    hasChanges: addedCount > 0 || removedCount > 0,
  };
};

interface StatementSpan {
  startOffset: number;
  endOffset: number;
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
  text: string;
}

const offsetToLineCol = (fullText: string, targetOffset: number): { line: number; col: number } => {
  const clamped = Math.max(0, Math.min(targetOffset, fullText.length));
  let line = 1;
  let lineStart = 0;
  for (let idx = 0; idx < clamped; idx += 1) {
    if (fullText[idx] === '\n') {
      line += 1;
      lineStart = idx + 1;
    }
  }
  return { line, col: clamped - lineStart + 1 };
};

export const splitSqlStatementsWithSpans = (rawText: string): StatementSpan[] => {
  const text = String(rawText ?? '').replace(/\r\n/g, '\n');
  if (!text.trim()) return [];
  const spans: StatementSpan[] = [];
  let segStart = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;

  const pushSegment = (rawStart: number, rawEnd: number) => {
    let s = rawStart;
    let e = rawEnd;
    while (s < e && /\s/u.test(text[s])) s += 1;
    while (e > s && /\s/u.test(text[e - 1])) e -= 1;
    if (e <= s) return;
    const startPos = offsetToLineCol(text, s);
    const endPos = offsetToLineCol(text, e);
    spans.push({
      startOffset: s,
      endOffset: e,
      startLine: startPos.line,
      startCol: startPos.col,
      endLine: endPos.line,
      endCol: endPos.col,
      text: text.slice(s, e),
    });
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (!inSingle && !inDouble && !inBacktick) {
      if (ch === '-' && next === '-') {
        inLineComment = true;
        i += 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i += 1;
        continue;
      }
    }
    if (ch === "'" && !inDouble && !inBacktick) {
      if (inSingle && next === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle && !inBacktick) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '`' && !inSingle && !inDouble) {
      inBacktick = !inBacktick;
      continue;
    }
    if (ch === ';' && !inSingle && !inDouble && !inBacktick) {
      pushSegment(segStart, i + 1);
      segStart = i + 1;
    }
  }
  pushSegment(segStart, text.length);
  return spans;
};

export const resolveInlineAiTargetFromText = (
  fullText: string,
  cursorLine: number,
  cursorColumn: number,
  selection?: InlineAiTextRange | null,
  selectedText?: string,
): InlineAiTargetResolution => {
  const normalized = String(fullText ?? '').replace(/\r\n/g, '\n');
  if (
    selection
    && selectedText
    && selectedText.trim() !== ''
    && (selection.startLineNumber !== selection.endLineNumber || selection.startColumn !== selection.endColumn)
  ) {
    return {
      mode: 'selection',
      range: selection,
      originalText: selectedText.replace(/\r\n/g, '\n'),
    };
  }

  const statements = splitSqlStatementsWithSpans(normalized);
  if (statements.length > 0) {
    const matched = statements.find((stmt) => (
      (cursorLine > stmt.startLine || (cursorLine === stmt.startLine && cursorColumn >= stmt.startCol))
      && (cursorLine < stmt.endLine || (cursorLine === stmt.endLine && cursorColumn <= stmt.endCol + 1))
    )) ?? statements.find((stmt) => cursorLine >= stmt.startLine && cursorLine <= stmt.endLine);

    if (matched) {
      return {
        mode: 'statement',
        range: {
          startLineNumber: matched.startLine,
          startColumn: matched.startCol,
          endLineNumber: matched.endLine,
          endColumn: matched.endCol,
        },
        originalText: matched.text,
      };
    }
  }

  const safeLine = Math.max(1, cursorLine || 1);
  const safeCol = Math.max(1, cursorColumn || 1);
  return {
    mode: 'insert',
    range: {
      startLineNumber: safeLine,
      startColumn: safeCol,
      endLineNumber: safeLine,
      endColumn: safeCol,
    },
    originalText: '',
  };
};

export const resolveErrorStatementTargetFromText = (
  fullText: string,
  errorMessage: string,
): InlineAiTargetResolution => {
  const normalized = String(fullText ?? '').replace(/\r\n/g, '\n');
  const statements = splitSqlStatementsWithSpans(normalized);
  if (statements.length === 0) {
    return {
      mode: 'insert',
      range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
      originalText: normalized,
    };
  }
  const location = parseSqlExecutionErrorLocation(errorMessage);
  const targetLine = location?.line ?? 1;
  const matched = statements.find((stmt) => targetLine >= stmt.startLine && targetLine <= stmt.endLine)
    ?? statements[0];
  return {
    mode: 'statement',
    range: {
      startLineNumber: matched.startLine,
      startColumn: matched.startCol,
      endLineNumber: matched.endLine,
      endColumn: matched.endCol,
    },
    originalText: matched.text,
  };
};
