import React, { useId, useMemo, useRef, useState } from 'react';
import {
    Area,
    AreaChart,
    CartesianGrid,
    Legend,
    Line,
    LineChart,
    ResponsiveContainer,
    Tooltip as RechartsTooltip,
    XAxis,
    YAxis,
} from 'recharts';
import type { I18nParams } from '../../i18n';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import { resolveChartMotionConfig } from '../../utils/chartMotion';
import type { GonaviMotionLevel } from '../../utils/motionRuntime';
import {
    computeFixedTimeTicks,
    formatCompactNumber,
    formatKbps,
    type RedisKeyspaceSummary,
    type RedisMonitorMetricPoint,
} from './redisMonitorParsers';

interface RedisMonitorChartsProps {
    history: RedisMonitorMetricPoint[];
    currentInfo: Record<string, string>;
    keyspace: RedisKeyspaceSummary;
    darkMode: boolean;
    motionLevel?: GonaviMotionLevel;
    tr: (key: string, params?: I18nParams) => string;
}

const KEYSPACE_BAR_COLORS = [
    '#2563eb',
    '#10b981',
    '#f59e0b',
    '#8b5cf6',
    '#06b6d4',
    '#ec4899',
];

const STANDARD_CHART_MARGIN = { top: 10, right: 36, left: 2, bottom: 4 };
const CLIENTS_CHART_MARGIN = { top: 10, right: 14, left: 2, bottom: 8 };
const X_AXIS_PADDING = { left: 6, right: 20 };
const LEGEND_WRAPPER_STYLE = { fontSize: 11 };

