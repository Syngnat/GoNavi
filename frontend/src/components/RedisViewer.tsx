import React, { useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Spin, Tooltip } from 'antd';
import RedisResizableDivider from './RedisResizableDivider';
import { useRedisViewerState } from './redisViewer/useRedisViewerState';
import { useRedisViewerStyles } from './redisViewer/useRedisViewerStyles';
import { useRedisViewerKeyLoading } from './redisViewer/useRedisViewerKeyLoading';
import { useRedisViewerImportExport } from './redisViewer/useRedisViewerImportExport';
import { useRedisViewerKeyActions } from './redisViewer/useRedisViewerKeyActions';
import { useRedisViewerKeyTree } from './redisViewer/useRedisViewerKeyTree';
import { createRedisValueFormatter } from './redisViewer/redisValueFormatter';
import { createRedisStringValueView } from './redisViewer/redisStringValueView';
import { createRedisHashValueView } from './redisViewer/redisHashValueView';
import { createRedisListValueView } from './redisViewer/redisListValueView';
import { createRedisSetValueView } from './redisViewer/redisSetValueView';
import { createRedisZSetValueView } from './redisViewer/redisZSetValueView';
import { createRedisStreamValueView } from './redisViewer/redisStreamValueView';
import { createRedisKeyViewLabels } from './redisViewer/redisKeyViewLabels';
import { RedisViewerSidebar } from './redisViewer/RedisViewerSidebar';
import { RedisKeyDetailHeader } from './redisViewer/RedisKeyDetailHeader';
import { RedisKeyModals } from './redisViewer/RedisKeyModals';
import { PanelExpandRightIcon } from './redisViewer/RedisWorkbenchIcons';
import { RedisNewKeyModal } from './redisViewer/RedisNewKeyModal';
import { RedisJsonEditModal } from './redisViewer/RedisJsonEditModal';
import { RedisKeyContextMenu } from './redisViewer/RedisKeyContextMenu';
import { ExportProgressDialog } from './ExportProgressModal';

export interface RedisViewerProps {
    connectionId: string;
    redisDB: number;
}

