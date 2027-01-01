import React, { useMemo } from 'react';
import { Button, Popconfirm, Radio, Tag, Tooltip, message } from 'antd';
import {
    ClockCircleOutlined,
    CopyOutlined,
    DeleteOutlined,
    EditOutlined,
    ReloadOutlined,
} from '@ant-design/icons';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerStylesApi } from './useRedisViewerStyles';
import type { RedisViewerKeyActionsApi } from './useRedisViewerKeyActions';
import { estimateRedisKeyByteSize, formatByteSize } from './redisFieldInspectorUtils';
import { RedisOverflowTooltip } from './RedisInspectorControls';
import { PanelExpandRightIcon } from './RedisWorkbenchIcons';

export interface RedisKeyDetailHeaderProps {
    selectedKey: string;
    keyValue: NonNullable<RedisViewerStateApi['keyValue']>;
    sidebarCollapsed: boolean;
    onExpandSidebar: () => void;
    viewMode: RedisViewerStateApi['viewMode'];
    setViewMode: RedisViewerStateApi['setViewMode'];
    workbenchCardStyle: RedisViewerStylesApi['workbenchCardStyle'];
    workbenchSubCardStyle: RedisViewerStylesApi['workbenchSubCardStyle'];
    workbenchTheme: RedisViewerStateApi['workbenchTheme'];
    pillTagStyle: RedisViewerStylesApi['pillTagStyle'];
    mutedPillTagStyle: RedisViewerStylesApi['mutedPillTagStyle'];
    actionButtonStyle: RedisViewerStylesApi['actionButtonStyle'];
    dangerActionButtonStyle: RedisViewerStylesApi['dangerActionButtonStyle'];
    tr: RedisViewerStateApi['tr'];
    getTypeColor: RedisViewerKeyActionsApi['getTypeColor'];
    formatTTL: RedisViewerKeyActionsApi['formatTTL'];
    onOpenTtlModal: () => void;
    onOpenRenameModal: () => void;
    onRefreshKey: () => void;
    onDeleteCurrentKey: () => void;
}

