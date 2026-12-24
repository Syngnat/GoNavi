import { describe, expect, it } from 'vitest';
import {
    formatCellDisplayText,
    formatClipboardCellText,
    isCellValueEqualForDiff,
    isCellValueEqualForRender,
    toFormText,
} from './dataGridCellDisplay';
import { normalizeDateTimeString } from './dataGridCellValues';
import { buildDataGridCommitChangeSet } from './dataGridCommitChangeSet';
import { GONAVI_ROW_KEY } from './dataGridCellKeys';

const original = '2026-01-01T12:00:00+08:00';
const changed = '2026-01-01T12:00:00+00:00';
const formatted = '2026-01-01 12:00:00';

describe('date-like text in the data grid', () => {
    it.each(['TEXT', 'varchar(64)', 'NVARCHAR2(80)', 'longtext'])('keeps %s intact after the date cache is warm', (type) => {
        expect(formatCellDisplayText(original, 'timestamp')).toBe(formatted);
        expect(formatCellDisplayText(original, type)).toBe(original);
        expect(formatClipboardCellText(original, type)).toBe(original);
        expect(normalizeDateTimeString(original, type)).toBe(original);
        expect(toFormText(original, type)).toBe(original);
    });

    it('distinguishes explicit offset edits during comparison and rendering', () => {
        expect(isCellValueEqualForDiff(original, changed)).toBe(false);
        expect(isCellValueEqualForRender(original, changed)).toBe(false);
        expect(isCellValueEqualForDiff(original, '2026-01-01T12:00:00Z')).toBe(false);
    });

    it('keeps the existing date picker and clipboard behavior for timestamps', () => {
        expect(formatClipboardCellText(original, 'TIMESTAMP')).toBe(formatted);
        expect(isCellValueEqualForDiff(original, formatted)).toBe(true);
        expect(isCellValueEqualForRender(original, formatted)).toBe(true);
    });

    it('submits a full-row edit that changes only the explicit offset', () => {
        const row = { [GONAVI_ROW_KEY]: 1, id: 1, note: original };
        const result = buildDataGridCommitChangeSet({
            data: [row], addedRows: [], deletedRowKeys: new Set(),
            modifiedRows: { '1': { ...row, note: changed } },
            editLocator: { strategy: 'primary-key', columns: ['id'], valueColumns: ['id'], readOnly: false },
            visibleColumnNames: ['id', 'note'], rowKeyToString: String,
            normalizeCommitCellValue: (_column, value) => value,
            shouldCommitColumn: () => true,
        });
        expect(result.ok && result.changes.updates).toEqual([
            { keys: { id: 1 }, values: { note: changed }, previousValues: { note: original } },
        ]);
    });
});
