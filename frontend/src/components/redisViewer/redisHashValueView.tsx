import React, { useCallback, useEffect, useRef } from 'react';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { message, Button, Form, Input, Tooltip, Space, Popconfirm } from 'antd';
import {
    PlusOutlined,
    SearchOutlined,
    CopyOutlined,
    EditOutlined,
    DeleteOutlined,
} from '@ant-design/icons';
import Modal from '../common/ResizableDraggableModal';
import { noAutoCapInputProps } from '../../utils/inputAutoCap';
import { isRedisValueBinary } from '../../utils/redisValueDisplay';
import { RedisValueTable } from './RedisValueTable';
import { RedisMasterDetailSplit } from './RedisMasterDetailSplit';
import { RedisValueInspectorPane, type RedisInspectedEntry } from './RedisValueInspectorPane';
import { RedisBatchDeleteBar, RedisLayoutModeSwitch, RedisOverflowTooltip, RedisValuePreviewCell } from './RedisInspectorControls';
import { PrefixFoldIcon } from './RedisWorkbenchIcons';
import {
    detectSharedFieldPrefix,
    formatCollapsedPrefixBadge,
    formatPrefixPillPreview,
} from './redisFieldInspectorUtils';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerStylesApi } from './useRedisViewerStyles';
import type { RedisViewerKeyLoadingApi } from './useRedisViewerKeyLoading';
import type { RedisViewerKeyActionsApi } from './useRedisViewerKeyActions';
import type { RedisValueFormatterApi } from './redisValueFormatter';
import type { RedisViewerProps } from '../RedisViewer';

interface MemoizedHashValueMeta {
    allEntries: Array<[string, string]>;
    sharedPrefix: string;
}

const hashValueMetaCache = new WeakMap<object, MemoizedHashValueMeta>();

const getMemoizedHashValueMeta = (value: unknown): MemoizedHashValueMeta => {
    if (!value || typeof value !== 'object') {
        return { allEntries: [], sharedPrefix: '' };
    }
    const cached = hashValueMetaCache.get(value);
    if (cached) {
        return cached;
    }
    const allEntries = Object.entries(value as Record<string, string>);
    const sharedPrefix = detectSharedFieldPrefix(allEntries.map(([field]) => field));
    const computed: MemoizedHashValueMeta = { allEntries, sharedPrefix };
    hashValueMetaCache.set(value, computed);
    return computed;
};

interface RedisHashFieldColumnHeaderProps {
    title: string;
    resizeTooltip: string;
    columnWidth: number;
    onResizeWidth: (nextWidth: number) => void;
}

export const RedisHashFieldColumnHeader: React.FC<RedisHashFieldColumnHeaderProps> = React.memo(({
    title,
    resizeTooltip,
    columnWidth,
    onResizeWidth,
}) => {
    const cleanupRef = useRef<(() => void) | null>(null);
    const onResizeWidthRef = useRef(onResizeWidth);
    onResizeWidthRef.current = onResizeWidth;

    useEffect(() => () => {
        cleanupRef.current?.();
        cleanupRef.current = null;
    }, []);

    const handleStartResize = useCallback((event: React.MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        cleanupRef.current?.();

        const startX = event.clientX;
        const startWidth = columnWidth;
        const headerCell = (event.currentTarget as HTMLElement | null)?.closest?.('th') as HTMLTableCellElement | null;
        const colIndex = headerCell ? headerCell.cellIndex : -1;
        const tableRoot = headerCell?.closest?.('.ant-table-container') as HTMLElement | null;
        const colElements = colIndex >= 0 && tableRoot
            ? Array.from(tableRoot.querySelectorAll<HTMLTableColElement>('colgroup'))
                .map((group) => group.children[colIndex] as HTMLTableColElement | undefined)
                .filter((col): col is HTMLTableColElement => Boolean(col))
            : [];
        let latestWidth = startWidth;
        let rafId: number | null = null;
        const canRaf = typeof window.requestAnimationFrame === 'function';

        const applyPreviewWidth = (width: number) => {
            const px = `${width}px`;
            if (headerCell?.style) {
                headerCell.style.width = px;
            }
            for (const col of colElements) {
                col.style.width = px;
            }
        };

        const detach = (commitWidth: boolean) => {
            if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
                window.cancelAnimationFrame(rafId);
            }
            rafId = null;
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            window.removeEventListener('blur', onUp);
            cleanupRef.current = null;
            if (commitWidth && latestWidth !== startWidth) {
                applyPreviewWidth(latestWidth);
                onResizeWidthRef.current(latestWidth);
            }
        };

        const onMove = (moveEvent: MouseEvent) => {
            if (moveEvent.buttons === 0) {
                detach(true);
                return;
            }
            latestWidth = Math.max(140, Math.min(640, Math.round(startWidth + (moveEvent.clientX - startX))));
            if (!canRaf) {
                applyPreviewWidth(latestWidth);
                return;
            }
            if (rafId !== null) return;
            rafId = window.requestAnimationFrame(() => {
                rafId = null;
                applyPreviewWidth(latestWidth);
            });
        };

        const onUp = () => {
            detach(true);
        };

        cleanupRef.current = () => detach(false);
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        window.addEventListener('blur', onUp);
    }, [columnWidth]);

    return (
        <div className="gn-v2-redis-resizable-th">
            <span>{title}</span>
            <span
                className="gn-v2-redis-col-resizer"
                title={resizeTooltip}
                onMouseDown={handleStartResize}
            />
        </div>
    );
});

