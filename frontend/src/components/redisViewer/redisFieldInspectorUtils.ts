import type { RedisValue, StreamEntry } from '../../types';

const SHARED_PREFIX_MIN_LENGTH = 8;
const SHARED_PREFIX_DELIMITERS = ['_', ':', '-', '/', '.'];
const SHARED_PREFIX_BADGE_TAIL_LENGTH = 6;
const SUMMARY_MAX_LENGTH = 140;
const SUMMARY_MAX_FIELDS = 3;
const MAX_SUMMARY_JSON_PARSE_LENGTH = 32_768;

// Zero-allocation UTF-8 byte length calculation matching TextEncoder semantics (including surrogate pairs and lone surrogates -> U+FFFD).
export const getUtf8ByteLength = (text: string): number => {
    if (!text) return 0;
    let bytes = 0;
    const len = text.length;
    for (let i = 0; i < len; i += 1) {
        const code = text.charCodeAt(i);
        if (code <= 0x7f) {
            bytes += 1;
        } else if (code <= 0x7ff) {
            bytes += 2;
        } else if (code >= 0xd800 && code <= 0xdbff) {
            if (i + 1 < len) {
                const next = text.charCodeAt(i + 1);
                if (next >= 0xdc00 && next <= 0xdfff) {
                    bytes += 4;
                    i += 1;
                    continue;
                }
            }
            bytes += 3;
        } else {
            bytes += 3;
        }
    }
    return bytes;
};

