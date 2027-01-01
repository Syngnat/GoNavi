import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Spin } from 'antd';
import { useStore } from '../store';
import { SavedConnection } from '../types';
import { buildRpcConnectionConfig } from '../utils/connectionRpcConfig';
import { t, type I18nParams } from '../i18n';
import { useOptionalI18n } from '../i18n/provider';
import {
    DEFAULT_BACKGROUND_POLL_IDLE_SUSPEND_MS,
    isDocumentHidden,
    isUserIdle,
    markUserActivity,
    subscribeDocumentVisibility,
    subscribeUserActivity,
} from '../utils/documentVisibilityPause';
import { readEffectiveBodyMotionLevel, type GonaviMotionLevel } from '../utils/motionRuntime';
import { RedisExecuteCommand, RedisGetServerInfo } from '../../wailsjs/go/app/App';
import {
    parseRedisClientList,
    parseRedisCommandStats,
    parseRedisKeyspaceDbs,
    parseRedisMetricPoint,
    parseRedisSlowlog,
    type RedisClientEntry,
    type RedisCommandStatEntry,
    type RedisMonitorMetricPoint,
    type RedisSlowlogEntry,
} from './redisMonitor/redisMonitorParsers';
import {
    RedisMonitorHeader,
    type RedisMonitorIntervalMs,
    type RedisMonitorTabKey,
} from './redisMonitor/RedisMonitorHeader';
import { RedisMonitorOverviewTab } from './redisMonitor/RedisMonitorOverviewTab';
import {
    RedisClientListPanel,
    RedisCommandStatsPanel,
    RedisServerInfoPanel,
    RedisSlowlogPanel,
} from './redisMonitor/RedisMonitorDiagnosticsTabs';

interface RedisMonitorProps {
    connectionId: string;
    redisDB: number;
    isActive?: boolean;
}

const MAX_HISTORY_POINTS = 60;
const DEFAULT_POLL_INTERVAL_MS: RedisMonitorIntervalMs = 2000;
const INFO_PANEL_POLL_SYNC_INTERVAL_MS = 10_000;
const EMPTY_KEYSPACE = parseRedisKeyspaceDbs({});

