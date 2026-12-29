import React, { useMemo } from 'react';
import {
    ApiOutlined,
    CheckCircleOutlined,
    ClockCircleOutlined,
    CloudSyncOutlined,
    DashboardOutlined,
    DatabaseOutlined,
    DesktopOutlined,
    HddOutlined,
    SafetyCertificateOutlined,
    ThunderboltOutlined,
} from '@ant-design/icons';
import type { I18nParams } from '../../i18n';
import {
    formatAvgTtl,
    formatBytes,
    formatCompactNumber,
    formatDurationUs,
    formatKbps,
    formatUptime,
    splitFormattedValueUnit,
    type RedisKeyspaceSummary,
    type RedisMonitorMetricPoint,
} from './redisMonitorParsers';
import { RedisMonitorCharts } from './RedisMonitorCharts';
import { RollingNumber } from '../common/RollingNumber';
import { RedisOverflowTooltip } from '../redisViewer/RedisInspectorControls';
import type { GonaviMotionLevel } from '../../utils/motionRuntime';

const toProgressScaleTransform = (percent: number): string => {
    const ratio = Number.isFinite(percent)
        ? Math.min(1, Math.max(0, percent / 100))
        : 0;
    return `scaleX(${ratio})`;
};

interface RedisMonitorOverviewTabProps {
    history: RedisMonitorMetricPoint[];
    currentInfo: Record<string, string>;
    keyspace: RedisKeyspaceSummary;
    darkMode: boolean;
    motionLevel?: GonaviMotionLevel;
    tr: (key: string, params?: I18nParams) => string;
}

