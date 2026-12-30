import React, { useEffect, useMemo, useCallback } from 'react';
import {
    createSidebarResizeAwareFrameScheduler,
    isSidebarResizeActive,
} from '../../utils/sidebarResizeLifecycle';
import {
    REDIS_TREE_HIDE_TTL_THRESHOLD,
    REDIS_LARGE_KEYSPACE_THRESHOLD,
    REDIS_KEY_VIRTUAL_SCROLL_THRESHOLD,
    REDIS_LARGE_KEYSPACE_MAX_EXPANDED_GROUPS,
    type RedisKeyViewMode,
    REDIS_TREE_KEY_TYPE_WIDTH,
    REDIS_TREE_KEY_TYPE_WIDTH_NARROW,
    REDIS_TREE_KEY_TTL_WIDTH,
} from './redisViewerHelpers';
import {
    buildRedisKeyListView,
    buildRedisKeyTypeView,
    buildRedisKeyTree,
    buildLeafNodeKey,
    buildCheckedTreeNodeState,
    parseRawKeyFromNodeKey,
    type RedisTreeDataNode,
    applyTreeNodeCheck,
    isGroupFullyChecked,
} from '../redisViewerTree';
import type { DataNode } from 'antd/es/tree';
import { Space, Tag, Button, Tooltip } from 'antd';
import { RedisOverflowTooltip } from './RedisInspectorControls';
import {
    DownOutlined,
    RightOutlined,
    TagsOutlined,
    FolderOpenOutlined,
    SearchOutlined,
    KeyOutlined,
} from '@ant-design/icons';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerKeyActionsApi } from './useRedisViewerKeyActions';
import type { RedisViewerKeyLoadingApi } from './useRedisViewerKeyLoading';

export interface UseRedisViewerKeyTreeInput {
    leftPanelRef: RedisViewerStateApi['leftPanelRef'];
    setShowTreeKeyTTL: RedisViewerStateApi['setShowTreeKeyTTL'];
    treeContainerRef: RedisViewerStateApi['treeContainerRef'];
    setTreeHeight: RedisViewerStateApi['setTreeHeight'];
    keys: RedisViewerStateApi['keys'];
    keyViewMode: RedisViewerStateApi['keyViewMode'];
    expandedTreeGroupKeys: RedisViewerStateApi['expandedTreeGroupKeys'];
    expandedTypeGroupKeys: RedisViewerStateApi['expandedTypeGroupKeys'];
    setExpandedTreeGroupKeys: RedisViewerStateApi['setExpandedTreeGroupKeys'];
    setExpandedTypeGroupKeys: RedisViewerStateApi['setExpandedTypeGroupKeys'];
    selectedKey: RedisViewerStateApi['selectedKey'];
    selectedKeys: RedisViewerStateApi['selectedKeys'];
    setSelectedKeys: RedisViewerStateApi['setSelectedKeys'];
    treeContextMenu: RedisViewerStateApi['treeContextMenu'];
    setTreeContextMenu: RedisViewerStateApi['setTreeContextMenu'];
    loadKeyValue: RedisViewerKeyActionsApi['loadKeyValue'];
    setKeyViewMode: RedisViewerStateApi['setKeyViewMode'];
    setSearchMode: RedisViewerStateApi['setSearchMode'];
    executeSearch: RedisViewerKeyLoadingApi['executeSearch'];
    tr: RedisViewerStateApi['tr'];
    workbenchTheme: RedisViewerStateApi['workbenchTheme'];
    getTypeColor: RedisViewerKeyActionsApi['getTypeColor'];
    showTreeKeyTTL: RedisViewerStateApi['showTreeKeyTTL'];
    formatTTL: RedisViewerKeyActionsApi['formatTTL'];
    keyAccentColor: RedisViewerStateApi['keyAccentColor'];
    hasMore: RedisViewerStateApi['hasMore'];
}