export interface CreateRedisHashValueViewInput {
    hashFieldFilter: RedisViewerStateApi['hashFieldFilter'];
    hashValueFilter: RedisViewerStateApi['hashValueFilter'];
    hashPrefixFolded: RedisViewerStateApi['hashPrefixFolded'];
    setHashPrefixFolded: RedisViewerStateApi['setHashPrefixFolded'];
    hashFieldColumnWidth: RedisViewerStateApi['hashFieldColumnWidth'];
    setHashFieldColumnWidth: RedisViewerStateApi['setHashFieldColumnWidth'];
    inspectorLayout: RedisViewerStateApi['inspectorLayout'];
    setInspectorLayout: RedisViewerStateApi['setInspectorLayout'];
    selectedEntryId: RedisViewerStateApi['selectedEntryId'];
    setSelectedEntryId: RedisViewerStateApi['setSelectedEntryId'];
    selectedRowKeys: RedisViewerStateApi['selectedRowKeys'];
    setSelectedRowKeys: RedisViewerStateApi['setSelectedRowKeys'];
    viewMode: RedisViewerStateApi['viewMode'];
    setViewMode: RedisViewerStateApi['setViewMode'];
    darkMode: RedisViewerStateApi['darkMode'];
    keyValue: NonNullable<RedisViewerStateApi['keyValue']>;
    getConfig: RedisViewerStylesApi['getConfig'];
    confirmRedisMutation: RedisViewerKeyLoadingApi['confirmRedisMutation'];
    redisDB: RedisViewerProps['redisDB'];
    selectedKey: NonNullable<RedisViewerStateApi['selectedKey']>;
    loadKeyValue: RedisViewerKeyActionsApi['loadKeyValue'];
    tr: RedisViewerStateApi['tr'];
    actionButtonStyle: RedisViewerStylesApi['actionButtonStyle'];
    setHashFieldFilter: RedisViewerStateApi['setHashFieldFilter'];
    setHashValueFilter: RedisViewerStateApi['setHashValueFilter'];
    jsonAccentColor: RedisViewerStateApi['jsonAccentColor'];
    jsonEditValueRef: RedisViewerStateApi['jsonEditValueRef'];
    setJsonEditConfig: RedisViewerStateApi['setJsonEditConfig'];
    setJsonEditModalOpen: RedisViewerStateApi['setJsonEditModalOpen'];
    processValueForCurrentView: RedisValueFormatterApi['processValueForCurrentView'];
}

