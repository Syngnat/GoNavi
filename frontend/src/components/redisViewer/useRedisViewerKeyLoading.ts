import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { confirmProductionMutation } from '../../utils/productionRiskConfirm';
import { RedisKeyInfo } from '../../types';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import {
    normalizeRedisCursor,
    getRedisScanLoadCount,
    REDIS_KEY_SEARCH_MAX_RESULT_COUNT,
    REDIS_LOAD_ALL_MAX_KEY_COUNT,
    mergeRedisKeyInfoLists,
} from './redisViewerHelpers';
import { message, type RadioChangeEvent } from 'antd';
import {
    type RedisSearchMode,
    normalizeRedisSearchInput,
    normalizeRedisSearchDraftChange,
} from '../../utils/redisSearchPattern';
import {
    buildRedisOverviewConfigSignature,
    foldRedisDatabaseKeyCounts,
    foldRedisDatabaseRowsOverview,
    setRedisSidebarOverviewCache,
} from '../sidebar/redisSidebarOverviewCache';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerStylesApi } from './useRedisViewerStyles';
import type { RedisViewerProps } from '../RedisViewer';

export interface UseRedisViewerKeyLoadingInput {
    connection: RedisViewerStateApi['connection'];
    tr: RedisViewerStateApi['tr'];
    getConfig: RedisViewerStylesApi['getConfig'];
    redisTopology: RedisViewerStateApi['redisTopology'];
    latestLoadRequestIdRef: RedisViewerStateApi['latestLoadRequestIdRef'];
    setLoading: RedisViewerStateApi['setLoading'];
    setLoadingAllKeys: RedisViewerStateApi['setLoadingAllKeys'];
    setKeys: RedisViewerStateApi['setKeys'];
    setCursor: RedisViewerStateApi['setCursor'];
    setHasMore: RedisViewerStateApi['setHasMore'];
    redisDB: RedisViewerProps['redisDB'];
    searchPattern: RedisViewerStateApi['searchPattern'];
    searchMode: RedisViewerStateApi['searchMode'];
    setSearchInput: RedisViewerStateApi['setSearchInput'];
    setSearchPattern: RedisViewerStateApi['setSearchPattern'];
    setSearchMode: RedisViewerStateApi['setSearchMode'];
    searchInput: RedisViewerStateApi['searchInput'];
    hasMore: RedisViewerStateApi['hasMore'];
    loading: RedisViewerStateApi['loading'];
    cursor: RedisViewerStateApi['cursor'];
    setSelectedKeys: RedisViewerStateApi['setSelectedKeys'];
    keys: RedisViewerStateApi['keys'];
}

