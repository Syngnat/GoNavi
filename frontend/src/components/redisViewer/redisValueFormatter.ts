import {
    toHexDisplay,
    decodeRedisUtf8Value,
    formatRedisStringValue,
} from '../../utils/redisValueDisplay';
import type { RedisViewerStateApi } from './useRedisViewerState';

export interface FormattedRedisValue {
    displayValue: string;
    isBinary: boolean;
    isJson: boolean;
    encoding: string;
}

export interface CreateRedisValueFormatterInput {
    viewMode: RedisViewerStateApi['viewMode'];
}

interface CachedFormatEntry {
    value: FormattedRedisValue;
    charCost: number;
}

const MAX_FORMAT_CACHE_ENTRIES = 160;
const MAX_CACHEABLE_VALUE_LENGTH = 200_000;
const MAX_CACHEABLE_ENTRY_CHARS = 400_000;
// Cap total retained UTF-16 characters to ~6 MB (3M chars * 2 bytes) so large Redis values never bloat WebKit memory.
const MAX_FORMAT_CACHE_TOTAL_CHARS = 3_000_000;

const formatCache = new Map<string, CachedFormatEntry>();
let formatCacheTotalChars = 0;
let lastOversizedEntry: {
    viewMode: RedisViewerStateApi['viewMode'];
    rawValue: string;
    value: FormattedRedisValue;
} | null = null;

const evictOldestFormatCacheEntry = (): boolean => {
    const oldest = formatCache.entries().next().value as [string, CachedFormatEntry] | undefined;
    if (!oldest) return false;
    formatCache.delete(oldest[0]);
    formatCacheTotalChars = Math.max(0, formatCacheTotalChars - oldest[1].charCost);
    return true;
};

export const clearRedisValueFormatCache = (): number => {
    const count = formatCache.size + (lastOversizedEntry ? 1 : 0);
    formatCache.clear();
    formatCacheTotalChars = 0;
    lastOversizedEntry = null;
    return count;
};

export const getRedisValueFormatCacheStats = (): { entries: number; totalChars: number } => ({
    entries: formatCache.size,
    totalChars: formatCacheTotalChars,
});

const formatUncached = (
    value: string,
    viewMode: RedisViewerStateApi['viewMode'],
): FormattedRedisValue => {
    if (viewMode === 'hex') {
        return { displayValue: toHexDisplay(value), isBinary: true, isJson: false, encoding: 'HEX' };
    }

    if (viewMode === 'text') {
        return { displayValue: value, isBinary: false, isJson: false, encoding: 'Text' };
    }

    if (viewMode === 'utf8') {
        return { displayValue: decodeRedisUtf8Value(value), isBinary: false, isJson: false, encoding: 'UTF-8' };
    }

    return formatRedisStringValue(value);
};

export const formatRedisValueCached = (
    value: string,
    viewMode: RedisViewerStateApi['viewMode'],
): FormattedRedisValue => {
    if (
        lastOversizedEntry
        && lastOversizedEntry.viewMode === viewMode
        && lastOversizedEntry.rawValue === value
    ) {
        return lastOversizedEntry.value;
    }
    if (value.length > MAX_CACHEABLE_VALUE_LENGTH) {
        const computed = formatUncached(value, viewMode);
        lastOversizedEntry = { viewMode, rawValue: value, value: computed };
        return computed;
    }
    const cacheKey = `${viewMode}\u0000${value}`;
    const hit = formatCache.get(cacheKey);
    if (hit) {
        formatCache.delete(cacheKey);
        formatCache.set(cacheKey, hit);
        return hit.value;
    }
    const computed = formatUncached(value, viewMode);
    const charCost = cacheKey.length + computed.displayValue.length;
    if (charCost > MAX_CACHEABLE_ENTRY_CHARS) {
        lastOversizedEntry = { viewMode, rawValue: value, value: computed };
        return computed;
    }
    while (
        formatCache.size >= MAX_FORMAT_CACHE_ENTRIES
        || (formatCache.size > 0 && formatCacheTotalChars + charCost > MAX_FORMAT_CACHE_TOTAL_CHARS)
    ) {
        if (!evictOldestFormatCacheEntry()) break;
    }
    formatCache.set(cacheKey, { value: computed, charCost });
    formatCacheTotalChars += charCost;
    return computed;
};

export const createRedisValueFormatter = ({ viewMode }: CreateRedisValueFormatterInput) => {
    const processValueForCurrentView = (value: string) => formatRedisValueCached(value, viewMode);
    return { processValueForCurrentView };
};

export type RedisValueFormatterApi = ReturnType<typeof createRedisValueFormatter>;
