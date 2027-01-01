export type QueryEditorMetadataCacheScope = {
  connectionId: string;
  databaseKey: string;
};

type QueryEditorMetadataCacheEntry<T> = QueryEditorMetadataCacheScope & {
  value: T;
  bytes: number;
  expiresAt: number;
};

type QueryEditorMetadataCacheOptions<T> = {
  maxEntries: number;
  maxEntriesPerConnection: number;
  maxBytes: number;
  ttlMs: number;
  now?: () => number;
  estimateBytes?: (value: T) => number;
};

const positiveLimit = (value: number): number => (
  Number.isFinite(value) && value > 0 ? Math.floor(value) : 1
);

const LARGE_ARRAY_ESTIMATE_SAMPLE_THRESHOLD = 128;
const LARGE_ARRAY_ESTIMATE_SAMPLE_COUNT = 48;

export const estimateQueryEditorMetadataBytes = (value: unknown): number => {
  const seen = new WeakSet<object>();
  const pending: Array<{ item: unknown; weight: number }> = [{ item: value, weight: 1 }];
  let bytes = 0;

  while (pending.length > 0) {
    const next = pending.pop();
    if (!next) continue;
    const { item: current, weight } = next;
    if (current === null || current === undefined) {
      bytes += 4 * weight;
      continue;
    }
    if (typeof current === 'string') {
      bytes += current.length * 2 * weight;
      continue;
    }
    if (typeof current === 'number' || typeof current === 'bigint') {
      bytes += 8 * weight;
      continue;
    }
    if (typeof current === 'boolean') {
      bytes += 4 * weight;
      continue;
    }
    if (typeof current !== 'object') {
      bytes += 8 * weight;
      continue;
    }
    if (seen.has(current)) continue;
    seen.add(current);
    if (Array.isArray(current)) {
      const length = current.length;
      bytes += (16 + length * 8) * weight;
      if (length === 0) continue;
      if (length <= LARGE_ARRAY_ESTIMATE_SAMPLE_THRESHOLD) {
        for (let i = 0; i < length; i += 1) {
          pending.push({ item: current[i], weight });
        }
      } else {
        // Sample evenly across large arrays so estimating 50k+ tables or columns stays O(1)
        // and never stalls the UI thread or allocates temporary tuple arrays.
        const sampleCount = Math.min(LARGE_ARRAY_ESTIMATE_SAMPLE_COUNT, length);
        const step = length / sampleCount;
        const sampleWeight = (length / sampleCount) * weight;
        for (let s = 0; s < sampleCount; s += 1) {
          const index = Math.min(length - 1, Math.floor(s * step));
          pending.push({ item: current[index], weight: sampleWeight });
        }
      }
      continue;
    }
    bytes += 24 * weight;
    const record = current as Record<string, unknown>;
    for (const key in record) {
      if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
      bytes += key.length * 2 * weight;
      pending.push({ item: record[key], weight });
    }
  }

  return Math.max(1, Math.round(bytes));
};

export class BoundedQueryEditorMetadataCache<T> {
  private readonly entries = new Map<string, QueryEditorMetadataCacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly maxEntriesPerConnection: number;
  private readonly maxBytes: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly estimateBytes: (value: T) => number;
  private totalBytes = 0;

  constructor(options: QueryEditorMetadataCacheOptions<T>) {
    this.maxEntries = positiveLimit(options.maxEntries);
    this.maxEntriesPerConnection = positiveLimit(options.maxEntriesPerConnection);
    this.maxBytes = positiveLimit(options.maxBytes);
    this.ttlMs = positiveLimit(options.ttlMs);
    this.now = options.now || Date.now;
    this.estimateBytes = options.estimateBytes || estimateQueryEditorMetadataBytes;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, scope: QueryEditorMetadataCacheScope, value: T): void {
    this.pruneExpired();
    this.delete(key);
    const bytes = Math.max(1, Math.floor(this.estimateBytes(value)) || 1);
    if (bytes > this.maxBytes) return;

    this.entries.set(key, {
      connectionId: String(scope.connectionId || '').trim(),
      databaseKey: String(scope.databaseKey || '').trim(),
      value,
      bytes,
      expiresAt: this.now() + this.ttlMs,
    });
    this.totalBytes += bytes;
    this.enforceConnectionLimit(String(scope.connectionId || '').trim());
    this.enforceGlobalLimits();
  }

  delete(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
    return true;
  }

  invalidate(connectionId: string, databaseKey?: string): void {
    const normalizedConnectionId = String(connectionId || '').trim();
    const normalizedDatabaseKey = String(databaseKey || '').trim();
    for (const [key, entry] of this.entries) {
      if (entry.connectionId !== normalizedConnectionId) continue;
      if (normalizedDatabaseKey && entry.databaseKey !== normalizedDatabaseKey) continue;
      this.delete(key);
    }
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  pruneInactiveConnections(keepConnectionIds?: ReadonlySet<string>): number {
    this.pruneExpired();
    let evicted = 0;
    for (const [key, entry] of this.entries) {
      if (keepConnectionIds && keepConnectionIds.has(entry.connectionId)) continue;
      if (this.delete(key)) {
        evicted += 1;
      }
    }
    return evicted;
  }

  stats(): { entries: number; bytes: number } {
    this.pruneExpired();
    return { entries: this.entries.size, bytes: this.totalBytes };
  }

  private pruneExpired(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.delete(key);
    }
  }

  private enforceConnectionLimit(connectionId: string): void {
    let entriesForConnection = 0;
    for (const entry of this.entries.values()) {
      if (entry.connectionId === connectionId) entriesForConnection += 1;
    }
    if (entriesForConnection <= this.maxEntriesPerConnection) return;
    for (const [key, entry] of this.entries) {
      if (entry.connectionId !== connectionId) continue;
      this.delete(key);
      entriesForConnection -= 1;
      if (entriesForConnection <= this.maxEntriesPerConnection) return;
    }
  }

  private enforceGlobalLimits(): void {
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) return;
      this.delete(oldestKey);
    }
  }
}
