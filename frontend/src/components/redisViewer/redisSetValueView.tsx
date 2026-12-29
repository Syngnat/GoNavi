import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { message, Button, Input, Tooltip, Space, Popconfirm } from 'antd';
import { PlusOutlined, CopyOutlined, DeleteOutlined } from '@ant-design/icons';
import Modal from '../common/ResizableDraggableModal';
import { RedisValueTable } from './RedisValueTable';
import { RedisMasterDetailSplit } from './RedisMasterDetailSplit';
import { RedisValueInspectorPane, type RedisInspectedEntry } from './RedisValueInspectorPane';
import { RedisBatchDeleteBar, RedisLayoutModeSwitch, RedisValuePreviewCell } from './RedisInspectorControls';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerStylesApi } from './useRedisViewerStyles';
import type { RedisViewerKeyLoadingApi } from './useRedisViewerKeyLoading';
import type { RedisViewerKeyActionsApi } from './useRedisViewerKeyActions';
import type { RedisValueFormatterApi } from './redisValueFormatter';
import type { RedisViewerProps } from '../RedisViewer';

export interface CreateRedisSetValueViewInput {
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
    confirmRedisMutation: RedisViewerKeyLoadingApi['confirmRedisMutation'];
    redisDB: RedisViewerProps['redisDB'];
    selectedKey: NonNullable<RedisViewerStateApi['selectedKey']>;
    loadKeyValue: RedisViewerKeyActionsApi['loadKeyValue'];
    tr: RedisViewerStateApi['tr'];
    actionButtonStyle: RedisViewerStylesApi['actionButtonStyle'];
    jsonAccentColor: RedisViewerStateApi['jsonAccentColor'];
    processValueForCurrentView: RedisValueFormatterApi['processValueForCurrentView'];
}

export const createRedisSetValueView = ({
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
}: CreateRedisSetValueViewInput) => {
    const renderSetValue = () => {
        const data = (keyValue.value as string[]).map((member, index) => ({ index, member }));

        const handleAddSetMember = async (member: string) => {
            const config = getConfig();
            if (!config) return;
            if (!await confirmRedisMutation(`db${redisDB} / ${selectedKey}`)) return;
            try {
                const res = await (window as any).go.app.App.RedisSetAdd(buildRpcConnectionConfig(config), selectedKey, [member]);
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

        const handleRemoveSetMembers = async (members: string[]) => {
            if (members.length === 0) return;
            const config = getConfig();
            if (!config) return;
            const targetSummary = members.length === 1
                ? `db${redisDB} / ${selectedKey}`
                : `db${redisDB} / ${selectedKey} (${members.length})`;
            if (!await confirmRedisMutation(targetSummary)) return;
            try {
                const res = await (window as any).go.app.App.RedisSetRemove(buildRpcConnectionConfig(config), selectedKey, members);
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

        const handleRemoveSetMember = async (member: string) => {
            await handleRemoveSetMembers([member]);
        };

        const activeRecord = data.find((row) => String(row.index) === selectedEntryId) ?? data[0] ?? null;
        const activeFormatted = activeRecord ? processValueForCurrentView(activeRecord.member) : null;
        const inspectedEntry: RedisInspectedEntry | null = activeRecord && activeFormatted
            ? {
                id: `${selectedKey}\u0000set\u0000${activeRecord.index}`,
                label: `#${activeRecord.index}`,
                labelKind: 'item',
                copyLabel: activeRecord.member,
                rawValue: activeRecord.member,
                displayValue: activeFormatted.displayValue,
                isJson: activeFormatted.isJson,
                isBinary: activeFormatted.isBinary,
                encoding: activeFormatted.encoding,
                editable: false,
                deleteConfirmTitle: tr('redis_viewer.confirm.delete_member'),
                onDelete: () => handleRemoveSetMember(activeRecord.member),
            }
            : null;

        const showActionColumn = inspectorLayout === 'table-only';

        const selectedIndexSet = new Set(selectedRowKeys.map((key) => Number(key)));
        const selectedSetRows = data.filter((row) => selectedIndexSet.has(row.index));

        const tablePane = (
            <RedisValueTable
                totalCount={keyValue.length}
                totalLabel={tr('redis_viewer.pagination.total', { count: keyValue.length })}
                activeRowKey={activeRecord?.index ?? null}
                onSelectRow={(record) => setSelectedEntryId(String(record.index))}
                selectedRowKeys={selectedSetRows.map((row) => row.index)}
                onSelectedRowKeysChange={setSelectedRowKeys}
                dataSource={data}
                columns={[
                    {
                        title: tr('redis_viewer.table.member'),
                        dataIndex: 'member',
                        key: 'member',
                        ellipsis: { showTitle: false },
                        render: (_text: string, record: { index: number; member: string }) => (
                            <RedisValuePreviewCell
                                rawValue={record.member}
                                viewMode={viewMode}
                                jsonAccentColor={jsonAccentColor}
                            />
                        ),
                    },
                    ...(showActionColumn
                        ? [{
                            title: tr('redis_viewer.table.action'),
                            key: 'action',
                            width: 84,
                            render: (_: unknown, record: { index: number; member: string }) => (
                                <Space size={2} className="gn-v2-redis-row-actions">
                                    <Tooltip title={tr('redis_viewer.tooltip.copy_value')}>
                                        <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => {
                                            navigator.clipboard.writeText(record.member).then(() => {
                                                message.success(tr('redis_viewer.message.copied'));
                                            }).catch(() => {
                                                message.error(tr('redis_viewer.message.copy_failed'));
                                            });
                                        }} />
                                    </Tooltip>
                                    <Popconfirm title={tr('redis_viewer.confirm.delete_member')} onConfirm={() => handleRemoveSetMember(record.member)}>
                                        <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                                    </Popconfirm>
                                </Space>
                            ),
                        }]
                        : []),
                ]}
                rowKey="index"
            />
        );

        return (
            <div className={'gn-v2-redis-data-section'} style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                <div className={'gn-v2-redis-value-actionbar'} style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="gn-v2-redis-actionbar-left">
                        <Button size="small" className="gn-v2-redis-primary-btn" style={actionButtonStyle} icon={<PlusOutlined />} onClick={() => {
                            Modal.confirm({
                                title: tr('redis_viewer.modal.add_member'),
                                content: (
                                    <Input.TextArea id="new-set-member" rows={4} placeholder={tr('redis_viewer.placeholder.new_member_value')} />
                                ),
                                onOk: async () => {
                                    const member = (document.getElementById('new-set-member') as HTMLTextAreaElement)?.value;
                                    if (member) {
                                        await handleAddSetMember(member);
                                    }
                                }
                            });
                        }}>{tr('redis_viewer.action.add_member')}</Button>
                        <RedisBatchDeleteBar
                            selectedCount={selectedSetRows.length}
                            onDeleteSelected={() => handleRemoveSetMembers(selectedSetRows.map((row) => row.member))}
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
    return { renderSetValue };
};

export type RedisSetValueViewApi = ReturnType<typeof createRedisSetValueView>;