export const createRedisHashValueView = ({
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
}: CreateRedisHashValueViewInput) => {
    const renderHashValue = () => {
        const fieldQuery = hashFieldFilter.trim().toLowerCase();
        const valueQuery = hashValueFilter.trim().toLowerCase();
        const hasFilter = fieldQuery !== '' || valueQuery !== '';
        const { allEntries, sharedPrefix } = getMemoizedHashValueMeta(keyValue.value);
        const shouldFoldPrefix = Boolean(sharedPrefix && hashPrefixFolded);
        const foldedBadge = shouldFoldPrefix ? formatCollapsedPrefixBadge(sharedPrefix) : '';
        const filteredEntries = hasFilter
            ? allEntries.filter(([field, value]) => (
                (fieldQuery === '' || field.toLowerCase().includes(fieldQuery))
                && (valueQuery === '' || value.toLowerCase().includes(valueQuery))
            ))
            : allEntries;
        const data = filteredEntries.map(([field, value]) => ({ field, value }));

        const handleEditHashField = async (field: string, newValue: string) => {
            const config = getConfig();
            if (!config) return;
            if (!await confirmRedisMutation(`db${redisDB} / ${selectedKey} / ${field}`)) return;
            try {
                const res = await (window as any).go.app.App.RedisSetHashField(buildRpcConnectionConfig(config), selectedKey, field, newValue);
                if (res.success) {
                    await loadKeyValue(selectedKey);
                    message.success(tr('redis_viewer.message.update_success'));
                } else {
                    message.error(tr('redis_viewer.message.update_failed', { detail: res.message }));
                }
            } catch (e: any) {
                message.error(tr('redis_viewer.message.update_failed', { detail: e?.message || String(e) }));
            }
        };

        const handleDeleteHashFields = async (fields: string[]) => {
            if (fields.length === 0) return;
            const config = getConfig();
            if (!config) return;
            const targetSummary = fields.length === 1
                ? `db${redisDB} / ${selectedKey} / ${fields[0]}`
                : `db${redisDB} / ${selectedKey} (${fields.length})`;
            if (!await confirmRedisMutation(targetSummary)) return;
            try {
                const res = await (window as any).go.app.App.RedisDeleteHashField(buildRpcConnectionConfig(config), selectedKey, fields);
                if (res.success) {
                    setSelectedRowKeys([]);
                    await loadKeyValue(selectedKey);
                    message.success(tr('redis_viewer.message.delete_success'));
                } else {
                    message.error(tr('redis_viewer.message.delete_failed', { detail: res.message }));
                }
            } catch (e: any) {
                message.error(tr('redis_viewer.message.delete_failed', { detail: e?.message || String(e) }));
            }
        };

        const handleDeleteHashField = async (field: string) => {
            await handleDeleteHashFields([field]);
        };

        const openHashFieldEditModal = (record: { field: string; value: string }) => {
            const formatted = processValueForCurrentView(record.value);
            if (formatted.isBinary) return;
            const editContent = formatted.isJson ? formatted.displayValue : record.value;
            jsonEditValueRef.current = editContent;
            setJsonEditConfig({
                mode: 'edit',
                title: tr('redis_viewer.modal.edit_field', { field: record.field }),
                value: editContent,
                isJson: formatted.isJson,
                onSave: async (newValue: string) => {
                    await handleEditHashField(record.field, newValue);
                },
            });
            setJsonEditModalOpen(true);
        };

        const activeRecord = data.find((row) => row.field === selectedEntryId) ?? data[0] ?? null;
        const activeFormatted = activeRecord ? processValueForCurrentView(activeRecord.value) : null;
        const inspectedEntry: RedisInspectedEntry | null = activeRecord && activeFormatted
            ? {
                id: `${selectedKey}\u0000hash\u0000${activeRecord.field}`,
                label: activeRecord.field,
                labelKind: 'field',
                copyLabel: activeRecord.field,
                rawValue: activeRecord.value,
                displayValue: activeFormatted.displayValue,
                isJson: activeFormatted.isJson,
                isBinary: activeFormatted.isBinary,
                encoding: activeFormatted.encoding,
                editable: true,
                onSave: async (nextValue: string) => {
                    await handleEditHashField(activeRecord.field, nextValue);
                },
                deleteConfirmTitle: tr('redis_viewer.confirm.delete_field'),
                onDelete: () => handleDeleteHashField(activeRecord.field),
            }
            : null;

        const fieldColumnTitle = (
            <RedisHashFieldColumnHeader
                title={tr('redis_viewer.table.field')}
                resizeTooltip={tr('redis_viewer.tooltip.resize_column')}
                columnWidth={hashFieldColumnWidth}
                onResizeWidth={setHashFieldColumnWidth}
            />
        );

        const isTableOnly = inspectorLayout === 'table-only';

        const visibleFieldSet = new Set(data.map((row) => row.field));
        const selectedHashFields = selectedRowKeys
            .map((key) => String(key))
            .filter((field) => visibleFieldSet.has(field));

        const tablePane = (
            <RedisValueTable
                totalCount={data.length}
                totalLabel={hasFilter
                    ? tr('redis_viewer.pagination.filtered_total', { matched: data.length, total: allEntries.length })
                    : tr('redis_viewer.pagination.total', { count: allEntries.length })}
                paginationResetKey={`${selectedKey}\u0000${hashFieldFilter}\u0000${hashValueFilter}`}
                activeRowKey={activeRecord?.field ?? null}
                onSelectRow={(record) => setSelectedEntryId(record.field)}
                onDoubleClickRow={isTableOnly ? openHashFieldEditModal : undefined}
                selectedRowKeys={selectedHashFields}
                onSelectedRowKeysChange={setSelectedRowKeys}
                dataSource={data}
                columns={[
                    {
                        title: isTableOnly ? fieldColumnTitle : tr('redis_viewer.table.field'),
                        dataIndex: 'field',
                        key: 'field',
                        ...(isTableOnly ? { width: hashFieldColumnWidth } : {}),
                        ellipsis: { showTitle: false },
                        render: (fieldName: string) => {
                            const isFolded = Boolean(shouldFoldPrefix && fieldName.startsWith(sharedPrefix));
                            const suffix = isFolded ? fieldName.slice(sharedPrefix.length) : fieldName;
                            return (
                                <RedisOverflowTooltip text={fieldName} alwaysShow={isFolded} monospace>
                                    <span
                                        className="gn-v2-redis-field-cell"
                                        data-redis-folded-field={isFolded ? 'true' : undefined}
                                    >
                                        {isFolded && (
                                            <span className="gn-v2-redis-field-prefix">{foldedBadge}</span>
                                        )}
                                        <span className="gn-v2-redis-field-suffix" data-redis-overflow-text="true">
                                            {suffix}
                                        </span>
                                    </span>
                                </RedisOverflowTooltip>
                            );
                        },
                    },
                    ...(isTableOnly
                        ? [
                            {
                                title: tr('redis_viewer.table.value_preview'),
                                dataIndex: 'value',
                                key: 'value',
                                ellipsis: { showTitle: false },
                                render: (_text: string, record: { field: string; value: string }) => (
                                    <RedisValuePreviewCell
                                        rawValue={record.value}
                                        viewMode={viewMode}
                                        jsonAccentColor={jsonAccentColor}
                                    />
                                ),
                            },
                            {
                                title: tr('redis_viewer.table.action'),
                                key: 'action',
                                width: 108,
                                render: (_: unknown, record: { field: string; value: string }) => {
                                    const isBinary = isRedisValueBinary(record.value, viewMode);
                                    return (
                                        <Space size={2} className="gn-v2-redis-row-actions">
                                            <Tooltip title={tr('redis_viewer.tooltip.copy_value')}>
                                                <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => {
                                                    navigator.clipboard.writeText(record.value).then(() => {
                                                        message.success(tr('redis_viewer.message.copied'));
                                                    }).catch(() => {
                                                        message.error(tr('redis_viewer.message.copy_failed'));
                                                    });
                                                }} />
                                            </Tooltip>
                                            {!isBinary && (
                                                <Button type="text" size="small" icon={<EditOutlined />} onClick={() => openHashFieldEditModal(record)} />
                                            )}
                                            <Popconfirm title={tr('redis_viewer.confirm.delete_field')} onConfirm={() => handleDeleteHashField(record.field)}>
                                                <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                                            </Popconfirm>
                                        </Space>
                                    );
                                },
                            },
                        ]
                        : []),
                ]}
                rowKey="field"
            />
        );

        return (
            <div className={'gn-v2-redis-data-section'} style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                <div className={'gn-v2-redis-value-actionbar'} style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <div className="gn-v2-redis-actionbar-left">
                        <Button
                            size="small"
                            className="gn-v2-redis-primary-btn"
                            style={actionButtonStyle}
                            icon={<PlusOutlined />}
                            onClick={() => {
                                Modal.confirm({
                                    title: tr('redis_viewer.modal.add_field'),
                                    content: (
                                        <Form id="add-hash-field-form" layout="vertical">
                                            <Form.Item label={tr('redis_viewer.field.field_name')} name="field" rules={[{ required: true }]}>
                                                <Input id="new-hash-field" {...noAutoCapInputProps} />
                                            </Form.Item>
                                            <Form.Item label={tr('redis_viewer.field.value')} name="value" rules={[{ required: true }]}>
                                                <Input.TextArea id="new-hash-value" rows={4} />
                                            </Form.Item>
                                        </Form>
                                    ),
                                    onOk: async () => {
                                        const field = (document.getElementById('new-hash-field') as HTMLInputElement)?.value;
                                        const value = (document.getElementById('new-hash-value') as HTMLTextAreaElement)?.value;
                                        if (field && value !== undefined) {
                                            await handleEditHashField(field, value);
                                        }
                                    }
                                });
                            }}
                        >
                            {tr('redis_viewer.action.add_field')}
                        </Button>
                        <Input
                            {...noAutoCapInputProps}
                            data-redis-hash-field-filter="true"
                            size="small"
                            allowClear
                            prefix={<SearchOutlined />}
                            value={hashFieldFilter}
                            aria-label={tr('redis_viewer.placeholder.filter_field')}
                            placeholder={tr('redis_viewer.placeholder.filter_field')}
                            onChange={(event) => setHashFieldFilter(event.target.value)}
                            className="gn-v2-redis-filter-input"
                        />
                        <Input
                            {...noAutoCapInputProps}
                            data-redis-hash-value-filter="true"
                            size="small"
                            allowClear
                            prefix={<SearchOutlined />}
                            value={hashValueFilter}
                            aria-label={tr('redis_viewer.placeholder.filter_value')}
                            placeholder={tr('redis_viewer.placeholder.filter_value')}
                            onChange={(event) => setHashValueFilter(event.target.value)}
                            className="gn-v2-redis-filter-input"
                        />
                        <RedisBatchDeleteBar
                            selectedCount={selectedHashFields.length}
                            onDeleteSelected={() => handleDeleteHashFields(selectedHashFields)}
                            onClearSelection={() => setSelectedRowKeys([])}
                            tr={tr}
                        />
                    </div>
                    <div className="gn-v2-redis-actionbar-right">
                        {sharedPrefix && (
                            <Tooltip
                                styles={{ root: { maxWidth: 520 } }}
                                title={(
                                    <span className="gn-v2-redis-overflow-tooltip-content is-mono">
                                        {shouldFoldPrefix
                                            ? tr('redis_viewer.prefix.folded_tooltip', { prefix: sharedPrefix })
                                            : tr('redis_viewer.prefix.expand_tooltip', { prefix: sharedPrefix })}
                                    </span>
                                )}
                            >
                                <button
                                    type="button"
                                    className={`gn-v2-redis-prefix-pill${shouldFoldPrefix ? ' is-active' : ''}`}
                                    data-redis-hash-prefix-toggle="true"
                                    aria-pressed={shouldFoldPrefix}
                                    onClick={() => setHashPrefixFolded((prev) => !prev)}
                                >
                                    <PrefixFoldIcon />
                                    <span>{tr('redis_viewer.prefix.fold', { prefix: formatPrefixPillPreview(sharedPrefix) })}</span>
                                </button>
                            </Tooltip>
                        )}
                        <RedisLayoutModeSwitch value={inspectorLayout} onChange={setInspectorLayout} tr={tr} />
                    </div>
                </div>
                <RedisMasterDetailSplit
                    layoutMode={inspectorLayout}
                    resizeTooltip={tr('redis_viewer.tooltip.resize_inspector')}
                    master={tablePane}
                    detail={(
                        <RedisValueInspectorPane
                            entry={inspectedEntry}
                            viewMode={viewMode}
                            onViewModeChange={setViewMode}
                            darkMode={darkMode}
                            tr={tr}
                        />
                    )}
                />
            </div>
        );
    };
    return { renderHashValue };
};

export type RedisHashValueViewApi = ReturnType<typeof createRedisHashValueView>;
