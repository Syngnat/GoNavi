import { sourceMarketAPI } from '../../pluginMarket/sourceApi';
import type { MarketPlugin, MarketRating, MarketSource } from '../../pluginMarket/types';

export interface CachedMarketPluginDetail {
  plugin: MarketPlugin;
  ratings?: MarketRating[];
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 64;
const PREFETCH_DELAY_MS = 80;

const detailCache = new Map<string, CachedMarketPluginDetail>();
const inFlightPrefetches = new Map<string, Promise<void>>();
const keyInvalidationEpochs = new Map<string, number>();
let cacheEpoch = 0;
let clearEpoch = 0;
let activePrefetchCount = 0;
let prefetchTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

function isPrefetchEpochCurrent(key: string, startedEpoch: number): boolean {
  if (startedEpoch < clearEpoch) return false;
  return startedEpoch >= (keyInvalidationEpochs.get(key) ?? 0);
}

export function marketDetailCacheKey(sourceId: string, pluginId: string): string {
  return `${sourceId}:${pluginId}`;
}

export function peekCachedMarketDetail(
  sourceId: string | undefined,
  pluginId: string,
): CachedMarketPluginDetail | null {
  if (!sourceId || !pluginId) return null;
  const key = marketDetailCacheKey(sourceId, pluginId);
  const entry = detailCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    detailCache.delete(key);
    return null;
  }
  return entry;
}

export function writeCachedMarketDetail(
  sourceId: string | undefined,
  plugin: MarketPlugin,
  ratings?: MarketRating[],
): void {
  if (!sourceId || !plugin.id) return;
  const key = marketDetailCacheKey(sourceId, plugin.id);
  const existing = detailCache.get(key);
  if (detailCache.has(key)) detailCache.delete(key);
  detailCache.set(key, {
    plugin,
    ratings: ratings ?? existing?.ratings,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
  while (detailCache.size > MAX_CACHE_ENTRIES) {
    const oldest = detailCache.keys().next().value;
    if (oldest === undefined) break;
    detailCache.delete(oldest);
  }
}

export function invalidateCachedMarketDetail(sourceId: string | undefined, pluginId: string): void {
  if (!sourceId || !pluginId) return;
  const key = marketDetailCacheKey(sourceId, pluginId);
  cacheEpoch += 1;
  keyInvalidationEpochs.set(key, cacheEpoch);
  detailCache.delete(key);
  inFlightPrefetches.delete(key);
}

export function cancelScheduledMarketDetailPrefetch(): void {
  if (prefetchTimer !== null) {
    globalThis.clearTimeout(prefetchTimer);
    prefetchTimer = null;
  }
}

export function clearPluginHubDetailCache(): void {
  cacheEpoch += 1;
  clearEpoch = cacheEpoch;
  keyInvalidationEpochs.clear();
  detailCache.clear();
  inFlightPrefetches.clear();
  cancelScheduledMarketDetailPrefetch();
}

export function schedulePrefetchMarketDetail(source: MarketSource, pluginId: string): void {
  if (!source.sourceId || !pluginId) return;
  if (peekCachedMarketDetail(source.sourceId, pluginId)) return;
  const key = marketDetailCacheKey(source.sourceId, pluginId);
  if (inFlightPrefetches.has(key)) return;
  cancelScheduledMarketDetailPrefetch();
  const scheduledEpoch = cacheEpoch;
  prefetchTimer = globalThis.setTimeout(() => {
    prefetchTimer = null;
    if (!isPrefetchEpochCurrent(key, scheduledEpoch)) return;
    if (peekCachedMarketDetail(source.sourceId, pluginId) || inFlightPrefetches.has(key)) return;
    const startedEpoch = cacheEpoch;
    const client = sourceMarketAPI(source.sourceId);
    activePrefetchCount += 1;
    const task = Promise.allSettled([client.detail(pluginId), client.ratings(pluginId)])
      .then(([detailResult, ratingsResult]) => {
        if (!isPrefetchEpochCurrent(key, startedEpoch)) return;
        if (detailResult.status === 'fulfilled' && detailResult.value.sourceId === source.sourceId) {
          writeCachedMarketDetail(
            source.sourceId,
            detailResult.value,
            ratingsResult.status === 'fulfilled' ? ratingsResult.value : undefined,
          );
        }
      })
      .catch(() => undefined)
      .finally(() => {
        activePrefetchCount = Math.max(0, activePrefetchCount - 1);
        if (isPrefetchEpochCurrent(key, startedEpoch) && inFlightPrefetches.get(key) === task) {
          inFlightPrefetches.delete(key);
        }
        if (activePrefetchCount === 0 && keyInvalidationEpochs.size > MAX_CACHE_ENTRIES) {
          keyInvalidationEpochs.clear();
        }
      });
    inFlightPrefetches.set(key, task);
  }, PREFETCH_DELAY_MS);
}
