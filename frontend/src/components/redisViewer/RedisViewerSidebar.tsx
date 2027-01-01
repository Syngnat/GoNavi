import React, { useEffect, useRef, useState } from 'react';
import { Tag, Radio, Input, Button, Popconfirm, Tooltip, Spin, Tree } from 'antd';
import {
    getRedisTopologyTagLabel,
    REDIS_LARGE_KEYSPACE_MAX_EXPANDED_GROUPS,
    resolveRedisKeyCountDisplay,
} from './redisViewerHelpers';
import { noAutoCapInputProps } from '../../utils/inputAutoCap';
import { SearchOutlined, ReloadOutlined, PlusOutlined, DeleteOutlined } from '@ant-design/icons';
import { MoreHorizontalIcon, PanelCollapseLeftIcon, PartialScanInfoIcon } from './RedisWorkbenchIcons';
import { RedisOverflowTooltip } from './RedisInspectorControls';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerStylesApi } from './useRedisViewerStyles';
import type { RedisViewerKeyLoadingApi } from './useRedisViewerKeyLoading';
import type { RedisViewerImportExportApi } from './useRedisViewerImportExport';
import type { RedisViewerKeyActionsApi } from './useRedisViewerKeyActions';
import type { RedisKeyViewLabelsApi } from './redisKeyViewLabels';
import type { RedisViewerKeyTreeApi } from './useRedisViewerKeyTree';
import type { RedisViewerProps } from '../RedisViewer';

const { Search } = Input;
const renderNullSwitcherIcon = () => null;
const TREE_INLINE_STYLE = { padding: '2px 0' };

export interface RedisViewerSidebarProps {
    leftPanelRef: RedisViewerStateApi['leftPanelRef'];
    leftPanelWidth: RedisViewerStateApi['leftPanelWidth'];
    sidebarCollapsed: RedisViewerStateApi['sidebarCollapsed'];
    setSidebarCollapsed: RedisViewerStateApi['setSidebarCollapsed'];
    workbenchCardStyle: RedisViewerStylesApi['workbenchCardStyle'];
    workbenchTheme: RedisViewerStateApi['workbenchTheme'];
    tr: RedisViewerStateApi['tr'];
    redisDB: RedisViewerProps['redisDB'];
    mutedPillTagStyle: RedisViewerStylesApi['mutedPillTagStyle'];
    redisTopology: RedisViewerStateApi['redisTopology'];
    redisSeedAddresses: RedisViewerStateApi['redisSeedAddresses'];
    redisSentinelMaster: RedisViewerStateApi['redisSentinelMaster'];
    keys: RedisViewerStateApi['keys'];
    searchPattern: RedisViewerStateApi['searchPattern'];
    dbApproxKeyCount: RedisViewerStateApi['dbApproxKeyCount'];
    searchMode: RedisViewerStateApi['searchMode'];
    handleSearchModeChange: RedisViewerKeyLoadingApi['handleSearchModeChange'];
    searchInput: RedisViewerStateApi['searchInput'];
    handleSearchInputChange: RedisViewerKeyLoadingApi['handleSearchInputChange'];
    handleSearch: RedisViewerKeyLoadingApi['handleSearch'];
    actionButtonStyle: RedisViewerStylesApi['actionButtonStyle'];
    handleRefresh: RedisViewerKeyLoadingApi['handleRefresh'];
    setNewKeyModalOpen: RedisViewerStateApi['setNewKeyModalOpen'];
    primaryActionButtonStyle: RedisViewerStylesApi['primaryActionButtonStyle'];
    handleSelectAllLoadedKeys: RedisViewerKeyLoadingApi['handleSelectAllLoadedKeys'];
    handleLoadAllKeys: RedisViewerKeyLoadingApi['handleLoadAllKeys'];
    hasMore: RedisViewerStateApi['hasMore'];
    loading: RedisViewerStateApi['loading'];
    loadingAllKeys: RedisViewerStateApi['loadingAllKeys'];
    handleClearAllSelectedKeys: RedisViewerKeyLoadingApi['handleClearAllSelectedKeys'];
    selectedKeys: RedisViewerStateApi['selectedKeys'];
    handleExportKeys: RedisViewerImportExportApi['handleExportKeys'];
    exportingScope: RedisViewerStateApi['exportingScope'];
    handleOpenImportModal: RedisViewerImportExportApi['handleOpenImportModal'];
    importRestricted: RedisViewerStateApi['importRestricted'];
    importingKeys: RedisViewerStateApi['importingKeys'];
    handleDeleteKeys: RedisViewerKeyActionsApi['handleDeleteKeys'];
    dangerActionButtonStyle: RedisViewerStylesApi['dangerActionButtonStyle'];
    keyViewOptions: RedisKeyViewLabelsApi['keyViewOptions'];
    keyViewMode: RedisViewerStateApi['keyViewMode'];
    handleKeyViewModeChange: RedisViewerKeyTreeApi['handleKeyViewModeChange'];
    isLargeKeyspace: RedisViewerKeyTreeApi['isLargeKeyspace'];
    keyColumnTitle: RedisKeyViewLabelsApi['keyColumnTitle'];
    keyMetaColumnTitle: RedisKeyViewLabelsApi['keyMetaColumnTitle'];
    treeContainerRef: RedisViewerStateApi['treeContainerRef'];
    workbenchSubCardStyle: RedisViewerStylesApi['workbenchSubCardStyle'];
    shouldVirtualizeKeyTree: RedisViewerKeyTreeApi['shouldVirtualizeKeyTree'];
    treeHeight: RedisViewerStateApi['treeHeight'];
    keyTree: RedisViewerKeyTreeApi['keyTree'];
    renderTreeNodeTitle: RedisViewerKeyTreeApi['renderTreeNodeTitle'];
    selectedTreeNodeKeys: RedisViewerKeyTreeApi['selectedTreeNodeKeys'];
    checkedTreeNodeKeys: RedisViewerKeyTreeApi['checkedTreeNodeKeys'];
    expandedGroupKeys: RedisViewerKeyTreeApi['expandedGroupKeys'];
    handleTreeExpand: RedisViewerKeyTreeApi['handleTreeExpand'];
    handleTreeSelect: RedisViewerKeyTreeApi['handleTreeSelect'];
    handleTreeCheck: RedisViewerKeyTreeApi['handleTreeCheck'];
    handleTreeRightClick: RedisViewerKeyTreeApi['handleTreeRightClick'];
    handleLoadMore: RedisViewerKeyLoadingApi['handleLoadMore'];
}