export const RedisKeyDetailHeader: React.FC<RedisKeyDetailHeaderProps> = React.memo(({
    selectedKey,
    keyValue,
    sidebarCollapsed,
    onExpandSidebar,
    viewMode,
    setViewMode,
    workbenchCardStyle,
    workbenchSubCardStyle,
    workbenchTheme,
    pillTagStyle,
    mutedPillTagStyle,
    actionButtonStyle,
    dangerActionButtonStyle,
    tr,
    getTypeColor,
    formatTTL,
    onOpenTtlModal,
    onOpenRenameModal,
    onRefreshKey,
    onDeleteCurrentKey,
}) => {
    const estimatedBytes = useMemo(() => estimateRedisKeyByteSize(keyValue), [keyValue]);

    return (
        <div
            className="redis-key-detail-top gn-v2-redis-value-top"
            style={{ display: 'flex', flexDirection: 'column', gap: 12, flexShrink: 0 }}
        >
            <div
                className="redis-key-detail-header gn-v2-redis-value-header"
                style={{
                    ...workbenchCardStyle,
                    padding: 18,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 16,
                    flexShrink: 0,
                }}
            >
                <div
                    className="redis-key-detail-summary"
                    style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0, width: '100%' }}
                >
                    <span
                        className="gn-v2-redis-active-key-eyebrow"
                        style={{
                            fontSize: 12,
                            textTransform: 'uppercase',
                            letterSpacing: '.08em',
                            color: workbenchTheme.textMuted,
                            fontWeight: 600,
                        }}
                    >
                        {tr('redis_viewer.title.active_key')}
                    </span>
                    <div
                        className="redis-key-detail-identity"
                        style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, width: '100%' }}
                    >
                        {sidebarCollapsed && (
                            <Tooltip title={tr('redis_viewer.action.expand_sidebar')}>
                                <button
                                    type="button"
                                    className="gn-v2-redis-header-icon-btn gn-v2-redis-expand-sidebar-btn"
                                    data-redis-sidebar-expand="true"
                                    aria-label={tr('redis_viewer.action.expand_sidebar')}
                                    onClick={onExpandSidebar}
                                >
                                    <PanelExpandRightIcon />
                                </button>
                            </Tooltip>
                        )}
                        <RedisOverflowTooltip text={selectedKey} monospace>
                            <strong
                                data-redis-active-key="true"
                                data-redis-overflow-text="true"
                                style={{
                                    flex: '0 1 auto',
                                    minWidth: 0,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    fontSize: 26,
                                    color: workbenchTheme.textPrimary,
                                }}
                            >
                                {selectedKey}
                            </strong>
                        </RedisOverflowTooltip>
                        <Tooltip title={tr('redis_viewer.tooltip.copy_key_name')}>
                            <Button
                                type="text"
                                size="small"
                                icon={<CopyOutlined />}
                                style={{
                                    padding: '0 4px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    color: workbenchTheme.textMuted,
                                    flex: '0 0 auto',
                                }}
                                onClick={() => {
                                    navigator.clipboard.writeText(selectedKey).then(() => {
                                        message.success(tr('redis_viewer.message.key_name_copied'));
                                    }).catch(() => {
                                        message.error(tr('redis_viewer.message.copy_failed'));
                                    });
                                }}
                            />
                        </Tooltip>
                    </div>
                    <div
                        className="redis-key-detail-metadata"
                        style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}
                    >
                        <Tag color={getTypeColor(keyValue.type)} className="gn-v2-redis-type-tag" style={pillTagStyle}>
                            {keyValue.type}
                        </Tag>
                        <Tooltip title={tr('redis_viewer.action.set_ttl')}>
                            <Tag
                                icon={<ClockCircleOutlined />}
                                className="gn-v2-redis-ttl-tag"
                                style={{ ...mutedPillTagStyle, cursor: 'pointer' }}
                                onClick={onOpenTtlModal}
                            >
                                {formatTTL(keyValue.ttl)}
                            </Tag>
                        </Tooltip>
                        {keyValue.length > 0 && (
                            <Tag className="gn-v2-redis-meta-tag" style={mutedPillTagStyle}>
                                {tr('redis_viewer.label.length', { count: keyValue.length })}
                            </Tag>
                        )}
                        <Tag className="gn-v2-redis-meta-tag gn-v2-redis-size-tag" style={mutedPillTagStyle}>
                            {formatByteSize(estimatedBytes)}
                        </Tag>
                    </div>
                    <div
                        className="redis-key-detail-actions"
                        style={{
                            display: 'flex',
                            gap: 4,
                            alignItems: 'center',
                            alignSelf: 'flex-start',
                            flexWrap: 'wrap',
                            maxWidth: '100%',
                        }}
                    >
                        <Button
                            size="small"
                            className="gn-v2-redis-refresh-key-btn"
                            style={actionButtonStyle}
                            onClick={onRefreshKey}
                            icon={<ReloadOutlined />}
                        >
                            {tr('redis_viewer.action.refresh')}
                        </Button>
                        <Button size="small" style={actionButtonStyle} onClick={onOpenTtlModal}>
                            {tr('redis_viewer.action.set_ttl')}
                        </Button>
                        <Tooltip title={tr('redis_viewer.action.rename_key')}>
                            <Button
                                size="small"
                                className="gn-v2-redis-rename-key-btn"
                                style={actionButtonStyle}
                                icon={<EditOutlined />}
                                onClick={onOpenRenameModal}
                            >
                                {tr('redis_viewer.action.rename_key')}
                            </Button>
                        </Tooltip>
                        <span className="gn-v2-redis-header-action-divider" aria-hidden="true" />
                        <Popconfirm
                            title={tr('redis_viewer.confirm.delete_key', { key: selectedKey })}
                            placement="bottomRight"
                            okButtonProps={{ danger: true }}
                            onConfirm={onDeleteCurrentKey}
                        >
                            <Button
                                size="small"
                                danger
                                className="gn-v2-redis-delete-key-btn"
                                style={dangerActionButtonStyle}
                                icon={<DeleteOutlined />}
                            >
                                {tr('redis_viewer.action.delete_key')}
                            </Button>
                        </Popconfirm>
                    </div>
                </div>
            </div>
            <div
                className="redis-key-view-mode gn-v2-redis-view-mode"
                style={{
                    ...workbenchSubCardStyle,
                    padding: 6,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    flexShrink: 0,
                }}
            >
                <span style={{ paddingInline: 10, fontSize: 12, color: workbenchTheme.textMuted }}>
                    {tr('redis_viewer.view.title')}
                </span>
                <Radio.Group size="small" value={viewMode} onChange={(e) => setViewMode(e.target.value)}>
                    <Radio.Button value="auto">{tr('redis_viewer.view.auto')}</Radio.Button>
                    <Radio.Button value="text">{tr('redis_viewer.view.text')}</Radio.Button>
                    <Radio.Button value="utf8">UTF-8</Radio.Button>
                    <Radio.Button value="hex">{tr('redis_viewer.view.hex')}</Radio.Button>
                </Radio.Group>
            </div>
        </div>
    );
});
