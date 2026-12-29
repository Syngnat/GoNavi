import { describe, expect, it } from 'vitest';
import {
    coerceJsonEditorValueForStorage,
    normalizeRowForJsonView,
    normalizeValueForJsonView,
} from './dataGridCellValues';

describe('coerceJsonEditorValueForStorage', () => {
    it.each([
        '{"orderId":9007199254740993}',
        '{"tag":"[1,2]"}',
        '{ "keep": 42 }',
    ])('keeps the original text when another column changes: %s', (payload) => {
        const row = { note: 'old', payload };
        const edited = normalizeValueForJsonView(row);
        edited.note = 'new';

        expect(coerceJsonEditorValueForStorage(row.note, edited.note)).toBe('new');
        expect(coerceJsonEditorValueForStorage(row.payload, edited.payload)).toBe(payload);
    });

    it('still serializes a changed JSON text column', () => {
        expect(coerceJsonEditorValueForStorage('{"n":1}', { n: 2 })).toBe('{"n":2}');
    });

    it('preserves date-like text columns in JSON view and detects offset removal or change', () => {
        const original = '2026-01-01T12:00:00+08:00';
        const formatted = '2026-01-01 12:00:00';
        const shifted = '2026-01-01T12:00:00+00:00';
        const types: Record<string, string> = {
            note: 'TEXT',
            payload: 'TEXT',
            created_at: 'TIMESTAMP',
        };
        const row = {
            note: original,
            payload: '{"orderId":9007199254740993}',
            created_at: original,
        };
        const jsonRow = normalizeRowForJsonView(row, (col) => types[col]);
        expect(jsonRow.note).toBe(original);
        expect(jsonRow.created_at).toBe(formatted);

        expect(coerceJsonEditorValueForStorage(row.note, formatted, types.note)).toBe(formatted);
        expect(coerceJsonEditorValueForStorage(row.note, shifted, types.note)).toBe(shifted);
        expect(coerceJsonEditorValueForStorage(row.note, jsonRow.note, types.note)).toBe(original);
        expect(coerceJsonEditorValueForStorage(row.payload, jsonRow.payload, types.payload)).toBe(row.payload);
        expect(coerceJsonEditorValueForStorage(row.created_at, jsonRow.created_at, types.created_at)).toBe(original);
        expect(coerceJsonEditorValueForStorage(row.created_at, shifted, types.created_at)).toBe(shifted);
    });
});
