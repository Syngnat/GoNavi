import { describe, expect, it, vi } from 'vitest';
import {
  findSqlBracketPairAtOffset,
  resolveClickedBracketColumn,
} from './queryEditorBracketSelection';
import {
  createQueryEditorBracketMouseHandler,
  type BracketMouseBindingHost,
} from './queryEditorBracketMouseBindings';

const createLineModel = (text: string) => {
  const lines = text.split('\n');
  const lineStarts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }
  return {
    getValue: () => text,
    getLineContent: (lineNumber: number) => lines[lineNumber - 1] ?? '',
    getOffsetAt: ({ lineNumber, column }: { lineNumber: number; column: number }) => (
      (lineStarts[lineNumber - 1] ?? 0) + (column - 1)
    ),
    getPositionAt: (targetOffset: number) => {
      let lineNumber = 1;
      for (let i = 0; i < lineStarts.length; i += 1) {
        if (lineStarts[i] <= targetOffset) lineNumber = i + 1;
        else break;
      }
      return {
        lineNumber,
        column: targetOffset - lineStarts[lineNumber - 1] + 1,
      };
    },
  };
};

describe('findSqlBracketPairAtOffset', () => {
  it('matches nested Oracle subquery parentheses while skipping quotes and comments', () => {
    const sql = [
      'from (select t.company_code,',
      "             round(decode(a.delivy_plan_status, '5)', 0, 'X', 0)) -- fake )",
      '      from orders t /* block ) comment */)',
    ].join('\n');

    const openIdx = sql.indexOf('(select');
    const closeIdx = sql.lastIndexOf(')');

    const fromOpen = findSqlBracketPairAtOffset(sql, openIdx, { dialect: 'oracle' });
    expect(fromOpen).not.toBeNull();
    expect(sql.slice(fromOpen!.innerStartOffset, fromOpen!.innerEndOffset)).toBe(
      sql.slice(openIdx + 1, closeIdx),
    );
    expect(sql.slice(fromOpen!.outerStartOffset, fromOpen!.outerEndOffset)).toBe(
      sql.slice(openIdx, closeIdx + 1),
    );

    const fromClose = findSqlBracketPairAtOffset(sql, closeIdx, { dialect: 'oracle' });
    expect(fromClose).toEqual(fromOpen);

    // Bracket inside single-quoted string literal must not match outer parentheses.
    const fakeQuoteParenIdx = sql.indexOf("5)") + 1;
    expect(findSqlBracketPairAtOffset(sql, fakeQuoteParenIdx, { dialect: 'oracle' })).toBeNull();
  });

  it('supports Oracle q-quotes, PostgreSQL dollar-quotes, MySQL hash comments, and square/curly brackets', () => {
    const oracleSql = "SELECT (q'[a)b]' || 'ok') FROM dual";
    const oraclePair = findSqlBracketPairAtOffset(oracleSql, oracleSql.indexOf('('), { dialect: 'oracle' });
    expect(oracleSql.slice(oraclePair!.innerStartOffset, oraclePair!.innerEndOffset)).toBe("q'[a)b]' || 'ok'");

    const pgSql = 'SELECT ($$x)y$$, arr[1 + 2]) FROM t';
    const pgParen = findSqlBracketPairAtOffset(pgSql, pgSql.indexOf('('), { dialect: 'postgres' });
    expect(pgSql.slice(pgParen!.innerStartOffset, pgParen!.innerEndOffset)).toBe('$$x)y$$, arr[1 + 2]');
    const pgSquare = findSqlBracketPairAtOffset(pgSql, pgSql.indexOf('['), { dialect: 'postgres' });
    expect(pgSql.slice(pgSquare!.innerStartOffset, pgSquare!.innerEndOffset)).toBe('1 + 2');

    const jsonSql = '{"query": {"match": [1, 2, 3]}}';
    const bracePair = findSqlBracketPairAtOffset(jsonSql, jsonSql.indexOf('{', 1), { dialect: 'elasticsearch' });
    expect(jsonSql.slice(bracePair!.innerStartOffset, bracePair!.innerEndOffset)).toBe('"match": [1, 2, 3]');

    const mysqlSql = "SELECT ('\\')' # )\n, 1) FROM t";
    const mysqlPair = findSqlBracketPairAtOffset(mysqlSql, mysqlSql.indexOf('('), { dialect: 'mysql' });
    expect(mysqlSql.slice(mysqlPair!.innerStartOffset, mysqlPair!.innerEndOffset)).toBe("'\\')' # )\n, 1");
  });

  it('handles SQL Server bracketed identifiers containing parentheses without breaking outer parens', () => {
    const sql = 'SELECT ([col(1)] + 2) FROM [dbo].[orders]';
    const identPair = findSqlBracketPairAtOffset(sql, sql.indexOf('['), { dialect: 'sqlserver' });
    expect(sql.slice(identPair!.innerStartOffset, identPair!.innerEndOffset)).toBe('col(1)');

    const parenPair = findSqlBracketPairAtOffset(sql, sql.indexOf('('), { dialect: 'sqlserver' });
    expect(sql.slice(parenPair!.innerStartOffset, parenPair!.innerEndOffset)).toBe('[col(1)] + 2');
  });
});

