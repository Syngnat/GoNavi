import { useEffect, useState } from 'react';

import {
  normalizeDownloadSource,
  notifyDownloadSourceChanged,
  type DownloadSourceId,
} from '../utils/driverManagerTab';

export type DownloadSourceLatencyInfo = {
  source: DownloadSourceId;
  latencyMs: number;
  reachable: boolean;
  /** 探测实际连上的主机；与标签不一致时说明中途重定向到了真正的下载域名。 */
  probedHost?: string;
  /** 本次探测走了代理，数值包含本机到代理的一段，不能与直连数值直接比较。 */
  viaProxy?: boolean;
  error?: string;
};

export type DownloadSourceLatencyMap = Partial<Record<DownloadSourceId, DownloadSourceLatencyInfo>>;

type BackendLatencyItem = {
  source?: string;
  latencyMs?: number;
  reachable?: boolean;
  probedHost?: string;
  viaProxy?: boolean;
  error?: string;
};

type BackendLatencyReport = {
  items?: BackendLatencyItem[];
  fastestSource?: string;
  activeSource?: string;
  autoSwitched?: boolean;
  manual?: boolean;
};

type StoreSnapshot = {
  latencies: DownloadSourceLatencyMap;
  probing: boolean;
  lastCheckedAt: number;
};

let currentSnapshot: StoreSnapshot = {
  latencies: {},
  probing: false,
  lastCheckedAt: 0,
};
let inFlightProbe: Promise<void> | null = null;
let cacheGeneration = 0;
const listeners = new Set<() => void>();

const emitSnapshot = (): void => {
  for (const listener of listeners) {
    listener();
  }
};

export const invalidateDownloadSourceLatencies = (): void => {
  cacheGeneration += 1;
  currentSnapshot = {
    latencies: {},
    probing: false,
    lastCheckedAt: 0,
  };
  inFlightProbe = null;
  emitSnapshot();
};

export const resetDownloadSourceLatencyStoreForTest = (): void => {
  invalidateDownloadSourceLatencies();
};

const parseLatencyMap = (items: BackendLatencyItem[] | undefined): DownloadSourceLatencyMap => {
  const next: DownloadSourceLatencyMap = {};
  if (!Array.isArray(items)) return next;
  for (const item of items) {
    const rawSource = String(item?.source || '').trim().toLowerCase();
    if (rawSource !== 'aliyun' && rawSource !== 'bero' && rawSource !== 'github') {
      continue;
    }
    const source = rawSource as DownloadSourceId;
    const rawLatency = Number(item?.latencyMs);
    next[source] = {
      source,
      latencyMs: Number.isFinite(rawLatency) ? Math.trunc(rawLatency) : -1,
      reachable: Boolean(item?.reachable),
      probedHost: item?.probedHost ? String(item.probedHost) : undefined,
      viaProxy: Boolean(item?.viaProxy),
      error: item?.error ? String(item.error) : undefined,
    };
  }
  return next;
};

export const DOWNLOAD_SOURCE_LATENCY_TTL_MS = 2 * 60 * 1000;

export const probeDownloadSourceLatencies = async (force = false): Promise<void> => {
  const backendApp = (window as any).go?.app?.App;
  if (typeof backendApp?.ProbeDownloadSourceLatencies !== 'function') {
    return;
  }
  if (
    !force &&
    currentSnapshot.lastCheckedAt > 0 &&
    Date.now() - currentSnapshot.lastCheckedAt < DOWNLOAD_SOURCE_LATENCY_TTL_MS
  ) {
    return;
  }
  if (inFlightProbe) {
    return inFlightProbe;
  }

  const generation = cacheGeneration;
  currentSnapshot = { ...currentSnapshot, probing: true };
  emitSnapshot();

  const probePromise = (async () => {
    try {
      const report = (await backendApp.ProbeDownloadSourceLatencies(force)) as BackendLatencyReport | undefined;
      if (generation !== cacheGeneration) {
        return;
      }
      const nextMap = parseLatencyMap(report?.items);
      currentSnapshot = {
        latencies: nextMap,
        probing: false,
        lastCheckedAt: Date.now(),
      };
      if (report?.autoSwitched && report?.activeSource) {
        notifyDownloadSourceChanged(normalizeDownloadSource(report.activeSource));
      }
    } catch {
      if (generation !== cacheGeneration) {
        return;
      }
      currentSnapshot = { ...currentSnapshot, probing: false };
    } finally {
      if (generation === cacheGeneration) {
        inFlightProbe = null;
        emitSnapshot();
      }
    }
  })();

  inFlightProbe = probePromise;
  return probePromise;
};

export const useDownloadSourceLatencies = (enabled = true) => {
  const [snapshot, setSnapshot] = useState<StoreSnapshot>(currentSnapshot);

  useEffect(() => {
    const handleUpdate = () => setSnapshot(currentSnapshot);
    listeners.add(handleUpdate);
    setSnapshot(currentSnapshot);
    return () => {
      listeners.delete(handleUpdate);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (currentSnapshot.lastCheckedAt === 0 && !currentSnapshot.probing) {
      void probeDownloadSourceLatencies(false);
    }
  }, [enabled]);

  return {
    latencies: snapshot.latencies,
    probing: snapshot.probing,
    refresh: (force = false) => probeDownloadSourceLatencies(force),
  };
};
