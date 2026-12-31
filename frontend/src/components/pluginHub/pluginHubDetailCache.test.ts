import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketPlugin, MarketRating, MarketSource } from '../../pluginMarket/types';

const apiMocks = vi.hoisted(() => ({
  detail: vi.fn<(pluginId: string) => Promise<MarketPlugin>>(),
  ratings: vi.fn<(pluginId: string) => Promise<MarketRating[]>>(),
}));

vi.mock('../../pluginMarket/sourceApi', () => ({
  sourceMarketAPI: () => ({
    detail: apiMocks.detail,
    ratings: apiMocks.ratings,
  }),
}));

import {
  cancelScheduledMarketDetailPrefetch,
  clearPluginHubDetailCache,
  invalidateCachedMarketDetail,
  peekCachedMarketDetail,
  schedulePrefetchMarketDetail,
} from './pluginHubDetailCache';

const source: MarketSource = {
  sourceId: 'a'.repeat(64),
  baseUrl: 'https://plugin.gonavi.org',
  trustedOfficial: true,
  enabled: true,
};

function makePlugin(id: string, version: string): MarketPlugin {
  return {
    id,
    name: id,
    description: `${id} v${version}`,
    author: 'GoNavi',
    publisherId: 'com.gonavi',
    official: true,
    version,
    platforms: ['darwin/arm64'],
    ratingAverage: 5,
    ratingCount: 1,
    downloadCount: 10,
    updatedAt: '2026-12-31T09:00:00Z',
    sourceId: source.sourceId,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

describe('pluginHubDetailCache prefetch & epoch fencing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    clearPluginHubDetailCache();
  });

  afterEach(() => {
    clearPluginHubDetailCache();
    vi.useRealTimers();
  });

  it('fences stale in-flight prefetch on invalidateCachedMarketDetail and preserves newer prefetch slot', async () => {
    const staleDetail = deferred<MarketPlugin>();
    const staleRatings = deferred<MarketRating[]>();
    const freshDetail = deferred<MarketPlugin>();
    const freshRatings = deferred<MarketRating[]>();

    apiMocks.detail
      .mockImplementationOnce(() => staleDetail.promise)
      .mockImplementationOnce(() => freshDetail.promise);
    apiMocks.ratings
      .mockImplementationOnce(() => staleRatings.promise)
      .mockImplementationOnce(() => freshRatings.promise);

    schedulePrefetchMarketDetail(source, 'com.gonavi.demo');
    vi.advanceTimersByTime(80);
    expect(apiMocks.detail).toHaveBeenCalledTimes(1);

    // Invalidate while the first prefetch is still in flight.
    invalidateCachedMarketDetail(source.sourceId, 'com.gonavi.demo');

    // Start a fresh prefetch after invalidation.
    schedulePrefetchMarketDetail(source, 'com.gonavi.demo');
    vi.advanceTimersByTime(80);
    expect(apiMocks.detail).toHaveBeenCalledTimes(2);

    // Stale response resolves first: must NOT write to cache or delete the new in-flight slot.
    staleDetail.resolve(makePlugin('com.gonavi.demo', '1.0.0'));
    staleRatings.resolve([]);
    await flushMicrotasks();
    expect(peekCachedMarketDetail(source.sourceId, 'com.gonavi.demo')).toBeNull();

    // Another hover while fresh prefetch is still in flight must reuse the in-flight slot (not issue a 3rd call).
    schedulePrefetchMarketDetail(source, 'com.gonavi.demo');
    vi.advanceTimersByTime(80);
    expect(apiMocks.detail).toHaveBeenCalledTimes(2);

    // Fresh response resolves and populates the cache.
    freshDetail.resolve(makePlugin('com.gonavi.demo', '2.0.0'));
    freshRatings.resolve([]);
    await flushMicrotasks();
    expect(peekCachedMarketDetail(source.sourceId, 'com.gonavi.demo')?.plugin.version).toBe('2.0.0');
  });

  it('fences stale in-flight prefetch on clearPluginHubDetailCache', async () => {
    const staleDetail = deferred<MarketPlugin>();
    const staleRatings = deferred<MarketRating[]>();
    apiMocks.detail.mockReturnValueOnce(staleDetail.promise);
    apiMocks.ratings.mockReturnValueOnce(staleRatings.promise);

    schedulePrefetchMarketDetail(source, 'com.gonavi.clear-test');
    vi.advanceTimersByTime(80);
    clearPluginHubDetailCache();

    staleDetail.resolve(makePlugin('com.gonavi.clear-test', '1.0.0'));
    staleRatings.resolve([]);
    await flushMicrotasks();

    expect(peekCachedMarketDetail(source.sourceId, 'com.gonavi.clear-test')).toBeNull();
  });

  it('keeps unrelated in-flight keys valid when invalidating another plugin', async () => {
    const otherDetail = deferred<MarketPlugin>();
    const otherRatings = deferred<MarketRating[]>();
    apiMocks.detail.mockReturnValueOnce(otherDetail.promise);
    apiMocks.ratings.mockReturnValueOnce(otherRatings.promise);

    schedulePrefetchMarketDetail(source, 'com.gonavi.other');
    vi.advanceTimersByTime(80);

    invalidateCachedMarketDetail(source.sourceId, 'com.gonavi.different');

    otherDetail.resolve(makePlugin('com.gonavi.other', '1.2.0'));
    otherRatings.resolve([]);
    await flushMicrotasks();

    expect(peekCachedMarketDetail(source.sourceId, 'com.gonavi.other')?.plugin.version).toBe('1.2.0');
  });

  it('cancels a pending delayed prefetch when cancelScheduledMarketDetailPrefetch is called', () => {
    apiMocks.detail.mockResolvedValue(makePlugin('com.gonavi.cancel', '1.0.0'));
    apiMocks.ratings.mockResolvedValue([]);

    schedulePrefetchMarketDetail(source, 'com.gonavi.cancel');
    vi.advanceTimersByTime(40);
    cancelScheduledMarketDetailPrefetch();
    vi.advanceTimersByTime(100);

    expect(apiMocks.detail).not.toHaveBeenCalled();
    expect(apiMocks.ratings).not.toHaveBeenCalled();
  });

  it('skips a scheduled timer that was invalidated before the debounce delay elapsed', () => {
    apiMocks.detail.mockResolvedValue(makePlugin('com.gonavi.debounced', '1.0.0'));
    apiMocks.ratings.mockResolvedValue([]);

    schedulePrefetchMarketDetail(source, 'com.gonavi.debounced');
    vi.advanceTimersByTime(40);
    invalidateCachedMarketDetail(source.sourceId, 'com.gonavi.debounced');
    vi.advanceTimersByTime(100);

    expect(apiMocks.detail).not.toHaveBeenCalled();
  });
});
