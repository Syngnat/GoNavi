import { afterEach, describe, expect, it } from 'vitest';

import {
    clearRedisValueFormatCache,
    formatRedisValueCached,
    getRedisValueFormatCacheStats,
} from './redisValueFormatter';
import { reclaimFrontendMemoryOnIdle } from '../../utils/frontendIdleMemoryReclaim';

describe('redisValueFormatter cache byte budget and idle reclaim', () => {
    afterEach(() => {
        clearRedisValueFormatCache();
    });

    it('caps total cached characters to stay within memory budget and evicts oldest entries first', () => {
        clearRedisValueFormatCache();
        const chunk = 'a'.repeat(120_000);
        const firstValue = `0:${chunk}`;
        const lastValue = `39:${chunk}`;

        const firstCached = formatRedisValueCached(firstValue, 'text');
        for (let i = 1; i < 39; i += 1) {
            formatRedisValueCached(`${i}:${chunk}`, 'text');
        }
        const lastCached = formatRedisValueCached(lastValue, 'text');

        const stats = getRedisValueFormatCacheStats();
        expect(stats.entries).toBeGreaterThan(0);
        expect(stats.entries).toBeLessThan(40);
        expect(stats.totalChars).toBeLessThanOrEqual(3_000_000);

        // Newest entry remains a cache hit (identical object reference), while oldest entry was evicted.
        expect(formatRedisValueCached(lastValue, 'text')).toBe(lastCached);
        expect(formatRedisValueCached(firstValue, 'text')).not.toBe(firstCached);
    });

    it('skips caching oversized formatted outputs and clears cache on idle reclaim', () => {
        clearRedisValueFormatCache();
        // 150K chars in HEX view expands to >450K display chars, exceeding per-entry cap.
        formatRedisValueCached('z'.repeat(150_000), 'hex');
        expect(getRedisValueFormatCacheStats().entries).toBe(0);

        formatRedisValueCached('{"ok":true}', 'auto');
        expect(getRedisValueFormatCacheStats().entries).toBe(1);

        reclaimFrontendMemoryOnIdle({ deep: false });
        expect(getRedisValueFormatCacheStats()).toEqual({ entries: 0, totalChars: 0 });
    });
});