describe('resolveClickedBracketColumn', () => {
  it('hits opening bracket from both halves of "(" while leaving adjacent "select" untouched', () => {
    const line = 'from (select t.id)';
    // Clicking left or right half of "(" produces Monaco hit-test range [6, 7].
    expect(resolveClickedBracketColumn(line, { startLineNumber: 1, startColumn: 6, endLineNumber: 1, endColumn: 7 }, { lineNumber: 1, column: 7 })).toBe(6);
    // Clicking "s" of "select" produces hit-test range [7, 8] -> must return null so Monaco selects word "select".
    expect(resolveClickedBracketColumn(line, { startLineNumber: 1, startColumn: 7, endLineNumber: 1, endColumn: 8 }, { lineNumber: 1, column: 7 })).toBeNull();
  });
});

describe('createQueryEditorBracketMouseHandler', () => {
  const makeMouseEvent = (type: string, detail: number, overrides: Partial<MouseEvent> = {}) => {
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const event = {
      type,
      detail,
      button: 0,
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      clientX: 100,
      clientY: 40,
      preventDefault,
      stopPropagation,
      ...overrides,
    } as unknown as MouseEvent;
    return { event, preventDefault, stopPropagation };
  };

  it('selects inner content on first double-click and expands to outer brackets on second double-click', () => {
    const sql = 'from (select t.company_code from orders t)';
    const model = createLineModel(sql);
    let currentSelection = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
    const focus = vi.fn();

    const host: BracketMouseBindingHost = {
      getModel: () => model,
      getSelection: () => currentSelection,
      getTargetAtClientPoint: () => ({
        type: 6,
        position: { lineNumber: 1, column: 7 },
        range: { startLineNumber: 1, startColumn: 6, endLineNumber: 1, endColumn: 7 },
      }),
      setSelection: (range) => {
        currentSelection = range;
      },
      focus,
    };

    const handler = createQueryEditorBracketMouseHandler(host, () => 'oracle');

    // First double-click on "(" -> selects inner content without outer brackets.
    handler(makeMouseEvent('mousedown', 1).event);
    const secondDown = makeMouseEvent('mousedown', 2);
    handler(secondDown.event);
    expect(secondDown.preventDefault).toHaveBeenCalledTimes(1);
    expect(secondDown.stopPropagation).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(sql.slice(currentSelection.startColumn - 1, currentSelection.endColumn - 1)).toBe(
      'select t.company_code from orders t',
    );

    // Paired native dblclick is suppressed cleanly.
    const dbl = makeMouseEvent('dblclick', 2);
    handler(dbl.event);
    expect(dbl.preventDefault).toHaveBeenCalledTimes(1);

    // Second double-click on the same bracket -> click 1 snapshots inner selection before Monaco collapses it.
    handler(makeMouseEvent('mousedown', 1).event);
    // Simulate Monaco collapsing selection during click 1.
    currentSelection = { startLineNumber: 1, startColumn: 6, endLineNumber: 1, endColumn: 6 };
    const expandDown = makeMouseEvent('mousedown', 2);
    handler(expandDown.event);
    expect(sql.slice(currentSelection.startColumn - 1, currentSelection.endColumn - 1)).toBe(
      '(select t.company_code from orders t)',
    );
  });

  it('selects empty brackets directly and ignores modifier clicks or word double-clicks', () => {
    const sql = 'select count() from dual';
    const model = createLineModel(sql);
    let currentSelection = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
    let targetRange = { startLineNumber: 1, startColumn: 13, endLineNumber: 1, endColumn: 14 };

    const host: BracketMouseBindingHost = {
      getModel: () => model,
      getSelection: () => currentSelection,
      getTargetAtClientPoint: () => ({
        type: 6,
        position: { lineNumber: 1, column: targetRange.startColumn },
        range: targetRange,
      }),
      setSelection: (range) => {
        currentSelection = range;
      },
      focus: vi.fn(),
    };

    const handler = createQueryEditorBracketMouseHandler(host, () => 'oracle');

    // Empty "()" selects outer pair directly.
    handler(makeMouseEvent('mousedown', 1).event);
    handler(makeMouseEvent('mousedown', 2).event);
    expect(sql.slice(currentSelection.startColumn - 1, currentSelection.endColumn - 1)).toBe('()');

    // Modifier double-click is ignored.
    const modDown = makeMouseEvent('mousedown', 2, { shiftKey: true });
    handler(modDown.event);
    expect(modDown.preventDefault).not.toHaveBeenCalled();

    // Double-click on normal word "count" is ignored so Monaco native word selection runs.
    targetRange = { startLineNumber: 1, startColumn: 9, endLineNumber: 1, endColumn: 10 };
    const wordDown = makeMouseEvent('mousedown', 2);
    handler(wordDown.event);
    expect(wordDown.preventDefault).not.toHaveBeenCalled();
  });
});
