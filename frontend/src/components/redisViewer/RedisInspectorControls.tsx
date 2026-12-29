import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Button, Popconfirm, Tooltip, type TooltipProps } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import type { I18nParams } from '../../i18n';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import type { RedisInspectorLayoutMode } from './RedisMasterDetailSplit';
import { buildRedisValueSummary } from './redisFieldInspectorUtils';
import { formatRedisValueCached } from './redisValueFormatter';
import {
    SplitVerticalIcon,
    SplitHorizontalIcon,
    TableOnlyIcon,
} from './RedisWorkbenchIcons';

interface RedisLayoutModeSwitchProps {
    value: RedisInspectorLayoutMode;
    onChange: (nextMode: RedisInspectorLayoutMode) => void;
    tr: (key: string, params?: I18nParams) => string;
}

const LAYOUT_OPTIONS: Array<{
    mode: RedisInspectorLayoutMode;
    labelKey: string;
    icon: React.ReactNode;
}> = [
    { mode: 'split-vertical', labelKey: 'redis_viewer.layout.split_vertical', icon: <SplitVerticalIcon /> },
    { mode: 'split-horizontal', labelKey: 'redis_viewer.layout.split_horizontal', icon: <SplitHorizontalIcon /> },
    { mode: 'table-only', labelKey: 'redis_viewer.layout.table_only', icon: <TableOnlyIcon /> },
];

export const RedisLayoutModeSwitch: React.FC<RedisLayoutModeSwitchProps> = React.memo(({ value, onChange, tr }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    return (
        <div
            ref={containerRef}
            className="gn-v2-redis-layout-switch"
            role="group"
            aria-label={tr('redis_viewer.layout.split_vertical')}
        >
            <GonaviSlidingActivePill
                containerRef={containerRef}
                activeSelector=".gn-v2-redis-layout-switch-btn.is-active"
                deps={[value]}
                className="gn-redis-seg-active-pill"
            />
            {LAYOUT_OPTIONS.map((option) => {
                const label = tr(option.labelKey);
                return (
                    <Tooltip key={option.mode} title={label} mouseEnterDelay={0.35}>
                        <button
                            type="button"
                            className={`gn-v2-redis-layout-switch-btn${value === option.mode ? ' is-active' : ''}`}
                            data-redis-layout-mode={option.mode}
                            aria-label={label}
                            aria-pressed={value === option.mode}
                            onClick={() => onChange(option.mode)}
                        >
                            {option.icon}
                        </button>
                    </Tooltip>
                );
            })}
        </div>
    );
});

interface RedisBatchDeleteBarProps {
    selectedCount: number;
    onDeleteSelected: () => Promise<void> | void;
    onClearSelection: () => void;
    tr: (key: string, params?: I18nParams) => string;
}

export const RedisBatchDeleteBar: React.FC<RedisBatchDeleteBarProps> = React.memo(({
    selectedCount,
    onDeleteSelected,
    onClearSelection,
    tr,
}) => {
    if (selectedCount <= 0) return null;
    return (
        <div className="gn-v2-redis-batch-actions" data-redis-batch-actions="true">
            <Popconfirm
                title={tr('redis_viewer.confirm.delete_selected_entries', { count: selectedCount })}
                okButtonProps={{ danger: true }}
                onConfirm={() => onDeleteSelected()}
            >
                <Button
                    size="small"
                    danger
                    className="gn-v2-redis-batch-delete-btn"
                    data-redis-batch-delete="true"
                    icon={<DeleteOutlined />}
                >
                    {tr('redis_viewer.action.delete_selected', { count: selectedCount })}
                </Button>
            </Popconfirm>
            <Button
                size="small"
                type="text"
                className="gn-v2-redis-batch-clear-btn"
                data-redis-batch-clear="true"
                onClick={onClearSelection}
            >
                {tr('redis_viewer.action.clear_short')}
            </Button>
        </div>
    );
});

export const isElementTextOverflowing = (element: HTMLElement | null): boolean => {
    if (!element) return false;
    const isClipped = (node: HTMLElement) => (
        node.scrollWidth > node.clientWidth + 1
        || node.scrollHeight > node.clientHeight + 1
    );
    if (isClipped(element)) return true;
    const nested = element.querySelectorAll<HTMLElement>('[data-redis-overflow-text="true"]');
    for (let i = 0; i < nested.length; i += 1) {
        if (isClipped(nested[i])) return true;
    }
    return false;
};

interface RedisOverflowTooltipProps {
    text: string;
    alwaysShow?: boolean;
    monospace?: boolean;
    placement?: TooltipProps['placement'];
    children: React.ReactElement<any>;
}

