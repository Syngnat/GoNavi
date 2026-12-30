// Utilities for formatting, parsing, and validating custom JSON request body parameters
// merged into upstream AI provider HTTP JSON payloads.

export type ExtraBodyParseResult =
  | { ok: true; value?: Record<string, unknown> }
  | { ok: false; reason: 'syntax' | 'not-object' };

export const isPlainJsonObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const formatExtraBodyJson = (extraBody?: Record<string, unknown>): string => {
  if (!isPlainJsonObject(extraBody)) return '';
  const keys = Object.keys(extraBody).filter((key) => key.trim() !== '');
  if (keys.length === 0) return '';
  try {
    return JSON.stringify(extraBody, null, 2);
  } catch {
    return '';
  }
};

export const parseExtraBodyJson = (raw?: string): ExtraBodyParseResult => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: true, value: undefined };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isPlainJsonObject(parsed)) {
      return { ok: false, reason: 'not-object' };
    }
    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(parsed)) {
      const normalizedKey = key.trim();
      if (!normalizedKey) continue;
      cleaned[normalizedKey] = val;
    }
    return {
      ok: true,
      value: Object.keys(cleaned).length > 0 ? cleaned : undefined,
    };
  } catch {
    return { ok: false, reason: 'syntax' };
  }
};

export const prettifyExtraBodyJson = (raw?: string): { ok: true; formatted: string } | { ok: false; reason: 'syntax' | 'not-object' } => {
  const parsed = parseExtraBodyJson(raw);
  if (!parsed.ok) return parsed;
  if (!parsed.value) return { ok: true, formatted: '' };
  return { ok: true, formatted: JSON.stringify(parsed.value, null, 2) };
};
