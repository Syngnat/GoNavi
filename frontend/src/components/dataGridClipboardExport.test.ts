import { describe, expect, it } from 'vitest';

import {
  buildClipboardCsv,
  buildClipboardJson,
  buildClipboardMarkdown,
  pickRowsForClipboard,
} from './dataGridClipboardExport';

describe('dataGridClipboardExport', () => {
  it('copies aggregate query rows without treating aggregate columns as table fields', () => {
    const rows = pickRowsForClipboard({
      rows: [
        { __gonavi_row_key__: 0, 'COUNT(*)': 12, 'sum(price)': 99.5 },
      ],
      selectedRowKeys: [],
      columnNames: ['COUNT(*)', 'sum(price)'],
      rowKeyField: '__gonavi_row_key__',
    });

    expect(rows).toEqual([{ 'COUNT(*)': 12, 'sum(price)': 99.5 }]);
    expect(buildClipboardCsv(rows, ['COUNT(*)', 'sum(price)'])).toBe('"COUNT(*)","sum(price)"\n"12","99.5"');
    expect(buildClipboardMarkdown(rows, ['COUNT(*)', 'sum(price)'])).toBe('| COUNT(*) | sum(price) |\n| --- | --- |\n| 12 | 99.5 |');
    expect(buildClipboardJson(rows)).toBe('[\n  {\n    "COUNT(*)": 12,\n    "sum(price)": 99.5\n  }\n]');
  });

  it('copies only selected rows when row selection exists', () => {
    const rows = pickRowsForClipboard({
      rows: [
        { __gonavi_row_key__: 'row-1', total: 1 },
        { __gonavi_row_key__: 'row-2', total: 2 },
      ],
      selectedRowKeys: ['row-2'],
      columnNames: ['total'],
      rowKeyField: '__gonavi_row_key__',
    });

    expect(rows).toEqual([{ total: 2 }]);
  });

  it('keeps copied row fields in the provided display column order', () => {
    const rows = pickRowsForClipboard({
      rows: [
        { __gonavi_row_key__: 'row-1', id: 1, name: 'alpha', hidden_note: 'A' },
      ],
      selectedRowKeys: [],
      columnNames: ['name', 'id'],
      rowKeyField: '__gonavi_row_key__',
    });

    expect(Object.keys(rows[0])).toEqual(['name', 'id']);
    expect(buildClipboardCsv(rows, ['name', 'id'])).toBe('"name","id"\n"alpha","1"');
    expect(buildClipboardJson(rows)).toBe('[\n  {\n    "name": "alpha",\n    "id": 1\n  }\n]');
  });
});

describe('buildClipboardJson temporal normalization', () => {
  it('strips the driver-added timezone suffix from datetime columns, matching copy-as-insert', () => {
    const rows = [
      { fault_time: '2026-12-11T06:19:00+08:00', window_start: '2026-12-11T05:00:00+08:00', status: 'failed' },
    ];
    const json = buildClipboardJson(rows, ['fault_time', 'window_start', 'status'], {
      fault_time: 'datetime',
      window_start: 'datetime',
      status: 'varchar',
    });
    expect(JSON.parse(json)).toEqual([
      { fault_time: '2026-12-11 06:19:00', window_start: '2026-12-11 05:00:00', status: 'failed' },
    ]);
  });

  it('keeps timezone offsets for timezone-aware columns', () => {
    const rows = [{ created_at: '2026-01-21T18:32:26+08:00' }];
    const json = buildClipboardJson(rows, ['created_at'], { created_at: 'timestamptz' });
    expect(JSON.parse(json)).toEqual([{ created_at: '2026-01-21 18:32:26+08:00' }]);
  });

  it('normalizes datetime-looking strings even without column types', () => {
    const rows = [{ fault_time: '2026-12-11T06:19:00+08:00' }];
    const json = buildClipboardJson(rows);
    expect(JSON.parse(json)).toEqual([{ fault_time: '2026-12-11 06:19:00' }]);
  });
});