const MiniSparkline: React.FC<{ values: number[]; color: string }> = React.memo(({ values, color }) => {
    const points = useMemo(() => {
        if (values.length < 2) return '';
        const slice = values.slice(-20);
        const min = Math.min(...slice);
        const max = Math.max(...slice);
        const span = max - min || 1;
        return slice
            .map((val, idx) => {
                const x = (idx / (slice.length - 1)) * 64;
                const y = 18 - ((val - min) / span) * 14;
                return `${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .join(' ');
    }, [values]);

    if (!points) return null;
    return (
        <svg className="gn-v2-redis-monitor-sparkline" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true">
            <polyline fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" points={points} />
        </svg>
    );
});

export const RedisMonitorOverviewTab: React.FC<RedisMonitorOverviewTabProps> = React.memo(({
    history,
    currentInfo,
    keyspace,
    darkMode,
    motionLevel,
    tr,
}) => {
    const latest = history[history.length - 1] ?? null;
    const qpsValues = useMemo(() => history.map((p) => p.qps), [history]);
    const cpuValues = useMemo(() => history.map((p) => (p.hasCpuDelta ? p.cpuTotalPct : 0)), [history]);
    const netValues = useMemo(() => history.map((p) => p.netInputKbps + p.netOutputKbps), [history]);

    const qpsPeak = useMemo(() => (qpsValues.length > 0 ? Math.max(...qpsValues) : 0), [qpsValues]);
    const usedMemBytes = Number.parseInt(currentInfo.used_memory || '0', 10) || 0;
    const peakMemBytes = Number.parseInt(currentInfo.used_memory_peak || '0', 10) || 0;
    const maxMemBytes = Number.parseInt(currentInfo.maxmemory || '0', 10) || 0;
    const memBarPct = maxMemBytes > 0
        ? Math.min(100, Math.round((usedMemBytes / maxMemBytes) * 100))
        : peakMemBytes > 0
            ? Math.min(100, Math.round((usedMemBytes / peakMemBytes) * 100))
            : 0;

    const hitRate = latest?.hitRate ?? 0;
    const hits = Number.parseInt(currentInfo.keyspace_hits || '0', 10) || 0;
    const misses = Number.parseInt(currentInfo.keyspace_misses || '0', 10) || 0;
    const evictedKeys = Number.parseInt(currentInfo.evicted_keys || '0', 10) || 0;
    const expiredKeys = Number.parseInt(currentInfo.expired_keys || '0', 10) || 0;
    const rejectedConns = Number.parseInt(currentInfo.rejected_connections || '0', 10) || 0;
    const rdbStatus = currentInfo.rdb_last_bgsave_status || 'ok';
    const aofEnabled = currentInfo.aof_enabled === '1';
    const clusterEnabled = currentInfo.cluster_enabled === '1';
    const cpuTotalSec = ((latest?.cpuUser ?? 0) + (latest?.cpuSys ?? 0)).toFixed(1);
    const usedMemParts = splitFormattedValueUnit(formatBytes(currentInfo.used_memory));
    const netInKbps = latest?.netInputKbps ?? 0;
    const netOutKbps = latest?.netOutputKbps ?? 0;
    const netTotalParts = splitFormattedValueUnit(formatKbps(netInKbps + netOutKbps));
    const cpuFootText = latest?.hasCpuDelta
        ? tr('redis_monitor.metric.cpu_breakdown', {
            user: latest.cpuUserPct.toFixed(1),
            sys: latest.cpuSysPct.toFixed(1),
        })
        : tr('redis_monitor.metric.cpu_warming', { total: cpuTotalSec });
    const memFootText = `${tr('redis_monitor.metric.memory_peak', { value: formatBytes(currentInfo.used_memory_peak) })} · RSS ${formatBytes(currentInfo.used_memory_rss)}`;
    const hitFootText = tr('redis_monitor.metric.hits_misses', {
        hits: formatCompactNumber(hits),
        misses: formatCompactNumber(misses),
    });
    const netDetailText = `↓${formatKbps(netInKbps)} · ↑${formatKbps(netOutKbps)}`;
    const netTotalFootText = tr('redis_monitor.metric.network_total', {
        inTotal: formatBytes(currentInfo.total_net_input_bytes),
        outTotal: formatBytes(currentInfo.total_net_output_bytes),
    });
    const clientsFootText = `${formatUptime(currentInfo.uptime_in_seconds)} · ${tr('redis_monitor.metric.active_dbs', {
        keys: formatCompactNumber(keyspace.totalKeys),
        active: keyspace.activeDbCount,
        total: keyspace.totalDbSlots,
    })}`;

    return (
        <div className="gn-v2-redis-monitor-pane">
            <div className="gn-v2-redis-monitor-kpi-grid">
                <article className="gn-v2-redis-monitor-card gn-v2-redis-monitor-kpi-card" style={{ ['--gn-stagger-index' as string]: 0 }}>
                    <div className="gn-v2-redis-monitor-kpi-head">
                        <span className="gn-v2-redis-monitor-kpi-title">
                            <span>{tr('redis_monitor.metric.ops')}</span>
                            <span className="gn-v2-redis-monitor-kpi-head-unit">cmds/s</span>
                        </span>
                        <ThunderboltOutlined className="is-accent" />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-value-row">
                        <strong className="gn-v2-redis-monitor-kpi-value">
                            <RollingNumber value={formatCompactNumber(currentInfo.instantaneous_ops_per_sec || '0')} />
                        </strong>
                        <MiniSparkline values={qpsValues} color="#2563eb" />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-foot">
                        <RedisOverflowTooltip text={tr('redis_monitor.metric.memory_peak', { value: formatCompactNumber(qpsPeak) })} monospace>
                            <span data-redis-overflow-text="true">
                                {tr('redis_monitor.metric.memory_peak', { value: formatCompactNumber(qpsPeak) })}
                            </span>
                        </RedisOverflowTooltip>
                    </div>
                </article>

                <article className="gn-v2-redis-monitor-card gn-v2-redis-monitor-kpi-card" style={{ ['--gn-stagger-index' as string]: 1 }}>
                    <div className="gn-v2-redis-monitor-kpi-head">
                        <span className="gn-v2-redis-monitor-kpi-title">
                            <span>{tr('redis_monitor.metric.cpu_realtime')}</span>
                            <span className="gn-v2-redis-monitor-kpi-head-unit">%</span>
                        </span>
                        <DashboardOutlined className="is-success" />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-value-row">
                        <strong className="gn-v2-redis-monitor-kpi-value">
                            <RollingNumber value={latest?.hasCpuDelta ? latest.cpuTotalPct.toFixed(1) : '--'} />
                        </strong>
                        <MiniSparkline values={cpuValues} color="#10b981" />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-foot">
                        <RedisOverflowTooltip text={cpuFootText} monospace>
                            <span data-redis-overflow-text="true">{cpuFootText}</span>
                        </RedisOverflowTooltip>
                    </div>
                </article>

                <article className="gn-v2-redis-monitor-card gn-v2-redis-monitor-kpi-card" style={{ ['--gn-stagger-index' as string]: 2 }}>
                    <div className="gn-v2-redis-monitor-kpi-head">
                        <span className="gn-v2-redis-monitor-kpi-title">
                            <span>{tr('redis_monitor.metric.memory_used')}</span>
                            <span className="gn-v2-redis-monitor-kpi-head-unit">
                                {usedMemParts.unit}
                                {maxMemBytes > 0 ? ` / ${formatBytes(maxMemBytes)}` : ''}
                            </span>
                        </span>
                        <DesktopOutlined className="is-accent" />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-value-row">
                        <strong className="gn-v2-redis-monitor-kpi-value">
                            <RollingNumber value={usedMemParts.value} />
                        </strong>
                    </div>
                    <div className="gn-v2-redis-monitor-progress-track">
                        <span
                            className={`gn-v2-redis-monitor-progress-fill${memBarPct >= 85 ? ' is-danger' : ' is-accent'}`}
                            style={{ transform: toProgressScaleTransform(memBarPct) }}
                        />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-foot">
                        <RedisOverflowTooltip text={memFootText} monospace>
                            <span data-redis-overflow-text="true">{memFootText}</span>
                        </RedisOverflowTooltip>
                    </div>
                </article>

                <article className="gn-v2-redis-monitor-card gn-v2-redis-monitor-kpi-card" style={{ ['--gn-stagger-index' as string]: 3 }}>
                    <div className="gn-v2-redis-monitor-kpi-head">
                        <span className="gn-v2-redis-monitor-kpi-title">
                            <span>{tr('redis_monitor.metric.hit_rate')}</span>
                            <span className="gn-v2-redis-monitor-kpi-head-unit">%</span>
                        </span>
                        <CheckCircleOutlined className={hitRate >= 80 || hits + misses === 0 ? 'is-success' : 'is-warn'} />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-value-row">
                        <strong className="gn-v2-redis-monitor-kpi-value">
                            <RollingNumber value={hitRate.toFixed(1)} />
                        </strong>
                    </div>
                    <div className="gn-v2-redis-monitor-progress-track">
                        <span
                            className={`gn-v2-redis-monitor-progress-fill${hitRate >= 80 || hits + misses === 0 ? ' is-success' : ' is-warn'}`}
                            style={{ transform: toProgressScaleTransform(hitRate) }}
                        />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-foot">
                        <RedisOverflowTooltip text={hitFootText} monospace>
                            <span data-redis-overflow-text="true">{hitFootText}</span>
                        </RedisOverflowTooltip>
                    </div>
                </article>

                <article className="gn-v2-redis-monitor-card gn-v2-redis-monitor-kpi-card" style={{ ['--gn-stagger-index' as string]: 4 }}>
                    <div className="gn-v2-redis-monitor-kpi-head">
                        <span className="gn-v2-redis-monitor-kpi-title">
                            <span>{tr('redis_monitor.metric.network_io')}</span>
                            <span className="gn-v2-redis-monitor-kpi-head-unit">{netTotalParts.unit}</span>
                        </span>
                        <CloudSyncOutlined className="is-cyan" />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-value-row">
                        <strong className="gn-v2-redis-monitor-kpi-value">
                            <RollingNumber value={netTotalParts.value} />
                        </strong>
                        <MiniSparkline values={netValues} color="#0891b2" />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-sub">
                        <RedisOverflowTooltip text={`${netDetailText} · ${netTotalFootText}`} monospace>
                            <span data-redis-overflow-text="true">{netDetailText}</span>
                        </RedisOverflowTooltip>
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-foot">
                        <RedisOverflowTooltip text={netTotalFootText} monospace>
                            <span data-redis-overflow-text="true">{netTotalFootText}</span>
                        </RedisOverflowTooltip>
                    </div>
                </article>

                <article className="gn-v2-redis-monitor-card gn-v2-redis-monitor-kpi-card" style={{ ['--gn-stagger-index' as string]: 5 }}>
                    <div className="gn-v2-redis-monitor-kpi-head">
                        <span className="gn-v2-redis-monitor-kpi-title">
                            <span>{tr('redis_monitor.metric.clients_keyspace')}</span>
                            <span className="gn-v2-redis-monitor-kpi-head-unit">clients</span>
                        </span>
                        <ApiOutlined className="is-warn" />
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-value-row">
                        <strong className="gn-v2-redis-monitor-kpi-value">
                            <RollingNumber
                                value={currentInfo.connected_clients || '0'}
                                dataStatisticValue={String(currentInfo.connected_clients || '0')}
                            />
                        </strong>
                        <span className="gn-v2-redis-monitor-kpi-right-pill">
                            {tr('redis_monitor.metric.blocked_clients', { value: currentInfo.blocked_clients || '0' })}
                        </span>
                    </div>
                    <div className="gn-v2-redis-monitor-kpi-foot">
                        <RedisOverflowTooltip text={clientsFootText} monospace>
                            <span data-redis-overflow-text="true">
                                <ClockCircleOutlined /> {clientsFootText}
                            </span>
                        </RedisOverflowTooltip>
                    </div>
                </article>
            </div>

            <div className="gn-v2-redis-monitor-health-grid">
                <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-health-card" style={{ ['--gn-stagger-index' as string]: 1 }}>
                    <header className="gn-v2-redis-monitor-health-head">
                        <HddOutlined />
                        <span>{tr('redis_monitor.health.persistence')}</span>
                    </header>
                    <div className="gn-v2-redis-monitor-health-rows">
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.rdb_status')}</span>
                            <span className={`gn-v2-redis-monitor-chip is-mono${rdbStatus === 'ok' ? ' is-success' : ' is-danger'}`}>
                                {rdbStatus.toUpperCase()}
                            </span>
                        </div>
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.rdb_unsaved')}</span>
                            <strong>{formatCompactNumber(currentInfo.rdb_changes_since_last_save || '0')}</strong>
                        </div>
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.aof_status')}</span>
                            <span className={`gn-v2-redis-monitor-chip${aofEnabled ? ' is-success' : ''}`}>
                                {aofEnabled
                                    ? `${tr('redis_monitor.health.enabled')} · ${formatBytes(currentInfo.aof_current_size)}`
                                    : tr('redis_monitor.health.disabled')}
                            </span>
                        </div>
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.latest_fork')}</span>
                            <strong>{formatDurationUs(currentInfo.latest_fork_usec || '0')}</strong>
                        </div>
                    </div>
                </section>

                <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-health-card" style={{ ['--gn-stagger-index' as string]: 2 }}>
                    <header className="gn-v2-redis-monitor-health-head">
                        <DatabaseOutlined />
                        <span>{tr('redis_monitor.health.replication')}</span>
                    </header>
                    <div className="gn-v2-redis-monitor-health-rows">
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.role')}</span>
                            <span className={`gn-v2-redis-monitor-chip is-mono${currentInfo.role === 'master' ? ' is-success' : ' is-accent'}`}>
                                {currentInfo.role || '-'}
                            </span>
                        </div>
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.replicas')}</span>
                            <strong>{currentInfo.connected_slaves || '0'}</strong>
                        </div>
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.repl_offset')}</span>
                            <strong>{formatCompactNumber(currentInfo.master_repl_offset || currentInfo.slave_repl_offset || '0')}</strong>
                        </div>
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.cluster_mode')}</span>
                            <span className={`gn-v2-redis-monitor-chip${clusterEnabled ? ' is-accent' : ''}`}>
                                {clusterEnabled ? tr('redis_monitor.health.enabled') : tr('redis_monitor.health.disabled')}
                            </span>
                        </div>
                    </div>
                </section>

                <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-health-card" style={{ ['--gn-stagger-index' as string]: 3 }}>
                    <header className="gn-v2-redis-monitor-health-head">
                        <SafetyCertificateOutlined />
                        <span>{tr('redis_monitor.health.eviction_stats')}</span>
                    </header>
                    <div className="gn-v2-redis-monitor-health-rows">
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.policy')}</span>
                            <span className="gn-v2-redis-monitor-chip is-mono">{currentInfo.maxmemory_policy || 'noeviction'}</span>
                        </div>
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.evicted_expired')}</span>
                            <strong className={evictedKeys > 0 ? 'is-danger-text' : ''}>
                                {formatCompactNumber(evictedKeys)} / {formatCompactNumber(expiredKeys)}
                            </strong>
                        </div>
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.rejected_conns')}</span>
                            <strong className={rejectedConns > 0 ? 'is-danger-text' : ''}>
                                {formatCompactNumber(rejectedConns)}
                            </strong>
                        </div>
                        <div className="gn-v2-redis-monitor-health-row">
                            <span>{tr('redis_monitor.health.total_commands')}</span>
                            <strong>{formatCompactNumber(currentInfo.total_commands_processed || '0')}</strong>
                        </div>
                    </div>
                </section>
            </div>

            <RedisMonitorCharts
                history={history}
                currentInfo={currentInfo}
                keyspace={keyspace}
                darkMode={darkMode}
                motionLevel={motionLevel}
                tr={tr}
            />

            <section className="gn-v2-redis-monitor-card gn-v2-redis-monitor-keyspace-card">
                <header className="gn-v2-redis-monitor-card-header">
                    <h4 className="gn-v2-redis-monitor-card-title">{tr('redis_monitor.keyspace.title')}</h4>
                    <span className="gn-v2-redis-monitor-chip is-mono">
                        {tr('redis_monitor.metric.active_dbs', {
                            keys: formatCompactNumber(keyspace.totalKeys),
                            active: keyspace.activeDbCount,
                            total: keyspace.totalDbSlots,
                        })}
                    </span>
                </header>
                {keyspace.rows.length === 0 ? (
                    <div className="gn-v2-redis-monitor-empty">{tr('redis_monitor.keyspace.empty')}</div>
                ) : (
                    <div className="gn-v2-redis-monitor-table-wrap">
                        <table className="gn-v2-redis-monitor-table">
                            <thead>
                                <tr>
                                    <th>{tr('redis_monitor.keyspace.col_db')}</th>
                                    <th>{tr('redis_monitor.keyspace.col_keys')}</th>
                                    <th>{tr('redis_monitor.keyspace.col_share')}</th>
                                    <th>{tr('redis_monitor.keyspace.col_expires')}</th>
                                    <th>{tr('redis_monitor.keyspace.col_avg_ttl')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {keyspace.rows.map((row) => (
                                    <tr key={row.db}>
                                        <td className="is-mono is-strong">{row.db}</td>
                                        <td className="is-mono">{row.keys.toLocaleString()}</td>
                                        <td>
                                            <div className="gn-v2-redis-monitor-inline-bar">
                                                <div className="gn-v2-redis-monitor-progress-track">
                                                    <span
                                                        className="gn-v2-redis-monitor-progress-fill is-accent"
                                                        style={{ transform: toProgressScaleTransform(row.sharePct) }}
                                                    />
                                                </div>
                                                <span className="is-mono">{row.sharePct.toFixed(1)}%</span>
                                            </div>
                                        </td>
                                        <td className="is-mono">
                                            {row.expires.toLocaleString()} ({row.expireRatioPct.toFixed(0)}%)
                                        </td>
                                        <td className="is-mono">{formatAvgTtl(row.avgTtlMs)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>
        </div>
    );
});
