import {
    type RedisListSortOrder,
    isRedisKeyGoneErrorMessage,
    matchesRedisSearchPattern,
    mergeRedisKeyInfoLists,
} from './redisViewerHelpers';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { message } from 'antd';
import { useCallback, useRef } from 'react';
import { applyRenamedRedisKeyState } from '../redisViewerTree';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerStylesApi } from './useRedisViewerStyles';
import type { RedisViewerImportExportApi } from './useRedisViewerImportExport';
import type { RedisViewerKeyLoadingApi } from './useRedisViewerKeyLoading';
import type { RedisViewerProps } from '../RedisViewer';
import type { RedisValue } from '../../types';

interface RedisBridgeResponse<T = unknown> {
    success?: boolean;
    message?: string;
    data?: T;
}

interface RedisViewerBridgeApp {
    RedisGetListValue: (config: unknown, key: string, desc: boolean) => Promise<RedisBridgeResponse<RedisValue>>;
    RedisGetValue: (config: unknown, key: string) => Promise<RedisBridgeResponse<RedisValue>>;
    RedisDeleteKeys: (config: unknown, keys: string[]) => Promise<RedisBridgeResponse<{ deleted?: number }>>;
    RedisSetTTL: (config: unknown, key: string, ttl: number) => Promise<RedisBridgeResponse>;
    RedisSetString: (config: unknown, key: string, value: string, ttl: number) => Promise<RedisBridgeResponse>;
    RedisKeyExists: (config: unknown, key: string) => Promise<RedisBridgeResponse<{ exists?: boolean }>>;
    RedisRenameKey: (config: unknown, oldKey: string, newKey: string) => Promise<RedisBridgeResponse>;
}

const getRedisBridgeApp = (): RedisViewerBridgeApp => (
    (window as unknown as { go: { app: { App: RedisViewerBridgeApp } } }).go.app.App
);

const getRedisTypeColor = (type: string) => {
    switch (type) {
        case 'string': return 'green';
        case 'hash': return 'blue';
        case 'list': return 'orange';
        case 'set': return 'purple';
        case 'zset': return 'magenta';
        case 'stream': return 'cyan';
        default: return 'default';
    }
};

export interface UseRedisViewerKeyActionsInput {
    listSortOrder: RedisViewerStateApi['listSortOrder'];
    setListSortOrder: RedisViewerStateApi['setListSortOrder'];
    getConfig: RedisViewerStylesApi['getConfig'];
    setValueLoading: RedisViewerStateApi['setValueLoading'];
    setKeyValue: RedisViewerStateApi['setKeyValue'];
    setSelectedKey: RedisViewerStateApi['setSelectedKey'];
    removeMissingKeyFromView: RedisViewerImportExportApi['removeMissingKeyFromView'];
    tr: RedisViewerStateApi['tr'];
    redisDB: RedisViewerProps['redisDB'];
    confirmRedisMutation: RedisViewerKeyLoadingApi['confirmRedisMutation'];
    setKeys: RedisViewerStateApi['setKeys'];
    selectedKey: RedisViewerStateApi['selectedKey'];
    setSelectedKeys: RedisViewerStateApi['setSelectedKeys'];
    ttlForm: RedisViewerStateApi['ttlForm'];
    setTtlModalOpen: RedisViewerStateApi['setTtlModalOpen'];
    handleRefresh: RedisViewerKeyLoadingApi['handleRefresh'];
    syncSidebarOverview?: RedisViewerKeyLoadingApi['syncSidebarOverview'];
    searchPattern: RedisViewerStateApi['searchPattern'];
    searchMode?: RedisViewerStateApi['searchMode'];
    keyValue: RedisViewerStateApi['keyValue'];
    setEditModalOpen: RedisViewerStateApi['setEditModalOpen'];
    setEditModalInitial: RedisViewerStateApi['setEditModalInitial'];
    latestValueRequestIdRef: RedisViewerStateApi['latestValueRequestIdRef'];
    mountedRef: RedisViewerStateApi['mountedRef'];
    newKeyForm: RedisViewerStateApi['newKeyForm'];
    setNewKeyModalOpen: RedisViewerStateApi['setNewKeyModalOpen'];
    setTreeContextMenu: RedisViewerStateApi['setTreeContextMenu'];
    setRenameTargetKey: RedisViewerStateApi['setRenameTargetKey'];
    renameKeyForm: RedisViewerStateApi['renameKeyForm'];
    setRenameKeyModalOpen: RedisViewerStateApi['setRenameKeyModalOpen'];
    renameTargetKey: RedisViewerStateApi['renameTargetKey'];
}