const RedisViewer: React.FC<RedisViewerProps> = ({ connectionId, redisDB }) => {
    const {
        tr,
        darkMode,
        connection,
        workbenchTheme,
        workbenchBackdropFilter,
        keyAccentColor,
        jsonAccentColor,
        valueToolbarBg,
        valueToolbarBorder,
        valueToolbarText,
        redisTopology,
        redisSeedAddresses,
        redisSentinelMaster,
        importRestricted,
        dbApproxKeyCount,
        keys,
        setKeys,
        loading,
        setLoading,
        searchInput,
        setSearchInput,
        searchPattern,
        setSearchPattern,
        searchMode,
        setSearchMode,
        cursor,
        setCursor,
        hasMore,
        setHasMore,
        loadingAllKeys,
        setLoadingAllKeys,
        exportingScope,
        setExportingScope,
        importingKeys,
        setImportingKeys,
        selectedKey,
        setSelectedKey,
        keyValue,
        setKeyValue,
        listSortOrder,
        setListSortOrder,
        hashFieldFilter,
        setHashFieldFilter,
        hashValueFilter,
        setHashValueFilter,
        valueLoading,
        setValueLoading,
        editModalOpen,
        setEditModalOpen,
        newKeyModalOpen,
        setNewKeyModalOpen,
        newKeyForm,
        renameKeyModalOpen,
        setRenameKeyModalOpen,
        renameKeyForm,
        renameTargetKey,
        setRenameTargetKey,
        ttlModalOpen,
        setTtlModalOpen,
        ttlForm,
        importModalOpen,
        setImportModalOpen,
        importPreviewLoading,
        setImportPreviewLoading,
        importConflictMode,
        setImportConflictMode,
        importPreview,
        setImportPreview,
        importSelectedKeys,
        setImportSelectedKeys,
        selectedKeys,
        setSelectedKeys,
        editModalInitial,
        setEditModalInitial,
        treeContextMenu,
        setTreeContextMenu,
        keyViewMode,
        setKeyViewMode,
        viewMode,
        setViewMode,
        jsonEditModalOpen,
        setJsonEditModalOpen,
        jsonEditConfig,
        setJsonEditConfig,
        jsonEditValueRef,
        latestLoadRequestIdRef,
        latestValueRequestIdRef,
        mountedRef,
        leftPanelWidth,
        setLeftPanelWidth,
        sidebarCollapsed,
        setSidebarCollapsed,
        inspectorLayout,
        setInspectorLayout,
        hashPrefixFolded,
        setHashPrefixFolded,
        hashFieldColumnWidth,
        setHashFieldColumnWidth,
        selectedEntryId,
        setSelectedEntryId,
        selectedRowKeys,
        setSelectedRowKeys,
        leftPanelRef,
        treeContainerRef,
        showTreeKeyTTL,
        setShowTreeKeyTTL,
        treeHeight,
        setTreeHeight,
        expandedTreeGroupKeys,
        setExpandedTreeGroupKeys,
        expandedTypeGroupKeys,
        setExpandedTypeGroupKeys,
    } = useRedisViewerState({ connectionId, redisDB });

    const {
        workbenchCardStyle,
        workbenchSubCardStyle,
        actionButtonStyle,
        primaryActionButtonStyle,
        dangerActionButtonStyle,
        pillTagStyle,
        mutedPillTagStyle,
        redisModalContentStyle,
        getConfig,
    } = useRedisViewerStyles({ workbenchTheme, redisDB, connection });

    const {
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
    } = useRedisViewerKeyLoading({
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
    });

    const {
        handleExportKeys,
        resetImportModalState,
        handleChooseImportFile,
        handleOpenImportModal,
        handleConfirmImportKeys,
        handleCancelImport,
        importProgress,
        cancellingImport,
        exportProgressState,
        cancelExport,
        resetExportProgress,
        importSelectedKeySet,
        handleToggleImportPreviewKey,
        handleSelectAllImportPreviewKeys,
        handleClearImportPreviewSelection,
        removeMissingKeyFromView,
    } = useRedisViewerImportExport({
        getConfig,
        selectedKeys,
        tr,
        setExportingScope,
        searchPattern,
        setImportModalOpen,
        setImportPreview,
        setImportSelectedKeys,
        setImportPreviewLoading,
        setImportConflictMode,
        redisDB,
        importPreview,
        importSelectedKeys,
        confirmRedisMutation,
        importingKeys,
        setImportingKeys,
        importConflictMode,
        setSelectedKeys,
        selectedKey,
        setSelectedKey,
        setKeyValue,
        setListSortOrder,
        setCursor,
        loadKeys,
        syncSidebarOverview,
        hasMore,
        keys,
        redisTopology,
        searchMode,
        setKeys,
    });

    const {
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
    } = useRedisViewerKeyActions({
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
    });

    const {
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
    } = useRedisViewerKeyTree({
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
    });

    const handleExpandSidebar = useCallback(() => {
        setSidebarCollapsed(false);
    }, [setSidebarCollapsed]);

    const handleOpenCurrentTtlModal = useCallback(() => {
        if (!keyValue) return;
        ttlForm.setFieldsValue({ ttl: keyValue.ttl > 0 ? keyValue.ttl : -1 });
        setTtlModalOpen(true);
    }, [keyValue, setTtlModalOpen, ttlForm]);

    const handleOpenCurrentRenameModal = useCallback(() => {
        if (!selectedKey) return;
        openRenameKeyModal(selectedKey);
    }, [openRenameKeyModal, selectedKey]);

    const handleRefreshCurrentKey = useCallback(() => {
        if (!selectedKey) return;
        void loadKeyValue(selectedKey);
    }, [loadKeyValue, selectedKey]);

    const { keyViewOptions, keyColumnTitle, keyMetaColumnTitle } = useMemo(
        () => createRedisKeyViewLabels({ tr, keyViewMode, showTreeKeyTTL }),
        [keyViewMode, showTreeKeyTTL, tr],
    );

    const { processValueForCurrentView } = useMemo(
        () => createRedisValueFormatter({ viewMode }),
        [viewMode],
    );

    const renderValueEditor = () => {
        if (!keyValue || !selectedKey) {
            return (
                <div
                    className={'gn-v2-redis-empty-value'}
                    style={{
                        ...workbenchCardStyle,
                        height: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: workbenchTheme.contentEmptyBg,
                        color: workbenchTheme.textMuted,
                        padding: 24,
                        position: 'relative',
                    }}
                >
                    {sidebarCollapsed && (
                        <Tooltip title={tr('redis_viewer.action.expand_sidebar')}>
                            <button
                                type="button"
                                className="gn-v2-redis-header-icon-btn gn-v2-redis-empty-expand-btn"
                                data-redis-sidebar-expand="true"
                                aria-label={tr('redis_viewer.action.expand_sidebar')}
                                onClick={() => setSidebarCollapsed(false)}
                            >
                                <PanelExpandRightIcon />
                            </button>
                        </Tooltip>
                    )}
                    {tr('redis_viewer.state.empty_selection')}
                </div>
            );
        }

        const renderActiveValueContent = () => {
            switch (keyValue.type) {
                case 'string':
                    return createRedisStringValueView({
                        selectedKey,
                        keyValue,
                        valueToolbarBg,
                        valueToolbarBorder,
                        valueToolbarText,
                        tr,
                        darkMode,
                        viewMode,
                        setViewMode,
                        setEditModalInitial,
                        setEditModalOpen,
                        handleSaveString,
                        processValueForCurrentView,
                    }).renderStringValue();
                case 'hash':
                    return createRedisHashValueView({
                        hashFieldFilter,
                        hashValueFilter,
                        hashPrefixFolded,
                        setHashPrefixFolded,
                        hashFieldColumnWidth,
                        setHashFieldColumnWidth,
                        inspectorLayout,
                        setInspectorLayout,
                        selectedEntryId,
                        setSelectedEntryId,
                        selectedRowKeys,
                        setSelectedRowKeys,
                        viewMode,
                        setViewMode,
                        darkMode,
                        keyValue,
                        getConfig,
                        confirmRedisMutation,
                        redisDB,
                        selectedKey,
                        loadKeyValue,
                        tr,
                        actionButtonStyle,
                        setHashFieldFilter,
                        setHashValueFilter,
                        jsonAccentColor,
                        jsonEditValueRef,
                        setJsonEditConfig,
                        setJsonEditModalOpen,
                        processValueForCurrentView,
                    }).renderHashValue();
                case 'list':
                    return createRedisListValueView({
                        keyValue,
                        listSortOrder,
                        inspectorLayout,
                        setInspectorLayout,
                        selectedEntryId,
                        setSelectedEntryId,
                        selectedRowKeys,
                        setSelectedRowKeys,
                        viewMode,
                        setViewMode,
                        darkMode,
                        getConfig,
                        confirmRedisMutation,
                        redisDB,
                        selectedKey,
                        loadKeyValue,
                        tr,
                        actionButtonStyle,
                        jsonAccentColor,
                        jsonEditValueRef,
                        setJsonEditConfig,
                        setJsonEditModalOpen,
                        processValueForCurrentView,
                    }).renderListValue();
                case 'set':
                    return createRedisSetValueView({
                        keyValue,
                        inspectorLayout,
                        setInspectorLayout,
                        selectedEntryId,
                        setSelectedEntryId,
                        selectedRowKeys,
                        setSelectedRowKeys,
                        viewMode,
                        setViewMode,
                        darkMode,
                        getConfig,
                        confirmRedisMutation,
                        redisDB,
                        selectedKey,
                        loadKeyValue,
                        tr,
                        actionButtonStyle,
                        jsonAccentColor,
                        processValueForCurrentView,
                    }).renderSetValue();
                case 'zset':
                    return createRedisZSetValueView({
                        keyValue,
                        inspectorLayout,
                        setInspectorLayout,
                        selectedEntryId,
                        setSelectedEntryId,
                        selectedRowKeys,
                        setSelectedRowKeys,
                        viewMode,
                        setViewMode,
                        darkMode,
                        getConfig,
                        confirmRedisMutation,
                        redisDB,
                        selectedKey,
                        loadKeyValue,
                        tr,
                        actionButtonStyle,
                        jsonAccentColor,
                        processValueForCurrentView,
                    }).renderZSetValue();
                case 'stream':
                    return createRedisStreamValueView({
                        keyValue,
                        inspectorLayout,
                        setInspectorLayout,
                        selectedEntryId,
                        setSelectedEntryId,
                        selectedRowKeys,
                        setSelectedRowKeys,
                        viewMode,
                        setViewMode,
                        darkMode,
                        getConfig,
                        tr,
                        confirmRedisMutation,
                        redisDB,
                        selectedKey,
                        loadKeyValue,
                        actionButtonStyle,
                        jsonAccentColor,
                        processValueForCurrentView,
                    }).renderStreamValue();
                default:
                    return null;
            }
        };

        const isInspectorVisible = keyValue.type === 'string' || inspectorLayout !== 'table-only';

        return (
            <div
                className={`gn-v2-redis-value-layout${isInspectorVisible ? ' is-inspector-visible' : ''}`}
                style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}
            >
                <RedisKeyDetailHeader
                    selectedKey={selectedKey}
                    keyValue={keyValue}
                    sidebarCollapsed={sidebarCollapsed}
                    onExpandSidebar={handleExpandSidebar}
                    viewMode={viewMode}
                    setViewMode={setViewMode}
                    workbenchCardStyle={workbenchCardStyle}
                    workbenchSubCardStyle={workbenchSubCardStyle}
                    workbenchTheme={workbenchTheme}
                    pillTagStyle={pillTagStyle}
                    mutedPillTagStyle={mutedPillTagStyle}
                    actionButtonStyle={actionButtonStyle}
                    dangerActionButtonStyle={dangerActionButtonStyle}
                    tr={tr}
                    getTypeColor={getTypeColor}
                    formatTTL={formatTTL}
                    onOpenTtlModal={handleOpenCurrentTtlModal}
                    onOpenRenameModal={handleOpenCurrentRenameModal}
                    onRefreshKey={handleRefreshCurrentKey}
                    onDeleteCurrentKey={handleDeleteCurrentKey}
                />
                <div className={'gn-v2-redis-value-card'} style={{ ...workbenchCardStyle, padding: 14, flex: 1, minHeight: 0, overflow: 'hidden' }}>
                    <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', height: '100%' }}>
                        {renderActiveValueContent()}
                    </div>
                </div>
            </div>
        );
    };

    if (!connection) {
        return <div style={{ padding: 20 }}>{tr('redis_viewer.state.connection_not_found')}</div>;
    }

    return (
        <div
            className={`redis-viewer-workbench gn-v2-redis-workbench${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}
            data-redis-sidebar-collapsed={sidebarCollapsed ? 'true' : 'false'}
            style={{
                display: 'flex',
                height: '100%',
                gap: 12,
                padding: 12,
                background: workbenchTheme.appBg,
                backdropFilter: workbenchBackdropFilter,
                WebkitBackdropFilter: workbenchBackdropFilter,
                '--gn-redis-sidebar-width': typeof leftPanelWidth === 'number' ? `${leftPanelWidth}px` : leftPanelWidth,
            } as React.CSSProperties}
        >
            {/* Left: Key List */}
            <RedisViewerSidebar
                leftPanelRef={leftPanelRef}
                leftPanelWidth={leftPanelWidth}
                sidebarCollapsed={sidebarCollapsed}
                setSidebarCollapsed={setSidebarCollapsed}
                workbenchCardStyle={workbenchCardStyle}
                workbenchTheme={workbenchTheme}
                tr={tr}
                redisDB={redisDB}
                mutedPillTagStyle={mutedPillTagStyle}
                redisTopology={redisTopology}
                redisSeedAddresses={redisSeedAddresses}
                redisSentinelMaster={redisSentinelMaster}
                keys={keys}
                searchPattern={searchPattern}
                dbApproxKeyCount={dbApproxKeyCount}
                searchMode={searchMode}
                handleSearchModeChange={handleSearchModeChange}
                searchInput={searchInput}
                handleSearchInputChange={handleSearchInputChange}
                handleSearch={handleSearch}
                actionButtonStyle={actionButtonStyle}
                handleRefresh={handleRefresh}
                setNewKeyModalOpen={setNewKeyModalOpen}
                primaryActionButtonStyle={primaryActionButtonStyle}
                handleSelectAllLoadedKeys={handleSelectAllLoadedKeys}
                handleLoadAllKeys={handleLoadAllKeys}
                hasMore={hasMore}
                loading={loading}
                loadingAllKeys={loadingAllKeys}
                handleClearAllSelectedKeys={handleClearAllSelectedKeys}
                selectedKeys={selectedKeys}
                handleExportKeys={handleExportKeys}
                exportingScope={exportingScope}
                handleOpenImportModal={handleOpenImportModal}
                importRestricted={importRestricted}
                importingKeys={importingKeys}
                handleDeleteKeys={handleDeleteKeys}
                dangerActionButtonStyle={dangerActionButtonStyle}
                keyViewOptions={keyViewOptions}
                keyViewMode={keyViewMode}
                handleKeyViewModeChange={handleKeyViewModeChange}
                isLargeKeyspace={isLargeKeyspace}
                keyColumnTitle={keyColumnTitle}
                keyMetaColumnTitle={keyMetaColumnTitle}
                treeContainerRef={treeContainerRef}
                workbenchSubCardStyle={workbenchSubCardStyle}
                shouldVirtualizeKeyTree={shouldVirtualizeKeyTree}
                treeHeight={treeHeight}
                keyTree={keyTree}
                renderTreeNodeTitle={renderTreeNodeTitle}
                selectedTreeNodeKeys={selectedTreeNodeKeys}
                checkedTreeNodeKeys={checkedTreeNodeKeys}
                expandedGroupKeys={expandedGroupKeys}
                handleTreeExpand={handleTreeExpand}
                handleTreeSelect={handleTreeSelect}
                handleTreeCheck={handleTreeCheck}
                handleTreeRightClick={handleTreeRightClick}
                handleLoadMore={handleLoadMore}
            />

            {/* Resizable Divider */}
            <RedisResizableDivider
                targetRef={leftPanelRef}
                onResizeEnd={setLeftPanelWidth}
                minWidth={240}
                maxReservedWidth={361}
                containerWidthCssVariable={'--gn-redis-sidebar-width'}
                title={tr('redis_viewer.tooltip.resize_panels')}
            />

            {/* Right: Value Viewer */}
            <div
                className={'gn-v2-redis-value-pane'}
                data-gonavi-editor-find-scope={keyValue ? 'true' : undefined}
                aria-busy={valueLoading}
                style={{ flex: 1, overflow: 'hidden', minWidth: 300, position: 'relative' }}
            >
                {renderValueEditor()}
                {valueLoading && (
                    <div
                        className="gn-v2-redis-value-loading-overlay"
                        data-redis-value-loading-overlay="true"
                        role="status"
                        aria-live="polite"
                        style={{
                            position: 'absolute',
                            inset: 0,
                            zIndex: 2,
                            minWidth: 0,
                            minHeight: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 8,
                            overflow: 'hidden',
                            cursor: 'progress',
                            background: 'var(--gn-bg-panel)',
                            color: workbenchTheme.textMuted,
                        }}
                    >
                        <Spin size="small" />
                        <span>{tr('common.loading')}...</span>
                    </div>
                )}
            </div>

            <RedisKeyModals
                tr={tr}
                darkMode={darkMode}
                workbenchTheme={workbenchTheme}
                redisModalContentStyle={redisModalContentStyle}
                editModalOpen={editModalOpen}
                setEditModalOpen={setEditModalOpen}
                editModalInitial={editModalInitial}
                setEditModalInitial={setEditModalInitial}
                handleSaveString={handleSaveString}
                newKeyModalOpen={newKeyModalOpen}
                setNewKeyModalOpen={setNewKeyModalOpen}
                newKeyForm={newKeyForm}
                handleCreateKey={handleCreateKey}
                renameKeyModalOpen={renameKeyModalOpen}
                setRenameKeyModalOpen={setRenameKeyModalOpen}
                renameKeyForm={renameKeyForm}
                renameTargetKey={renameTargetKey}
                setRenameTargetKey={setRenameTargetKey}
                handleRenameKey={handleRenameKey}
                ttlModalOpen={ttlModalOpen}
                setTtlModalOpen={setTtlModalOpen}
                ttlForm={ttlForm}
                handleSetTTL={handleSetTTL}
            />

            <RedisNewKeyModal
                tr={tr}
                importModalOpen={importModalOpen}
                importPreview={importPreview}
                importSelectedKeys={importSelectedKeys}
                importPreviewLoading={importPreviewLoading}
                importingKeys={importingKeys}
                importProgress={importProgress}
                cancellingImport={cancellingImport}
                handleConfirmImportKeys={handleConfirmImportKeys}
                handleCancelImport={handleCancelImport}
                resetImportModalState={resetImportModalState}
                redisModalContentStyle={redisModalContentStyle}
                workbenchTheme={workbenchTheme}
                actionButtonStyle={actionButtonStyle}
                handleChooseImportFile={handleChooseImportFile}
                mutedPillTagStyle={mutedPillTagStyle}
                primaryActionButtonStyle={primaryActionButtonStyle}
                handleSelectAllImportPreviewKeys={handleSelectAllImportPreviewKeys}
                handleClearImportPreviewSelection={handleClearImportPreviewSelection}
                importSelectedKeySet={importSelectedKeySet}
                handleToggleImportPreviewKey={handleToggleImportPreviewKey}
                getTypeColor={getTypeColor}
                formatTTL={formatTTL}
                importConflictMode={importConflictMode}
                setImportConflictMode={setImportConflictMode}
            />

            <ExportProgressDialog
                state={exportProgressState}
                reset={resetExportProgress}
                cancelExport={cancelExport}
            />

            {/* JSON / field Edit Modal with Monaco Editor */}
            <RedisJsonEditModal
                jsonEditConfig={jsonEditConfig}
                tr={tr}
                jsonEditModalOpen={jsonEditModalOpen}
                jsonEditValueRef={jsonEditValueRef}
                setJsonEditModalOpen={setJsonEditModalOpen}
                redisModalContentStyle={redisModalContentStyle}
                workbenchTheme={workbenchTheme}
                darkMode={darkMode}
            />
            {treeContextMenu && typeof document !== 'undefined' && createPortal((
                <RedisKeyContextMenu
                    treeContextMenu={treeContextMenu}
                    workbenchTheme={workbenchTheme}
                    openRenameKeyModal={openRenameKeyModal}
                    tr={tr}
                    setTreeContextMenu={setTreeContextMenu}
                />
            ), document.body)}
        </div>
    );
};

export default RedisViewer;
