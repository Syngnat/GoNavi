import { describe, expect, it } from 'vitest';
import { GONAVI_ROW_KEY } from './dataGridCellKeys';
import { buildDataGridCommitChangeSet } from './dataGridCommitChangeSet';

const original = {
    [GONAVI_ROW_KEY]: 1,
    id: 1,
    note: 'old',
    optional: null,
    payload: '[TEXT preview: 3/1048577 bytes] abc',
};

const updatesFor = (change: Record<string, unknown>) => {
    const result = buildDataGridCommitChangeSet({
        addedRows: [],
        deletedRowKeys: new Set(),
        data: [original],
        modifiedRows: { '1': change },
        editLocator: {
            strategy: 'primary-key', columns: ['id'], valueColumns: ['id'], readOnly: false,
            writableColumns: { note: 'memo', payload: 'payload', optional: 'optional', extra: 'extra' },
        },
        visibleColumnNames: ['id', 'note', 'payload', 'optional'],
        rowKeyToString: String,
        normalizeCommitCellValue: (_column, value) => value,
        shouldCommitColumn: () => true,
    });
    if (!result.ok) throw new Error(result.error);
    return result.changes.updates;
};

describe('buildDataGridCommitChangeSet', () => {
    it('omits edited previews even when the new text no longer contains a marker', () => {
        expect(updatesFor({ payload: 'replacement' })).toEqual([]);
        expect(updatesFor({ ...original, payload: 'replacement' })).toEqual([]);
    });

    it('keeps ordinary edits in the same patch and excludes previews from both images', () => {
        const [update] = updatesFor({ note: 'new', payload: original.payload.replace('abc', 'xyz') });
        expect(update.values).toEqual({ memo: 'new' });
        expect(update.previousValues).toEqual({ memo: 'old' });
    });

    it('captures the same changed columns for a partial edit as for a full row', () => {
        const change = { note: 'new', optional: 'set' };
        expect(updatesFor(change)).toEqual(updatesFor({ ...original, ...change }));
        expect(updatesFor(change)[0].previousValues).toEqual({ memo: 'old', optional: null });
    });

    it('does not invent a previous value for a missing column', () => {
        const [update] = updatesFor({ extra: 'value' });
        expect(update.values).toEqual({ extra: 'value' });
        expect(update.previousValues).toEqual({});
    });
});