export const formatByteSize = (bytes: number): string => {
    const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    if (safeBytes < 1024) return `${Math.round(safeBytes)} B`;
    if (safeBytes < 1024 * 1024) return `${(safeBytes / 1024).toFixed(1)} KB`;
    return `${(safeBytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const estimateRedisKeyByteSize = (keyValue: RedisValue | null): number => {
    if (!keyValue || keyValue.value == null) return 0;
    if (keyValue.type === 'string') {
        return getUtf8ByteLength(String(keyValue.value));
    }
    if (keyValue.type === 'hash' && typeof keyValue.value === 'object' && !Array.isArray(keyValue.value)) {
        let total = 0;
        for (const [field, val] of Object.entries(keyValue.value as Record<string, string>)) {
            total += getUtf8ByteLength(field) + getUtf8ByteLength(String(val ?? ''));
        }
        return total;
    }
    if ((keyValue.type === 'list' || keyValue.type === 'set') && Array.isArray(keyValue.value)) {
        return (keyValue.value as string[]).reduce((sum, item) => sum + getUtf8ByteLength(String(item ?? '')), 0);
    }
    if (keyValue.type === 'zset' && Array.isArray(keyValue.value)) {
        return (keyValue.value as Array<{ member: string; score: number }>).reduce(
            (sum, item) => sum + getUtf8ByteLength(String(item.member ?? '')) + 8,
            0,
        );
    }
    if (keyValue.type === 'stream' && Array.isArray(keyValue.value)) {
        return (keyValue.value as StreamEntry[]).reduce((sum, entry) => {
            let entryBytes = getUtf8ByteLength(entry.id || '');
            Object.entries(entry.fields || {}).forEach(([k, v]) => {
                entryBytes += getUtf8ByteLength(k) + getUtf8ByteLength(String(v ?? ''));
            });
            return sum + entryBytes;
        }, 0);
    }
    return 0;
};

export const detectSharedFieldPrefix = (fields: readonly string[]): string => {
    if (fields.length < 2) return '';
    let prefix = fields[0] ?? '';
    for (let i = 1; i < fields.length; i += 1) {
        const current = fields[i] ?? '';
        let cursor = 0;
        const limit = Math.min(prefix.length, current.length);
        while (cursor < limit && prefix.charCodeAt(cursor) === current.charCodeAt(cursor)) {
            cursor += 1;
        }
        prefix = prefix.slice(0, cursor);
        if (prefix.length < SHARED_PREFIX_MIN_LENGTH) return '';
    }

    // Do not strip an entire field into an empty suffix.
    const minFieldLength = fields.reduce((minLen, item) => Math.min(minLen, item.length), Number.POSITIVE_INFINITY);
    if (prefix.length >= minFieldLength) {
        prefix = prefix.slice(0, Math.max(0, minFieldLength - 1));
    }
    if (prefix.length < SHARED_PREFIX_MIN_LENGTH) return '';

    // Align to the rightmost delimiter when it still keeps a meaningful shared prefix.
    let alignedEnd = -1;
    for (const delimiter of SHARED_PREFIX_DELIMITERS) {
        const idx = prefix.lastIndexOf(delimiter);
        if (idx >= SHARED_PREFIX_MIN_LENGTH - 1 && idx + 1 > alignedEnd) {
            alignedEnd = idx + 1;
        }
    }
    if (alignedEnd >= SHARED_PREFIX_MIN_LENGTH) {
        prefix = prefix.slice(0, alignedEnd);
    }
    if (prefix.length < SHARED_PREFIX_MIN_LENGTH) return '';

    const hasDistinctSuffix = fields.some((field) => field.slice(prefix.length).length > 0);
    return hasDistinctSuffix ? prefix : '';
};

export const formatCollapsedPrefixBadge = (prefix: string): string => {
    if (!prefix) return '';
    const cleaned = prefix.startsWith('"') && prefix.length > SHARED_PREFIX_BADGE_TAIL_LENGTH + 1
        ? prefix.slice(1)
        : prefix;
    if (cleaned.length <= SHARED_PREFIX_BADGE_TAIL_LENGTH + 1) return cleaned;
    return `…${cleaned.slice(-SHARED_PREFIX_BADGE_TAIL_LENGTH)}`;
};

export const formatPrefixPillPreview = (prefix: string, maxLength = 26): string => {
    if (prefix.length <= maxLength) return prefix;
    return `${prefix.slice(0, maxLength - 1)}…`;
};

const shortenJavaClassName = (rawClassName: string): string => {
    const trimmed = rawClassName.trim();
    if (!trimmed) return '';
    const parts = trimmed.split('.');
    return parts[parts.length - 1] || trimmed;
};

const formatInlineScalar = (value: unknown): string => {
    if (value === null) return 'null';
    if (typeof value === 'boolean' || typeof value === 'number') return String(value);
    if (typeof value === 'string') {
        const compact = value.replace(/\s+/g, ' ').trim();
        const clipped = compact.length > 24 ? `${compact.slice(0, 23)}…` : compact;
        return `"${clipped}"`;
    }
    if (Array.isArray(value)) return `[${value.length}]`;
    if (typeof value === 'object') {
        const keyCount = Object.keys(value as Record<string, unknown>).length;
        return `{${keyCount}}`;
    }
    return String(value);
};

export interface RedisValueSummary {
    className?: string;
    summary: string;
}

const isWhitespaceCharCode = (code: number): boolean => (
    code === 32
    || code === 9
    || code === 10
    || code === 13
    || code === 11
    || code === 12
    || code === 160
);

// Single-pass bounded whitespace collapse so multi-MB values never allocate regex copies.
const collapseWhitespace = (text: string): string => {
    if (!text) return '';
    const chars: string[] = [];
    let pendingSpace = false;
    let started = false;
    let truncated = false;
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (isWhitespaceCharCode(code)) {
            if (started) pendingSpace = true;
            continue;
        }
        if (pendingSpace) {
            if (chars.length >= SUMMARY_MAX_LENGTH) {
                truncated = true;
                break;
            }
            chars.push(' ');
            pendingSpace = false;
        }
        if (chars.length >= SUMMARY_MAX_LENGTH) {
            truncated = true;
            break;
        }
        chars.push(text[i]);
        started = true;
    }
    if (!truncated) {
        return chars.join('');
    }
    return `${chars.slice(0, SUMMARY_MAX_LENGTH - 1).join('')}…`;
};

export const buildRedisObjectSummary = (record: Record<string, unknown>): RedisValueSummary => {
    const rawClass = typeof record['@class'] === 'string'
        ? record['@class']
        : typeof record['@type'] === 'string'
            ? record['@type']
            : '';
    const className = rawClass ? shortenJavaClassName(rawClass) : undefined;
    const pairs: string[] = [];
    for (const [key, val] of Object.entries(record)) {
        if (key === '@class' || key === '@type') continue;
        if (val === undefined) continue;
        pairs.push(`${key}: ${formatInlineScalar(val)}`);
        if (pairs.length >= SUMMARY_MAX_FIELDS) break;
    }
    if (pairs.length > 0) {
        return { className, summary: pairs.join(' · ') };
    }
    if (className) {
        return { className, summary: '{}' };
    }
    return { summary: '{}' };
};

export const buildRedisValueSummary = (
    rawValue: string,
    displayValue: string,
    isJson: boolean,
    isBinary: boolean,
): RedisValueSummary => {
    if (isBinary) {
        return { summary: collapseWhitespace(displayValue) };
    }
    if (isJson) {
        if (rawValue.length > MAX_SUMMARY_JSON_PARSE_LENGTH) {
            const head = rawValue.slice(0, 512);
            const classMatch = head.match(/"@(?:class|type)"\s*:\s*"([^"]+)"/);
            const className = classMatch?.[1] ? shortenJavaClassName(classMatch[1]) : undefined;
            return {
                ...(className ? { className } : {}),
                summary: collapseWhitespace(displayValue),
            };
        }
        try {
            const parsed: unknown = JSON.parse(rawValue);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const record = parsed as Record<string, unknown>;
                const objectSummary = buildRedisObjectSummary(record);
                if (objectSummary.summary !== '{}' || objectSummary.className) {
                    return objectSummary;
                }
            } else if (Array.isArray(parsed)) {
                const previewItems = parsed.slice(0, 3).map(formatInlineScalar).join(', ');
                const suffix = parsed.length > 3 ? ', …' : '';
                return { summary: `[${parsed.length}] ${previewItems}${suffix}`.trim() };
            }
        } catch {
            // Fall through to compact plain text summary.
        }
    }
    return { summary: collapseWhitespace(displayValue) };
};

export const countTextLines = (text: string): number => {
    if (!text) return 1;
    let lines = 1;
    for (let i = 0; i < text.length; i += 1) {
        if (text.charCodeAt(i) === 10) lines += 1;
    }
    return lines;
};
