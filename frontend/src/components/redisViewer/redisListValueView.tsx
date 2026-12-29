import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { isRedisValueBinary } from '../../utils/redisValueDisplay';
import { message, Space, Button, Input, Tooltip, Popconfirm } from 'antd';
import { RedisListPush, RedisListRemove } from '../../../wailsjs/go/app/App';
import {
    PlusOutlined,
    CopyOutlined,
    EyeOutlined,
    EditOutlined,
    DeleteOutlined,
} from '@ant-design/icons';
import Modal from '../common/ResizableDraggableModal';
import { RedisValueTable } from './RedisValueTable';
import { RedisMasterDetailSplit } from './RedisMasterDetailSplit';
import { RedisValueInspectorPane, type RedisInspectedEntry } from './RedisValueInspectorPane';
import { RedisBatchDeleteBar, RedisLayoutModeSwitch, RedisValuePreviewCell } from './RedisInspectorControls';
import type { RedisListSortOrder } from './redisViewerHelpers';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerStylesApi } from './useRedisViewerStyles';
import type { RedisViewerKeyLoadingApi } from './useRedisViewerKeyLoading';
import type { RedisViewerKeyActionsApi } from './useRedisViewerKeyActions';
import type { RedisValueFormatterApi } from './redisValueFormatter';
import type { RedisViewerProps } from '../RedisViewer';

export interface CreateRedisListValueViewInput {
    keyValue: NonNullable<RedisViewerStateApi['keyValue']>;
    listSortOrder: RedisViewerStateApi['listSortOrder'];
    inspectorLayout: RedisViewerStateApi['inspectorLayout'];
    setInspectorLayout: RedisViewerStateApi['setInspectorLayout'];
    selectedEntryId: RedisViewerStateApi['selectedEntryId'];
    setSelectedEntryId: RedisViewerStateApi['setSelectedEntryId'];
    selectedRowKeys: RedisViewerStateApi['selectedRowKeys'];
    setSelectedRowKeys: RedisViewerStateApi['setSelectedRowKeys'];
    viewMode: RedisViewerStateApi['viewMode'];
    setViewMode: RedisViewerStateApi['setViewMode'];
    darkMode: RedisViewerStateApi['darkMode'];
    getConfig: RedisViewerStylesApi['getConfig'];
    confirmRedisMutation: RedisViewerKeyLoadingApi['confirmRedisMutation'];
    redisDB: RedisViewerProps['redisDB'];
    selectedKey: NonNullable<RedisViewerStateApi['selectedKey']>;
    loadKeyValue: RedisViewerKeyActionsApi['loadKeyValue'];
    tr: RedisViewerStateApi['tr'];
    actionButtonStyle: RedisViewerStylesApi['actionButtonStyle'];
    jsonAccentColor: RedisViewerStateApi['jsonAccentColor'];
    jsonEditValueRef: RedisViewerStateApi['jsonEditValueRef'];
    setJsonEditConfig: RedisViewerStateApi['setJsonEditConfig'];
    setJsonEditModalOpen: RedisViewerStateApi['setJsonEditModalOpen'];
    processValueForCurrentView: RedisValueFormatterApi['processValueForCurrentView'];
}