const RedisMonitor: React.FC<RedisMonitorProps> = ({ connectionId, redisDB, isActive = true }) => {
    const connection = useStore(
        useCallback(
            (state) => state.connections.find((c: SavedConnection) => c.id === connectionId),
            [connectionId],
        ),
    );
    const theme = useStore((state) => state.theme);
    const motionLevelPref = useStore((state) => state.appearance?.motionLevel);
    const reduceMotionPref = useStore((state) => state.appearance?.reduceMotion);
    const lowSpecPref = useStore((state) => state.appearance?.lowSpecMode);
    const darkMode = theme === 'dark';
    const effectiveMotionLevel: GonaviMotionLevel = useMemo(() => {
        if (reduceMotionPref || lowSpecPref === true) return 'reduced';
        if (motionLevelPref === 'fluid' || motionLevelPref === 'snappy' || motionLevelPref === 'reduced') {
            return motionLevelPref;
        }
        return readEffectiveBodyMotionLevel();
    }, [lowSpecPref, motionLevelPref, reduceMotionPref]);
    const i18n = useOptionalI18n();
    const i18nLanguage = i18n?.language;
    const tr = useCallback(
        (key: string, params?: I18nParams) => t(key, params, i18nLanguage),
        [i18nLanguage],
    );

    const [isRunning, setIsRunning] = useState(true);
    const [intervalMs, setIntervalMs] = useState<RedisMonitorIntervalMs>(DEFAULT_POLL_INTERVAL_MS);
    const [activeTab, setActiveTab] = useState<RedisMonitorTabKey>('overview');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [history, setHistory] = useState<RedisMonitorMetricPoint[]>([]);
    const [currentInfo, setCurrentInfo] = useState<Record<string, string>>({});
    const [infoPanelInfo, setInfoPanelInfo] = useState<Record<string, string>>({});

    const [slowlogLimit, setSlowlogLimit] = useState<32 | 64 | 128>(64);
    const [slowlogEntries, setSlowlogEntries] = useState<RedisSlowlogEntry[]>([]);
    const [slowlogLoaded, setSlowlogLoaded] = useState(false);
    const [slowlogLoading, setSlowlogLoading] = useState(false);
    const [slowlogError, setSlowlogError] = useState<string | null>(null);

    const [commandStats, setCommandStats] = useState<RedisCommandStatEntry[]>([]);
    const [commandStatsLoaded, setCommandStatsLoaded] = useState(false);
    const [commandStatsLoading, setCommandStatsLoading] = useState(false);
    const [commandStatsError, setCommandStatsError] = useState<string | null>(null);

    const [clientsList, setClientsList] = useState<RedisClientEntry[]>([]);
    const [clientsLoaded, setClientsLoaded] = useState(false);
    const [clientsLoading, setClientsLoading] = useState(false);
    const [clientsError, setClientsError] = useState<string | null>(null);

    const mountedRef = useRef(false);
    const monitorActiveRef = useRef(false);
    const autoRefreshEnabledRef = useRef(false);
    const windowBlurredRef = useRef(false);
    const idleSuspendedRef = useRef(false);
    const intervalMsRef = useRef<RedisMonitorIntervalMs>(DEFAULT_POLL_INTERVAL_MS);
    const pollingGenerationRef = useRef(0);
    const inFlightGenerationsRef = useRef(new Set<number>());
    const nextPollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const latestPointRef = useRef<RedisMonitorMetricPoint | null>(null);
    const requestMetricsRef = useRef<(generation: number, options?: { manual?: boolean }) => Promise<void>>(async () => undefined);
    const slowlogRequestIdRef = useRef(0);
    const commandStatsRequestIdRef = useRef(0);
    const clientsRequestIdRef = useRef(0);
    const activeTabRef = useRef<RedisMonitorTabKey>(activeTab);
    activeTabRef.current = activeTab;
    const slowlogLimitRef = useRef<32 | 64 | 128>(slowlogLimit);
    slowlogLimitRef.current = slowlogLimit;
    const isActiveRef = useRef(isActive);
    isActiveRef.current = isActive;
    const connectionRef = useRef(connection);
    connectionRef.current = connection;
    const currentInfoRef = useRef(currentInfo);
    currentInfoRef.current = currentInfo;
    const lastInfoPanelSyncAtRef = useRef(0);
    const targetKeyRef = useRef(`${connectionId}:${redisDB}`);

    intervalMsRef.current = intervalMs;

    const formatFetchError = useCallback(
        (detail?: unknown) => tr('redis_monitor.message.fetch_failed', {
            detail: String(detail || tr('common.unknown')),
        }),
        [tr],
    );

    const fetchMetrics = useCallback(async (generation: number, options?: { manual?: boolean }) => {
        if (!connection) return;
        const isManual = options?.manual === true;
        if (isManual) {
            setRefreshing(true);
        }
        try {
            const config = buildRpcConnectionConfig(connection.config, { redisDB });
            const res = await RedisGetServerInfo(config);

            if (
                !mountedRef.current
                || !monitorActiveRef.current
                || generation !== pollingGenerationRef.current
            ) {
                return;
            }

            if (!res.success) {
                setError(formatFetchError(res.message));
                setLoading(false);
                return;
            }

            setError(null);
            const infoMap = (res.data || {}) as Record<string, string>;
            const now = Date.now();
            setCurrentInfo(infoMap);
            if (
                isManual
                || lastInfoPanelSyncAtRef.current === 0
                || (
                    activeTabRef.current === 'info'
                    && now - lastInfoPanelSyncAtRef.current >= INFO_PANEL_POLL_SYNC_INTERVAL_MS
                )
            ) {
                lastInfoPanelSyncAtRef.current = now;
                setInfoPanelInfo(infoMap);
            }

            const point = parseRedisMetricPoint(infoMap, latestPointRef.current, now);
            latestPointRef.current = point;
            setHistory((prev) => {
                const next = [...prev, point];
                return next.length > MAX_HISTORY_POINTS ? next.slice(next.length - MAX_HISTORY_POINTS) : next;
            });
            setLoading(false);
        } catch (err: unknown) {
            if (
                mountedRef.current
                && monitorActiveRef.current
                && generation === pollingGenerationRef.current
            ) {
                const messageText = err instanceof Error ? err.message : String(err);
                setError(formatFetchError(messageText));
                setLoading(false);
            }
        } finally {
            if (isManual && mountedRef.current) {
                setRefreshing(false);
            }
        }
    }, [connection, formatFetchError, redisDB]);

    const clearNextPollTimer = useCallback(() => {
        if (nextPollTimerRef.current === null) return;
        clearTimeout(nextPollTimerRef.current);
        nextPollTimerRef.current = null;
    }, []);

    const requestMetrics = useCallback(async (generation: number, options?: { manual?: boolean }) => {
        if (
            !monitorActiveRef.current
            || generation !== pollingGenerationRef.current
            || inFlightGenerationsRef.current.has(generation)
        ) {
            return;
        }

        clearNextPollTimer();
        inFlightGenerationsRef.current.add(generation);
        try {
            await fetchMetrics(generation, options);
        } finally {
            inFlightGenerationsRef.current.delete(generation);
            const pausedByIdle = isUserIdle(DEFAULT_BACKGROUND_POLL_IDLE_SUSPEND_MS);
            if (pausedByIdle) {
                idleSuspendedRef.current = true;
            }
            if (
                mountedRef.current
                && monitorActiveRef.current
                && autoRefreshEnabledRef.current
                && !isDocumentHidden()
                && !windowBlurredRef.current
                && !pausedByIdle
                && generation === pollingGenerationRef.current
            ) {
                nextPollTimerRef.current = setTimeout(() => {
                    nextPollTimerRef.current = null;
                    void requestMetricsRef.current(generation);
                }, intervalMsRef.current);
            }
        }
    }, [clearNextPollTimer, fetchMetrics]);
    requestMetricsRef.current = requestMetrics;

    const loadSlowlog = useCallback(async (limit: 32 | 64 | 128 = slowlogLimitRef.current) => {
        if (!connection) return;
        const requestId = ++slowlogRequestIdRef.current;
        const requestTargetKey = targetKeyRef.current;
        setSlowlogLoading(true);
        try {
            const config = buildRpcConnectionConfig(connection.config, { redisDB });
            const res = await RedisExecuteCommand(config, `SLOWLOG GET ${limit}`);
            if (
                !mountedRef.current
                || slowlogRequestIdRef.current !== requestId
                || targetKeyRef.current !== requestTargetKey
            ) {
                return;
            }
            if (!res.success) {
                setSlowlogError(res.message || tr('common.unknown'));
                return;
            }
            setSlowlogError(null);
            setSlowlogEntries(parseRedisSlowlog(res.data));
            setSlowlogLoaded(true);
        } catch (err: unknown) {
            if (
                mountedRef.current
                && slowlogRequestIdRef.current === requestId
                && targetKeyRef.current === requestTargetKey
            ) {
                setSlowlogError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            if (mountedRef.current && slowlogRequestIdRef.current === requestId) {
                setSlowlogLoading(false);
            }
        }
    }, [connection, redisDB, tr]);

    const loadCommandStats = useCallback(async () => {
        if (!connection) return;
        const requestId = ++commandStatsRequestIdRef.current;
        const requestTargetKey = targetKeyRef.current;
        setCommandStatsLoading(true);
        try {
            const config = buildRpcConnectionConfig(connection.config, { redisDB });
            const res = await RedisExecuteCommand(config, 'INFO COMMANDSTATS');
            if (
                !mountedRef.current
                || commandStatsRequestIdRef.current !== requestId
                || targetKeyRef.current !== requestTargetKey
            ) {
                return;
            }
            if (!res.success) {
                setCommandStatsError(res.message || tr('common.unknown'));
                return;
            }
            setCommandStatsError(null);
            setCommandStats(parseRedisCommandStats(res.data));
            setCommandStatsLoaded(true);
        } catch (err: unknown) {
            if (
                mountedRef.current
                && commandStatsRequestIdRef.current === requestId
                && targetKeyRef.current === requestTargetKey
            ) {
                setCommandStatsError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            if (mountedRef.current && commandStatsRequestIdRef.current === requestId) {
                setCommandStatsLoading(false);
            }
        }
    }, [connection, redisDB, tr]);

    const loadClients = useCallback(async () => {
        if (!connection) return;
        const requestId = ++clientsRequestIdRef.current;
        const requestTargetKey = targetKeyRef.current;
        setClientsLoading(true);
        try {
            const config = buildRpcConnectionConfig(connection.config, { redisDB });
            const res = await RedisExecuteCommand(config, 'CLIENT LIST');
            if (
                !mountedRef.current
                || clientsRequestIdRef.current !== requestId
                || targetKeyRef.current !== requestTargetKey
            ) {
                return;
            }
            if (!res.success) {
                setClientsError(res.message || tr('common.unknown'));
                return;
            }
            setClientsError(null);
            setClientsList(parseRedisClientList(res.data));
            setClientsLoaded(true);
        } catch (err: unknown) {
            if (
                mountedRef.current
                && clientsRequestIdRef.current === requestId
                && targetKeyRef.current === requestTargetKey
            ) {
                setClientsError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            if (mountedRef.current && clientsRequestIdRef.current === requestId) {
                setClientsLoading(false);
            }
        }
    }, [connection, redisDB, tr]);

    const loadSlowlogRef = useRef(loadSlowlog);
    loadSlowlogRef.current = loadSlowlog;
    const loadCommandStatsRef = useRef(loadCommandStats);
    loadCommandStatsRef.current = loadCommandStats;
    const loadClientsRef = useRef(loadClients);
    loadClientsRef.current = loadClients;

    const frozenOverviewRef = useRef({
        history,
        currentInfo,
        keyspace: EMPTY_KEYSPACE,
    });

    useEffect(() => {
        const nextKey = `${connectionId}:${redisDB}`;
        if (targetKeyRef.current === nextKey) return;
        targetKeyRef.current = nextKey;
        slowlogRequestIdRef.current += 1;
        commandStatsRequestIdRef.current += 1;
        clientsRequestIdRef.current += 1;
        latestPointRef.current = null;
        lastInfoPanelSyncAtRef.current = 0;
        frozenOverviewRef.current = {
            history: [],
            currentInfo: {},
            keyspace: EMPTY_KEYSPACE,
        };
        setHistory([]);
        setCurrentInfo({});
        setInfoPanelInfo({});
        setError(null);
        setLoading(true);
        setSlowlogEntries([]);
        setSlowlogLoaded(false);
        setSlowlogLoading(false);
        setSlowlogError(null);
        setCommandStats([]);
        setCommandStatsLoaded(false);
        setCommandStatsLoading(false);
        setCommandStatsError(null);
        setClientsList([]);
        setClientsLoaded(false);
        setClientsLoading(false);
        setClientsError(null);

        if (isActiveRef.current && connectionRef.current) {
            if (activeTabRef.current === 'slowlog') {
                void loadSlowlogRef.current(slowlogLimitRef.current);
            } else if (activeTabRef.current === 'commandstats') {
                void loadCommandStatsRef.current();
            } else if (activeTabRef.current === 'clients') {
                void loadClientsRef.current();
            }
        }
    }, [connectionId, redisDB]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            monitorActiveRef.current = false;
            autoRefreshEnabledRef.current = false;
            pollingGenerationRef.current += 1;
            slowlogRequestIdRef.current += 1;
            commandStatsRequestIdRef.current += 1;
            clientsRequestIdRef.current += 1;
            inFlightGenerationsRef.current.clear();
            clearNextPollTimer();
        };
    }, [clearNextPollTimer]);

    useEffect(() => {
        clearNextPollTimer();
        markUserActivity();
        idleSuspendedRef.current = false;
        windowBlurredRef.current = false;
        const generation = ++pollingGenerationRef.current;
        const monitorActive = isActive && Boolean(connection);
        monitorActiveRef.current = monitorActive;
        autoRefreshEnabledRef.current = monitorActive && isRunning;

        if (!autoRefreshEnabledRef.current) {
            return () => {
                if (pollingGenerationRef.current !== generation) return;
                pollingGenerationRef.current += 1;
                monitorActiveRef.current = false;
                autoRefreshEnabledRef.current = false;
                inFlightGenerationsRef.current.delete(generation);
                clearNextPollTimer();
            };
        }

        if (!isDocumentHidden() && !windowBlurredRef.current) {
            void requestMetricsRef.current(generation);
        }

        const resumeIfAllowed = () => {
            if (pollingGenerationRef.current !== generation) return;
            if (!autoRefreshEnabledRef.current || isDocumentHidden() || windowBlurredRef.current) return;
            idleSuspendedRef.current = false;
            void requestMetricsRef.current(generation);
        };

        const unsubscribeVisibility = subscribeDocumentVisibility((hidden) => {
            if (pollingGenerationRef.current !== generation) return;
            if (hidden) {
                clearNextPollTimer();
                return;
            }
            resumeIfAllowed();
        });

        const unsubscribeActivity = subscribeUserActivity(() => {
            if (pollingGenerationRef.current !== generation || !idleSuspendedRef.current) return;
            resumeIfAllowed();
        });

        const handleWindowBlur = () => {
            if (pollingGenerationRef.current !== generation) return;
            windowBlurredRef.current = true;
            clearNextPollTimer();
        };

        const handleWindowFocus = () => {
            if (pollingGenerationRef.current !== generation) return;
            windowBlurredRef.current = false;
            markUserActivity();
            resumeIfAllowed();
        };

        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('blur', handleWindowBlur);
            window.addEventListener('focus', handleWindowFocus);
        }

        return () => {
            unsubscribeVisibility();
            unsubscribeActivity();
            if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                window.removeEventListener('blur', handleWindowBlur);
                window.removeEventListener('focus', handleWindowFocus);
            }
            if (pollingGenerationRef.current !== generation) return;
            pollingGenerationRef.current += 1;
            monitorActiveRef.current = false;
            autoRefreshEnabledRef.current = false;
            inFlightGenerationsRef.current.delete(generation);
            clearNextPollTimer();
        };
    }, [clearNextPollTimer, connection, intervalMs, isActive, isRunning, requestMetrics]);

    const handleTabChange = useCallback((nextTab: RedisMonitorTabKey) => {
        setActiveTab(nextTab);
        if (nextTab === 'slowlog' && !slowlogLoaded && !slowlogLoading) {
            void loadSlowlog(slowlogLimitRef.current);
        } else if (nextTab === 'commandstats' && !commandStatsLoaded && !commandStatsLoading) {
            void loadCommandStats();
        } else if (nextTab === 'clients' && !clientsLoaded && !clientsLoading) {
            void loadClients();
        } else if (nextTab === 'info') {
            lastInfoPanelSyncAtRef.current = Date.now();
            setInfoPanelInfo(currentInfoRef.current);
        }
    }, [
        clientsLoaded,
        clientsLoading,
        commandStatsLoaded,
        commandStatsLoading,
        loadClients,
        loadCommandStats,
        loadSlowlog,
        slowlogLoaded,
        slowlogLoading,
    ]);

    const handleToggleRunning = useCallback(() => {
        setIsRunning((prev) => !prev);
    }, []);

    const handleRefreshNow = useCallback(() => {
        markUserActivity();
        idleSuspendedRef.current = false;
        void requestMetricsRef.current(pollingGenerationRef.current, { manual: true });
        if (activeTab === 'slowlog') void loadSlowlog(slowlogLimitRef.current);
        if (activeTab === 'commandstats') void loadCommandStats();
        if (activeTab === 'clients') void loadClients();
    }, [activeTab, loadClients, loadCommandStats, loadSlowlog]);

    const handleSlowlogLimitChange = useCallback((nextLimit: 32 | 64 | 128) => {
        setSlowlogLimit(nextLimit);
        void loadSlowlog(nextLimit);
    }, [loadSlowlog]);

    const handleReloadSlowlog = useCallback(() => {
        void loadSlowlog(slowlogLimitRef.current);
    }, [loadSlowlog]);

    const handleReloadCommandStats = useCallback(() => {
        void loadCommandStats();
    }, [loadCommandStats]);

    const handleReloadClients = useCallback(() => {
        void loadClients();
    }, [loadClients]);

    const keyspace = useMemo(() => parseRedisKeyspaceDbs(currentInfo), [currentInfo]);
    const infoFieldCount = useMemo(() => Object.keys(currentInfo).length, [currentInfo]);
    const clientsCount = Number.parseInt(currentInfo.connected_clients || '0', 10) || clientsList.length;

    const isOverviewVisible = isActive && activeTab === 'overview';
    if (isOverviewVisible) {
        frozenOverviewRef.current = {
            history,
            currentInfo,
            keyspace,
        };
    }
    const overviewSnapshot = isOverviewVisible
        ? { history, currentInfo, keyspace }
        : frozenOverviewRef.current;

    if (!connection) {
        return <div className="gn-v2-redis-monitor-missing">{tr('redis_monitor.state.connection_not_found')}</div>;
    }

    return (
        <div className="gn-v2-redis-monitor-shell">
            <RedisMonitorHeader
                connectionName={connection.name}
                currentInfo={currentInfo}
                isRunning={isRunning}
                refreshing={refreshing}
                intervalMs={intervalMs}
                error={error}
                activeTab={activeTab}
                slowlogCount={slowlogLoaded ? slowlogEntries.length : null}
                commandStatsCount={commandStatsLoaded ? commandStats.length : null}
                clientsCount={clientsCount}
                infoFieldCount={infoFieldCount}
                tr={tr}
                onToggleRunning={handleToggleRunning}
                onRefreshNow={handleRefreshNow}
                onIntervalChange={setIntervalMs}
                onTabChange={handleTabChange}
            />

            <div className="gn-v2-redis-monitor-body">
                {loading && history.length === 0 && activeTab === 'overview' ? (
                    <div className="gn-v2-redis-monitor-loading">
                        <Spin />
                    </div>
                ) : (
                    <>
                        <div
                            className={`gn-v2-redis-monitor-tab-stage${activeTab === 'overview' ? ' is-active' : ''}`}
                            hidden={activeTab !== 'overview'}
                        >
                            <RedisMonitorOverviewTab
                                history={overviewSnapshot.history}
                                currentInfo={overviewSnapshot.currentInfo}
                                keyspace={overviewSnapshot.keyspace}
                                darkMode={darkMode}
                                motionLevel={effectiveMotionLevel}
                                tr={tr}
                            />
                        </div>
                        {activeTab !== 'overview' && (
                            <div key={activeTab} className="gn-v2-redis-monitor-tab-stage is-active">
                                {activeTab === 'slowlog' && (
                                    <RedisSlowlogPanel
                                        entries={slowlogEntries}
                                        limit={slowlogLimit}
                                        onLimitChange={handleSlowlogLimitChange}
                                        loading={slowlogLoading}
                                        error={slowlogError}
                                        onReload={handleReloadSlowlog}
                                        tr={tr}
                                    />
                                )}
                                {activeTab === 'commandstats' && (
                                    <RedisCommandStatsPanel
                                        entries={commandStats}
                                        loading={commandStatsLoading}
                                        error={commandStatsError}
                                        onReload={handleReloadCommandStats}
                                        tr={tr}
                                    />
                                )}
                                {activeTab === 'clients' && (
                                    <RedisClientListPanel
                                        entries={clientsList}
                                        loading={clientsLoading}
                                        error={clientsError}
                                        onReload={handleReloadClients}
                                        tr={tr}
                                    />
                                )}
                                {activeTab === 'info' && (
                                    <RedisServerInfoPanel currentInfo={infoPanelInfo} tr={tr} />
                                )}
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
};

export default RedisMonitor;
