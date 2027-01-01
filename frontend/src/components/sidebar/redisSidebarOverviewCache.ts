import { useSyncExternalStore } from 'react';
import {
  resolveRedisDbKeyCount,
  type RedisSidebarOverview,
} from './redisSidebarOverview';

type RedisOverviewConnectionLike = {
  id?: unknown;
  includeRedisDatabases?: ReadonlyArray<number> | null;
  config?: {
    type?: unknown;
    host?: unknown;
    port?: unknown;
    hosts?: ReadonlyArray<unknown> | null;
    topology?: unknown;
    redisTopology?: unknown;
    redisSentinelMaster?: unknown;
    dsn?: unknown;
    uri?: unknown;
    useSSH?: unknown;
    ssh?: {
      host?: unknown;
      port?: unknown;
      user?: unknown;
    } | null;
  };
} | null | undefined;

type CachedOverviewEntry = {
  signature: string;
  overview: RedisSidebarOverview;
  dbKeyCounts?: Record<number, number>;
};

const areDbKeyCountsEqual = (
  left?: Record<number, number>,
  right?: Record<number, number>,
): boolean => {
  if (left === right) return true;
  if (!left || !right) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    const idx = Number(key);
    if (left[idx] !== right[idx]) return false;
  }
  return true;
};

const overviewCache = new Map<string, CachedOverviewEntry>();
const listeners = new Set<() => void>();