export const useRedisViewerKeyLoading = ({
    connection,
    tr,
    getConfig,
    redisTopology,
    latestLoadRequestIdRef,
    setLoading,
    setLoadingAllKeys,
    setKeys,
    setCursor,
    setHasMore,
    redisDB,
    searchPattern,
    searchMode,
    setSearchInput,
    setSearchPattern,
    setSearchMode,
    searchInput,
    hasMore,
    loading,
    cursor,
    setSelectedKeys,
    keys,
}: UseRedisViewerKeyLoadingInput) => {
    const trRef = useRef(tr);
    trRef.current = tr;
    const getConfigRef = useRef(getConfig);
    getConfigRef.current = getConfig;
    const connectionRef = useRef(connection);
    connectionRef.current = connection;
    const redisTopologyRef = useRef(redisTopology);
    redisTopologyRef.current = redisTopology;
    const searchPatternRef = useRef(searchPattern);
    searchPatternRef.current = searchPattern;
    const searchModeRef = useRef(searchMode);
    searchModeRef.current = searchMode;
    const keysRef = useRef(keys);
    keysRef.current = keys;
    const cursorRef = useRef(cursor);
    cursorRef.current = cursor;
    const latestOverviewSyncRequestIdRef = useRef(0);

    const connectionRpcSignature = useMemo(() => {
        if (!connection) return '';
        const cfg = connection.config;
        const overviewSig = buildRedisOverviewConfigSignature(connection);
        const id = String(connection.id || '').trim();
        const user = String(cfg?.user || '').trim();
        const password = String(cfg?.password || '');
        const useSSL = cfg?.useSSL ? `1:${String(cfg?.sslMode || '')}` : '0';
        const useProxy = cfg?.useProxy ? `1:${String(cfg?.proxy?.host || '')}:${String(cfg?.proxy?.port ?? '')}` : '0';
        const useHttpTunnel = cfg?.useHttpTunnel
            ? `1:${String(cfg?.httpTunnel?.host || '')}:${String(cfg?.httpTunnel?.port ?? '')}`
            : '0';
        return `${id}|${overviewSig}|${user}|${password}|${useSSL}|${useProxy}|${useHttpTunnel}`;
    }, [connection]);

    const confirmRedisMutation = useCallback((target: string) => (
        confirmProductionMutation(
            connectionRef.current,
            trRef.current('connection.production_risk.action.modify_data'),
            target,
            trRef.current,
        )
    ), []);

    const scanRedisKeysPage = useCallback(async (
        config: Record<string, unknown>,
        pattern: string,
        fromCursor: string,
        targetCount: number
    ): Promise<{ scannedKeys: RedisKeyInfo[]; nextCursor: string }> => {
        const res = await (window as any).go.app.App.RedisScanKeys(
            buildRpcConnectionConfig(config as Parameters<typeof buildRpcConnectionConfig>[0]),
            pattern,
            fromCursor,
            targetCount
        );
        if (!res?.success) {
            throw new Error(String(res?.message || 'Unknown error'));
        }
        const result = res.data;
        return {
            scannedKeys: Array.isArray(result?.keys) ? result.keys : [],
            nextCursor: normalizeRedisCursor(result?.cursor),
        };
    }, []);

    const loadKeys = useCallback(async (
        pattern: string = '*',
        fromCursor: string = '0',
        append: boolean = false,
        targetCount?: number,
        scanToCompletion: boolean = false
    ) => {
        const config = getConfigRef.current();
        if (!config) return;

        const normalizedPattern = pattern.trim() || '*';
        const effectiveTargetCount = targetCount ?? getRedisScanLoadCount(
            normalizedPattern,
            append,
            redisTopologyRef.current === 'cluster',
        );
        const requestId = latestLoadRequestIdRef.current + 1;
        latestLoadRequestIdRef.current = requestId;

        setLoading(true);
        setLoadingAllKeys(false);
        try {
            let scanCursor = normalizeRedisCursor(fromCursor);
            let scannedKeys: RedisKeyInfo[] = [];
            let nextCursor = scanCursor;
            const keyMap = new Map<string, RedisKeyInfo>();
            const visitedCursors = new Set<string>();

            while (true) {
                if (visitedCursors.has(scanCursor)) {
                    throw new Error(`Redis scan cursor repeated: ${scanCursor}`);
                }
                visitedCursors.add(scanCursor);

                const page = await scanRedisKeysPage(
                    config,
                    normalizedPattern,
                    scanCursor,
                    effectiveTargetCount
                );
                if (requestId !== latestLoadRequestIdRef.current) {
                    return;
                }

                scannedKeys = page.scannedKeys;
                nextCursor = page.nextCursor;
                if (nextCursor !== '0' && nextCursor === scanCursor) {
                    throw new Error(`Redis scan cursor repeated: ${nextCursor}`);
                }
                if (scanToCompletion) {
                    scannedKeys.forEach((item) => keyMap.set(item.key, item));
                    if (keyMap.size > REDIS_KEY_SEARCH_MAX_RESULT_COUNT) {
                        throw new Error(`Redis search exceeded ${REDIS_KEY_SEARCH_MAX_RESULT_COUNT} Keys`);
                    }
                }
                if (nextCursor === '0' || (!scanToCompletion && scannedKeys.length > 0)) {
                    break;
                }
                scanCursor = nextCursor;
            }

            const loadedKeys = scanToCompletion ? Array.from(keyMap.values()) : scannedKeys;
            if (append) {
                setKeys(prev => mergeRedisKeyInfoLists(prev, loadedKeys));
            } else {
                setKeys(loadedKeys);
            }
            setCursor(nextCursor);
            setHasMore(nextCursor !== '0');
        } catch (e: unknown) {
            if (requestId !== latestLoadRequestIdRef.current) {
                return;
            }
            message.error(trRef.current('redis_viewer.message.load_keys_failed', {
                detail: e instanceof Error ? e.message : String(e),
            }));
        } finally {
            if (requestId === latestLoadRequestIdRef.current) {
                setLoading(false);
            }
        }
    }, [latestLoadRequestIdRef, scanRedisKeysPage, setCursor, setHasMore, setKeys, setLoading, setLoadingAllKeys]);

    const syncSidebarOverview = useCallback(async (isCancelled?: () => boolean) => {
        const activeConnection = connectionRef.current;
        if (!activeConnection) return;
        const config = getConfigRef.current();
        if (!config) return;
        const getDatabases = (window as any)?.go?.app?.App?.RedisGetDatabases;
        if (typeof getDatabases !== 'function') return;
        const requestId = latestOverviewSyncRequestIdRef.current + 1;
        latestOverviewSyncRequestIdRef.current = requestId;
        try {
            const res = await getDatabases(buildRpcConnectionConfig(config));
            if (isCancelled?.() || requestId !== latestOverviewSyncRequestIdRef.current) return;
            if (!res?.success || !Array.isArray(res.data)) return;
            const overview = foldRedisDatabaseRowsOverview(res.data, activeConnection.includeRedisDatabases);
            const dbKeyCounts = foldRedisDatabaseKeyCounts(res.data);
            setRedisSidebarOverviewCache(activeConnection, overview, overview ? dbKeyCounts : undefined);
        } catch {
            // Best-effort sidebar keyspace summary sync; never block key browsing.
        }
    }, []);

    useEffect(() => {
        if (!connectionRpcSignature) return;
        let cancelled = false;
        void syncSidebarOverview(() => cancelled);
        return () => {
            cancelled = true;
        };
    }, [connectionRpcSignature, redisDB, syncSidebarOverview]);

    useEffect(() => {
        if (!connectionRpcSignature) return;
        const activePattern = searchPatternRef.current;
        const activeMode = searchModeRef.current;
        void loadKeys(
            activePattern,
            '0',
            false,
            getRedisScanLoadCount(activePattern, false, redisTopologyRef.current === 'cluster'),
            activeMode !== 'exact' && activePattern !== '*'
        );
    }, [connectionRpcSignature, loadKeys, redisDB]);

    const executeSearch = useCallback((value: string, mode: RedisSearchMode = searchMode) => {
        const normalized = normalizeRedisSearchInput(value, mode);
        setSearchInput(normalized.keyword);
        setSearchPattern(normalized.pattern);
        setCursor('0');
        loadKeys(
            normalized.pattern,
            '0',
            false,
            getRedisScanLoadCount(normalized.pattern, false, redisTopology === 'cluster'),
            mode !== 'exact' && normalized.keyword !== ''
        );
    }, [loadKeys, redisTopology, searchMode]);

    const handleSearch = useCallback((value: string) => {
        executeSearch(value);
    }, [executeSearch]);

    const handleSearchInputChange = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
        const normalized = normalizeRedisSearchDraftChange(event.target.value, searchMode);
        setSearchInput(normalized.keyword);
        if (!normalized.shouldSearchImmediately) {
            return;
        }
        setSearchPattern(normalized.pattern);
        setCursor('0');
        loadKeys(
            normalized.pattern,
            '0',
            false,
            getRedisScanLoadCount(normalized.pattern, false, redisTopology === 'cluster'),
            searchMode !== 'exact' && normalized.keyword !== ''
        );
    }, [loadKeys, redisTopology, searchMode, setCursor, setSearchInput, setSearchPattern]);

    const handleSearchModeChange = useCallback((event: RadioChangeEvent) => {
        const nextMode = event.target.value as RedisSearchMode;
        setSearchMode(nextMode);
        executeSearch(searchInput, nextMode);
    }, [executeSearch, searchInput, setSearchMode]);

    const handleLoadMore = useCallback(() => {
        if (!hasMore || loading) {
            return;
        }
        loadKeys(searchPattern, cursor, true, getRedisScanLoadCount(searchPattern, true, redisTopology === 'cluster'));
    }, [cursor, hasMore, loadKeys, loading, redisTopology, searchPattern]);

    const handleLoadAllKeys = useCallback(async () => {
        const config = getConfigRef.current();
        if (!config || loading || !hasMore) {
            return;
        }

        const normalizedPattern = searchPattern.trim() || '*';
        const batchSize = getRedisScanLoadCount(normalizedPattern, true, redisTopologyRef.current === 'cluster');
        const keyMap = new Map<string, RedisKeyInfo>();
        keysRef.current.forEach((item) => keyMap.set(item.key, item));

        if (keyMap.size >= REDIS_LOAD_ALL_MAX_KEY_COUNT) {
            message.warning(
                trRef.current('redis_viewer.message.load_all_limit_reached', {
                    count: REDIS_LOAD_ALL_MAX_KEY_COUNT,
                }),
            );
            return;
        }

        const requestId = latestLoadRequestIdRef.current + 1;
        latestLoadRequestIdRef.current = requestId;

        setLoading(true);
        setLoadingAllKeys(true);
        try {
            let nextCursor = normalizeRedisCursor(cursorRef.current);
            let reachedCap = false;
            const visitedCursors = new Set<string>();

            do {
                if (visitedCursors.has(nextCursor)) {
                    throw new Error(`Redis scan cursor repeated: ${nextCursor}`);
                }
                visitedCursors.add(nextCursor);

                const { scannedKeys, nextCursor: scannedCursor } = await scanRedisKeysPage(
                    config,
                    normalizedPattern,
                    nextCursor,
                    batchSize
                );
                if (requestId !== latestLoadRequestIdRef.current) {
                    return;
                }
                let droppedFromCurrentBatch = false;
                for (const item of scannedKeys) {
                    if (keyMap.size >= REDIS_LOAD_ALL_MAX_KEY_COUNT && !keyMap.has(item.key)) {
                        reachedCap = true;
                        droppedFromCurrentBatch = true;
                        break;
                    }
                    keyMap.set(item.key, item);
                }
                if (scannedCursor !== '0' && scannedCursor === nextCursor) {
                    throw new Error(`Redis scan cursor repeated: ${scannedCursor}`);
                }
                // Keep the batch's starting cursor whenever the cap drops keys from this page so manual Load more can recover them.
                if (!droppedFromCurrentBatch) {
                    nextCursor = scannedCursor;
                }
                if (reachedCap || (keyMap.size >= REDIS_LOAD_ALL_MAX_KEY_COUNT && nextCursor !== '0')) {
                    reachedCap = true;
                    break;
                }
            } while (nextCursor !== '0');

            setKeys(Array.from(keyMap.values()));
            setCursor(nextCursor);
            setHasMore(nextCursor !== '0');
            if (reachedCap) {
                message.warning(
                    trRef.current('redis_viewer.message.load_all_limit_reached', {
                        count: REDIS_LOAD_ALL_MAX_KEY_COUNT,
                    }),
                );
            }
        } catch (e: unknown) {
            if (requestId !== latestLoadRequestIdRef.current) {
                return;
            }
            message.error(trRef.current('redis_viewer.message.load_keys_failed', {
                detail: e instanceof Error ? e.message : String(e),
            }));
        } finally {
            if (requestId === latestLoadRequestIdRef.current) {
                setLoading(false);
                setLoadingAllKeys(false);
            }
        }
    }, [hasMore, latestLoadRequestIdRef, loading, scanRedisKeysPage, searchPattern, setCursor, setHasMore, setKeys, setLoading, setLoadingAllKeys]);

    const handleRefresh = useCallback(() => {
        setCursor('0');
        void syncSidebarOverview();
        return loadKeys(
            searchPattern,
            '0',
            false,
            getRedisScanLoadCount(searchPattern, false, redisTopology === 'cluster'),
            searchMode !== 'exact' && searchPattern !== '*'
        );
    }, [loadKeys, redisTopology, searchMode, searchPattern, setCursor, syncSidebarOverview]);

    const handleSelectAllLoadedKeys = useCallback(() => {
        setSelectedKeys(keys.map((item) => item.key));
    }, [keys]);

    const handleClearAllSelectedKeys = useCallback(() => {
        setSelectedKeys([]);
    }, []);
    return {
        confirmRedisMutation,
        loadKeys,
        syncSidebarOverview,
        executeSearch,
        handleSearch,
        handleSearchInputChange,
        handleSearchModeChange,
        handleLoadMore,
        handleLoadAllKeys,
        handleRefresh,
        handleSelectAllLoadedKeys,
        handleClearAllSelectedKeys,
    };
};

export type RedisViewerKeyLoadingApi = ReturnType<typeof useRedisViewerKeyLoading>;
