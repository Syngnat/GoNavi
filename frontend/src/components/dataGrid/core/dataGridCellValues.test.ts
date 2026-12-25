import { describe, expect, it } from 'vitest';
import { coerceJsonEditorValueForStorage, normalizeValueForJsonView } from './dataGridCellValues';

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
});