export const useRedisViewerKeyActions = ({
    listSortOrder,
    setListSortOrder,
    getConfig,
    setValueLoading,
    setKeyValue,
    setSelectedKey,
    removeMissingKeyFromView,
    tr,
    redisDB,
    confirmRedisMutation,
    setKeys,
    selectedKey,
    setSelectedKeys,
    ttlForm,
    setTtlModalOpen,
    handleRefresh,
    syncSidebarOverview,
    searchPattern,
    searchMode,
    keyValue,
    setEditModalOpen,
    setEditModalInitial,
    latestValueRequestIdRef,
    mountedRef,
    newKeyForm,
    setNewKeyModalOpen,
    setTreeContextMenu,
    setRenameTargetKey,
    renameKeyForm,
    setRenameKeyModalOpen,
    renameTargetKey,
}: UseRedisViewerKeyActionsInput) => {
    const selectedKeyRef = useRef(selectedKey);
    selectedKeyRef.current = selectedKey;
    const searchPatternRef = useRef(searchPattern);
    searchPatternRef.current = searchPattern;
    const searchModeRef = useRef(searchMode);
    searchModeRef.current = searchMode;

    const loadKeyValue = async (key: string, requestedListSortOrder: RedisListSortOrder = listSortOrder) => {
        const config = getConfig();
        if (!config) return;

        const requestId = latestValueRequestIdRef.current + 1;
        latestValueRequestIdRef.current = requestId;
        const isStale = () => !mountedRef.current || requestId !== latestValueRequestIdRef.current;

        setValueLoading(true);
        try {
            const appApi = getRedisBridgeApp();
            const rpcConfig = buildRpcConnectionConfig(config);
            const res = requestedListSortOrder === 'descend'
                ? await appApi.RedisGetListValue(rpcConfig, key, true)
                : await appApi.RedisGetValue(rpcConfig, key);
            if (isStale()) return;
            if (res.success && res.data) {
                setKeyValue(res.data);
                setSelectedKey(key);
                setListSortOrder(res.data?.type === 'list' ? requestedListSortOrder : null);
            } else {
                const messageText = String(res.message || '');
                if (isRedisKeyGoneErrorMessage(messageText)) {
                    removeMissingKeyFromView(key);
                    message.warning(tr('redis_viewer.message.key_missing_removed'));
                } else {
                    message.error(tr('redis_viewer.message.value_load_failed', { detail: messageText }));
                }
            }
        } catch (e: unknown) {
            if (isStale()) return;
            const messageText = e instanceof Error ? e.message : String(e);
            if (isRedisKeyGoneErrorMessage(messageText)) {
                removeMissingKeyFromView(key);
                message.warning(tr('redis_viewer.message.key_missing_removed'));
            } else {
                message.error(tr('redis_viewer.message.value_load_failed', { detail: messageText }));
            }
        } finally {
            if (!isStale()) {
                setValueLoading(false);
            }
        }
    };

    const handleDeleteKeys = useCallback(async (keysToDelete: string[]) => {
        const config = getConfig();
        if (!config) return;
        if (!await confirmRedisMutation(`db${redisDB} / ${keysToDelete.join(', ')}`)) return;

        try {
            const res = await getRedisBridgeApp().RedisDeleteKeys(buildRpcConnectionConfig(config), keysToDelete);
            if (res.success) {
                setKeys(prev => prev.filter(k => !keysToDelete.includes(k.key)));
                const liveSelected = selectedKeyRef.current;
                if (liveSelected && keysToDelete.includes(liveSelected)) {
                    latestValueRequestIdRef.current += 1;
                    setSelectedKey(null);
                    setKeyValue(null);
                    setListSortOrder(null);
                    setValueLoading(false);
                }
                setSelectedKeys([]);
                void syncSidebarOverview?.();
                message.success(tr('redis_viewer.message.deleted_keys', { count: res.data?.deleted ?? keysToDelete.length }));
            } else {
                message.error(tr('redis_viewer.message.delete_failed', { detail: res.message || '' }));
            }
        } catch (e: unknown) {
            message.error(tr('redis_viewer.message.delete_failed', { detail: e instanceof Error ? e.message : String(e) }));
        }
    }, [confirmRedisMutation, getConfig, latestValueRequestIdRef, redisDB, setKeyValue, setKeys, setListSortOrder, setSelectedKey, setSelectedKeys, setValueLoading, syncSidebarOverview, tr]);

    const handleDeleteCurrentKey = useCallback(async () => {
        const target = selectedKeyRef.current;
        if (!target) return;
        await handleDeleteKeys([target]);
    }, [handleDeleteKeys]);

    const handleSetTTL = async () => {
        const config = getConfig();
        const targetKey = selectedKeyRef.current;
        if (!config || !targetKey) return;

        try {
            const values = await ttlForm.validateFields();
            const rawTTLInput = values.ttl;
            const parsedTTL = (rawTTLInput === null || rawTTLInput === undefined || rawTTLInput === '')
                ? NaN
                : Number(rawTTLInput);
            if (!Number.isFinite(parsedTTL)) {
                message.warning(tr('redis_viewer.validation.ttl_required'));
                return;
            }
            const normalizedTTL = parsedTTL < 0 ? -1 : Math.trunc(parsedTTL);
            if (!await confirmRedisMutation(`db${redisDB} / ${targetKey}`)) return;
            const res = await getRedisBridgeApp().RedisSetTTL(buildRpcConnectionConfig(config), targetKey, normalizedTTL);
            if (res.success) {
                setTtlModalOpen(false);
                if (normalizedTTL === 0) {
                    // EXPIRE key 0 deletes the key immediately without rescanning and dropping other loaded pages.
                    removeMissingKeyFromView(targetKey);
                } else {
                    setKeys((prev) => prev.map((item) => (
                        item.key === targetKey ? { ...item, ttl: normalizedTTL } : item
                    )));
                    if (selectedKeyRef.current === targetKey) {
                        await loadKeyValue(targetKey);
                    }
                }
                message.success(tr('redis_viewer.message.ttl_set_success'));
            } else {
                message.error(tr('redis_viewer.message.set_failed', { detail: res.message || '' }));
            }
        } catch (e: unknown) {
            if (typeof e === 'object' && e !== null && 'errorFields' in e && Array.isArray((e as { errorFields?: unknown }).errorFields)) {
                return;
            }
            message.error(tr('redis_viewer.message.set_failed', { detail: e instanceof Error ? e.message : String(e) }));
        }
    };

    const handleSaveString = async (overrideValue?: unknown) => {
        const config = getConfig();
        const targetKey = selectedKeyRef.current;
        if (!config || !targetKey) return;
        const nextStringValue = typeof overrideValue === 'string' ? overrideValue : '';

        try {
            if (!await confirmRedisMutation(`db${redisDB} / ${targetKey}`)) return;
            const res = await getRedisBridgeApp().RedisSetString(buildRpcConnectionConfig(config), targetKey, nextStringValue, keyValue?.ttl || -1);
            if (res.success) {
                setEditModalOpen(false);
                setEditModalInitial(null);
                if (selectedKeyRef.current === targetKey) {
                    await loadKeyValue(targetKey);
                }
                message.success(tr('redis_viewer.message.save_success'));
            } else {
                message.error(tr('redis_viewer.message.save_failed', { detail: res.message || '' }));
            }
        } catch (e: unknown) {
            message.error(tr('redis_viewer.message.save_failed', { detail: e instanceof Error ? e.message : String(e) }));
        }
    };

    const handleCreateKey = async () => {
        const config = getConfig();
        if (!config) return;

        try {
            const values = await newKeyForm.validateFields();
            const rawKeyText = String(values.key || '');
            const createdKey = rawKeyText.trim();
            if (!createdKey) {
                message.warning(tr('redis_viewer.message.new_key_name_required'));
                return;
            }
            const parsedTtl = Number(values.ttl);
            const normalizedTtl = Number.isFinite(parsedTtl) && parsedTtl > 0
                ? Math.trunc(parsedTtl)
                : -1;
            if (!await confirmRedisMutation(`db${redisDB} / ${createdKey}`)) return;
            const res = await getRedisBridgeApp().RedisSetString(
                buildRpcConnectionConfig(config),
                createdKey,
                String(values.value ?? ''),
                normalizedTtl,
            );
            if (res.success) {
                setNewKeyModalOpen(false);
                newKeyForm.resetFields();
                if ((searchPatternRef.current.trim() || '*') === '*') {
                    setKeys((prev) => mergeRedisKeyInfoLists(prev, [{
                        key: createdKey,
                        type: 'string',
                        ttl: normalizedTtl,
                    }]));
                    void syncSidebarOverview?.();
                } else {
                    await handleRefresh();
                }
                if (selectedKeyRef.current === createdKey) {
                    await loadKeyValue(createdKey);
                }
                message.success(tr('redis_viewer.message.create_success'));
            } else {
                message.error(tr('redis_viewer.message.create_failed', { detail: res.message || '' }));
            }
        } catch (e: unknown) {
            if (typeof e === 'object' && e !== null && 'errorFields' in e && Array.isArray((e as { errorFields?: unknown }).errorFields)) {
                return;
            }
            message.error(tr('redis_viewer.message.create_failed', { detail: e instanceof Error ? e.message : String(e) }));
        }
    };

    const openRenameKeyModal = useCallback((rawKey: string) => {
        setTreeContextMenu(null);
        setRenameTargetKey(rawKey);
        renameKeyForm.setFieldsValue({ key: rawKey });
        setRenameKeyModalOpen(true);
    }, [renameKeyForm]);

    const handleRenameKey = async () => {
        const config = getConfig();
        const targetOldKey = renameTargetKey;
        if (!config || !targetOldKey) return;

        try {
            const values = await renameKeyForm.validateFields();
            const nextKey = String(values.key || '').trim();
            if (!nextKey) {
                message.warning(tr('redis_viewer.message.new_key_name_required'));
                return;
            }
            if (nextKey === targetOldKey) {
                message.warning(tr('redis_viewer.message.rename_same_key'));
                return;
            }

            const existsRes = await getRedisBridgeApp().RedisKeyExists(buildRpcConnectionConfig(config), nextKey);
            if (!existsRes?.success) {
                message.error(tr('redis_viewer.message.key_check_failed', { detail: existsRes?.message || 'Unknown error' }));
                return;
            }
            if (existsRes?.data?.exists) {
                message.error(tr('redis_viewer.message.target_key_exists', { key: nextKey }));
                return;
            }
            if (!await confirmRedisMutation(`db${redisDB} / ${targetOldKey} -> ${nextKey}`)) return;

            const res = await getRedisBridgeApp().RedisRenameKey(buildRpcConnectionConfig(config), targetOldKey, nextKey);
            if (res.success) {
                const shouldReloadValue = selectedKeyRef.current === targetOldKey;
                const matchesActiveFilter = matchesRedisSearchPattern(
                    nextKey,
                    searchPatternRef.current,
                    searchModeRef.current,
                );
                if (matchesActiveFilter) {
                    setKeys((prev) => applyRenamedRedisKeyState(
                        { keys: prev, selectedKey: null, selectedKeys: [] },
                        targetOldKey,
                        nextKey,
                    ).keys);
                    setSelectedKey((prev) => (prev === targetOldKey ? nextKey : prev));
                    setSelectedKeys((prev) => Array.from(new Set(prev.map((item) => (item === targetOldKey ? nextKey : item)))));
                } else {
                    setKeys((prev) => prev.filter((item) => item.key !== targetOldKey));
                    setSelectedKeys((prev) => prev.filter((item) => item !== targetOldKey));
                    if (shouldReloadValue) {
                        setSelectedKey(null);
                        setKeyValue(null);
                        setListSortOrder(null);
                    }
                }
                setRenameKeyModalOpen(false);
                setRenameTargetKey(null);
                renameKeyForm.resetFields();
                if (shouldReloadValue && matchesActiveFilter) {
                    await loadKeyValue(nextKey);
                }
                message.success(tr('redis_viewer.message.rename_success'));
            } else {
                message.error(tr('redis_viewer.message.rename_failed', { detail: res.message || '' }));
            }
        } catch (e: unknown) {
            if (typeof e === 'object' && e !== null && 'errorFields' in e && Array.isArray((e as { errorFields?: unknown }).errorFields)) {
                return;
            }
            message.error(tr('redis_viewer.message.rename_failed', { detail: e instanceof Error ? e.message : String(e) }));
        }
    };

    const getTypeColor = getRedisTypeColor;

    const formatTTL = useCallback((ttl: number) => {
        if (ttl === -1) return tr('redis_viewer.ttl.forever');
        if (ttl === -2) return tr('redis_viewer.ttl.expired');
        if (ttl < 60) return tr('redis_viewer.ttl.seconds', { seconds: ttl });
        if (ttl < 3600) return tr('redis_viewer.ttl.minutes_seconds', { minutes: Math.floor(ttl / 60), seconds: ttl % 60 });
        if (ttl < 86400) return tr('redis_viewer.ttl.hours_minutes', { hours: Math.floor(ttl / 3600), minutes: Math.floor((ttl % 3600) / 60) });
        return tr('redis_viewer.ttl.days_hours', { days: Math.floor(ttl / 86400), hours: Math.floor((ttl % 86400) / 3600) });
    }, [tr]);
    return {
        loadKeyValue,
        handleDeleteKeys,
        handleDeleteCurrentKey,
        handleSetTTL,
        handleSaveString,
        handleCreateKey,
        openRenameKeyModal,
        handleRenameKey,
        getTypeColor,
        formatTTL,
    };
};

export type RedisViewerKeyActionsApi = ReturnType<typeof useRedisViewerKeyActions>;
