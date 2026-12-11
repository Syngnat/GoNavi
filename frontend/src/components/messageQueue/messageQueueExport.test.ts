import { describe, expect, it } from 'vitest';

import {
  buildMessageExportContent,
  buildMessageExportCsv,
  buildMessageExportFilename,
  buildMessageExportLines,
} from './messageQueueExport';
import type { WorkbenchMessage } from './messageQueueWorkbenchModel';

const buildMessage = (overrides: Partial<WorkbenchMessage> = {}): WorkbenchMessage => ({
  id: 'm1',
  subscriptionId: 's1',
  direction: 'received',
  destination: 'orders.events',
  receivedAt: 0,
  preview: '',
  row: {
    topic: 'orders.events',
    partition: 0,
    offset: 42,
    value_size: 12,
    timestamp: '2026-12-11T10:30:00Z',
    payload: '{"id":1}',
  },
  ...overrides,
});

describe('messageQueueExport', () => {
  it('writes one JSON object per line with stable fields', () => {
    const lines = buildMessageExportLines([buildMessage(), buildMessage({ id: 'm2' })]);
    const rows = lines.split('\n').map((line) => JSON.parse(line));

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      direction: 'received',
      destination: 'orders.events',
      payload: '{"id":1}',
    });
    // 元数据里应保留排查需要的 partition/offset，但不要塞进 payload 之外的冗余字段。
    expect(rows[0].metadata).toMatchObject({ partition: 0, offset: 42, value_size: 12 });
  });

  it('keeps null payload instead of dropping the field', () => {
    const rows = buildMessageExportLines([
      buildMessage({ row: { topic: 'orders.events', partition: 1, offset: 7 } }),
    ]).split('\n').map((line) => JSON.parse(line));

    expect(rows[0]).toHaveProperty('payload', null);
  });

  it('builds a filesystem-safe filename with a timestamp', () => {
    const name = buildMessageExportFilename(
      'orders/events:main',
      new Date('2026-12-11T10:30:05'),
    );
    expect(name).toBe('orders_events_main-20261211-103005.jsonl');
  });

  it('falls back to a generic name for blank destinations', () => {
    expect(buildMessageExportFilename('   ', new Date('2026-01-02T03:04:05')))
      .toBe('messages-20260102-030405.jsonl');
  });

  it('writes CSV with a BOM, header, and one row per message', () => {
    const csv = buildMessageExportCsv([buildMessage()]);
    const lines = csv.split('\n');

    // BOM 让 Excel 正确识别 UTF-8，否则中文/emoji 会乱码。
    expect(lines[0]).toBe('\uFEFFtimestamp,direction,destination,metadata,payload');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('received');
    expect(lines[1]).toContain('orders.events');
  });

  it('quotes CSV cells that contain separators, quotes or newlines', () => {
    const csv = buildMessageExportCsv([
      buildMessage({ row: { topic: 'a,b', payload: 'line1\nline2 "quoted"' } }),
    ]);
    const row = csv.split('\n')[0] === '' ? '' : csv.slice(csv.indexOf('\n') + 1);

    // 含逗号的主题必须整体加引号，否则列会错位。
    expect(row).toContain('"a,b"');
    // 内嵌双引号要成对转义，换行要留在引号内（Excel 的多行单元格）。
    expect(row).toContain('""quoted""');
  });

  it('picks the extension and content from the requested format', () => {
    const csv = buildMessageExportContent([buildMessage()], 'csv');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(buildMessageExportFilename('orders', new Date('2026-12-11T10:30:05'), 'csv'))
      .toBe('orders-20261211-103005.csv');
    expect(buildMessageExportContent([buildMessage()], 'jsonl').split('\n')).toHaveLength(1);
  });
});
