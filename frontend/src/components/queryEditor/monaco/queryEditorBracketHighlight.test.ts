import { describe, expect, it, vi } from 'vitest';
import {
  bindQueryEditorBracketHighlight,
  BRACKET_SCOPE_CONTENT_CLASS,
  BRACKET_SCOPE_EDGE_CLASS,
  BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS,
  createQueryEditorBracketHighlightController,
  GONAVI_EDITOR_IN_BRACKET_SCOPE_CONTEXT_KEY,
  type BracketHighlightDecorationInput,
  type BracketHighlightHost,
} from './queryEditorBracketHighlight';
import {
  findSqlBracketPairAtCaret,
  resolveCaretBracketCandidateOffsets,
} from './queryEditorBracketSelection';

const createHarness = (initialSql: string, dialect = 'mysql') => {
  let sql = initialSql;
  let versionId = 1;
  let position = { lineNumber: 1, column: 1 };
  let selection = {
    startLineNumber: 1,
    startColumn: 1,
    endLineNumber: 1,
    endColumn: 1,
    isEmpty: () => (
      selection.startLineNumber === selection.endLineNumber
      && selection.startColumn === selection.endColumn
    ),
  };

  const getLines = () => sql.split('\n');
  const getLineOffsets = () => {
    const offsets = [0];
    for (let i = 0; i < sql.length; i += 1) {
      if (sql[i] === '\n') offsets.push(i + 1);
    }
    return offsets;
  };
  const offsetToPos = (offset: number) => {
    const offsets = getLineOffsets();
    let lineIdx = 0;
    for (let i = 0; i < offsets.length; i += 1) {
      if (offsets[i] <= offset) lineIdx = i;
      else break;
    }
    return { lineNumber: lineIdx + 1, column: offset - offsets[lineIdx] + 1 };
  };
  const posToOffset = (pos: { lineNumber: number; column: number }) => (
    (getLineOffsets()[pos.lineNumber - 1] ?? 0) + (pos.column - 1)
  );

  let lastDecorations: BracketHighlightDecorationInput[] = [];
  let seq = 0;
  const deltaDecorations = vi.fn((_old: string[], next: BracketHighlightDecorationInput[]) => {
    lastDecorations = next;
    return next.map(() => `dec-${++seq}`);
  });

  const getValue = vi.fn(() => sql);
  const getValueLength = vi.fn(() => sql.length);
  const setInBracketScopeContext = vi.fn();

  const host: BracketHighlightHost = {
    getModel: () => ({
      getValue,
      getValueLength,
      getLineContent: (lineNumber) => getLines()[lineNumber - 1] ?? '',
      getOffsetAt: posToOffset,
      getPositionAt: offsetToPos,
      getVersionId: () => versionId,
    }),
    getPosition: () => position,
    getSelection: () => selection,
    deltaDecorations,
    createRange: (startLineNumber, startColumn, endLineNumber, endColumn) => ({
      startLineNumber,
      startColumn,
      endLineNumber,
      endColumn,
    }),
    setInBracketScopeContext,
  };

  const controller = createQueryEditorBracketHighlightController(host, () => dialect);

  return {
    controller,
    deltaDecorations,
    getValue,
    getValueLength,
    setInBracketScopeContext,
    getLastDecorations: () => lastDecorations,
    getRangeText: (range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }) => (
      sql.slice(posToOffset({ lineNumber: range.startLineNumber, column: range.startColumn }), posToOffset({ lineNumber: range.endLineNumber, column: range.endColumn }))
    ),
    setCaretAtOffset: (offset: number) => {
      const pos = offsetToPos(offset);
      position = pos;
      selection = {
        startLineNumber: pos.lineNumber,
        startColumn: pos.column,
        endLineNumber: pos.lineNumber,
        endColumn: pos.column,
        isEmpty: () => true,
      };
    },
    setSelectionOffsets: (startOffset: number, endOffset: number) => {
      const start = offsetToPos(startOffset);
      const end = offsetToPos(endOffset);
      position = end;
      selection = {
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: end.lineNumber,
        endColumn: end.column,
        isEmpty: () => startOffset === endOffset,
      };
    },
    updateSql: (nextSql: string) => {
      sql = nextSql;
      versionId += 1;
    },
    offsetToPos,
  };
};

