import { describe, expect, it } from 'vitest';
import {
    formatCellDisplayText,
    formatClipboardCellText,
    isCellValueEqualForDiff,
    isCellValueEqualForRender,
    toFormText,
} from './dataGridCellDisplay';
import { isStringLikeColumnType, normalizeDateTimeString } from './dataGridCellValues';
import { buildDataGridCommitChangeSet } from './dataGridCommitChangeSet';
import { GONAVI_ROW_KEY } from './dataGridCellKeys';

const original = '2026-01-01T12:00:00+08:00';
const changed = '2026-01-01T12:00:00+00:00';
const formatted = '2026-01-01 12:00:00';

describe('date-like text in the data grid', () => {
    it.each([
        'TEXT',
        ' TEXT ',
        'varchar(64)',
        'NVARCHAR2(80)',
        'longtext',
        'ntext',
        'NTEXT',
        'citext',
        'bpchar(10)',
        'character varying(64)',
        'Nullable(character varying(64))',
        'char varying(64)',
        'nchar varying(64)',
        'character large object',
        'nvarchar max',
        'text collate utf8mb4_bin',
        'text character set utf8mb4',
        'text not null',
        'longtext collate utf8mb4_bin',
        'string not null',
        'text[]',
        'varchar[]',
        'FixedString(32)',
        'Nullable(String)',
        'LowCardinality(Nullable(String))',
    ])('keeps %s intact after the date cache is warm', (type) => {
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

    it('distinguishes adding or removing timezone offsets in known text columns', () => {
        expect(isCellValueEqualForDiff(original, formatted, 'TEXT')).toBe(false);
        expect(isCellValueEqualForDiff(formatted, original, ' TEXT ')).toBe(false);
        expect(isCellValueEqualForDiff(original, formatted, 'Nullable(character varying(64))')).toBe(false);
        expect(isCellValueEqualForDiff(original, formatted, 'text collate utf8mb4_bin')).toBe(false);
        expect(isCellValueEqualForDiff(original, '2026-01-01T12:00:00', 'ntext')).toBe(false);
        expect(isCellValueEqualForRender(original, formatted, 'TEXT')).toBe(false);
        expect(isCellValueEqualForRender(formatted, original, 'Nullable(String)')).toBe(false);
        expect(isCellValueEqualForDiff(original, original, 'TEXT')).toBe(true);
    });

    it('keeps the existing date picker and clipboard behavior for timestamps', () => {
        expect(formatClipboardCellText(original, 'TIMESTAMP')).toBe(formatted);
        expect(isCellValueEqualForDiff(original, formatted)).toBe(true);
        expect(isCellValueEqualForDiff(original, formatted, 'TIMESTAMP')).toBe(true);
        expect(isCellValueEqualForDiff(original, changed, 'TIMESTAMP')).toBe(false);
        expect(isCellValueEqualForRender(original, formatted)).toBe(true);
        expect(isCellValueEqualForRender(original, formatted, 'TIMESTAMP')).toBe(true);
        expect(isCellValueEqualForRender(original, changed, 'TIMESTAMP')).toBe(false);
        expect(['TIMESTAMP', 'DATETIME', 'DATE', 'JSONB', 'UUID', 'character_set', 'textual'].some((type) => (
            isStringLikeColumnType(type)
        ))).toBe(false);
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

    it('submits a full-row edit that removes or adds an offset in a known text column', () => {
        const removedRow = { [GONAVI_ROW_KEY]: 1, id: 1, note: original };
        const removedResult = buildDataGridCommitChangeSet({
            data: [removedRow], addedRows: [], deletedRowKeys: new Set(),
            modifiedRows: { '1': { ...removedRow, note: formatted } },
            editLocator: { strategy: 'primary-key', columns: ['id'], valueColumns: ['id'], readOnly: false },
            visibleColumnNames: ['id', 'note'], rowKeyToString: String,
            normalizeCommitCellValue: (_column, value) => value,
            shouldCommitColumn: () => true,
            getColumnType: (column) => (column === 'note' ? 'TEXT' : 'INT'),
        });
        expect(removedResult.ok && removedResult.changes.updates).toEqual([
            { keys: { id: 1 }, values: { note: formatted }, previousValues: { note: original } },
        ]);

        const addedRow = { [GONAVI_ROW_KEY]: 2, id: 2, note: formatted };
        const addedResult = buildDataGridCommitChangeSet({
            data: [addedRow], addedRows: [], deletedRowKeys: new Set(),
            modifiedRows: { '2': { ...addedRow, note: original } },
            editLocator: { strategy: 'primary-key', columns: ['id'], valueColumns: ['id'], readOnly: false },
            visibleColumnNames: ['id', 'note'], rowKeyToString: String,
            normalizeCommitCellValue: (_column, value) => value,
            shouldCommitColumn: () => true,
            getColumnType: (column) => (column === 'note' ? 'ntext' : 'INT'),
        });
        expect(addedResult.ok && addedResult.changes.updates).toEqual([
            { keys: { id: 2 }, values: { note: original }, previousValues: { note: formatted } },
        ]);
    });
});
