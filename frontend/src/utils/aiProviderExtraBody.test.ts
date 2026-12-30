import { describe, expect, it } from 'vitest';
import { formatExtraBodyJson, parseExtraBodyJson, prettifyExtraBodyJson } from './aiProviderExtraBody';

describe('aiProviderExtraBody', () => {
  it('accepts blank input and valid nested JSON objects', () => {
    expect(parseExtraBodyJson('')).toEqual({ ok: true, value: undefined });
    expect(parseExtraBodyJson('   \n  ')).toEqual({ ok: true, value: undefined });
    expect(parseExtraBodyJson('{}')).toEqual({ ok: true, value: undefined });
    expect(parseExtraBodyJson('{"enable_thinking": false, "top_p": 0.9, "thinking": {"type": "disabled"}}')).toEqual({
      ok: true,
      value: {
        enable_thinking: false,
        top_p: 0.9,
        thinking: { type: 'disabled' },
      },
    });
  });

  it('rejects malformed JSON and non-object top-level JSON values', () => {
    expect(parseExtraBodyJson('{bad json')).toEqual({ ok: false, reason: 'syntax' });
    expect(parseExtraBodyJson('[1, 2, 3]')).toEqual({ ok: false, reason: 'not-object' });
    expect(parseExtraBodyJson('"hello"')).toEqual({ ok: false, reason: 'not-object' });
    expect(parseExtraBodyJson('null')).toEqual({ ok: false, reason: 'not-object' });
    expect(parseExtraBodyJson('42')).toEqual({ ok: false, reason: 'not-object' });
  });

  it('formats and prettifies extra body objects cleanly', () => {
    expect(formatExtraBodyJson(undefined)).toBe('');
    expect(formatExtraBodyJson({})).toBe('');
    expect(formatExtraBodyJson({ enable_thinking: false })).toBe('{\n  "enable_thinking": false\n}');
    expect(prettifyExtraBodyJson('{"a":1,"b":{"c":true}}')).toEqual({
      ok: true,
      formatted: '{\n  "a": 1,\n  "b": {\n    "c": true\n  }\n}',
    });
  });
});
