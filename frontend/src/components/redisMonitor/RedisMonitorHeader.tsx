import React, { useRef } from 'react';
import { Button, Tag } from 'antd';
import {
    PauseCircleOutlined,
    PlayCircleOutlined,
    ReloadOutlined,
} from '@ant-design/icons';
import type { I18nParams } from '../../i18n';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';

export type RedisMonitorTabKey = 'overview' | 'slowlog' | 'commandstats' | 'clients' | 'info';
export type RedisMonitorIntervalMs = 1000 | 2000 | 5000;

interface RedisMonitorHeaderProps {
    connectionName: string;
    currentInfo: Record<string, string>;
    isRunning: boolean;
    refreshing: boolean;
    intervalMs: RedisMonitorIntervalMs;
    error: string | null;
    activeTab: RedisMonitorTabKey;
    slowlogCount: number | null;
    commandStatsCount: number | null;
    clientsCount: number;
    infoFieldCount: number;
    tr: (key: string, params?: I18nParams) => string;
    onToggleRunning: () => void;
    onRefreshNow: () => void;
    onIntervalChange: (nextMs: RedisMonitorIntervalMs) => void;
    onTabChange: (nextTab: RedisMonitorTabKey) => void;
}

const INTERVAL_OPTIONS: readonly RedisMonitorIntervalMs[] = [1000, 2000, 5000];

export const RedisMonitorHeader: React.FC<RedisMonitorHeaderProps> = React.memo(({
    connectionName,
    currentInfo,
    isRunning,
    refreshing,
    intervalMs,
    error,
    activeTab,
    slowlogCount,
    commandStatsCount,
    clientsCount,
    infoFieldCount,
    tr,
    onToggleRunning,
    onRefreshNow,
    onIntervalChange,
    onTabChange,
}) => {
    const role = currentInfo.role || '';
    const isMaster = role === 'master';
    const intervalSeconds = Math.round(intervalMs / 1000);
    const intervalRef = useRef<HTMLDivElement>(null);
    const tabsRef = useRef<HTMLDivElement>(null);

    const tabs: Array<{ key: RedisMonitorTabKey; label: string; badge?: number | null }> = [
        { key: 'overview', label: tr('redis_monitor.tab.overview') },
        { key: 'slowlog', label: tr('redis_monitor.tab.slowlog'), badge: slowlogCount },
        { key: 'commandstats', label: tr('redis_monitor.tab.commandstats'), badge: commandStatsCount },
        { key: 'clients', label: tr('redis_monitor.tab.clients'), badge: clientsCount > 0 ? clientsCount : null },
        { key: 'info', label: tr('redis_monitor.tab.info'), badge: infoFieldCount > 0 ? infoFieldCount : null },
    ];

    return (
        <div className="gn-v2-redis-monitor-header-shell">
            <div className="gn-v2-redis-monitor-header-card">
                <div className="gn-v2-redis-monitor-header-top">
                    <div className="gn-v2-redis-monitor-identity">
                        <span
                            className={`gn-v2-redis-monitor-live-dot${isRunning && !error ? ' is-live' : ''}${error ? ' is-error' : ''}`}
                            aria-hidden="true"
                        />
                        <span className="gn-v2-redis-monitor-title">{tr('redis_monitor.title.instance')}</span>
                        <span className="gn-v2-redis-monitor-meta-pill">{connectionName}</span>
                        {currentInfo.redis_version && (
                            <span className="gn-v2-redis-monitor-meta-pill is-accent">
                                Redis {currentInfo.redis_version}
                            </span>
                        )}
                        {role && (
                            <span className={`gn-v2-redis-monitor-meta-pill${isMaster ? ' is-success' : ' is-warn'}`}>
                                {role}
                            </span>
                        )}
                        {currentInfo.os && (
                            <span className="gn-v2-redis-monitor-meta-pill is-muted">{currentInfo.os}</span>
                        )}
                        {currentInfo.tcp_port && (
                            <span className="gn-v2-redis-monitor-meta-pill is-mono">:{currentInfo.tcp_port}</span>
                        )}
                    </div>

                    <div className="gn-v2-redis-monitor-controls">
                        {error && (
                            <Tag color="error" className="gn-v2-redis-monitor-error-tag">
                                {error}
                            </Tag>
                        )}
                        <span className={`gn-v2-redis-monitor-status-pill${isRunning && !error ? ' is-live' : ''}`}>
                            <span className="gn-v2-redis-monitor-status-dot" />
                            {isRunning
                                ? tr('redis_monitor.status.sampling', { seconds: intervalSeconds })
                                : tr('redis_monitor.status.paused')}
                        </span>

                        <div
                            ref={intervalRef}
                            className="gn-v2-redis-monitor-interval"
                            role="radiogroup"
                            aria-label="Polling interval"
                        >
                            <GonaviSlidingActivePill
                                containerRef={intervalRef}
                                activeSelector=".gn-v2-redis-monitor-seg-btn.is-active"
                                deps={[intervalMs]}
                                className="gn-redis-seg-active-pill"
                            />
                            {INTERVAL_OPTIONS.map((ms) => {
                                const active = intervalMs === ms;
                                return (
                                    <button
                                        key={ms}
                                        type="button"
                                        role="radio"
                                        aria-checked={active}
                                        data-redis-monitor-interval={ms}
                                        className={`gn-v2-redis-monitor-seg-btn${active ? ' is-active' : ''}`}
                                        onClick={() => onIntervalChange(ms)}
                                    >
                                        {ms / 1000}s
                                    </button>
                                );
                            })}
                        </div>

                        <Button
                            size="small"
                            data-redis-monitor-action="toggle-run"
                            type={isRunning ? 'default' : 'primary'}
                            icon={isRunning ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
                            onClick={onToggleRunning}
                        >
                            {isRunning ? tr('redis_monitor.action.pause_refresh') : tr('redis_monitor.action.resume_refresh')}
                        </Button>
                        <Button
                            size="small"
                            type="primary"
                            data-redis-monitor-action="refresh"
                            className={`gn-v2-redis-monitor-refresh-btn${refreshing ? ' is-spinning' : ''}`}
                            icon={<ReloadOutlined />}
                            onClick={onRefreshNow}
                        >
                            {tr('redis_monitor.action.refresh_now')}
                        </Button>
                    </div>
                </div>

                <div
                    ref={tabsRef}
                    className="gn-v2-redis-monitor-tabs"
                    role="tablist"
                    aria-label={tr('redis_monitor.title.instance')}
                >
                    <GonaviSlidingActivePill
                        containerRef={tabsRef}
                        activeSelector=".gn-v2-redis-monitor-tab.is-active"
                        deps={[activeTab, slowlogCount, commandStatsCount, clientsCount, infoFieldCount]}
                        className="gn-redis-tab-active-pill"
                    />
                    {tabs.map((tab) => {
                        const active = activeTab === tab.key;
                        return (
                            <button
                                key={tab.key}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                data-redis-monitor-tab={tab.key}
                                className={`gn-v2-redis-monitor-tab${active ? ' is-active' : ''}`}
                                onClick={() => onTabChange(tab.key)}
                            >
                                <span>{tab.label}</span>
                                {tab.badge !== undefined && tab.badge !== null && (
                                    <span className="gn-v2-redis-monitor-tab-badge">{tab.badge}</span>
                                )}
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
    );
});
