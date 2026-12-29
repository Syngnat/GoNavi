import { describe, expect, it } from 'vitest';
import {
    buildRedisValueSummary,
    countTextLines,
    detectSharedFieldPrefix,
    estimateRedisKeyByteSize,
    formatByteSize,
    formatCollapsedPrefixBadge,
    formatPrefixPillPreview,
    getUtf8ByteLength,
} from './redisFieldInspectorUtils';

describe('redisFieldInspectorUtils', () => {
    it('detects shared prefixes for long Java-style Hash fields and aligns to delimiter', () => {
        const prefix = detectSharedFieldPrefix([
            '"L66661_612e418617f84a8_10001"',
            '"L66661_612e418617f84a8_10002"',
            '"L66661_612e418617f84a8_10009"',
        ]);

        expect(prefix).toBe('"L66661_612e418617f84a8_');
        expect(formatCollapsedPrefixBadge(prefix)).toBe('…f84a8_');
        expect(formatPrefixPillPreview(prefix, 20)).toBe('"L66661_612e418617f…');
    });

    it('returns empty string when fewer than 2 fields or shared prefix is too short', () => {
        expect(detectSharedFieldPrefix(['"L66661_612e418617f84a8_10001"'])).toBe('');
        expect(detectSharedFieldPrefix(['user:1', 'user:2'])).toBe('');
        expect(detectSharedFieldPrefix(['alpha_one', 'beta_two'])).toBe('');
    });

    it('never strips an entire field into an empty suffix even when identical keys appear', () => {
        expect(detectSharedFieldPrefix(['same_long_field_name', 'same_long_field_name'])).toBe('same_long_field_');
    });

    it('extracts short Java @class name and top scalar fields in semantic JSON summary', () => {
        const raw = JSON.stringify({
            '@class': 'com.mkefu.bean.cache.DialogueCacheInfoCompatible',
            agentId: 'kf_204',
            status: 'ACTIVE',
            unreadCount: 3,
            ignoredExtra: 'extra',
        });

        const parsed = buildRedisValueSummary(raw, raw, true, false);
        expect(parsed.className).toBe('DialogueCacheInfoCompatible');
        expect(parsed.summary).toContain('agentId: "kf_204"');
        expect(parsed.summary).toContain('status: "ACTIVE"');
        expect(parsed.summary).toContain('unreadCount: 3');
        expect(parsed.summary).not.toContain('ignoredExtra');
    });

    it('summarizes plain JSON objects, arrays, binary strings, and plain text cleanly', () => {
        expect(buildRedisValueSummary('{"k":1,"ok":true}', '{"k":1,"ok":true}', true, false)).toEqual({
            summary: 'k: 1 · ok: true',
        });
        expect(buildRedisValueSummary('[1,2,3]', '[1,2,3]', true, false)).toEqual({
            summary: '[3] 1, 2, 3',
        });
        expect(buildRedisValueSummary('\x00\x01', '00 01', false, true)).toEqual({
            summary: '00 01',
        });
        expect(buildRedisValueSummary('hello\n  world', 'hello\n  world', false, false)).toEqual({
            summary: 'hello world',
        });
    });

    it('computes UTF-8 byte lengths, human-readable sizes, line counts, and key estimates', () => {
        expect(getUtf8ByteLength('abc')).toBe(3);
        expect(getUtf8ByteLength('你好')).toBe(6);
        expect(formatByteSize(512)).toBe('512 B');
        expect(formatByteSize(1536)).toBe('1.5 KB');
        expect(formatByteSize(2 * 1024 * 1024)).toBe('2.00 MB');
        expect(countTextLines('')).toBe(1);
        expect(countTextLines('a\nb\nc')).toBe(3);

        expect(
            estimateRedisKeyByteSize({
                type: 'hash',
                ttl: -1,
                length: 2,
                value: { f1: 'hello', f2: 'world' },
            }),
        ).toBe(14);
    });
});
