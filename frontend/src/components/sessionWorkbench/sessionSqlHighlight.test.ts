import { describe, expect, it } from 'vitest';
import { tokenizeSqlForHighlight } from './sessionSqlHighlight';

describe('tokenizeSqlForHighlight', () => {
  it('classifies SQL keywords, strings, numbers, and comments safely', () => {
    const tokens = tokenizeSqlForHighlight(
      "UPDATE orders SET status = 'PAID', batch_id = 9821 WHERE id = 1 -- note",
    );
    expect(tokens.filter((token) => token.kind === 'keyword').map((token) => token.text))
      .toEqual(['UPDATE', 'SET', 'WHERE']);
    expect(tokens.filter((token) => token.kind === 'string').map((token) => token.text))
      .toEqual(["'PAID'"]);
    expect(tokens.filter((token) => token.kind === 'number').map((token) => token.text))
      .toEqual(['9821', '1']);
    expect(tokens.filter((token) => token.kind === 'comment').map((token) => token.text))
      .toEqual(['-- note']);
    expect(tokens.map((token) => token.text).join(''))
      .toBe("UPDATE orders SET status = 'PAID', batch_id = 9821 WHERE id = 1 -- note");
  });

  it('returns empty array for empty SQL', () => {
    expect(tokenizeSqlForHighlight('')).toEqual([]);
  });
});