export const createRedisListValueView = ({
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
}: CreateRedisListValueViewInput) => {
    const renderListValue = () => {
        const data = (keyValue.value as string[]).map((value, position) => {
            const index = listSortOrder === 'descend'
                ? keyValue.length - position - 1
                : position;
            return { index, value };
        });

        const handleEditListItem = async (index: number, newValue: string) => {
            const config = getConfig();
            if (!config) return;
            if (!await confirmRedisMutation(`db${redisDB} / ${selectedKey} / ${index}`)) return;
            try {
                const res = await (window as any).go.app.App.RedisListSet(buildRpcConnectionConfig(config), selectedKey, index, newValue);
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

        const handleAddListItem = async (value: string, position: 'left' | 'right') => {
            const config = getConfig();
            if (!config) return;
            if (!await confirmRedisMutation(`db${redisDB} / ${selectedKey}`)) return;
            try {
                const res = await RedisListPush(buildRpcConnectionConfig(config), selectedKey, { values: [value], position });
                if (res.success) {
                    await loadKeyValue(selectedKey);
                    message.success(tr('redis_viewer.message.add_success'));
                } else {
                    message.error(tr('redis_viewer.message.add_failed', { detail: res.message }));
                }
            } catch (e: any) {
                message.error(tr('redis_viewer.message.add_failed', { detail: e?.message || String(e) }));
            }
        };

        const handleDeleteListItems = async (items: Array<{ index: number; value: string }>) => {
            if (items.length === 0) return;
            const config = getConfig();
            if (!config) return;
            const targetSummary = items.length === 1
                ? `db${redisDB} / ${selectedKey} / ${items[0].index}`
                : `db${redisDB} / ${selectedKey} (${items.length})`;
            if (!await confirmRedisMutation(targetSummary)) return;
            const ordered = [...items].sort((left, right) => right.index - left.index);
            const rpcConfig = buildRpcConnectionConfig(config);
            try {
                for (const item of ordered) {
                    const res = await RedisListRemove(rpcConfig, selectedKey, item.index, item.value);
                    if (!res.success) {
                        message.error(tr('redis_viewer.message.delete_failed', { detail: res.message }));
                        await loadKeyValue(selectedKey);
                        return;
                    }
                }
                setSelectedRowKeys([]);
                await loadKeyValue(selectedKey);
                message.success(tr('redis_viewer.message.delete_success'));
            } catch (e: any) {
                message.error(tr('redis_viewer.message.delete_failed', { detail: e?.message || String(e) }));
            }
        };

        const handleDeleteListItem = async (index: number, value: string) => {
            await handleDeleteListItems([{ index, value }]);
        };

        const openListItemModal = (record: { index: number; value: string }, mode: 'edit' | 'view') => {
            const formatted = processValueForCurrentView(record.value);
            if (mode === 'edit' && formatted.isBinary) return;
            const content = formatted.isJson ? formatted.displayValue : record.value;
            jsonEditValueRef.current = content;
            setJsonEditConfig({
                mode,
                title: mode === 'view'
                    ? tr('redis_viewer.modal.view_index', { index: record.index })
                    : tr('redis_viewer.modal.edit_index', { index: record.index }),
                value: content,
                isJson: formatted.isJson,
                ...(mode === 'edit'
                    ? {
                        onSave: async (newValue: string) => {
                            await handleEditListItem(record.index, newValue);
                        },
                    }
                    : {}),
            });
            setJsonEditModalOpen(true);
        };

        const activeRecord = data.find((row) => String(row.index) === selectedEntryId) ?? data[0] ?? null;
        const activeFormatted = activeRecord ? processValueForCurrentView(activeRecord.value) : null;
        const inspectedEntry: RedisInspectedEntry | null = activeRecord && activeFormatted
            ? {
                id: `${selectedKey}\u0000list\u0000${activeRecord.index}`,
                label: `#${activeRecord.index}`,
                labelKind: 'item',
                copyLabel: activeRecord.value,
                rawValue: activeRecord.value,
                displayValue: activeFormatted.displayValue,
                isJson: activeFormatted.isJson,
                isBinary: activeFormatted.isBinary,
                encoding: activeFormatted.encoding,
                editable: true,
                onSave: async (nextValue: string) => {
                    await handleEditListItem(activeRecord.index, nextValue);
                },
                deleteConfirmTitle: tr('redis_viewer.confirm.delete_list_item'),
                onDelete: () => handleDeleteListItem(activeRecord.index, activeRecord.value),
            }
            : null;

        const showActionColumn = inspectorLayout === 'table-only';

        const selectedIndexSet = new Set(selectedRowKeys.map((key) => Number(key)));
        const selectedListItems = data.filter((row) => selectedIndexSet.has(row.index));

        const tablePane = (
            <RedisValueTable
                totalCount={keyValue.length}
                totalLabel={tr('redis_viewer.pagination.total', { count: keyValue.length })}
                activeRowKey={activeRecord?.index ?? null}
                onSelectRow={(record) => setSelectedEntryId(String(record.index))}
                onDoubleClickRow={showActionColumn ? (record) => openListItemModal(record, 'edit') : undefined}
                selectedRowKeys={selectedListItems.map((row) => row.index)}
                onSelectedRowKeysChange={setSelectedRowKeys}
                dataSource={data}
                columns={[
                    {
                        title: tr('redis_viewer.table.index'),
                        dataIndex: 'index',
                        key: 'index',
                        width: 84,
                        sorter: (left: { index: number; value: string }, right: { index: number; value: string }) => left.index - right.index,
                        sortDirections: ['descend', 'ascend'],
                        sortOrder: listSortOrder,
                    },
                    {
                        title: tr('redis_viewer.table.value_preview'),
                        dataIndex: 'value',
                        key: 'value',
                        ellipsis: { showTitle: false },
                        render: (_text: string, record: { index: number; value: string }) => (
                            <RedisValuePreviewCell
                                rawValue={record.value}
                                viewMode={viewMode}
                                jsonAccentColor={jsonAccentColor}
                            />
                        ),
                    },
                    ...(showActionColumn ? [{
                        title: tr('redis_viewer.table.action'),
                        key: 'action',
                        width: 140,
                        render: (_: unknown, record: { index: number; value: string }) => {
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
                                    <Tooltip title={tr('redis_viewer.tooltip.view_value')}>
                                        <Button
                                            type="text"
                                            size="small"
                                            aria-label={tr('redis_viewer.tooltip.view_value')}
                                            icon={<EyeOutlined />}
                                            onClick={() => openListItemModal(record, 'view')}
                                        />
                                    </Tooltip>
                                    {!isBinary && (
                                        <Button type="text" size="small" icon={<EditOutlined />} onClick={() => openListItemModal(record, 'edit')} />
                                    )}
                                    <Popconfirm title={tr('redis_viewer.confirm.delete_list_item')} onConfirm={() => handleDeleteListItem(record.index, record.value)}>
                                        <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                                    </Popconfirm>
                                </Space>
                            );
                        }
                    }] : []),
                ]}
                rowKey="index"
                onChange={(_pagination, _filters, sorter) => {
                    const nextOrder = Array.isArray(sorter)
                        ? null
                        : (sorter.order || null) as RedisListSortOrder;
                    if (nextOrder !== listSortOrder) {
                        void loadKeyValue(selectedKey, nextOrder);
                    }
                }}
            />
        );

        return (
            <div className={'gn-v2-redis-data-section'} style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                <div className={'gn-v2-redis-value-actionbar'} style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Space size={6}>
                        <Button size="small" className="gn-v2-redis-primary-btn" style={actionButtonStyle} icon={<PlusOutlined />} onClick={() => {
                            Modal.confirm({
                                title: tr('redis_viewer.modal.add_element'),
                                content: (
                                    <div>
                                        <Input.TextArea id="new-list-value" rows={4} placeholder={tr('redis_viewer.placeholder.new_element_value')} />
                                    </div>
                                ),
                                onOk: async () => {
                                    const value = (document.getElementById('new-list-value') as HTMLTextAreaElement)?.value;
                                    if (value) {
                                        await handleAddListItem(value, 'right');
                                    }
                                }
                            });
                        }}>{tr('redis_viewer.action.add_list_tail')}</Button>
                        <Button size="small" style={actionButtonStyle} onClick={() => {
                            Modal.confirm({
                                title: tr('redis_viewer.modal.add_element_head'),
                                content: (
                                    <div>
                                        <Input.TextArea id="new-list-value-left" rows={4} placeholder={tr('redis_viewer.placeholder.new_element_value')} />
                                    </div>
                                ),
                                onOk: async () => {
                                    const value = (document.getElementById('new-list-value-left') as HTMLTextAreaElement)?.value;
                                    if (value) {
                                        await handleAddListItem(value, 'left');
                                    }
                                }
                            });
                        }}>{tr('redis_viewer.action.add_list_head')}</Button>
                        <RedisBatchDeleteBar
                            selectedCount={selectedListItems.length}
                            onDeleteSelected={() => handleDeleteListItems(selectedListItems)}
                            onClearSelection={() => setSelectedRowKeys([])}
                            tr={tr}
                        />
                    </Space>
                    <RedisLayoutModeSwitch value={inspectorLayout} onChange={setInspectorLayout} tr={tr} />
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
    return { renderListValue };
};

export type RedisListValueViewApi = ReturnType<typeof createRedisListValueView>;
