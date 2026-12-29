import React, { useMemo, useRef, useState } from 'react';
import { Button, Input, Spin, message } from 'antd';
import { CopyOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import type { I18nParams } from '../../i18n';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import { RedisOverflowTooltip } from '../redisViewer/RedisInspectorControls';
import {
    buildRawInfoCopyText,
    formatBytes,
    formatCompactNumber,
    formatDurationUs,
    formatEpochTime,
    formatUptime,
    groupRedisInfoItems,
    type RedisClientEntry,
    type RedisCommandStatEntry,
    type RedisInfoCategory,
    type RedisSlowlogEntry,
} from './redisMonitorParsers';

const toProgressScaleTransform = (percent: number): string => {
    const ratio = Number.isFinite(percent)
        ? Math.min(1, Math.max(0, percent / 100))
        : 0;
    return `scaleX(${ratio})`;
};

interface DiagnosticPanelBaseProps {
    loading: boolean;
    error: string | null;
    onReload: () => void;
    tr: (key: string, params?: I18nParams) => string;
}

const copyWithFeedback = (text: string, tr: (key: string, params?: I18nParams) => string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(() => {
        message.success(tr('redis_monitor.diag.copied'));
    }).catch(() => undefined);
};

interface RedisSlowlogPanelProps extends DiagnosticPanelBaseProps {
    entries: RedisSlowlogEntry[];
    limit: 32 | 64 | 128;
    onLimitChange: (next: 32 | 64 | 128) => void;
}

const SLOWLOG_LIMITS: ReadonlyArray<32 | 64 | 128> = [32, 64, 128];

export const RedisSlowlogPanel: React.FC<RedisSlowlogPanelProps> = React.memo(({
    entries,
    limit,
    onLimitChange,
    loading,
    error,
    onReload,
    tr,
}) => {
    const [query, setQuery] = useState('');
    const limitGroupRef = useRef<HTMLDivElement>(null);
    const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (!needle) return entries;
        return entries.filter((item) => (
            item.command.toLowerCase().includes(needle)
            || item.clientAddr.toLowerCase().includes(needle)
            || item.clientName.toLowerCase().includes(needle)
        ));
    }, [entries, query]);

    return (
        <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-pane">
            <div className="gn-v2-redis-monitor-diag-toolbar">
                <Input
                    size="small"
                    allowClear
                    prefix={<SearchOutlined />}
                    className="gn-v2-redis-monitor-search"
                    placeholder={tr('redis_monitor.diag.filter_placeholder')}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                />
                <div className="gn-v2-redis-monitor-diag-actions">
                    <div ref={limitGroupRef} className="gn-v2-redis-monitor-seg-group" role="radiogroup" aria-label="Slowlog limit">
                        <GonaviSlidingActivePill
                            containerRef={limitGroupRef}
                            activeSelector=".gn-v2-redis-monitor-seg-btn.is-active"
                            deps={[limit]}
                            className="gn-redis-seg-active-pill"
                        />
                        {SLOWLOG_LIMITS.map((val) => (
                            <button
                                key={val}
                                type="button"
                                role="radio"
                                aria-checked={limit === val}
                                className={`gn-v2-redis-monitor-seg-btn${limit === val ? ' is-active' : ''}`}
                                onClick={() => onLimitChange(val)}
                            >
                                {val}
                            </button>
                        ))}
                    </div>
                    <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={onReload}>
                        {tr('redis_monitor.action.refresh_now')}
                    </Button>
                </div>
            </div>
            {error ? (
                <div className="gn-v2-redis-monitor-notice is-warn">
                    {tr('redis_monitor.diag.unavailable', { detail: error })}
                </div>
            ) : (
                <Spin spinning={loading}>
                    {filtered.length === 0 ? (
                        <div className="gn-v2-redis-monitor-empty">{tr('redis_monitor.slowlog.empty')}</div>
                    ) : (
                        <div className="gn-v2-redis-monitor-table-wrap">
                            <table className="gn-v2-redis-monitor-table">
                                <thead>
                                    <tr>
                                        <th style={{ width: 72 }}>ID</th>
                                        <th style={{ width: 96 }}>{tr('redis_monitor.slowlog.col_time')}</th>
                                        <th style={{ width: 108 }}>{tr('redis_monitor.slowlog.col_duration')}</th>
                                        <th>{tr('redis_monitor.slowlog.col_command')}</th>
                                        <th style={{ width: 170 }}>{tr('redis_monitor.slowlog.col_client')}</th>
                                        <th style={{ width: 44 }} />
                                    </tr>
                                </thead>
                                <tbody>
                                    {filtered.map((item) => {
                                        const severity = item.durationUs >= 50_000
                                            ? 'is-danger'
                                            : item.durationUs >= 10_000
                                                ? 'is-warn'
                                                : item.durationUs >= 1_000
                                                    ? 'is-accent'
                                                    : '';
                                        const clientLabel = item.clientName
                                            ? `${item.clientAddr} (${item.clientName})`
                                            : (item.clientAddr || '-');
                                        return (
                                            <tr key={`${item.id}-${item.timestamp}`}>
                                                <td className="is-mono">#{item.id}</td>
                                                <td className="is-mono">{formatEpochTime(item.timestamp)}</td>
                                                <td>
                                                    <span className={`gn-v2-redis-monitor-chip is-mono ${severity}`}>
                                                        {formatDurationUs(item.durationUs)}
                                                    </span>
                                                </td>
                                                <td className="gn-v2-redis-monitor-cmd-cell">
                                                    <RedisOverflowTooltip text={item.command} monospace>
                                                        <span className="gn-v2-redis-ellipsis-cell" data-redis-overflow-text="true">
                                                            {item.command}
                                                        </span>
                                                    </RedisOverflowTooltip>
                                                </td>
                                                <td className="is-mono">
                                                    <RedisOverflowTooltip text={clientLabel} monospace>
                                                        <span className="gn-v2-redis-ellipsis-cell" data-redis-overflow-text="true">
                                                            {clientLabel}
                                                        </span>
                                                    </RedisOverflowTooltip>
                                                </td>
                                                <td>
                                                    <Button
                                                        type="text"
                                                        size="small"
                                                        icon={<CopyOutlined />}
                                                        onClick={() => copyWithFeedback(item.command, tr)}
                                                    />
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Spin>
            )}
        </section>
    );
});

interface RedisCommandStatsPanelProps extends DiagnosticPanelBaseProps {
    entries: RedisCommandStatEntry[];
}

export const RedisCommandStatsPanel: React.FC<RedisCommandStatsPanelProps> = React.memo(({
    entries,
    loading,
    error,
    onReload,
    tr,
}) => {
    const [query, setQuery] = useState('');
    const [sortBy, setSortBy] = useState<'usec' | 'calls' | 'avg'>('usec');
    const sortGroupRef = useRef<HTMLDivElement>(null);

    const rows = useMemo(() => {
        const needle = query.trim().toLowerCase();
        const filtered = needle
            ? entries.filter((item) => item.command.toLowerCase().includes(needle))
            : entries;
        return [...filtered].sort((left, right) => {
            if (sortBy === 'calls') return right.calls - left.calls;
            if (sortBy === 'avg') return right.usecPerCall - left.usecPerCall;
            return right.usec - left.usec;
        });
    }, [entries, query, sortBy]);

    return (
        <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-pane">
            <div className="gn-v2-redis-monitor-diag-toolbar">
                <Input
                    size="small"
                    allowClear
                    prefix={<SearchOutlined />}
                    className="gn-v2-redis-monitor-search"
                    placeholder={tr('redis_monitor.diag.filter_placeholder')}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                />
                <div className="gn-v2-redis-monitor-diag-actions">
                    <div ref={sortGroupRef} className="gn-v2-redis-monitor-seg-group" role="radiogroup" aria-label="Sort command stats">
                        <GonaviSlidingActivePill
                            containerRef={sortGroupRef}
                            activeSelector=".gn-v2-redis-monitor-seg-btn.is-active"
                            deps={[sortBy]}
                            className="gn-redis-seg-active-pill"
                        />
                        <button
                            type="button"
                            role="radio"
                            aria-checked={sortBy === 'usec'}
                            className={`gn-v2-redis-monitor-seg-btn${sortBy === 'usec' ? ' is-active' : ''}`}
                            onClick={() => setSortBy('usec')}
                        >
                            {tr('redis_monitor.cmdstats.col_total_time')}
                        </button>
                        <button
                            type="button"
                            role="radio"
                            aria-checked={sortBy === 'calls'}
                            className={`gn-v2-redis-monitor-seg-btn${sortBy === 'calls' ? ' is-active' : ''}`}
                            onClick={() => setSortBy('calls')}
                        >
                            {tr('redis_monitor.cmdstats.col_calls')}
                        </button>
                        <button
                            type="button"
                            role="radio"
                            aria-checked={sortBy === 'avg'}
                            className={`gn-v2-redis-monitor-seg-btn${sortBy === 'avg' ? ' is-active' : ''}`}
                            onClick={() => setSortBy('avg')}
                        >
                            {tr('redis_monitor.cmdstats.col_avg_time')}
                        </button>
                    </div>
                    <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={onReload}>
                        {tr('redis_monitor.action.refresh_now')}
                    </Button>
                </div>
            </div>
            {error ? (
                <div className="gn-v2-redis-monitor-notice is-warn">
                    {tr('redis_monitor.diag.unavailable', { detail: error })}
                </div>
            ) : (
                <Spin spinning={loading}>
                    {rows.length === 0 ? (
                        <div className="gn-v2-redis-monitor-empty">{tr('redis_monitor.cmdstats.empty')}</div>
                    ) : (
                        <div className="gn-v2-redis-monitor-table-wrap">
                            <table className="gn-v2-redis-monitor-table">
                                <thead>
                                    <tr>
                                        <th>{tr('redis_monitor.cmdstats.col_command')}</th>
                                        <th style={{ width: 120 }}>{tr('redis_monitor.cmdstats.col_calls')}</th>
                                        <th style={{ width: 120 }}>{tr('redis_monitor.cmdstats.col_total_time')}</th>
                                        <th style={{ width: 120 }}>{tr('redis_monitor.cmdstats.col_avg_time')}</th>
                                        <th style={{ width: 200 }}>{tr('redis_monitor.cmdstats.col_share')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((item) => (
                                        <tr key={item.command}>
                                            <td className="is-mono is-strong">{item.command}</td>
                                            <td className="is-mono">{formatCompactNumber(item.calls)}</td>
                                            <td className="is-mono">{formatDurationUs(item.usec)}</td>
                                            <td className="is-mono">
                                                <span className={`gn-v2-redis-monitor-chip is-mono${item.usecPerCall >= 5_000 ? ' is-warn' : ''}`}>
                                                    {formatDurationUs(item.usecPerCall)}
                                                </span>
                                            </td>
                                            <td>
                                                <div className="gn-v2-redis-monitor-inline-bar">
                                                    <div className="gn-v2-redis-monitor-progress-track">
                                                        <span
                                                            className="gn-v2-redis-monitor-progress-fill is-accent"
                                                            style={{ transform: toProgressScaleTransform(item.sharePct) }}
                                                        />
                                                    </div>
                                                    <span className="is-mono">{item.sharePct.toFixed(1)}%</span>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Spin>
            )}
        </section>
    );
});

interface RedisClientListPanelProps extends DiagnosticPanelBaseProps {
    entries: RedisClientEntry[];
}

export const RedisClientListPanel: React.FC<RedisClientListPanelProps> = React.memo(({
    entries,
    loading,
    error,
    onReload,
    tr,
}) => {
    const [query, setQuery] = useState('');
    const [sortBy, setSortBy] = useState<'idle' | 'omem' | 'age'>('idle');
    const clientSortRef = useRef<HTMLDivElement>(null);

    const rows = useMemo(() => {
        const needle = query.trim().toLowerCase();
        const filtered = needle
            ? entries.filter((item) => (
                item.addr.toLowerCase().includes(needle)
                || item.name.toLowerCase().includes(needle)
                || item.cmd.toLowerCase().includes(needle)
                || `db${item.db}`.includes(needle)
                || item.flags.toLowerCase().includes(needle)
            ))
            : entries;
        return [...filtered].sort((left, right) => {
            if (sortBy === 'omem') return right.omem - left.omem;
            if (sortBy === 'age') return right.age - left.age;
            return left.idle - right.idle;
        });
    }, [entries, query, sortBy]);

    return (
        <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-pane">
            <div className="gn-v2-redis-monitor-diag-toolbar">
                <Input
                    size="small"
                    allowClear
                    prefix={<SearchOutlined />}
                    className="gn-v2-redis-monitor-search"
                    placeholder={tr('redis_monitor.diag.filter_placeholder')}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                />
                <div className="gn-v2-redis-monitor-diag-actions">
                    <div ref={clientSortRef} className="gn-v2-redis-monitor-seg-group" role="radiogroup" aria-label="Sort clients">
                        <GonaviSlidingActivePill
                            containerRef={clientSortRef}
                            activeSelector=".gn-v2-redis-monitor-seg-btn.is-active"
                            deps={[sortBy]}
                            className="gn-redis-seg-active-pill"
                        />
                        <button
                            type="button"
                            role="radio"
                            aria-checked={sortBy === 'idle'}
                            className={`gn-v2-redis-monitor-seg-btn${sortBy === 'idle' ? ' is-active' : ''}`}
                            onClick={() => setSortBy('idle')}
                        >
                            {tr('redis_monitor.clients.col_idle')}
                        </button>
                        <button
                            type="button"
                            role="radio"
                            aria-checked={sortBy === 'omem'}
                            className={`gn-v2-redis-monitor-seg-btn${sortBy === 'omem' ? ' is-active' : ''}`}
                            onClick={() => setSortBy('omem')}
                        >
                            {tr('redis_monitor.clients.col_buffers')}
                        </button>
                        <button
                            type="button"
                            role="radio"
                            aria-checked={sortBy === 'age'}
                            className={`gn-v2-redis-monitor-seg-btn${sortBy === 'age' ? ' is-active' : ''}`}
                            onClick={() => setSortBy('age')}
                        >
                            {tr('redis_monitor.clients.col_age')}
                        </button>
                    </div>
                    <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={onReload}>
                        {tr('redis_monitor.action.refresh_now')}
                    </Button>
                </div>
            </div>
            {error ? (
                <div className="gn-v2-redis-monitor-notice is-warn">
                    {tr('redis_monitor.diag.unavailable', { detail: error })}
                </div>
            ) : (
                <Spin spinning={loading}>
                    {rows.length === 0 ? (
                        <div className="gn-v2-redis-monitor-empty">{tr('redis_monitor.clients.empty')}</div>
                    ) : (
                        <div className="gn-v2-redis-monitor-table-wrap">
                            <table className="gn-v2-redis-monitor-table">
                                <thead>
                                    <tr>
                                        <th>{tr('redis_monitor.clients.col_addr')}</th>
                                        <th>{tr('redis_monitor.clients.col_name')}</th>
                                        <th style={{ width: 66 }}>DB</th>
                                        <th style={{ width: 110 }}>{tr('redis_monitor.clients.col_cmd')}</th>
                                        <th style={{ width: 92 }}>{tr('redis_monitor.clients.col_age')}</th>
                                        <th style={{ width: 76 }}>{tr('redis_monitor.clients.col_idle')}</th>
                                        <th style={{ width: 150 }}>{tr('redis_monitor.clients.col_buffers')}</th>
                                        <th style={{ width: 72 }}>{tr('redis_monitor.clients.col_flags')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((item) => (
                                        <tr key={`${item.id}-${item.addr}`}>
                                            <td className="is-mono is-strong">{item.addr}</td>
                                            <td className="is-mono">{item.name || '-'}</td>
                                            <td className="is-mono">db{item.db}</td>
                                            <td className="is-mono">
                                                <span className="gn-v2-redis-monitor-chip is-mono">{item.cmd}</span>
                                            </td>
                                            <td className="is-mono">{formatUptime(item.age)}</td>
                                            <td className="is-mono">{formatUptime(item.idle)}</td>
                                            <td className="is-mono">
                                                <span className={item.omem > 0 ? 'is-warn-text' : ''}>
                                                    {formatBytes(item.qbuf)} / {formatBytes(item.omem)}
                                                </span>
                                            </td>
                                            <td className="is-mono">{item.flags}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Spin>
            )}
        </section>
    );
});

const INFO_CATEGORIES: Array<{ key: RedisInfoCategory; labelKey: string }> = [
    { key: 'all', labelKey: 'redis_monitor.info.cat_all' },
    { key: 'server', labelKey: 'redis_monitor.info.cat_server' },
    { key: 'memory', labelKey: 'redis_monitor.info.cat_memory' },
    { key: 'stats', labelKey: 'redis_monitor.info.cat_stats' },
    { key: 'clients', labelKey: 'redis_monitor.info.cat_clients' },
    { key: 'persistence', labelKey: 'redis_monitor.info.cat_persistence' },
    { key: 'replication', labelKey: 'redis_monitor.info.cat_replication' },
    { key: 'cpu', labelKey: 'redis_monitor.info.cat_cpu' },
    { key: 'cluster', labelKey: 'redis_monitor.info.cat_cluster' },
    { key: 'keyspace', labelKey: 'redis_monitor.info.cat_keyspace' },
];

export const RedisServerInfoPanel: React.FC<{
    currentInfo: Record<string, string>;
    tr: (key: string, params?: I18nParams) => string;
}> = React.memo(({ currentInfo, tr }) => {
    const [category, setCategory] = useState<RedisInfoCategory>('all');
    const [query, setQuery] = useState('');
    const infoCatsRef = useRef<HTMLDivElement>(null);

    const allItems = useMemo(() => groupRedisInfoItems(currentInfo), [currentInfo]);
    const categoryCounts = useMemo(() => {
        const counts: Record<string, number> = { all: allItems.length };
        for (const item of allItems) {
            counts[item.category] = (counts[item.category] || 0) + 1;
        }
        return counts;
    }, [allItems]);

    const visibleItems = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return allItems.filter((item) => {
            if (category !== 'all' && item.category !== category) return false;
            if (!needle) return true;
            return item.key.toLowerCase().includes(needle) || item.value.toLowerCase().includes(needle);
        });
    }, [allItems, category, query]);

    return (
        <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-pane">
            <div className="gn-v2-redis-monitor-diag-toolbar is-wrap">
                <div ref={infoCatsRef} className="gn-v2-redis-monitor-info-cats" role="radiogroup" aria-label={tr('redis_monitor.server_details.title')}>
                    <GonaviSlidingActivePill
                        containerRef={infoCatsRef}
                        activeSelector=".gn-v2-redis-monitor-seg-btn.is-active"
                        deps={[category, allItems.length]}
                        className="gn-redis-seg-active-pill"
                    />
                    {INFO_CATEGORIES.filter((cat) => cat.key === 'all' || (categoryCounts[cat.key] || 0) > 0).map((cat) => (
                        <button
                            key={cat.key}
                            type="button"
                            role="radio"
                            aria-checked={category === cat.key}
                            className={`gn-v2-redis-monitor-seg-btn${category === cat.key ? ' is-active' : ''}`}
                            onClick={() => setCategory(cat.key)}
                        >
                            {tr(cat.labelKey)}
                            <span className="gn-v2-redis-monitor-cat-count">{categoryCounts[cat.key] || 0}</span>
                        </button>
                    ))}
                </div>
                <div className="gn-v2-redis-monitor-diag-actions">
                    <Input
                        size="small"
                        allowClear
                        prefix={<SearchOutlined />}
                        className="gn-v2-redis-monitor-search"
                        placeholder={tr('redis_monitor.info.search_placeholder')}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                    />
                    <Button
                        size="small"
                        icon={<CopyOutlined />}
                        onClick={() => copyWithFeedback(buildRawInfoCopyText(currentInfo), tr)}
                    >
                        {tr('redis_monitor.diag.copy_info')}
                    </Button>
                </div>
            </div>

            <div className="gn-v2-redis-monitor-info-grid">
                {visibleItems.map((item) => (
                    <div key={item.key} className="gn-v2-redis-monitor-info-row">
                        <span className="gn-v2-redis-monitor-info-key">{item.key}</span>
                        <RedisOverflowTooltip text={item.value} monospace>
                            <span className="gn-v2-redis-monitor-info-val" data-redis-overflow-text="true">
                                {item.value}
                            </span>
                        </RedisOverflowTooltip>
                    </div>
                ))}
            </div>
        </section>
    );
});