export const formatMetricTimestamp = (timestamp: unknown): string => {
    const value = Number(timestamp);
    if (!Number.isFinite(value)) return '';
    return new Date(value).toLocaleTimeString([], {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
};

export const RedisMonitorCharts: React.FC<RedisMonitorChartsProps> = React.memo(({
    history,
    currentInfo,
    keyspace,
    darkMode,
    motionLevel,
    tr,
}) => {
    const [cpuMode, setCpuMode] = useState<'pct' | 'total'>('pct');
    const cpuModeRef = useRef<HTMLDivElement>(null);
    const rawGradientId = useId();
    const gradientIds = useMemo(() => {
        const suffix = rawGradientId.replace(/[^a-zA-Z0-9_-]/g, '');
        return {
            qps: `gnRedisQpsGrad-${suffix}`,
            netIn: `gnRedisNetInGrad-${suffix}`,
            netOut: `gnRedisNetOutGrad-${suffix}`,
            hitRate: `gnRedisHitRateGrad-${suffix}`,
        };
    }, [rawGradientId]);

    const chartMotion = useMemo(
        () => resolveChartMotionConfig(motionLevel, { mode: 'live' }),
        [motionLevel],
    );
    const lastIndex = history.length - 1;
    const fixedTimeTicks = useMemo(() => computeFixedTimeTicks(history, 5), [history]);

    const chartTextColor = darkMode ? 'rgba(226, 232, 240, 0.65)' : 'rgba(71, 85, 105, 0.78)';
    const xAxisTickStyle = useMemo(() => ({
        fill: chartTextColor,
        fontSize: 11,
        fontFamily: 'var(--gn-font-mono)',
    }), [chartTextColor]);
    const yAxisTickStyle = useMemo(() => ({
        fill: chartTextColor,
        fontSize: 11,
    }), [chartTextColor]);
    const chartGridColor = darkMode ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.08)';
    const tooltipBg = darkMode ? '#1e2433' : '#ffffff';
    const tooltipBorder = darkMode ? 'rgba(148, 163, 184, 0.24)' : 'rgba(15, 23, 42, 0.12)';
    const tooltipStyle = useMemo(() => ({
        backgroundColor: tooltipBg,
        border: `1px solid ${tooltipBorder}`,
        borderRadius: 8,
        fontSize: 12,
        boxShadow: '0 6px 20px rgba(15, 23, 42, 0.14)',
    }), [tooltipBg, tooltipBorder]);

    const activeDotStyle = useMemo(() => ({
        r: 4.5,
        strokeWidth: 2,
        stroke: tooltipBg,
    }), [tooltipBg]);

    const latest = history[lastIndex] ?? null;

    const qpsSummary = useMemo(() => {
        if (history.length === 0) return { current: 0, avg: 0, peak: 0 };
        let sum = 0;
        let peak = 0;
        for (const item of history) {
            sum += item.qps;
            if (item.qps > peak) peak = item.qps;
        }
        return {
            current: history[history.length - 1].qps,
            avg: Math.round(sum / history.length),
            peak,
        };
    }, [history]);

    const fragRatio = Number.parseFloat(currentInfo.mem_fragmentation_ratio || '0') || 0;
    const fragHigh = fragRatio >= 1.5;
    const topDbs = keyspace.rows.slice(0, 5);
    const otherKeys = keyspace.rows.slice(5).reduce((sum, item) => sum + item.keys, 0);

    const seriesAnimProps = useMemo(() => ({
        isAnimationActive: chartMotion.isAnimationActive,
        animationDuration: chartMotion.animationDuration,
        animationEasing: chartMotion.animationEasing,
    }), [chartMotion.animationDuration, chartMotion.animationEasing, chartMotion.isAnimationActive]);

    return (
        <div className="gn-v2-redis-monitor-chart-grid">
            <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-chart-card" style={{ ['--gn-stagger-index' as string]: 1 }}>
                <header className="gn-v2-redis-monitor-card-header">
                    <h4 className="gn-v2-redis-monitor-card-title">{tr('redis_monitor.chart.qps')}</h4>
                    <span className="gn-v2-redis-monitor-chip is-accent is-mono">
                        {tr('redis_monitor.metric.qps_peak_avg', {
                            current: qpsSummary.current,
                            avg: qpsSummary.avg,
                            peak: qpsSummary.peak,
                        })}
                    </span>
                </header>
                <div className="gn-v2-redis-monitor-chart-body">
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={history} margin={STANDARD_CHART_MARGIN}>
                            <defs>
                                <linearGradient id={gradientIds.qps} x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0.01} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridColor} />
                            <XAxis
                                dataKey="timestamp"
                                type="number"
                                scale="time"
                                domain={['dataMin', 'dataMax']}
                                ticks={fixedTimeTicks}
                                interval={0}
                                padding={X_AXIS_PADDING}
                                tickFormatter={formatMetricTimestamp}
                                tick={xAxisTickStyle}
                                axisLine={false}
                                tickLine={false}
                            />
                            <YAxis tick={yAxisTickStyle} axisLine={false} tickLine={false} width={44} />
                            <RechartsTooltip contentStyle={tooltipStyle} labelFormatter={formatMetricTimestamp} />
                            <Area
                                type="monotone"
                                dataKey="qps"
                                name="QPS"
                                stroke="#2563eb"
                                strokeWidth={2}
                                fillOpacity={1}
                                fill={`url(#${gradientIds.qps})`}
                                dot={false}
                                activeDot={activeDotStyle}
                                {...seriesAnimProps}
                            />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            </section>

            <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-chart-card" style={{ ['--gn-stagger-index' as string]: 2 }}>
                <header className="gn-v2-redis-monitor-card-header">
                    <h4 className="gn-v2-redis-monitor-card-title">{tr('redis_monitor.chart.memory')}</h4>
                    <div className="gn-v2-redis-monitor-card-badges">
                        {fragRatio > 0 && (
                            <span className={`gn-v2-redis-monitor-chip is-mono${fragHigh ? ' is-warn' : ''}`}>
                                {tr('redis_monitor.metric.frag_ratio', { ratio: fragRatio.toFixed(2) })}
                            </span>
                        )}
                    </div>
                </header>
                <div className="gn-v2-redis-monitor-chart-body">
                    <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={history} margin={STANDARD_CHART_MARGIN}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridColor} />
                            <XAxis
                                dataKey="timestamp"
                                type="number"
                                scale="time"
                                domain={['dataMin', 'dataMax']}
                                ticks={fixedTimeTicks}
                                interval={0}
                                padding={X_AXIS_PADDING}
                                tickFormatter={formatMetricTimestamp}
                                tick={xAxisTickStyle}
                                axisLine={false}
                                tickLine={false}
                            />
                            <YAxis tick={yAxisTickStyle} axisLine={false} tickLine={false} domain={['auto', 'auto']} width={46} />
                            <RechartsTooltip
                                contentStyle={tooltipStyle}
                                formatter={(value: unknown) => [`${value} MB`]}
                                labelFormatter={formatMetricTimestamp}
                            />
                            <Legend verticalAlign="top" height={28} iconType="circle" wrapperStyle={LEGEND_WRAPPER_STYLE} />
                            <Line
                                type="monotone"
                                dataKey="memory"
                                name={tr('redis_monitor.series.used_memory')}
                                stroke="#2563eb"
                                strokeWidth={2}
                                dot={false}
                                activeDot={activeDotStyle}
                                {...seriesAnimProps}
                            />
                            <Line
                                type="monotone"
                                dataKey="memoryRss"
                                name={tr('redis_monitor.series.rss_memory')}
                                stroke="#b45309"
                                strokeWidth={2}
                                strokeDasharray="4 4"
                                dot={false}
                                activeDot={activeDotStyle}
                                {...seriesAnimProps}
                            />
                        </LineChart>
                    </ResponsiveContainer>
                </div>
            </section>

            <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-chart-card" style={{ ['--gn-stagger-index' as string]: 3 }}>
                <header className="gn-v2-redis-monitor-card-header">
                    <h4 className="gn-v2-redis-monitor-card-title">{tr('redis_monitor.chart.network')}</h4>
                    <span className="gn-v2-redis-monitor-chip is-mono">
                        ↓ {formatKbps(latest?.netInputKbps ?? 0)} · ↑ {formatKbps(latest?.netOutputKbps ?? 0)}
                    </span>
                </header>
                <div className="gn-v2-redis-monitor-chart-body">
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={history} margin={STANDARD_CHART_MARGIN}>
                            <defs>
                                <linearGradient id={gradientIds.netIn} x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#0891b2" stopOpacity={0.25} />
                                    <stop offset="95%" stopColor="#0891b2" stopOpacity={0.01} />
                                </linearGradient>
                                <linearGradient id={gradientIds.netOut} x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.24} />
                                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.01} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridColor} />
                            <XAxis
                                dataKey="timestamp"
                                type="number"
                                scale="time"
                                domain={['dataMin', 'dataMax']}
                                ticks={fixedTimeTicks}
                                interval={0}
                                padding={X_AXIS_PADDING}
                                tickFormatter={formatMetricTimestamp}
                                tick={xAxisTickStyle}
                                axisLine={false}
                                tickLine={false}
                            />
                            <YAxis tick={yAxisTickStyle} axisLine={false} tickLine={false} width={46} />
                            <RechartsTooltip
                                contentStyle={tooltipStyle}
                                formatter={(value: unknown) => [`${value} KB/s`]}
                                labelFormatter={formatMetricTimestamp}
                            />
                            <Legend verticalAlign="top" height={28} iconType="circle" wrapperStyle={LEGEND_WRAPPER_STYLE} />
                            <Area
                                type="monotone"
                                dataKey="netInputKbps"
                                name={tr('redis_monitor.series.net_in')}
                                stroke="#0891b2"
                                strokeWidth={2}
                                fillOpacity={1}
                                fill={`url(#${gradientIds.netIn})`}
                                dot={false}
                                activeDot={activeDotStyle}
                                {...seriesAnimProps}
                            />
                            <Area
                                type="monotone"
                                dataKey="netOutputKbps"
                                name={tr('redis_monitor.series.net_out')}
                                stroke="#10b981"
                                strokeWidth={2}
                                fillOpacity={1}
                                fill={`url(#${gradientIds.netOut})`}
                                dot={false}
                                activeDot={activeDotStyle}
                                {...seriesAnimProps}
                            />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            </section>

            <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-chart-card" style={{ ['--gn-stagger-index' as string]: 4 }}>
                <header className="gn-v2-redis-monitor-card-header">
                    <h4 className="gn-v2-redis-monitor-card-title">{tr('redis_monitor.chart.cpu_usage')}</h4>
                    <div
                        ref={cpuModeRef}
                        className="gn-v2-redis-monitor-cpu-mode"
                        role="radiogroup"
                        aria-label={tr('redis_monitor.chart.cpu_usage')}
                    >
                        <GonaviSlidingActivePill
                            containerRef={cpuModeRef}
                            activeSelector=".gn-v2-redis-monitor-seg-btn.is-active"
                            deps={[cpuMode]}
                            className="gn-redis-seg-active-pill"
                        />
                        <button
                            type="button"
                            role="radio"
                            aria-checked={cpuMode === 'pct'}
                            className={`gn-v2-redis-monitor-seg-btn${cpuMode === 'pct' ? ' is-active' : ''}`}
                            onClick={() => setCpuMode('pct')}
                        >
                            {tr('redis_monitor.chart.cpu_mode_pct')}
                        </button>
                        <button
                            type="button"
                            role="radio"
                            aria-checked={cpuMode === 'total'}
                            className={`gn-v2-redis-monitor-seg-btn${cpuMode === 'total' ? ' is-active' : ''}`}
                            onClick={() => setCpuMode('total')}
                        >
                            {tr('redis_monitor.chart.cpu_mode_total')}
                        </button>
                    </div>
                </header>
                <div className="gn-v2-redis-monitor-chart-body">
                    <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={history} margin={STANDARD_CHART_MARGIN}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridColor} />
                            <XAxis
                                dataKey="timestamp"
                                type="number"
                                scale="time"
                                domain={['dataMin', 'dataMax']}
                                ticks={fixedTimeTicks}
                                interval={0}
                                padding={X_AXIS_PADDING}
                                tickFormatter={formatMetricTimestamp}
                                tick={xAxisTickStyle}
                                axisLine={false}
                                tickLine={false}
                            />
                            <YAxis tick={yAxisTickStyle} axisLine={false} tickLine={false} width={44} />
                            <RechartsTooltip
                                contentStyle={tooltipStyle}
                                formatter={(value: unknown) => [cpuMode === 'pct' ? `${value}%` : `${value} s`]}
                                labelFormatter={formatMetricTimestamp}
                            />
                            <Legend verticalAlign="top" height={28} iconType="circle" wrapperStyle={LEGEND_WRAPPER_STYLE} />
                            <Line
                                type="monotone"
                                dataKey={cpuMode === 'pct' ? 'cpuUserPct' : 'cpuUser'}
                                name={tr('redis_monitor.series.user')}
                                stroke="#2563eb"
                                strokeWidth={2}
                                dot={false}
                                activeDot={activeDotStyle}
                                {...seriesAnimProps}
                            />
                            <Line
                                type="monotone"
                                dataKey={cpuMode === 'pct' ? 'cpuSysPct' : 'cpuSys'}
                                name={tr('redis_monitor.series.system')}
                                stroke="#10b981"
                                strokeWidth={2}
                                dot={false}
                                activeDot={activeDotStyle}
                                {...seriesAnimProps}
                            />
                        </LineChart>
                    </ResponsiveContainer>
                </div>
            </section>

            <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-chart-card" style={{ ['--gn-stagger-index' as string]: 5 }}>
                <header className="gn-v2-redis-monitor-card-header">
                    <h4 className="gn-v2-redis-monitor-card-title">{tr('redis_monitor.chart.hit_rate')}</h4>
                    <span className={`gn-v2-redis-monitor-chip is-mono${(latest?.evictedKeys ?? 0) > 0 ? ' is-danger' : ' is-success'}`}>
                        {(latest?.evictedKeys ?? 0) > 0
                            ? tr('redis_monitor.metric.evicted_count', { count: formatCompactNumber(latest?.evictedKeys) })
                            : `${(latest?.hitRate ?? 0).toFixed(1)}%`}
                    </span>
                </header>
                <div className="gn-v2-redis-monitor-chart-body">
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={history} margin={STANDARD_CHART_MARGIN}>
                            <defs>
                                <linearGradient id={gradientIds.hitRate} x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridColor} />
                            <XAxis
                                dataKey="timestamp"
                                type="number"
                                scale="time"
                                domain={['dataMin', 'dataMax']}
                                ticks={fixedTimeTicks}
                                interval={0}
                                padding={X_AXIS_PADDING}
                                tickFormatter={formatMetricTimestamp}
                                tick={xAxisTickStyle}
                                axisLine={false}
                                tickLine={false}
                            />
                            <YAxis tick={yAxisTickStyle} axisLine={false} tickLine={false} domain={[0, 100]} width={44} />
                            <RechartsTooltip
                                contentStyle={tooltipStyle}
                                formatter={(value: unknown) => [`${value}%`]}
                                labelFormatter={formatMetricTimestamp}
                            />
                            <Area
                                type="monotone"
                                dataKey="hitRate"
                                name={tr('redis_monitor.series.hit_rate')}
                                stroke="#10b981"
                                strokeWidth={2}
                                fillOpacity={1}
                                fill={`url(#${gradientIds.hitRate})`}
                                dot={false}
                                activeDot={activeDotStyle}
                                {...seriesAnimProps}
                            />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            </section>

            <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-chart-card" style={{ ['--gn-stagger-index' as string]: 6 }}>
                <header className="gn-v2-redis-monitor-card-header">
                    <h4 className="gn-v2-redis-monitor-card-title">{tr('redis_monitor.chart.clients_keys')}</h4>
                    <span className="gn-v2-redis-monitor-chip is-mono">
                        {tr('redis_monitor.metric.active_dbs', {
                            keys: formatCompactNumber(keyspace.totalKeys),
                            active: keyspace.activeDbCount,
                            total: keyspace.totalDbSlots,
                        })}
                    </span>
                </header>
                <div className="gn-v2-redis-monitor-chart-body is-compact-for-bar">
                    <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={history} margin={CLIENTS_CHART_MARGIN}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridColor} />
                            <XAxis
                                dataKey="timestamp"
                                type="number"
                                scale="time"
                                domain={['dataMin', 'dataMax']}
                                ticks={fixedTimeTicks}
                                interval={0}
                                padding={X_AXIS_PADDING}
                                tickFormatter={formatMetricTimestamp}
                                tick={xAxisTickStyle}
                                axisLine={false}
                                tickLine={false}
                            />
                            <YAxis yAxisId="left" tick={yAxisTickStyle} axisLine={false} tickLine={false} width={38} />
                            <YAxis yAxisId="right" orientation="right" tick={yAxisTickStyle} axisLine={false} tickLine={false} width={44} />
                            <RechartsTooltip contentStyle={tooltipStyle} labelFormatter={formatMetricTimestamp} />
                            <Legend verticalAlign="top" height={28} iconType="circle" wrapperStyle={LEGEND_WRAPPER_STYLE} />
                            <Line
                                yAxisId="left"
                                type="stepAfter"
                                dataKey="clients"
                                name={tr('redis_monitor.series.clients')}
                                stroke="#2563eb"
                                strokeWidth={2}
                                dot={false}
                                activeDot={activeDotStyle}
                                {...seriesAnimProps}
                            />
                            <Line
                                yAxisId="right"
                                type="stepAfter"
                                dataKey="keys"
                                name={tr('redis_monitor.series.total_keys')}
                                stroke="#10b981"
                                strokeWidth={2}
                                dot={false}
                                activeDot={activeDotStyle}
                                {...seriesAnimProps}
                            />
                        </LineChart>
                    </ResponsiveContainer>
                </div>
                {keyspace.totalKeys > 0 && (
                    <div className="gn-v2-redis-monitor-keyspace-strip">
                        <div className="gn-v2-redis-monitor-keyspace-bar" role="presentation">
                            {topDbs.map((row, idx) => (
                                <span
                                    key={row.db}
                                    className="gn-v2-redis-monitor-keyspace-seg"
                                    style={{
                                        width: `${Math.max(row.sharePct, 2)}%`,
                                        backgroundColor: KEYSPACE_BAR_COLORS[idx % KEYSPACE_BAR_COLORS.length],
                                    }}
                                    title={`${row.db}: ${row.keys} (${row.sharePct}%)`}
                                />
                            ))}
                            {otherKeys > 0 && (
                                <span
                                    className="gn-v2-redis-monitor-keyspace-seg is-other"
                                    style={{ width: `${Math.max((otherKeys / keyspace.totalKeys) * 100, 2)}%` }}
                                />
                            )}
                        </div>
                        <div className="gn-v2-redis-monitor-keyspace-legend">
                            {topDbs.map((row, idx) => (
                                <span key={row.db} className="gn-v2-redis-monitor-keyspace-legend-item">
                                    <i style={{ backgroundColor: KEYSPACE_BAR_COLORS[idx % KEYSPACE_BAR_COLORS.length] }} />
                                    {row.db}: {formatCompactNumber(row.keys)}
                                </span>
                            ))}
                        </div>
                    </div>
                )}
            </section>
        </div>
    );
});
