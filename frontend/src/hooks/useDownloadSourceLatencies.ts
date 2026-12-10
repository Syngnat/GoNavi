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
  error?: string;
};

export type DownloadSourceLatencyMap = Partial<Record<DownloadSourceId, DownloadSourceLatencyInfo>>;

type BackendLatencyItem = {
  source?: string;
  latencyMs?: number;
  reachable?: boolean;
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
const listeners = new Set<() => void>();

const emitSnapshot = (): void => {
  for (const listener of listeners) {
    listener();
  }
};

export const resetDownloadSourceLatencyStoreForTest = (): void => {
  currentSnapshot = {
    latencies: {},
    probing: false,
    lastCheckedAt: 0,
  };
  inFlightProbe = null;
  emitSnapshot();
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

  currentSnapshot = { ...currentSnapshot, probing: true };
  emitSnapshot();

  inFlightProbe = (async () => {
    try {
      const report = (await backendApp.ProbeDownloadSourceLatencies(force)) as BackendLatencyReport | undefined;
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
      currentSnapshot = { ...currentSnapshot, probing: false };
    } finally {
      inFlightProbe = null;
      emitSnapshot();
    }
  })();

  return inFlightProbe;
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