describe('queryEditorBracketHighlight', () => {
  it('prioritizes adjacent brackets accurately for nested and string-adjacent carets', () => {
    const nested = '((a))';
    expect(resolveCaretBracketCandidateOffsets(nested, 1)[0]).toBe(1);
    expect(resolveCaretBracketCandidateOffsets(nested, 4)[0]).toBe(3);

    const stringAdjacent = "SELECT 'foo)'(bar)";
    const caret = stringAdjacent.indexOf('(bar)');
    const pair = findSqlBracketPairAtCaret(stringAdjacent, caret, { dialect: 'mysql' });
    expect(pair).not.toBeNull();
    expect(stringAdjacent.slice(pair!.innerStartOffset, pair!.innerEndOffset)).toBe('bar');
  });

  it('highlights bracket inner content immediately when caret is placed right after "(" or adjacent to ")"', () => {
    const sql = "SELECT * FROM `mk_captcha_code_record` WHERE account in('1','2','3');";
    const harness = createHarness(sql, 'mysql');
    const openIdx = sql.indexOf('(');
    const closeIdx = sql.indexOf(')');

    // Caret right after `(` — matches the exact cursor position `in(|'1','2','3')`.
    harness.setCaretAtOffset(openIdx + 1);
    harness.controller.syncFromCursor();

    const decs = harness.getLastDecorations();
    const contentDec = decs.find((item) => item.options.className === BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS);
    const edgeDecs = decs.filter((item) => item.options.className === BRACKET_SCOPE_EDGE_CLASS);
    expect(contentDec).toBeTruthy();
    expect(harness.getRangeText(contentDec!.range)).toBe("'1','2','3'");
    expect(edgeDecs.map((item) => harness.getRangeText(item.range))).toEqual(['(', ')']);

    // Moving caret right before `)` also keeps `'1','2','3'` highlighted.
    harness.setCaretAtOffset(closeIdx);
    harness.controller.syncFromCursor();
    expect(harness.getRangeText(
      harness.getLastDecorations().find((item) => item.options.className === BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS)!.range,
    )).toBe("'1','2','3'");

    // Moving caret onto ordinary text clears the decorations.
    harness.setCaretAtOffset(sql.indexOf('account'));
    harness.controller.syncFromCursor();
    expect(harness.getLastDecorations()).toEqual([]);

    // Multi-line bracket scope omits is-single-line rail class.
    const multiSql = 'SELECT * FROM (\n  SELECT 1\n) t;';
    const multiHarness = createHarness(multiSql, 'mysql');
    multiHarness.setCaretAtOffset(multiSql.indexOf('(') + 1);
    multiHarness.controller.syncFromCursor();
    expect(
      multiHarness.getLastDecorations().find((item) => item.options.className === BRACKET_SCOPE_CONTENT_CLASS),
    ).toBeTruthy();
  });

  it('clears caret bracket highlight when there is a non-empty text selection', () => {
    const sql = "SELECT * FROM t WHERE account in('1','2','3');";
    const harness = createHarness(sql, 'mysql');
    const openIdx = sql.indexOf('(');

    harness.setCaretAtOffset(openIdx + 1);
    harness.controller.syncFromCursor();
    expect(harness.getLastDecorations().length).toBe(3);

    harness.setSelectionOffsets(openIdx + 1, sql.indexOf(')'));
    harness.controller.syncFromCursor();
    expect(harness.getLastDecorations()).toEqual([]);
  });

  it('highlights bracket content on direct mouse hover and restores caret highlight on leave', () => {
    const sql = "SELECT count(id) FROM t WHERE account in('1','2','3');";
    const harness = createHarness(sql, 'mysql');
    const inOpenIdx = sql.indexOf("('1'");
    const countOpenIdx = sql.indexOf('(id)');
    const countOpenPos = harness.offsetToPos(countOpenIdx);

    harness.setCaretAtOffset(inOpenIdx + 1);
    harness.controller.syncFromCursor();
    expect(harness.getRangeText(
      harness.getLastDecorations().find((item) => item.options.className === BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS)!.range,
    )).toBe("'1','2','3'");

    // Hovering directly over `(` of `count(id)` previews `id`.
    harness.controller.syncFromMouseMove({
      target: {
        type: 6,
        position: countOpenPos,
        range: {
          startLineNumber: countOpenPos.lineNumber,
          startColumn: countOpenPos.column,
          endLineNumber: countOpenPos.lineNumber,
          endColumn: countOpenPos.column + 1,
        },
      },
      event: { ctrlKey: false, metaKey: false },
    });
    expect(harness.getRangeText(
      harness.getLastDecorations().find((item) => item.options.className === BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS)!.range,
    )).toBe('id');

    // Leaving the editor restores the caret's `'1','2','3'` highlight.
    harness.controller.clearHover();
    expect(harness.getRangeText(
      harness.getLastDecorations().find((item) => item.options.className === BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS)!.range,
    )).toBe("'1','2','3'");
  });

  it('highlights enclosing bracket content when caret is anywhere inside brackets, including inside string literals and nested calls', () => {
    const sql = "SELECT * FROM `mk_captcha_code_record` WHERE account in('1', '2', '3');";
    const harness = createHarness(sql, 'mysql');

    // Caret right in the middle of `'2'` (matches `in('1', '|2', '3');`).
    harness.setCaretAtOffset(sql.indexOf('2'));
    harness.controller.syncFromCursor();
    const contentDec = harness.getLastDecorations()
      .find((item) => item.options.className === BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS);
    expect(contentDec).toBeTruthy();
    expect(harness.getRangeText(contentDec!.range)).toBe("'1', '2', '3'");
    expect(harness.setInBracketScopeContext).toHaveBeenLastCalledWith(true);

    // Moving outside resets the in-bracket context key to false.
    harness.setCaretAtOffset(sql.indexOf('account'));
    harness.controller.syncFromCursor();
    expect(harness.setInBracketScopeContext).toHaveBeenLastCalledWith(false);

    // Nested calls highlight the innermost enclosing pair for the caret position.
    const nestedSql = "SELECT round(decode(a.status, '5', 0), 2) FROM dual;";
    const nestedHarness = createHarness(nestedSql, 'oracle');
    nestedHarness.setCaretAtOffset(nestedSql.indexOf("'5'") + 1);
    nestedHarness.controller.syncFromCursor();
    expect(nestedHarness.getRangeText(
      nestedHarness.getLastDecorations()
        .find((item) => item.options.className === BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS)!.range,
    )).toBe("a.status, '5', 0");

    nestedHarness.setCaretAtOffset(nestedSql.indexOf('decode') + 2);
    nestedHarness.controller.syncFromCursor();
    expect(nestedHarness.getRangeText(
      nestedHarness.getLastDecorations()
        .find((item) => item.options.className === BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS)!.range,
    )).toBe("decode(a.status, '5', 0), 2");

    // Fake brackets inside a string literal must not highlight.
    const stringSql = "SELECT 'hello (world)' FROM dual;";
    const stringHarness = createHarness(stringSql, 'mysql');
    stringHarness.setCaretAtOffset(stringSql.indexOf('world'));
    stringHarness.controller.syncFromCursor();
    expect(stringHarness.getLastDecorations()).toEqual([]);
  });

  it('ignores non-bracket hover and non-bracket typing outside brackets without calling getValue or deltaDecorations', () => {
    const sql = 'SELECT * FROM analytics.events WHERE id = 1';
    const harness = createHarness(sql, 'mysql');

    harness.controller.syncFromContentChange({ changes: [{ text: '1' }] });
    harness.controller.syncFromMouseMove({
      target: {
        type: 6,
        position: { lineNumber: 1, column: 27 },
        range: { startLineNumber: 1, startColumn: 27, endLineNumber: 1, endColumn: 28 },
      },
      event: { ctrlKey: true, metaKey: false },
    });
    expect(harness.deltaDecorations).not.toHaveBeenCalled();
    expect(harness.getValue).not.toHaveBeenCalled();
    expect(harness.getValueLength).not.toHaveBeenCalled();
  });

  it('refreshes highlight range after editing inside brackets and cleans up on dispose', () => {
    const sql = "SELECT * FROM t WHERE account in('1','2');";
    const harness = createHarness(sql, 'mysql');
    const openIdx = sql.indexOf('(');

    harness.setCaretAtOffset(openIdx + 1);
    harness.controller.syncFromCursor();
    expect(harness.getRangeText(
      harness.getLastDecorations().find((item) => item.options.className === BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS)!.range,
    )).toBe("'1','2'");

    harness.updateSql("SELECT * FROM t WHERE account in('1','2','3');");
    harness.controller.syncFromContentChange({ changes: [{ text: ",'3'" }] });
    expect(harness.getRangeText(
      harness.getLastDecorations().find((item) => item.options.className === BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS)!.range,
    )).toBe("'1','2','3'");

    harness.controller.dispose();
    expect(harness.getLastDecorations()).toEqual([]);
  });

  it('does not let unclosed $$ or non-Oracle q-quote swallow subsequent bracket highlighting', () => {
    const sql = "SELECT '$$' AS a; SELECT * FROM t WHERE id IN ('1', '2');";
    const pair = findSqlBracketPairAtCaret(sql, sql.indexOf('2'), { dialect: 'postgres' });
    expect(pair).not.toBeNull();
    expect(sql.slice(pair!.innerStartOffset, pair!.innerEndOffset)).toBe("'1', '2'");

    const unclosedDollar = "SELECT $$unclosed;\nSELECT * FROM t WHERE id IN ('1', '2');";
    const pair2 = findSqlBracketPairAtCaret(unclosedDollar, unclosedDollar.indexOf('2'), { dialect: 'postgres' });
    expect(pair2).not.toBeNull();
    expect(unclosedDollar.slice(pair2!.innerStartOffset, pair2!.innerEndOffset)).toBe("'1', '2'");
  });

  it('binds Monaco context key, handles whitespace-only brackets, and refreshes on model swaps', () => {
    const makeModel = (sqlText: string) => ({
      getValue: () => sqlText,
      getValueLength: () => sqlText.length,
      getLineContent: (lineNumber: number) => sqlText.split('\n')[lineNumber - 1] ?? '',
      getOffsetAt: (pos: { lineNumber: number; column: number }) => pos.column - 1,
      getPositionAt: (offset: number) => ({ lineNumber: 1, column: offset + 1 }),
      getVersionId: () => 1,
    });

    const modelA = makeModel("SELECT * FROM t WHERE id IN (   );");
    const modelB = makeModel("SELECT * FROM t WHERE id IN ('1', '2');");
    let currentModel = modelA;
    const caretCol = "SELECT * FROM t WHERE id IN ( ".length + 1;
    let onModelChangeCb: (() => void) | undefined;
    const contextKeySet = vi.fn();
    const deltaDecorations = vi.fn((_old: string[], next: unknown[]) => next.map((_, i) => `d-${i}`));

    const fakeEditor = {
      createContextKey: vi.fn((key: string, defaultVal: boolean) => {
        expect(key).toBe(GONAVI_EDITOR_IN_BRACKET_SCOPE_CONTEXT_KEY);
        expect(defaultVal).toBe(false);
        return { set: contextKeySet };
      }),
      getModel: () => currentModel,
      getPosition: () => ({ lineNumber: 1, column: caretCol }),
      getSelection: () => ({
        startLineNumber: 1,
        startColumn: caretCol,
        endLineNumber: 1,
        endColumn: caretCol,
        isEmpty: () => true,
      }),
      deltaDecorations,
      onDidChangeCursorSelection: vi.fn(() => ({ dispose: vi.fn() })),
      onDidChangeModel: vi.fn((cb: () => void) => {
        onModelChangeCb = cb;
        return { dispose: vi.fn() };
      }),
      onDidChangeModelContent: vi.fn(() => ({ dispose: vi.fn() })),
      onMouseMove: vi.fn(() => ({ dispose: vi.fn() })),
      onMouseLeave: vi.fn(() => ({ dispose: vi.fn() })),
    };

    const dispose = bindQueryEditorBracketHighlight(
      fakeEditor as unknown as Parameters<typeof bindQueryEditorBracketHighlight>[0],
      {} as Parameters<typeof bindQueryEditorBracketHighlight>[1],
      () => 'mysql',
    );

    // Whitespace-only `(   )` must keep gonaviEditorInBracketScope false.
    expect(contextKeySet).toHaveBeenLastCalledWith(false);

    // Swap to modelB with identical versionId=1 and same caret position -> must re-render & set true.
    currentModel = modelB;
    onModelChangeCb?.();
    expect(contextKeySet).toHaveBeenLastCalledWith(true);
    expect(deltaDecorations).toHaveBeenCalled();

    dispose();
    expect(contextKeySet).toHaveBeenLastCalledWith(false);
  });
});
