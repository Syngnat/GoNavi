import { StreamEntry } from '../../types';
import { message, Button, Input, Tooltip, Space, Popconfirm } from 'antd';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { PlusOutlined, CopyOutlined, DeleteOutlined } from '@ant-design/icons';
import Modal from '../common/ResizableDraggableModal';
import { noAutoCapInputProps } from '../../utils/inputAutoCap';
import { RedisValueTable } from './RedisValueTable';
import { RedisMasterDetailSplit } from './RedisMasterDetailSplit';
import { RedisValueInspectorPane, type RedisInspectedEntry } from './RedisValueInspectorPane';
import {
    RedisBatchDeleteBar,
    RedisLayoutModeSwitch,
    RedisOverflowTooltip,
    RedisStreamFieldsPreviewCell,
} from './RedisInspectorControls';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerStylesApi } from './useRedisViewerStyles';
import type { RedisViewerKeyLoadingApi } from './useRedisViewerKeyLoading';
import type { RedisViewerKeyActionsApi } from './useRedisViewerKeyActions';
import type { RedisValueFormatterApi } from './redisValueFormatter';
import type { RedisViewerProps } from '../RedisViewer';

export interface CreateRedisStreamValueViewInput {
    keyValue: NonNullable<RedisViewerStateApi['keyValue']>;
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
    tr: RedisViewerStateApi['tr'];
    confirmRedisMutation: RedisViewerKeyLoadingApi['confirmRedisMutation'];
    redisDB: RedisViewerProps['redisDB'];
    selectedKey: NonNullable<RedisViewerStateApi['selectedKey']>;
    loadKeyValue: RedisViewerKeyActionsApi['loadKeyValue'];
    actionButtonStyle: RedisViewerStylesApi['actionButtonStyle'];
    jsonAccentColor: RedisViewerStateApi['jsonAccentColor'];
    processValueForCurrentView: RedisValueFormatterApi['processValueForCurrentView'];
}

