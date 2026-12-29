import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { isRedisValueBinary } from '../../utils/redisValueDisplay';
import { message, Button, InputNumber, Input, Tooltip, Space, Popconfirm } from 'antd';
import { PlusOutlined, CopyOutlined, EditOutlined, DeleteOutlined } from '@ant-design/icons';
import Modal from '../common/ResizableDraggableModal';
import { RedisValueTable } from './RedisValueTable';
import { RedisMasterDetailSplit } from './RedisMasterDetailSplit';
import { RedisValueInspectorPane, type RedisInspectedEntry } from './RedisValueInspectorPane';
import { RedisBatchDeleteBar, RedisLayoutModeSwitch, RedisOverflowTooltip, RedisValuePreviewCell } from './RedisInspectorControls';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerStylesApi } from './useRedisViewerStyles';
import type { RedisViewerKeyLoadingApi } from './useRedisViewerKeyLoading';
import type { RedisViewerKeyActionsApi } from './useRedisViewerKeyActions';
import type { RedisValueFormatterApi } from './redisValueFormatter';
import type { RedisViewerProps } from '../RedisViewer';

export interface CreateRedisZSetValueViewInput {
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

export const createRedisZSetValueView = ({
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
}: CreateRedisZSetValueViewInput) => {
    const renderZSetValue = () => {
        const data = (keyValue.value as Array<{ member: string; score: number }>).map((item, index) => ({
            ...item,
            index,
        }));

        const handleAddZSetMember = async (member: string, score: number) => {
            const config = getConfig();
            if (!config) return;
            if (!await confirmRedisMutation(`db${redisDB} / ${selectedKey}`)) return;
            try {
                const res = await (window as any).go.app.App.RedisZSetAdd(buildRpcConnectionConfig(config), selectedKey, [{ member, score }]);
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

        const handleRemoveZSetMembers = async (members: string[]) => {
            if (members.length === 0) return;
            const config = getConfig();
            if (!config) return;
            const targetSummary = members.length === 1
                ? `db${redisDB} / ${selectedKey}`
                : `db${redisDB} / ${selectedKey} (${members.length})`;
            if (!await confirmRedisMutation(targetSummary)) return;
            try {
                const res = await (window as any).go.app.App.RedisZSetRemove(buildRpcConnectionConfig(config), selectedKey, members);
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

        const handleRemoveZSetMember = async (member: string) => {
            await handleRemoveZSetMembers([member]);
        };

        const openUpdateScoreModal = (record: { member: string; score: number }) => {
            Modal.confirm({
                title: tr('redis_viewer.modal.update_score'),
                content: (
                    <div>
                        <label>{tr('redis_viewer.field.new_score')}</label>
                        <InputNumber id="edit-zset-score" defaultValue={record.score} style={{ width: '100%' }} />
                    </div>
                ),
                onOk: async () => {
                    const newScore = parseFloat((document.getElementById('edit-zset-score') as HTMLInputElement)?.value || '0');
                    await handleAddZSetMember(record.member, newScore);
                },
            });
        };

        const activeRecord = data.find((row) => String(row.index) === selectedEntryId) ?? data[0] ?? null;
        const activeFormatted = activeRecord ? processValueForCurrentView(activeRecord.member) : null;
        const inspectedEntry: RedisInspectedEntry | null = activeRecord && activeFormatted
            ? {
                id: `${selectedKey}\u0000zset\u0000${activeRecord.index}`,
                label: `#${activeRecord.index}`,
                labelKind: 'item',
                copyLabel: activeRecord.member,
                rawValue: activeRecord.member,
                displayValue: activeFormatted.displayValue,
                isJson: activeFormatted.isJson,
                isBinary: activeFormatted.isBinary,
                encoding: activeFormatted.encoding,
                metaBadge: `${tr('redis_viewer.table.score')}: ${activeRecord.score}`,
                editable: false,
                deleteConfirmTitle: tr('redis_viewer.confirm.delete_member'),
                onDelete: () => handleRemoveZSetMember(activeRecord.member),
                ...(!activeFormatted.isBinary
                    ? {
                        extraAction: {
                            label: tr('redis_viewer.modal.update_score'),
                            icon: <EditOutlined />,
                            onClick: () => openUpdateScoreModal(activeRecord),
                        },
                    }
                    : {}),
            }
            : null;

        const showActionColumn = inspectorLayout === 'table-only';

        const selectedIndexSet = new Set(selectedRowKeys.map((key) => Number(key)));
        const selectedZSetRows = data.filter((row) => selectedIndexSet.has(row.index));

        const tablePane = (
            <RedisValueTable
                totalCount={keyValue.length}
                totalLabel={tr('redis_viewer.pagination.total', { count: keyValue.length })}
                activeRowKey={activeRecord?.index ?? null}
                onSelectRow={(record) => setSelectedEntryId(String(record.index))}
                onDoubleClickRow={showActionColumn
                    ? (record) => {
                        if (!isRedisValueBinary(record.member, viewMode)) {
                            openUpdateScoreModal(record);
                        }
                    }
                    : undefined}
                selectedRowKeys={selectedZSetRows.map((row) => row.index)}
                onSelectedRowKeysChange={setSelectedRowKeys}
                dataSource={data}
                columns={[
                    {
                        title: tr('redis_viewer.table.score'),
                        dataIndex: 'score',
                        key: 'score',
                        width: 112,
                        ellipsis: { showTitle: false },
                        render: (score: number) => (
                            <RedisOverflowTooltip text={String(score)} monospace>
                                <span className="gn-v2-redis-ellipsis-cell" data-redis-overflow-text="true">
                                    {score}
                                </span>
                            </RedisOverflowTooltip>
                        ),
                    },
                    {
                        title: tr('redis_viewer.table.member'),
                        dataIndex: 'member',
                        key: 'member',
                        ellipsis: { showTitle: false },
                        render: (_text: string, record: { index: number; member: string; score: number }) => (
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
                            width: 108,
                            render: (_: unknown, record: { index: number; member: string; score: number }) => {
                                const isBinary = isRedisValueBinary(record.member, viewMode);
                                return (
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
                                        {!isBinary && (
                                            <Button type="text" size="small" icon={<EditOutlined />} onClick={() => openUpdateScoreModal(record)} />
                                        )}
                                        <Popconfirm title={tr('redis_viewer.confirm.delete_member')} onConfirm={() => handleRemoveZSetMember(record.member)}>
                                            <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                                        </Popconfirm>
                                    </Space>
                                );
                            },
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
                                    <div>
                                        <div style={{ marginBottom: 8 }}>
                                            <label>{tr('redis_viewer.field.score')}</label>
                                            <InputNumber id="new-zset-score" defaultValue={0} style={{ width: '100%' }} />
                                        </div>
                                        <div>
                                            <label>{tr('redis_viewer.field.member')}</label>
                                            <Input.TextArea id="new-zset-member" rows={4} placeholder={tr('redis_viewer.placeholder.member_value')} />
                                        </div>
                                    </div>
                                ),
                                onOk: async () => {
                                    const score = parseFloat((document.getElementById('new-zset-score') as HTMLInputElement)?.value || '0');
                                    const member = (document.getElementById('new-zset-member') as HTMLTextAreaElement)?.value;
                                    if (member) {
                                        await handleAddZSetMember(member, score);
                                    }
                                }
                            });
                        }}>{tr('redis_viewer.action.add_member')}</Button>
                        <RedisBatchDeleteBar
                            selectedCount={selectedZSetRows.length}
                            onDeleteSelected={() => handleRemoveZSetMembers(selectedZSetRows.map((row) => row.member))}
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
    return { renderZSetValue };
};

export type RedisZSetValueViewApi = ReturnType<typeof createRedisZSetValueView>;