export const RedisOverflowTooltip: React.FC<RedisOverflowTooltipProps> = React.memo(({
    text,
    alwaysShow = false,
    monospace = false,
    placement = 'topLeft',
    children,
}) => {
    const [open, setOpen] = useState(false);
    const elementRef = useRef<HTMLElement | null>(null);
    const shouldShowRef = useRef(alwaysShow);

    const measureOverflow = useCallback((el: HTMLElement | null) => {
        if (el) elementRef.current = el;
        const canShow = Boolean(text) && (alwaysShow || isElementTextOverflowing(el ?? elementRef.current));
        shouldShowRef.current = canShow;
        return canShow;
    }, [alwaysShow, text]);

    const handleOpenChange = useCallback((nextOpen: boolean) => {
        if (!nextOpen) {
            setOpen(false);
            return;
        }
        if (measureOverflow(elementRef.current)) {
            setOpen(true);
        }
    }, [measureOverflow]);

    const renderFullText = useCallback(() => (
        <span className={`gn-v2-redis-overflow-tooltip-content${monospace ? ' is-mono' : ''}`}>
            {text}
        </span>
    ), [monospace, text]);

    const childOnMouseEnter = children.props?.onMouseEnter;
    const childOnFocus = children.props?.onFocus;

    const triggerNode = React.cloneElement(children, {
        onMouseEnter: (event: React.MouseEvent<HTMLElement>) => {
            measureOverflow(event.currentTarget);
            childOnMouseEnter?.(event);
        },
        onFocus: (event: React.FocusEvent<HTMLElement>) => {
            measureOverflow(event.currentTarget);
            childOnFocus?.(event);
        },
    });

    return (
        <Tooltip
            title={renderFullText}
            open={open}
            onOpenChange={handleOpenChange}
            placement={placement}
            mouseEnterDelay={0.22}
            styles={{ root: { maxWidth: 520 } }}
        >
            {triggerNode}
        </Tooltip>
    );
});

interface RedisValuePreviewCellProps {
    rawValue: string;
    viewMode?: 'auto' | 'text' | 'utf8' | 'hex';
    displayValue?: string;
    isJson?: boolean;
    isBinary?: boolean;
    encoding?: string;
    jsonAccentColor: string;
}

const MAX_TOOLTIP_PREVIEW_CHARS = 4000;

export const RedisValuePreviewCell: React.FC<RedisValuePreviewCellProps> = React.memo(({
    rawValue,
    viewMode = 'auto',
    displayValue: providedDisplayValue,
    isJson: providedIsJson,
    isBinary: providedIsBinary,
    encoding: providedEncoding,
    jsonAccentColor,
}) => {
    const resolved = useMemo(() => {
        if (providedDisplayValue !== undefined && providedIsJson !== undefined && providedIsBinary !== undefined) {
            return {
                displayValue: providedDisplayValue,
                isJson: providedIsJson,
                isBinary: providedIsBinary,
                encoding: providedEncoding,
            };
        }
        return formatRedisValueCached(rawValue, viewMode);
    }, [providedDisplayValue, providedEncoding, providedIsBinary, providedIsJson, rawValue, viewMode]);

    const parsedSummary = useMemo(
        () => buildRedisValueSummary(rawValue, resolved.displayValue, resolved.isJson, resolved.isBinary),
        [rawValue, resolved.displayValue, resolved.isBinary, resolved.isJson],
    );

    const renderTooltip = () => {
        const truncated = resolved.displayValue.length > MAX_TOOLTIP_PREVIEW_CHARS
            ? `${resolved.displayValue.slice(0, MAX_TOOLTIP_PREVIEW_CHARS)}\n…`
            : resolved.displayValue;
        const tooltipContent = resolved.encoding && resolved.encoding !== 'UTF-8'
            ? `[${resolved.encoding}]\n${truncated}`
            : truncated;
        return (
            <pre
                style={{
                    maxHeight: 300,
                    overflow: 'auto',
                    margin: 0,
                    fontSize: 12,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                }}
            >
                {tooltipContent}
            </pre>
        );
    };

    return (
        <Tooltip
            title={renderTooltip}
            mouseEnterDelay={0.35}
            styles={{ root: { maxWidth: 600 } }}
        >
            <span
                className="gn-v2-redis-value-preview"
                style={{
                    color: resolved.isBinary ? '#d46b08' : undefined,
                    fontFamily: resolved.isBinary || resolved.isJson ? 'var(--gn-font-mono)' : undefined,
                    fontSize: resolved.isBinary ? 11 : undefined,
                }}
            >
                {parsedSummary.className && (
                    <span className="gn-v2-redis-value-class" style={{ color: jsonAccentColor }}>
                        {parsedSummary.className}
                    </span>
                )}
                {parsedSummary.className && <span className="gn-v2-redis-value-sep">·</span>}
                <span className="gn-v2-redis-value-summary">{parsedSummary.summary}</span>
            </span>
        </Tooltip>
    );
});
