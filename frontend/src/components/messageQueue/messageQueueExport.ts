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

/**
 * 把当前筛选结果合并导出。
 *
 * 用 JSONL 而不是单个 JSON 数组：排查时一条消息可能就是几百 KB，
 * 一次性 JSON.stringify 整份结果会把主线程卡住，也不利于用 grep/jq 逐条处理。
 * 每行一个对象，字段固定（时间、方向、目的地、元数据、payload），
 * 导出的文件可以直接丢给 jq 过滤，也能被 Excel/Python 逐行读取。
 */
export const buildMessageExportLines = (messages: WorkbenchMessage[]): string => (
  messages.map((message) => JSON.stringify({
    timestamp: rowTimestamp(message.row),
    direction: message.direction,
    destination: message.destination,
    metadata: pickMetadata(message.row),
    // rowPayload 在没有 payload 列时会回退成整行，导出不能用它：
    // 否则每条记录的 payload 都是自己整行的一份副本，文件体积翻倍且语义错。
    payload: hasMessagePayload(message.row) ? rowPayload(message.row) ?? null : null,
  })).join('\n')
);

/** 导出文件名带上主题与时间，避免多次导出互相覆盖。 */
export const buildMessageExportFilename = (destination: string, now = new Date()): string => {
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    + `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const safe = String(destination || 'messages')
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'messages';
  return `${safe}-${stamp}.jsonl`;
};

/** 通过 Blob + a[download] 落盘；WebView 与浏览器都支持，不需要额外的原生调用。 */
export const downloadMessageExport = (filename: string, content: string): void => {
  const blob = new Blob([content], { type: 'application/x-ndjson;charset=utf-8' });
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