export const RedisViewerSidebar = React.memo(({
    leftPanelRef,
    leftPanelWidth,
    sidebarCollapsed,
    setSidebarCollapsed,
    workbenchCardStyle,
    workbenchTheme,
    tr,
    redisDB,
    mutedPillTagStyle,
    redisTopology,
    redisSeedAddresses,
    redisSentinelMaster,
    keys,
    searchPattern,
    dbApproxKeyCount,
    searchMode,
    handleSearchModeChange,
    searchInput,
    handleSearchInputChange,
    handleSearch,
    actionButtonStyle,
    handleRefresh,
    setNewKeyModalOpen,
    primaryActionButtonStyle,
    handleSelectAllLoadedKeys,
    handleLoadAllKeys,
    hasMore,
    loading,
    loadingAllKeys,
    handleClearAllSelectedKeys,
    selectedKeys,
    handleExportKeys,
    exportingScope,
    handleOpenImportModal,
    importRestricted,
    importingKeys,
    handleDeleteKeys,
    dangerActionButtonStyle,
    keyViewOptions,
    keyViewMode,
    handleKeyViewModeChange,
    isLargeKeyspace,
    keyColumnTitle,
    keyMetaColumnTitle,
    treeContainerRef,
    workbenchSubCardStyle,
    shouldVirtualizeKeyTree,
    treeHeight,
    keyTree,
    renderTreeNodeTitle,
    selectedTreeNodeKeys,
    checkedTreeNodeKeys,
    expandedGroupKeys,
    handleTreeExpand,
    handleTreeSelect,
    handleTreeCheck,
    handleTreeRightClick,
    handleLoadMore,
}: RedisViewerSidebarProps) => {
    const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
    const overflowMenuRef = useRef<HTMLDivElement>(null);
    const keyViewSwitchRef = useRef<HTMLDivElement>(null);
    const keyCountDisplay = resolveRedisKeyCountDisplay({
        loadedCount: keys.length,
        hasMore,
        isCluster: redisTopology === 'cluster',
        searchPattern,
        dbApproxKeyCount,
    });
    const keyCountLabel = keyCountDisplay.mode === 'partial-estimated'
        ? tr('redis_viewer.label.keys_count_partial_estimated', {
            count: keyCountDisplay.loadedCount,
            total: keyCountDisplay.estimatedTotal,
        })
        : keyCountDisplay.mode === 'partial-unknown'
            ? tr('redis_viewer.label.keys_count_partial', { count: keyCountDisplay.loadedCount })
            : tr('redis_viewer.label.keys_count', { count: keyCountDisplay.loadedCount });
    const isPartialKeyCount = keyCountDisplay.mode !== 'exact';
    const partialKeyCountTooltip = keyCountDisplay.mode === 'partial-estimated'
        ? tr('redis_viewer.tooltip.partial_keys_count')
        : tr('redis_viewer.tooltip.partial_keys_count_unknown');
    const loadMoreLabel = tr('redis_viewer.action.load_more');
    const loadAllLabel = tr('redis_viewer.action.load_all');

    useEffect(() => {
        if (!overflowMenuOpen) return;
        const handleOutsideMouseDown = (event: MouseEvent) => {
            if (overflowMenuRef.current && !overflowMenuRef.current.contains(event.target as Node)) {
                setOverflowMenuOpen(false);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setOverflowMenuOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutsideMouseDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleOutsideMouseDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [overflowMenuOpen]);

    return (
        <div
            ref={leftPanelRef}
            className="gn-v2-redis-sidebar"
            style={{
                width: leftPanelWidth,
                minWidth: 240,
                display: 'flex',
                flexDirection: 'column',
                flexShrink: 0,
                gap: 12,
            }}
        >
            <div className="gn-v2-redis-header" style={{ ...workbenchCardStyle, padding: 12 }}>
                <div className="gn-v2-redis-header-top">
                    <div className="gn-v2-redis-header-db">
                        <span className="gn-v2-redis-db-title" style={{ color: workbenchTheme.textPrimary }}>
                            db{redisDB}
                        </span>
                        <Tag className="gn-v2-redis-topology-tag" style={mutedPillTagStyle}>
                            {getRedisTopologyTagLabel(redisTopology)}
                        </Tag>
                        {redisTopology !== 'single' && (
                            <Tag className="gn-v2-redis-topology-tag" style={mutedPillTagStyle}>
                                {Math.max(redisSeedAddresses.length, 1)} nodes
                            </Tag>
                        )}
                        {redisSentinelMaster && (
                            <Tag className="gn-v2-redis-topology-tag" style={mutedPillTagStyle}>
                                master: {redisSentinelMaster}
                            </Tag>
                        )}
                        {(() => {
                            const countTag = (
                                <Tag
                                    className={`gn-v2-redis-keys-count${isPartialKeyCount ? ' is-partial' : ''}`}
                                    data-redis-keys-count-mode={keyCountDisplay.mode}
                                    style={mutedPillTagStyle}
                                >
                                    <span className="gn-v2-redis-keys-count-text" data-redis-overflow-text="true">
                                        {keyCountLabel}
                                    </span>
                                </Tag>
                            );
                            if (isPartialKeyCount) {
                                return (
                                    <Tooltip title={partialKeyCountTooltip} mouseEnterDelay={0.2}>
                                        {countTag}
                                    </Tooltip>
                                );
                            }
                            return (
                                <RedisOverflowTooltip text={keyCountLabel} placement="bottom">
                                    {countTag}
                                </RedisOverflowTooltip>
                            );
                        })()}
                    </div>
                    <div className="gn-v2-redis-header-actions">
                        <Tooltip title={tr('redis_viewer.action.refresh')}>
                            <Button
                                size="small"
                                className="gn-v2-redis-icon-only-btn"
                                style={actionButtonStyle}
                                icon={<ReloadOutlined />}
                                onClick={handleRefresh}
                            >
                                {tr('redis_viewer.action.refresh')}
                            </Button>
                        </Tooltip>
                        <Button
                            size="small"
                            className="gn-v2-redis-new-key-btn"
                            style={primaryActionButtonStyle}
                            icon={<PlusOutlined />}
                            onClick={() => setNewKeyModalOpen(true)}
                        >
                            {tr('redis_viewer.action.new_key')}
                        </Button>
                        <div className="gn-v2-redis-overflow-wrap" ref={overflowMenuRef}>
                            <Tooltip title={tr('redis_viewer.action.more_actions')}>
                                <button
                                    type="button"
                                    className={`gn-v2-redis-header-icon-btn${overflowMenuOpen ? ' is-active' : ''}`}
                                    data-redis-sidebar-overflow-trigger="true"
                                    aria-label={tr('redis_viewer.action.more_actions')}
                                    aria-expanded={overflowMenuOpen}
                                    onClick={() => setOverflowMenuOpen((prev) => !prev)}
                                >
                                    <MoreHorizontalIcon />
                                </button>
                            </Tooltip>
                            <div
                                className={`gn-v2-redis-overflow-menu gn-v2-redis-toolbar${overflowMenuOpen ? ' is-open' : ''}`}
                                data-redis-sidebar-overflow-menu="true"
                                role="menu"
                            >
                                <Button
                                    size="small"
                                    type="text"
                                    className="gn-v2-redis-overflow-item"
                                    onClick={() => {
                                        setOverflowMenuOpen(false);
                                        handleLoadAllKeys();
                                    }}
                                    disabled={!hasMore || loading}
                                    loading={loadingAllKeys}
                                >
                                    {tr('redis_viewer.action.load_all')}
                                </Button>
                                <Button
                                    size="small"
                                    type="text"
                                    className="gn-v2-redis-overflow-item"
                                    onClick={() => {
                                        setOverflowMenuOpen(false);
                                        handleSelectAllLoadedKeys();
                                    }}
                                    disabled={keys.length === 0}
                                >
                                    {tr('redis_viewer.action.select_all_loaded')}
                                </Button>
                                <Button
                                    size="small"
                                    type="text"
                                    className="gn-v2-redis-overflow-item"
                                    onClick={() => {
                                        setOverflowMenuOpen(false);
                                        handleClearAllSelectedKeys();
                                    }}
                                    disabled={selectedKeys.length === 0}
                                >
                                    {tr('redis_viewer.action.clear_selection')}
                                </Button>
                                <div className="gn-v2-redis-overflow-divider" />
                                <Button
                                    size="small"
                                    type="text"
                                    className="gn-v2-redis-overflow-item"
                                    onClick={() => {
                                        setOverflowMenuOpen(false);
                                        void handleExportKeys('all');
                                    }}
                                    loading={exportingScope === 'all'}
                                >
                                    {tr('redis_viewer.action.export_all')}
                                </Button>
                                <Button
                                    size="small"
                                    type="text"
                                    className="gn-v2-redis-overflow-item"
                                    onClick={() => {
                                        setOverflowMenuOpen(false);
                                        void handleExportKeys('selected');
                                    }}
                                    disabled={selectedKeys.length === 0}
                                    loading={exportingScope === 'selected'}
                                >
                                    {tr('redis_viewer.action.export_selected')}
                                </Button>
                                <Button
                                    size="small"
                                    type="text"
                                    className="gn-v2-redis-overflow-item"
                                    onClick={() => {
                                        setOverflowMenuOpen(false);
                                        handleOpenImportModal();
                                    }}
                                    disabled={importRestricted}
                                    loading={importingKeys}
                                >
                                    {tr('redis_viewer.action.import')}
                                </Button>
                                <div className="gn-v2-redis-overflow-divider" />
                                <Popconfirm
                                    title={tr('redis_viewer.confirm.delete_selected', { count: selectedKeys.length })}
                                    onConfirm={() => {
                                        setOverflowMenuOpen(false);
                                        handleDeleteKeys(selectedKeys);
                                    }}
                                    disabled={selectedKeys.length === 0}
                                >
                                    <Button
                                        size="small"
                                        type="text"
                                        danger
                                        className="gn-v2-redis-overflow-item is-danger"
                                        style={dangerActionButtonStyle}
                                        icon={<DeleteOutlined />}
                                        disabled={selectedKeys.length === 0}
                                    >
                                        {tr('redis_viewer.action.delete_selected', { count: selectedKeys.length })}
                                    </Button>
                                </Popconfirm>
                            </div>
                        </div>
                        <Tooltip title={tr('redis_viewer.action.collapse_sidebar')}>
                            <button
                                type="button"
                                className="gn-v2-redis-header-icon-btn"
                                data-redis-sidebar-collapse="true"
                                aria-label={tr('redis_viewer.action.collapse_sidebar')}
                                aria-pressed={sidebarCollapsed}
                                onClick={() => setSidebarCollapsed(true)}
                            >
                                <PanelCollapseLeftIcon />
                            </button>
                        </Tooltip>
                    </div>
                </div>

                <div className="gn-v2-redis-search-row">
                    <Search
                        {...noAutoCapInputProps}
                        className="gn-v2-redis-search-input"
                        size="small"
                        placeholder={searchMode === 'exact'
                            ? tr('redis_viewer.placeholder.search_exact')
                            : searchMode === 'fuzzy'
                                ? tr('redis_viewer.placeholder.search_fuzzy')
                                : tr('redis_viewer.placeholder.search_prefix')}
                        value={searchInput}
                        onChange={handleSearchInputChange}
                        onSearch={handleSearch}
                        allowClear
                        enterButton={<SearchOutlined />}
                    />
                </div>

                <div className="gn-v2-redis-control-strip">
                    <Radio.Group
                        className="gn-v2-redis-mode-segmented"
                        value={searchMode}
                        onChange={handleSearchModeChange}
                        buttonStyle="solid"
                        size="small"
                    >
                        <Radio.Button value="prefix">{tr('redis_viewer.search.prefix')}</Radio.Button>
                        <Radio.Button value="fuzzy">{tr('redis_viewer.search.fuzzy')}</Radio.Button>
                        <Radio.Button value="exact">{tr('redis_viewer.search.exact')}</Radio.Button>
                    </Radio.Group>
                    <div
                        ref={keyViewSwitchRef}
                        role="group"
                        aria-label={tr('redis_viewer.key_view.title')}
                        className="gn-v2-redis-key-view-switch"
                    >
                        <GonaviSlidingActivePill
                            containerRef={keyViewSwitchRef}
                            activeSelector=".gn-v2-redis-key-view-switch-btn.is-active"
                            deps={[keyViewMode]}
                            className="gn-redis-seg-active-pill"
                        />
                        {keyViewOptions.map(({ mode, label, icon }) => (
                            <Tooltip title={label} key={mode}>
                                <button
                                    type="button"
                                    className={`gn-v2-redis-key-view-switch-btn${keyViewMode === mode ? ' is-active' : ''}`}
                                    data-redis-key-view-mode={mode}
                                    aria-label={label}
                                    aria-pressed={keyViewMode === mode}
                                    onClick={() => handleKeyViewModeChange(mode)}
                                >
                                    {icon}
                                </button>
                            </Tooltip>
                        ))}
                    </div>
                </div>
            </div>

            <div
                className="gn-v2-redis-tree-card"
                style={{ ...workbenchCardStyle, flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 10 }}
            >
                <div className="gn-v2-redis-tree-topbar">
                    <span className="gn-v2-redis-tree-col-title" style={{ color: workbenchTheme.textMuted }}>
                        {keyColumnTitle}
                    </span>
                    <span className="gn-v2-redis-tree-meta-title" style={{ color: workbenchTheme.textMuted }}>
                        {keyMetaColumnTitle}
                    </span>
                </div>
                {hasMore && (
                    <div
                        className="gn-v2-redis-partial-notice"
                        data-redis-partial-scan-notice="true"
                        role="status"
                    >
                        <PartialScanInfoIcon size={13} className="gn-v2-redis-partial-notice-icon" />
                        <span className="gn-v2-redis-partial-notice-text">
                            {tr('redis_viewer.notice.partial_scan_unordered')}
                        </span>
                    </div>
                )}
                {isLargeKeyspace && keyViewMode !== 'list' && (
                    <div
                        className="gn-v2-redis-large-notice"
                        style={{
                            padding: '6px 8px',
                            fontSize: 11,
                            color: workbenchTheme.textMuted,
                            marginBottom: 6,
                            borderRadius: 6,
                            background: workbenchTheme.panelBgSubtle,
                            border: workbenchTheme.panelBorder,
                        }}
                    >
                        {tr('redis_viewer.notice.large_keyspace_mode', { count: REDIS_LARGE_KEYSPACE_MAX_EXPANDED_GROUPS })}
                    </div>
                )}
                <div
                    ref={treeContainerRef}
                    className={`gn-v2-redis-tree-shell${selectedKeys.length > 0 ? ' has-selection' : ''}`}
                    style={{ ...workbenchSubCardStyle, flex: 1, minHeight: 0, overflow: 'hidden', padding: 4 }}
                >
                    <Spin spinning={loading} size="small" style={{ width: '100%' }}>
                        <Tree
                            blockNode
                            showIcon={false}
                            switcherIcon={renderNullSwitcherIcon}
                            checkable
                            checkStrictly
                            selectable
                            virtual={shouldVirtualizeKeyTree}
                            height={Math.max(treeHeight - 8, 220)}
                            treeData={keyTree.treeData}
                            titleRender={renderTreeNodeTitle}
                            selectedKeys={selectedTreeNodeKeys}
                            checkedKeys={checkedTreeNodeKeys}
                            expandedKeys={expandedGroupKeys}
                            onExpand={handleTreeExpand}
                            onSelect={handleTreeSelect}
                            onCheck={handleTreeCheck}
                            onRightClick={handleTreeRightClick}
                            style={TREE_INLINE_STYLE}
                        />
                    </Spin>
                </div>
                {selectedKeys.length > 0 && (
                    <div className="gn-v2-redis-selection-bar" data-redis-selection-bar="true">
                        <span className="gn-v2-redis-selection-count">
                            {tr('redis_viewer.label.selected_count', { count: selectedKeys.length })}
                        </span>
                        <div className="gn-v2-redis-selection-actions">
                            <Button
                                size="small"
                                type="text"
                                loading={exportingScope === 'selected'}
                                onClick={() => void handleExportKeys('selected')}
                            >
                                {tr('redis_viewer.action.export_short')}
                            </Button>
                            <Popconfirm
                                title={tr('redis_viewer.confirm.delete_selected', { count: selectedKeys.length })}
                                onConfirm={() => handleDeleteKeys(selectedKeys)}
                            >
                                <Button size="small" type="text" danger icon={<DeleteOutlined />}>
                                    {tr('common.delete')}
                                </Button>
                            </Popconfirm>
                            <Button size="small" type="text" onClick={handleClearAllSelectedKeys}>
                                {tr('redis_viewer.action.clear_short')}
                            </Button>
                        </div>
                    </div>
                )}
                {hasMore && (
                    <div className="gn-v2-redis-load-more" data-redis-pagination-footer="true">
                        <RedisOverflowTooltip text={loadMoreLabel} placement="top">
                            <span className="gn-v2-redis-load-more-slot">
                                <Button
                                    size="small"
                                    className="gn-v2-redis-load-more-btn"
                                    data-redis-load-more-btn="true"
                                    style={actionButtonStyle}
                                    onClick={handleLoadMore}
                                    loading={loading && !loadingAllKeys}
                                    disabled={!hasMore || loading}
                                >
                                    {loadMoreLabel}
                                </Button>
                            </span>
                        </RedisOverflowTooltip>
                        <RedisOverflowTooltip text={loadAllLabel} placement="top">
                            <span className="gn-v2-redis-load-more-slot">
                                <Button
                                    size="small"
                                    className="gn-v2-redis-load-all-btn"
                                    data-redis-load-all-btn="true"
                                    style={primaryActionButtonStyle}
                                    onClick={handleLoadAllKeys}
                                    loading={loadingAllKeys}
                                    disabled={!hasMore || loading}
                                >
                                    {loadAllLabel}
                                </Button>
                            </span>
                        </RedisOverflowTooltip>
                    </div>
                )}
            </div>
        </div>
    );
});