const emitChange = () => {
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const buildRedisOverviewConfigSignature = (
  connection: RedisOverviewConnectionLike,
): string => {
  if (!connection) return '';
  const cfg = connection.config;
  const host = String(cfg?.host || '').trim();
  const port = String(cfg?.port ?? '').trim();
  const hosts = Array.isArray(cfg?.hosts) ? cfg.hosts.map((item) => String(item || '').trim()).join(',') : '';
  const topology = String(cfg?.topology || cfg?.redisTopology || '').trim();
  const sentinelMaster = String(cfg?.redisSentinelMaster || '').trim();
  const dsn = String(cfg?.dsn || '').trim();
  const uri = String(cfg?.uri || '').trim();
  const sshSignature = cfg?.useSSH
    ? `1:${String(cfg?.ssh?.host || '').trim()}:${String(cfg?.ssh?.port ?? '').trim()}:${String(cfg?.ssh?.user || '').trim()}`
    : '0';
  const included = Array.isArray(connection.includeRedisDatabases)
    ? connection.includeRedisDatabases.join(',')
    : '';
  return `${host}|${port}|${hosts}|${topology}|${sentinelMaster}|${dsn}|${uri}|${sshSignature}|${included}`;
};

export const foldRedisDatabaseRowsOverview = (
  rows: ReadonlyArray<{ index?: unknown; keys?: unknown }> | null | undefined,
  includeRedisDatabases?: ReadonlyArray<number> | null,
): RedisSidebarOverview | null => {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const includeSet = Array.isArray(includeRedisDatabases) && includeRedisDatabases.length > 0
    ? new Set(includeRedisDatabases)
    : null;

  let totalKeys = 0;
  let usedDatabases = 0;
  let totalDatabases = 0;
  for (const row of rows) {
    if (!row) continue;
    const dbIndex = typeof row.index === 'number' ? row.index : Number(row.index);
    if (includeSet && Number.isFinite(dbIndex) && !includeSet.has(dbIndex)) {
      continue;
    }
    totalDatabases += 1;
    const keys = resolveRedisDbKeyCount(row.keys) ?? 0;
    totalKeys += keys;
    if (keys > 0) usedDatabases += 1;
  }

  if (totalDatabases === 0) return null;
  return { totalKeys, usedDatabases, totalDatabases };
};

export const foldRedisDatabaseKeyCounts = (
  rows: ReadonlyArray<{ index?: unknown; keys?: unknown }> | null | undefined,
): Record<number, number> => {
  const counts: Record<number, number> = {};
  if (!Array.isArray(rows) || rows.length === 0) return counts;
  for (const row of rows) {
    if (!row) continue;
    const dbIndex = typeof row.index === 'number' ? row.index : Number(row.index);
    if (!Number.isFinite(dbIndex) || dbIndex < 0) continue;
    const keyCount = resolveRedisDbKeyCount(row.keys);
    if (keyCount !== undefined) {
      counts[Math.trunc(dbIndex)] = keyCount;
    }
  }
  return counts;
};

export const setRedisSidebarOverviewCache = (
  connection: RedisOverviewConnectionLike,
  overview: RedisSidebarOverview | null,
  dbKeyCounts?: Record<number, number>,
): void => {
  const connectionId = String(connection?.id || '').trim();
  if (!connectionId) return;
  if (!overview) {
    if (overviewCache.delete(connectionId)) {
      emitChange();
    }
    return;
  }
  const signature = buildRedisOverviewConfigSignature(connection);
  const previous = overviewCache.get(connectionId);
  const nextDbKeyCounts = dbKeyCounts !== undefined
    ? { ...dbKeyCounts }
    : (previous?.signature === signature ? previous.dbKeyCounts : undefined);
  if (
    previous
    && previous.signature === signature
    && previous.overview.totalKeys === overview.totalKeys
    && previous.overview.usedDatabases === overview.usedDatabases
    && previous.overview.totalDatabases === overview.totalDatabases
    && areDbKeyCountsEqual(previous.dbKeyCounts, nextDbKeyCounts)
  ) {
    return;
  }
  overviewCache.set(connectionId, { signature, overview, dbKeyCounts: nextDbKeyCounts });
  emitChange();
};

export const getRedisSidebarDbKeyCount = (
  connection: RedisOverviewConnectionLike,
  dbIndex: number,
): number | undefined => {
  const connectionId = String(connection?.id || '').trim();
  if (!connectionId || !Number.isFinite(dbIndex) || dbIndex < 0) return undefined;
  const entry = overviewCache.get(connectionId);
  if (!entry || !entry.dbKeyCounts) return undefined;
  if (entry.signature !== buildRedisOverviewConfigSignature(connection)) {
    return undefined;
  }
  return entry.dbKeyCounts[Math.trunc(dbIndex)];
};

export const getRedisSidebarOverviewCache = (
  connection: RedisOverviewConnectionLike,
): RedisSidebarOverview | null => {
  const connectionId = String(connection?.id || '').trim();
  if (!connectionId) return null;
  const entry = overviewCache.get(connectionId);
  if (!entry) return null;
  if (entry.signature !== buildRedisOverviewConfigSignature(connection)) {
    return null;
  }
  return entry.overview;
};

export const clearRedisSidebarOverviewCache = (connectionId?: string): void => {
  if (connectionId) {
    if (overviewCache.delete(connectionId)) {
      emitChange();
    }
    return;
  }
  if (overviewCache.size > 0) {
    overviewCache.clear();
    emitChange();
  }
};

export const pruneRedisSidebarOverviewCache = (
  keepConnectionIds?: ReadonlySet<string>,
): number => {
  if (!keepConnectionIds) {
    const count = overviewCache.size;
    if (count > 0) {
      overviewCache.clear();
      emitChange();
    }
    return count;
  }
  let evicted = 0;
  for (const key of Array.from(overviewCache.keys())) {
    if (!keepConnectionIds.has(key)) {
      overviewCache.delete(key);
      evicted += 1;
    }
  }
  if (evicted > 0) {
    emitChange();
  }
  return evicted;
};

export const useCachedRedisSidebarOverview = (
  connection: RedisOverviewConnectionLike,
): RedisSidebarOverview | null => {
  const snapshot = () => getRedisSidebarOverviewCache(connection);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
};

export const useCachedRedisSidebarDbKeyCount = (
  connection: RedisOverviewConnectionLike,
  dbIndex: number,
): number | undefined => {
  const snapshot = () => getRedisSidebarDbKeyCount(connection, dbIndex);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
};
