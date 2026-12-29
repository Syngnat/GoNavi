import { Space, Button, message } from 'antd';
import { CopyOutlined, EditOutlined } from '@ant-design/icons';
import { RedisValueInspectorPane, type RedisInspectedEntry } from './RedisValueInspectorPane';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerKeyActionsApi } from './useRedisViewerKeyActions';
import type { RedisValueFormatterApi } from './redisValueFormatter';

export interface CreateRedisStringValueViewInput {
    selectedKey: NonNullable<RedisViewerStateApi['selectedKey']>;
    keyValue: NonNullable<RedisViewerStateApi['keyValue']>;
    valueToolbarBg: RedisViewerStateApi['valueToolbarBg'];
    valueToolbarBorder: RedisViewerStateApi['valueToolbarBorder'];
    valueToolbarText: RedisViewerStateApi['valueToolbarText'];
    tr: RedisViewerStateApi['tr'];
    darkMode: RedisViewerStateApi['darkMode'];
    viewMode: RedisViewerStateApi['viewMode'];
    setViewMode: RedisViewerStateApi['setViewMode'];
    setEditModalInitial: RedisViewerStateApi['setEditModalInitial'];
    setEditModalOpen: RedisViewerStateApi['setEditModalOpen'];
    handleSaveString: RedisViewerKeyActionsApi['handleSaveString'];
    processValueForCurrentView: RedisValueFormatterApi['processValueForCurrentView'];
}

export const createRedisStringValueView = ({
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
}: CreateRedisStringValueViewInput) => {
    const renderStringValue = () => {
        const strValue = String(keyValue.value);
        const { displayValue, isBinary, isJson, encoding } = processValueForCurrentView(strValue);

        const inspectedEntry: RedisInspectedEntry = {
            id: `${selectedKey}\u0000string`,
            label: selectedKey,
            labelKind: 'item',
            copyLabel: selectedKey,
            rawValue: strValue,
            displayValue,
            isJson,
            isBinary,
            encoding,
            editable: true,
            onSave: async (nextValue: string) => {
                await handleSaveString(nextValue);
            },
        };

        return (
            <div className="gn-v2-redis-string-view" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                <div className={'gn-v2-redis-value-subtoolbar'} style={{
                    padding: '4px 12px',
                    background: valueToolbarBg,
                    borderBottom: valueToolbarBorder,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                }}>
                    <span style={{ fontSize: 12, color: valueToolbarText }}>
                        {encoding && tr('redis_viewer.label.encoding', { encoding })}
                    </span>
                    <Space size={6}>
                        <Button size="small" icon={<CopyOutlined />} onClick={() => {
                            navigator.clipboard.writeText(strValue).then(() => {
                                message.success(tr('redis_viewer.message.copied'));
                            }).catch(() => {
                                message.error(tr('redis_viewer.message.copy_failed'));
                            });
                        }}>{tr('redis_viewer.action.copy')}</Button>
                        {!isBinary && viewMode === 'auto' && (
                            <Button size="small" icon={<EditOutlined />} onClick={() => {
                                setEditModalInitial({ value: displayValue, isJson });
                                setEditModalOpen(true);
                            }}>{tr('redis_viewer.action.edit')}</Button>
                        )}
                    </Space>
                </div>
                <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                    <RedisValueInspectorPane
                        entry={inspectedEntry}
                        viewMode={viewMode}
                        onViewModeChange={setViewMode}
                        darkMode={darkMode}
                        tr={tr}
                    />
                </div>
            </div>
        );
    };
    return { renderStringValue };
};

export type RedisStringValueViewApi = ReturnType<typeof createRedisStringValueView>;