export const createRedisStreamValueView = ({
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
}: CreateRedisStreamValueViewInput) => {
    const renderStreamValue = () => {
        const data = (keyValue.value as StreamEntry[]).map((item, index) => ({
            index,
            id: item.id,
            fields: item.fields ?? {},
        }));

        const handleAddStreamEntry = async (fieldsText: string, id: string) => {
            const config = getConfig();
            if (!config) return;

            let parsed: unknown;
            try {
                parsed = JSON.parse(fieldsText);
            } catch {
                message.error(tr('redis_viewer.message.fields_json_invalid'));
                return;
            }

            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                message.error(tr('redis_viewer.message.fields_must_be_json_object'));
                return;
            }

            const fieldMap: Record<string, string> = {};
            Object.entries(parsed as Record<string, unknown>).forEach(([field, value]) => {
                fieldMap[field] = value == null ? '' : String(value);
            });

            if (Object.keys(fieldMap).length === 0) {
                message.error(tr('redis_viewer.message.fields_required'));
                return;
            }
            if (!await confirmRedisMutation(`db${redisDB} / ${selectedKey}`)) return;

            try {
                const res = await (window as any).go.app.App.RedisStreamAdd(buildRpcConnectionConfig(config), selectedKey, fieldMap, id || '*');
                if (res.success) {
                    const newID = res.data?.id ? ` (${res.data.id})` : '';
                    await loadKeyValue(selectedKey);
                    message.success(tr('redis_viewer.message.add_success_with_id', { id: newID }));
                } else {
                    message.error(tr('redis_viewer.message.add_failed', { detail: res.message }));
                }
            } catch (e: any) {
                message.error(tr('redis_viewer.message.add_failed', { detail: e?.message || String(e) }));
            }
        };

        const handleDeleteStreamEntries = async (ids: string[]) => {
            if (ids.length === 0) return;
            const config = getConfig();
            if (!config) return;
            const targetSummary = ids.length === 1
                ? `db${redisDB} / ${selectedKey} / ${ids[0]}`
                : `db${redisDB} / ${selectedKey} (${ids.length})`;
            if (!await confirmRedisMutation(targetSummary)) return;

            try {
                const res = await (window as any).go.app.App.RedisStreamDelete(buildRpcConnectionConfig(config), selectedKey, ids);
                if (res.success) {
                    const deleted = Number(res.data?.deleted ?? 0);
                    setSelectedRowKeys([]);
                    await loadKeyValue(selectedKey);
                    if (deleted > 0) {
                        message.success(tr('redis_viewer.message.delete_success'));
                    } else {
                        message.warning(tr('redis_viewer.message.stream_entry_not_deleted'));
                    }
                } else {
                    message.error(tr('redis_viewer.message.delete_failed', { detail: res.message }));
                }
            } catch (e: any) {
                message.error(tr('redis_viewer.message.delete_failed', { detail: e?.message || String(e) }));
            }
        };

        const handleDeleteStreamEntry = async (id: string) => {
            await handleDeleteStreamEntries([id]);
        };

        const activeRecord = data.find((row) => row.id === selectedEntryId) ?? data[0] ?? null;
        const activeRawFieldsText = activeRecord ? JSON.stringify(activeRecord.fields, null, 2) : '';
        const activeFormatted = activeRecord ? processValueForCurrentView(activeRawFieldsText) : null;
        const inspectedEntry: RedisInspectedEntry | null = activeRecord && activeFormatted
            ? {
                id: `${selectedKey}\u0000stream\u0000${activeRecord.id}`,
                label: activeRecord.id,
                labelKind: 'item',
                copyLabel: activeRecord.id,
                rawValue: activeRawFieldsText,
                displayValue: activeFormatted.displayValue,
                isJson: activeFormatted.isJson,
                isBinary: activeFormatted.isBinary,
                encoding: activeFormatted.encoding,
                editable: false,
                deleteConfirmTitle: tr('redis_viewer.confirm.delete_stream_entry'),
                onDelete: () => handleDeleteStreamEntry(activeRecord.id),
            }
            : null;

        const showActionColumn = inspectorLayout === 'table-only';

        const visibleStreamIdSet = new Set(data.map((row) => row.id));
        const selectedStreamIds = selectedRowKeys
            .map((key) => String(key))
            .filter((id) => visibleStreamIdSet.has(id));

        const tablePane = (
            <RedisValueTable
                totalCount={keyValue.length}
                totalLabel={tr('redis_viewer.pagination.total', { count: keyValue.length })}
                activeRowKey={activeRecord?.id ?? null}
                onSelectRow={(record) => setSelectedEntryId(record.id)}
                selectedRowKeys={selectedStreamIds}
                onSelectedRowKeysChange={setSelectedRowKeys}
                dataSource={data}
                columns={[
                    {
                        title: 'ID',
                        dataIndex: 'id',
                        key: 'id',
                        width: 220,
                        ellipsis: { showTitle: false },
                        render: (id: string) => (
                            <RedisOverflowTooltip text={id} monospace>
                                <span className="gn-v2-redis-ellipsis-cell" data-redis-overflow-text="true">
                                    {id}
                                </span>
                            </RedisOverflowTooltip>
                        ),
                    },
                    {
                        title: tr('redis_viewer.table.fields'),
                        dataIndex: 'fields',
                        key: 'fields',
                        ellipsis: { showTitle: false },
                        render: (_text: string, record: { id: string; fields: Record<string, string> }) => (
                            <RedisStreamFieldsPreviewCell
                                fields={record.fields}
                                viewMode={viewMode}
                                jsonAccentColor={jsonAccentColor}
                            />
                        ),
                    },
                    ...(showActionColumn
                        ? [{
                            title: tr('redis_viewer.table.action'),
                            key: 'action',
                            width: 112,
                            render: (_: unknown, record: { id: string; fields: Record<string, string> }) => (
                                <Space size={2} className="gn-v2-redis-row-actions">
                                    <Tooltip title={tr('redis_viewer.tooltip.copy_id')}>
                                        <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => {
                                            navigator.clipboard.writeText(record.id).then(() => {
                                                message.success(tr('redis_viewer.message.copied'));
                                            }).catch(() => {
                                                message.error(tr('redis_viewer.message.copy_failed'));
                                            });
                                        }} />
                                    </Tooltip>
                                    <Tooltip title={tr('redis_viewer.tooltip.copy_fields_json')}>
                                        <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => {
                                            navigator.clipboard.writeText(JSON.stringify(record.fields, null, 2)).then(() => {
                                                message.success(tr('redis_viewer.message.copied'));
                                            }).catch(() => {
                                                message.error(tr('redis_viewer.message.copy_failed'));
                                            });
                                        }} />
                                    </Tooltip>
                                    <Popconfirm title={tr('redis_viewer.confirm.delete_stream_entry')} onConfirm={() => handleDeleteStreamEntry(record.id)}>
                                        <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                                    </Popconfirm>
                                </Space>
                            ),
                        }]
                        : []),
                ]}
                rowKey="id"
            />
        );

        return (
            <div className={'gn-v2-redis-data-section'} style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                <div className={'gn-v2-redis-value-actionbar'} style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="gn-v2-redis-actionbar-left">
                        <Button size="small" className="gn-v2-redis-primary-btn" style={actionButtonStyle} icon={<PlusOutlined />} onClick={() => {
                            Modal.confirm({
                                title: tr('redis_viewer.modal.add_stream_entry'),
                                width: 680,
                                content: (
                                    <div>
                                        <div style={{ marginBottom: 8 }}>
                                            <label>{tr('redis_viewer.field.stream_id')}</label>
                                            <Input id="new-stream-id" {...noAutoCapInputProps} placeholder={tr('redis_viewer.placeholder.stream_id')} />
                                        </div>
                                        <div>
                                            <label>{tr('redis_viewer.field.fields_json')}</label>
                                            <Input.TextArea id="new-stream-fields" rows={8} defaultValue={'{\n  "field": "value"\n}'} />
                                        </div>
                                    </div>
                                ),
                                onOk: async () => {
                                    const id = (document.getElementById('new-stream-id') as HTMLInputElement)?.value?.trim() || '*';
                                    const fieldsText = (document.getElementById('new-stream-fields') as HTMLTextAreaElement)?.value || '{}';
                                    await handleAddStreamEntry(fieldsText, id);
                                }
                            });
                        }}>{tr('redis_viewer.action.add_stream_entry')}</Button>
                        <RedisBatchDeleteBar
                            selectedCount={selectedStreamIds.length}
                            onDeleteSelected={() => handleDeleteStreamEntries(selectedStreamIds)}
                            onClearSelection={() => setSelectedRowKeys([])}
                            tr={tr}
                        />
                    </div>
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
    return { renderStreamValue };
};

export type RedisStreamValueViewApi = ReturnType<typeof createRedisStreamValueView>;