export const useRedisViewerKeyTree = ({
    leftPanelRef,
    setShowTreeKeyTTL,
    treeContainerRef,
    setTreeHeight,
    keys,
    keyViewMode,
    expandedTreeGroupKeys,
    expandedTypeGroupKeys,
    setExpandedTreeGroupKeys,
    setExpandedTypeGroupKeys,
    selectedKey,
    selectedKeys,
    setSelectedKeys,
    treeContextMenu,
    setTreeContextMenu,
    loadKeyValue,
    setKeyViewMode,
    setSearchMode,
    executeSearch,
    tr,
    workbenchTheme,
    getTypeColor,
    showTreeKeyTTL,
    formatTTL,
    keyAccentColor,
    hasMore,
}: UseRedisViewerKeyTreeInput) => {
    useEffect(() => {
        const target = leftPanelRef.current;
        if (!target) return;

        const isResizing = () => (
            isSidebarResizeActive() || Boolean(target.closest?.('[data-redis-resizing="true"]'))
        );
        const updateTTLVisibility = (width: number) => {
            const nextShowTTL = width > REDIS_TREE_HIDE_TTL_THRESHOLD;
            setShowTreeKeyTTL((prev) => (prev === nextShowTTL ? prev : nextShowTTL));
        };
        let pendingWidth: number | null = null;
        const syncFromTarget = () => {
            if (isResizing()) return;
            const width = pendingWidth ?? Math.round(target.getBoundingClientRect().width);
            pendingWidth = null;
            updateTTLVisibility(width);
        };
        const scheduler = createSidebarResizeAwareFrameScheduler(syncFromTarget);

        syncFromTarget();

        const handleSettled = () => {
            pendingWidth = null;
            scheduler.schedule();
        };

        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver((entries) => {
                if (isResizing()) return;
                pendingWidth = Math.round(entries[0]?.contentRect.width || target.getBoundingClientRect().width);
                scheduler.schedule();
            });
            observer.observe(target);
            window.addEventListener('gonavi:redis-resize-settled', handleSettled);
            return () => {
                scheduler.dispose();
                observer.disconnect();
                window.removeEventListener('gonavi:redis-resize-settled', handleSettled);
            };
        }

        window.addEventListener('resize', handleSettled);
        window.addEventListener('gonavi:redis-resize-settled', handleSettled);
        return () => {
            scheduler.dispose();
            window.removeEventListener('resize', handleSettled);
            window.removeEventListener('gonavi:redis-resize-settled', handleSettled);
        };
    }, []);

    useEffect(() => {
        const target = treeContainerRef.current;
        if (!target) return;

        const isResizing = () => (
            isSidebarResizeActive() || Boolean(target.closest?.('[data-redis-resizing="true"]'))
        );
        const updateTreeHeight = (nextHeight: number) => {
            if (nextHeight <= 0) return;
            setTreeHeight((prev) => (prev === nextHeight ? prev : nextHeight));
        };
        let pendingHeight: number | null = null;
        const syncFromTarget = () => {
            if (isResizing()) return;
            const nextHeight = pendingHeight ?? Math.round(target.getBoundingClientRect().height);
            pendingHeight = null;
            updateTreeHeight(nextHeight);
        };
        const scheduler = createSidebarResizeAwareFrameScheduler(syncFromTarget);

        syncFromTarget();

        const handleSettled = () => {
            pendingHeight = null;
            scheduler.schedule();
        };

        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver((entries) => {
                if (isResizing()) return;
                pendingHeight = Math.round(entries[0]?.contentRect.height || target.getBoundingClientRect().height);
                scheduler.schedule();
            });
            observer.observe(target);
            window.addEventListener('gonavi:redis-resize-settled', handleSettled);
            return () => {
                scheduler.dispose();
                observer.disconnect();
                window.removeEventListener('gonavi:redis-resize-settled', handleSettled);
            };
        }

        window.addEventListener('resize', handleSettled);
        window.addEventListener('gonavi:redis-resize-settled', handleSettled);
        return () => {
            scheduler.dispose();
            window.removeEventListener('resize', handleSettled);
            window.removeEventListener('gonavi:redis-resize-settled', handleSettled);
        };
    }, []);

    const isLargeKeyspace = keys.length >= REDIS_LARGE_KEYSPACE_THRESHOLD;
    const shouldVirtualizeKeyTree = keys.length > REDIS_KEY_VIRTUAL_SCROLL_THRESHOLD;

    const keyTree = useMemo(() => {
        if (keyViewMode === 'list') {
            return buildRedisKeyListView(keys, !isLargeKeyspace);
        }
        if (keyViewMode === 'type') {
            return buildRedisKeyTypeView(keys, !isLargeKeyspace);
        }
        return buildRedisKeyTree(keys, !isLargeKeyspace);
    }, [isLargeKeyspace, keyViewMode, keys]);

    const groupKeySet = useMemo(() => new Set(keyTree.groupKeys), [keyTree.groupKeys]);
    const expandedGroupKeys = keyViewMode === 'tree'
        ? expandedTreeGroupKeys
        : keyViewMode === 'type'
            ? expandedTypeGroupKeys
            : [];

    const updateExpandedGroupKeys = useCallback((updater: (previousKeys: string[]) => string[]) => {
        if (keyViewMode === 'tree') {
            setExpandedTreeGroupKeys(updater);
            return;
        }
        if (keyViewMode === 'type') {
            setExpandedTypeGroupKeys(updater);
        }
    }, [keyViewMode]);

    const selectedTreeNodeKeys = useMemo(() => {
        if (!selectedKey) {
            return [] as string[];
        }
        return [buildLeafNodeKey(selectedKey)];
    }, [selectedKey]);

    const checkedTreeNodeKeys = useMemo(() => {
        return buildCheckedTreeNodeState(selectedKeys, keyTree);
    }, [keyTree, selectedKeys]);

    const checkedTreeNodeKeySet = useMemo(
        () => new Set(checkedTreeNodeKeys.checked),
        [checkedTreeNodeKeys.checked],
    );

    const expandedGroupKeySet = useMemo(
        () => new Set(expandedGroupKeys),
        [expandedGroupKeys],
    );

    useEffect(() => {
        const existingKeySet = new Set(keys.map(item => item.key));
        setSelectedKeys(prev => prev.filter(rawKey => existingKeySet.has(rawKey)));
    }, [keys]);

    useEffect(() => {
        if (keyViewMode === 'list') {
            return;
        }
        updateExpandedGroupKeys((prev) => {
            const validKeys = prev.filter(nodeKey => groupKeySet.has(nodeKey));
            if (!isLargeKeyspace) {
                return validKeys;
            }
            return validKeys.slice(0, REDIS_LARGE_KEYSPACE_MAX_EXPANDED_GROUPS);
        });
    }, [groupKeySet, isLargeKeyspace, keyViewMode, updateExpandedGroupKeys]);

    useEffect(() => {
        if (!treeContextMenu) {
            return;
        }
        const handleDismiss = () => setTreeContextMenu(null);
        window.addEventListener('click', handleDismiss);
        window.addEventListener('scroll', handleDismiss, true);
        window.addEventListener('contextmenu', handleDismiss);
        return () => {
            window.removeEventListener('click', handleDismiss);
            window.removeEventListener('scroll', handleDismiss, true);
            window.removeEventListener('contextmenu', handleDismiss);
        };
    }, [treeContextMenu]);

    const loadKeyValueRef = React.useRef(loadKeyValue);
    loadKeyValueRef.current = loadKeyValue;

    const handleTreeSelect = useCallback((nodeKeys: React.Key[]) => {
        if (nodeKeys.length === 0) {
            return;
        }
        const rawKey = parseRawKeyFromNodeKey(nodeKeys[0]);
        if (!rawKey) {
            return;
        }
        void loadKeyValueRef.current(rawKey, null);
    }, []);

    const handleTreeCheck = useCallback((
        _checked: React.Key[] | { checked: React.Key[]; halfChecked: React.Key[] },
        info: { checked: boolean; node: DataNode }
    ) => {
        const node = info.node as RedisTreeDataNode;
        setSelectedKeys((prev) => applyTreeNodeCheck(prev, node, info.checked));
    }, [setSelectedKeys]);

    const handleTreeRightClick = useCallback(({ event, node }: { event: React.MouseEvent; node: DataNode }) => {
        event.preventDefault();
        event.stopPropagation();
        const treeNode = node as RedisTreeDataNode;
        if (treeNode.nodeType !== 'leaf' || !treeNode.rawKey) {
            setTreeContextMenu(null);
            return;
        }

        setTreeContextMenu({
            x: event.clientX,
            y: event.clientY,
            rawKey: treeNode.rawKey,
        });
    }, [setTreeContextMenu]);

    const handleSelectGroupDescendants = useCallback((treeNode: RedisTreeDataNode) => {
        setSelectedKeys((prev) => applyTreeNodeCheck(prev, treeNode, !isGroupFullyChecked(treeNode, prev)));
    }, []);

    const handleToggleGroupExpand = useCallback((groupNodeKey: string) => {
        updateExpandedGroupKeys((prev) => {
            const exists = prev.includes(groupNodeKey);
            const nextKeys = exists
                ? prev.filter((nodeKey) => nodeKey !== groupNodeKey)
                : [...prev, groupNodeKey];

            if (isLargeKeyspace) {
                return nextKeys.slice(-REDIS_LARGE_KEYSPACE_MAX_EXPANDED_GROUPS);
            }

            return nextKeys;
        });
    }, [isLargeKeyspace, updateExpandedGroupKeys]);

    const handleKeyViewModeChange = useCallback((nextMode: RedisKeyViewMode) => {
        setTreeContextMenu(null);
        setKeyViewMode(nextMode);
    }, []);

    const handleFilterByGroup = useCallback((treeNode: RedisTreeDataNode) => {
        const groupPath = treeNode.groupPath?.trim();
        if (!groupPath) {
            return;
        }

        setSearchMode('prefix');
        executeSearch(groupPath, 'prefix');
    }, [executeSearch]);

    const stopTreeTitleEvent = (event: React.SyntheticEvent<HTMLElement>) => {
        event.preventDefault();
        event.stopPropagation();
    };

    const renderTreeNodeTitle = useCallback((nodeData: DataNode) => {
        const treeNode = nodeData as RedisTreeDataNode;

        if (treeNode.nodeType === 'group') {
            const groupNodeKey = String(treeNode.key ?? '');
            const groupFullyChecked = checkedTreeNodeKeySet.has(groupNodeKey);
            const isExpanded = expandedGroupKeySet.has(groupNodeKey);
            const isTypeGroup = treeNode.groupKind === 'type';
            return (
                <div
                    role="button"
                    tabIndex={0}
                    className="gn-v2-redis-tree-group-row"
                    onMouseDown={stopTreeTitleEvent}
                    onClick={(event) => {
                        stopTreeTitleEvent(event);
                        handleToggleGroupExpand(groupNodeKey);
                    }}
                    onKeyDown={(event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') {
                            return;
                        }
                        stopTreeTitleEvent(event);
                        handleToggleGroupExpand(groupNodeKey);
                    }}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        width: '100%',
                        minWidth: 0,
                        padding: '2px 0',
                        cursor: 'pointer',
                    }}
                >
                    <div
                        className="gn-v2-redis-tree-group-main"
                        style={{ display: 'flex', alignItems: 'center', gap: 5, flex: '1 1 auto', minWidth: 0, overflow: 'hidden' }}
                    >
                        <button
                            type="button"
                            className="redis-tree-expander-button"
                            aria-label={isExpanded ? tr('redis_viewer.aria.collapse_group') : tr('redis_viewer.aria.expand_group')}
                            onMouseDown={stopTreeTitleEvent}
                            onClick={(event) => {
                                stopTreeTitleEvent(event);
                                handleToggleGroupExpand(groupNodeKey);
                            }}
                            style={{
                                width: 16,
                                height: 16,
                                padding: 0,
                                border: 'none',
                                background: 'transparent',
                                color: workbenchTheme.textMuted,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                borderRadius: 4,
                                cursor: 'pointer',
                                flexShrink: 0,
                            }}
                        >
                            {isExpanded ? <DownOutlined style={{ fontSize: 10 }} /> : <RightOutlined style={{ fontSize: 10 }} />}
                        </button>
                        {isTypeGroup ? (
                            <Tag
                                color={getTypeColor(treeNode.groupName ?? 'unknown')}
                                className="gn-v2-redis-tree-leaf-type"
                                style={{ marginInlineEnd: 0, borderRadius: 999, fontWeight: 600, flexShrink: 0 }}
                            >
                                <TagsOutlined style={{ marginRight: 4 }} />
                                {treeNode.groupName}
                            </Tag>
                        ) : (
                            <>
                                <FolderOpenOutlined className="gn-v2-redis-tree-group-icon" style={{ color: workbenchTheme.textMuted, flexShrink: 0 }} />
                                <RedisOverflowTooltip text={treeNode.groupPath || treeNode.groupName || ''} placement="right" monospace>
                                    <span
                                        className="gn-v2-redis-tree-group-name"
                                        data-redis-overflow-text="true"
                                        style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                    >
                                        {treeNode.groupName}
                                    </span>
                                </RedisOverflowTooltip>
                            </>
                        )}
                        {(() => {
                            const countBadge = (
                                <span
                                    className={`gn-v2-redis-tree-group-count${hasMore ? ' is-partial' : ''}`}
                                    data-redis-partial-group-count={hasMore ? 'true' : undefined}
                                    style={{ fontSize: 11, color: workbenchTheme.textMuted, flexShrink: 0 }}
                                >
                                    {treeNode.groupLeafCount ?? 0}
                                </span>
                            );
                            return hasMore ? (
                                <Tooltip title={tr('redis_viewer.tooltip.partial_group_count')} mouseEnterDelay={0.2}>
                                    {countBadge}
                                </Tooltip>
                            ) : countBadge;
                        })()}
                    </div>
                    <Space size={4} className={`gn-v2-redis-tree-group-actions${groupFullyChecked ? ' is-checked' : ''}`} style={{ flexShrink: 0 }}>
                        {treeNode.groupKind === 'namespace' && (
                            <Button
                                size="small"
                                className="redis-tree-group-filter-button"
                                title={tr('redis_viewer.action.filter_group')}
                                aria-label={tr('redis_viewer.action.filter_group')}
                                icon={<SearchOutlined />}
                                style={{
                                    width: 22,
                                    height: 22,
                                    padding: 0,
                                    borderRadius: 5,
                                    borderColor: workbenchTheme.actionSecondaryBorder,
                                    background: workbenchTheme.actionSecondaryBg,
                                    color: workbenchTheme.accent,
                                    boxShadow: 'none',
                                }}
                                onMouseDown={stopTreeTitleEvent}
                                onClick={(event) => {
                                    stopTreeTitleEvent(event);
                                    handleFilterByGroup(treeNode);
                                }}
                            />
                        )}
                        <Button
                            size="small"
                            className="gn-v2-redis-tree-group-select-btn"
                            style={{
                                paddingInline: 8,
                                height: 22,
                                borderRadius: 5,
                                flexShrink: 0,
                                borderColor: workbenchTheme.accentBorder,
                                background: workbenchTheme.accentSoft,
                                color: workbenchTheme.accent,
                                fontWeight: 500,
                            }}
                            onMouseDown={stopTreeTitleEvent}
                            onClick={(event) => {
                                stopTreeTitleEvent(event);
                                handleSelectGroupDescendants(treeNode);
                            }}
                        >
                            {groupFullyChecked ? tr('redis_viewer.action.clear_group_selection') : tr('redis_viewer.action.select_group')}
                        </Button>
                    </Space>
                </div>
            );
        }

        const leafLabel = treeNode.leafLabel ?? '';
        const rawKey = treeNode.rawKey ?? parseRawKeyFromNodeKey(treeNode.key ?? '') ?? '';
        const keyType = treeNode.keyType ?? 'unknown';
        const ttl = typeof treeNode.ttl === 'number' ? treeNode.ttl : -1;

        if (isLargeKeyspace) {
            return (
                <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: workbenchTheme.textPrimary }}>
                    <span>{leafLabel}</span>
                    {keyViewMode !== 'type' && (
                        <span style={{ marginLeft: 8, color: workbenchTheme.textMuted, fontSize: 12 }}>[{keyType}]</span>
                    )}
                    {showTreeKeyTTL && (
                        <span style={{ marginLeft: 8, color: workbenchTheme.textMuted, fontSize: 12 }}>{formatTTL(ttl)}</span>
                    )}
                </div>
            );
        }

        return (
            <div
                className="gn-v2-redis-tree-leaf-row"
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    minWidth: 0,
                    width: '100%',
                    overflow: 'hidden',
                }}
            >
                <div
                    className="gn-v2-redis-tree-leaf-main"
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        minWidth: 0,
                        flex: 1,
                        overflow: 'hidden',
                    }}
                >
                    <KeyOutlined className="gn-v2-redis-tree-leaf-icon" style={{ color: keyAccentColor, flexShrink: 0 }} />
                    <RedisOverflowTooltip text={rawKey} placement="right" monospace>
                        <span
                            className="gn-v2-redis-tree-leaf-label"
                            data-redis-overflow-text="true"
                            style={{
                                minWidth: 0,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                display: 'block',
                            }}
                        >
                            {leafLabel}
                        </span>
                    </RedisOverflowTooltip>
                </div>
                {keyViewMode !== 'type' && (
                    <Tag
                        color={getTypeColor(keyType)}
                        className="gn-v2-redis-tree-leaf-type"
                        style={{
                            marginInlineEnd: 0,
                            width: showTreeKeyTTL ? REDIS_TREE_KEY_TYPE_WIDTH : REDIS_TREE_KEY_TYPE_WIDTH_NARROW,
                            textAlign: 'center',
                            flexShrink: 0,
                            borderRadius: 999,
                            fontWeight: 600,
                        }}
                    >
                        {keyType}
                    </Tag>
                )}
                {showTreeKeyTTL && (
                    <span
                        className="gn-v2-redis-tree-leaf-ttl"
                        style={{
                            width: REDIS_TREE_KEY_TTL_WIDTH,
                            fontSize: 12,
                            color: workbenchTheme.textMuted,
                            textAlign: 'left',
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                        }}
                    >
                        {formatTTL(ttl)}
                    </span>
                )}
            </div>
        );
    }, [checkedTreeNodeKeySet, expandedGroupKeySet, formatTTL, getTypeColor, handleFilterByGroup, handleSelectGroupDescendants, handleToggleGroupExpand, hasMore, isLargeKeyspace, keyAccentColor, keyViewMode, showTreeKeyTTL, tr, workbenchTheme]);

    const handleTreeExpand = useCallback((nextExpandedKeys: React.Key[]) => {
        const validGroupKeys = nextExpandedKeys
            .map(key => String(key))
            .filter(nodeKey => groupKeySet.has(nodeKey));
        if (isLargeKeyspace) {
            updateExpandedGroupKeys(() => validGroupKeys.slice(0, REDIS_LARGE_KEYSPACE_MAX_EXPANDED_GROUPS));
            return;
        }
        updateExpandedGroupKeys(() => validGroupKeys);
    }, [groupKeySet, isLargeKeyspace, updateExpandedGroupKeys]);
    return {
        isLargeKeyspace,
        shouldVirtualizeKeyTree,
        keyTree,
        expandedGroupKeys,
        selectedTreeNodeKeys,
        checkedTreeNodeKeys,
        handleTreeSelect,
        handleTreeCheck,
        handleTreeRightClick,
        handleKeyViewModeChange,
        renderTreeNodeTitle,
        handleTreeExpand,
    };
};

export type RedisViewerKeyTreeApi = ReturnType<typeof useRedisViewerKeyTree>;
