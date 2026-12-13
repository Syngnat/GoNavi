import type { WorkbenchMessage } from './messageQueueWorkbenchModel';
import { hasMessagePayload, rowPayload, rowTimestamp } from './messageQueueWorkbenchModel';

/** 导出时保留的元数据字段：与列表展示的列一一对应，且都是短标量。 */
const EXPORT_METADATA_KEYS = [
  'topic', 'partition', 'offset', 'key', 'value_size',
  'qos', 'retained', 'queue_id', 'queue_offset', 'tags', 'redelivered',
  'payload_encoding', 'body_encoding', 'headers',
] as const;

const pickMetadata = (row: Record<string, any>): Record<string, unknown> => {
  const metadata: Record<string, unknown> = {};
  for (const key of EXPORT_METADATA_KEYS) {
    const value = row?.[key];
    if (value === undefined || value === null || value === '') continue;
    metadata[key] = value;
  }
  return metadata;
};

/** 导出格式：JSONL 适合 jq/grep 排查，CSV 适合交给 Excel/业务方。 */
export type MessageExportFormat = 'jsonl' | 'csv';

/**
 * 超过这个条数就先提示用户：导出要逐条按 partition+offset 回查 payload，
 * 并发只有 4，几万条会跑很久，静默等待会被当成卡死。
 */
export const MESSAGE_EXPORT_CONFIRM_THRESHOLD = 2000;

/**
 * 把当前筛选结果合并导出。
 *
 * 用 JSONL 而不是单个 JSON 数组：排查时一条消息可能就是几百 KB，
 * 一次性 JSON.stringify 整份结果会把主线程卡住，也不利于用 grep/jq 逐条处理。
 * 每行一个对象，字段固定（时间、方向、目的地、元数据、payload），
 * 导出的文件可以直接丢给 jq 过滤，也能被 Excel/Python 逐行读取。
 */
export const buildMessageExportLines = (messages: WorkbenchMessage[]): string => (
  messages.map((message) => JSON.stringify(exportRecord(message))).join('\n')
);

/** 导出记录：JSONL 每行的对象，与 CSV 的列一一对应。 */
const exportRecord = (message: WorkbenchMessage): Record<string, unknown> => ({
  timestamp: rowTimestamp(message.row),
  direction: message.direction,
  destination: message.destination,
  metadata: pickMetadata(message.row),
  // rowPayload 在没有 payload 列时会回退成整行，导出不能用它：
  // 否则每条记录的 payload 都是自己整行的一份副本，文件体积翻倍且语义错。
  payload: hasMessagePayload(message.row) ? rowPayload(message.row) ?? null : null,
});

/** CSV 单元格：引号成对转义，含分隔符/换行时整体加引号。 */
const csvCell = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * 把筛选结果导出成 CSV。
 *
 * payload 与 metadata 都是任意结构，压成一段 JSON 文本放进单元格：
 * 拆成动态列会让每张表导出出不同表头，Excel 里反而没法用。
 * 前置 BOM，Excel 打开中文/emoji 才不会乱码。
 */
export const buildMessageExportCsv = (messages: WorkbenchMessage[]): string => {
  const header = ['timestamp', 'direction', 'destination', 'metadata', 'payload'];
  const rows = messages.map((message) => {
    const record = exportRecord(message);
    return [
      record.timestamp,
      record.direction,
      record.destination,
      Object.keys(record.metadata as Record<string, unknown>).length > 0 ? record.metadata : '',
      record.payload,
    ].map(csvCell).join(',');
  });
  return `\uFEFF${header.join(',')}\n${rows.join('\n')}`;
};

export const buildMessageExportContent = (
  messages: WorkbenchMessage[],
  format: MessageExportFormat,
): string => (format === 'csv' ? buildMessageExportCsv(messages) : buildMessageExportLines(messages));

/** 导出文件名带上主题与时间，避免多次导出互相覆盖。 */
export const buildMessageExportFilename = (
  destination: string,
  now = new Date(),
  format: MessageExportFormat = 'jsonl',
): string => {
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    + `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const safe = String(destination || 'messages')
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'messages';
  return `${safe}-${stamp}.${format === 'csv' ? 'csv' : 'jsonl'}`;
};

/** 通过 Blob + a[download] 落盘；WebView 与浏览器都支持，不需要额外的原生调用。 */
export const downloadMessageExport = (
  filename: string,
  content: string,
  format: MessageExportFormat = 'jsonl',
): void => {
  // CSV 带 BOM 且由 Excel 打开，用 text/csv；JSONL 保持 ndjson。
  const mime = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/x-ndjson;charset=utf-8';
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  // 立刻 revoke 会让部分 WebView 拿到已释放的 URL，交回事件循环更稳。
  setTimeout(() => URL.revokeObjectURL(url), 0);
};
