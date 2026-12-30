import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { type TableProps, Table } from 'antd';
import { isSidebarResizeActive, SIDEBAR_RESIZE_SETTLED_EVENT } from '../../utils/sidebarResizeLifecycle';
import {
    REDIS_VALUE_TABLE_DEFAULT_SCROLL_HEIGHT,
    REDIS_VALUE_TABLE_PAGE_SIZE,
    REDIS_VALUE_TABLE_MIN_SCROLL_HEIGHT,
} from './redisViewerHelpers';

type RedisValueTableProps<TRecord extends object = Record<string, unknown>> = Omit<
    TableProps<TRecord>,
    'pagination' | 'scroll' | 'size'
> & {
    totalCount: number;
    totalLabel: string;
    paginationResetKey?: string;
    activeRowKey?: string | number | null;
    onSelectRow?: (record: TRecord) => void;
    onDoubleClickRow?: (record: TRecord) => void;
    selectedRowKeys?: React.Key[];
    onSelectedRowKeysChange?: (keys: React.Key[]) => void;
};

const getElementOuterHeight = (element: HTMLElement | null): number => {
    if (!element) return 0;
    const styles = window.getComputedStyle(element);
    const marginTop = Number.parseFloat(styles.marginTop) || 0;
    const marginBottom = Number.parseFloat(styles.marginBottom) || 0;
    return element.getBoundingClientRect().height + marginTop + marginBottom;
};

const resolveRecordRowKey = <TRecord extends object>(
    record: TRecord,
    rowKey: TableProps<TRecord>['rowKey'],
): string | number | undefined => {
    if (typeof rowKey === 'function') {
        const key = rowKey(record);
        return typeof key === 'bigint' ? key.toString() : key;
    }
    if (typeof rowKey === 'string') {
        const value = (record as Record<string, unknown>)[rowKey];
        if (typeof value === 'string' || typeof value === 'number') {
            return value;
        }
        return undefined;
    }
    return undefined;
};

const isInteractiveRowTarget = (target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null;
    return Boolean(el?.closest?.('button, a, input, textarea, [contenteditable="true"], .ant-checkbox-wrapper, .ant-checkbox, .ant-table-selection-column, .ant-popover, .ant-popconfirm, .monaco-editor'));
};

export function RedisValueTable<TRecord extends object = Record<string, unknown>>({
    totalCount,
    totalLabel,
    paginationResetKey,
    activeRowKey,
    onSelectRow,
    onDoubleClickRow,
    selectedRowKeys,
    onSelectedRowKeysChange,
    dataSource,
    rowClassName,
    onRow,
    rowKey,
    rowSelection: providedRowSelection,
    ...tableProps
}: RedisValueTableProps<TRecord>) {
    const shellRef = useRef<HTMLDivElement>(null);
    const [scrollHeight, setScrollHeight] = useState(REDIS_VALUE_TABLE_DEFAULT_SCROLL_HEIGHT);
    const [currentPage, setCurrentPage] = useState(1);
    const maxPage = Math.max(1, Math.ceil(totalCount / REDIS_VALUE_TABLE_PAGE_SIZE));

    useEffect(() => {
        if (paginationResetKey !== undefined) {
            setCurrentPage(1);
        }
    }, [paginationResetKey]);

    const scheduleMeasureRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        const shell = shellRef.current;
        if (!shell) return;

        let animationFrame = 0;
        const measure = () => {
            const header = shell.querySelector<HTMLElement>('.ant-table-header')
                || shell.querySelector<HTMLElement>('.ant-table-thead');
            const pagination = shell.querySelector<HTMLElement>('.ant-pagination');
            const availableHeight = shell.clientHeight
                - getElementOuterHeight(header)
                - getElementOuterHeight(pagination)
                - 2;
            const nextHeight = Math.max(REDIS_VALUE_TABLE_MIN_SCROLL_HEIGHT, Math.floor(availableHeight));
            setScrollHeight((current) => current === nextHeight ? current : nextHeight);
        };
        const scheduleMeasure = () => {
            if (isSidebarResizeActive() || shell.closest?.('[data-redis-resizing="true"]')) return;
            if (animationFrame) return;
            animationFrame = window.requestAnimationFrame(() => {
                animationFrame = 0;
                if (isSidebarResizeActive() || shell.closest?.('[data-redis-resizing="true"]')) return;
                measure();
            });
        };

        scheduleMeasureRef.current = scheduleMeasure;
        scheduleMeasure();
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
        observer?.observe(shell);
        window.addEventListener('resize', scheduleMeasure);
        window.addEventListener('gonavi:redis-resize-settled', scheduleMeasure);
        window.addEventListener(SIDEBAR_RESIZE_SETTLED_EVENT, scheduleMeasure);
        return () => {
            scheduleMeasureRef.current = null;
            if (animationFrame) window.cancelAnimationFrame(animationFrame);
            observer?.disconnect();
            window.removeEventListener('resize', scheduleMeasure);
            window.removeEventListener('gonavi:redis-resize-settled', scheduleMeasure);
            window.removeEventListener(SIDEBAR_RESIZE_SETTLED_EVENT, scheduleMeasure);
        };
    }, []);

    useEffect(() => {
        scheduleMeasureRef.current?.();
    }, [dataSource?.length]);

    const resolvedRowClassName = useCallback((record: TRecord, index: number, indent: number): string => {
        const base = typeof rowClassName === 'function'
            ? rowClassName(record, index, indent)
            : (rowClassName || '');
        const key = resolveRecordRowKey(record, rowKey);
        const isActive = activeRowKey !== undefined && activeRowKey !== null && key !== undefined && String(key) === String(activeRowKey);
        return `${base}${isActive ? ' gn-v2-redis-row-selected' : ''}`.trim();
    }, [activeRowKey, rowClassName, rowKey]);

    const resolvedOnRow = useCallback((record: TRecord, index?: number) => {
        const existing = onRow ? onRow(record, index) : {};
        if (!onSelectRow && !onDoubleClickRow) return existing;
        return {
            ...existing,
            onClick: (event: React.MouseEvent<HTMLElement>) => {
                existing.onClick?.(event);
                if (event.defaultPrevented || !onSelectRow) return;
                if (isInteractiveRowTarget(event.target)) return;
                onSelectRow(record);
            },
            ...(onDoubleClickRow
                ? {
                    onDoubleClick: (event: React.MouseEvent<HTMLElement>) => {
                        existing.onDoubleClick?.(event);
                        if (event.defaultPrevented || isInteractiveRowTarget(event.target)) return;
                        onDoubleClickRow(record);
                    },
                }
                : {}),
        };
    }, [onDoubleClickRow, onRow, onSelectRow]);

    const handleShellKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!onSelectRow || !dataSource || dataSource.length === 0) return;
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        if (isInteractiveRowTarget(event.target)) return;

        const currentIndex = activeRowKey == null
            ? -1
            : dataSource.findIndex((row) => String(resolveRecordRowKey(row, rowKey)) === String(activeRowKey));
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const nextIndex = currentIndex < 0
            ? (delta > 0 ? 0 : dataSource.length - 1)
            : Math.max(0, Math.min(dataSource.length - 1, currentIndex + delta));
        if (nextIndex === currentIndex) return;

        event.preventDefault();
        onSelectRow(dataSource[nextIndex]);
        if (paginationResetKey !== undefined) {
            const targetPage = Math.floor(nextIndex / REDIS_VALUE_TABLE_PAGE_SIZE) + 1;
            if (targetPage !== currentPage) {
                setCurrentPage(targetPage);
            }
        }
    }, [activeRowKey, currentPage, dataSource, onSelectRow, paginationResetKey, rowKey]);

    const paginationConfig = useMemo(() => ({
        pageSize: REDIS_VALUE_TABLE_PAGE_SIZE,
        showSizeChanger: false,
        showTotal: () => totalLabel,
        ...(paginationResetKey !== undefined
            ? {
                current: Math.min(currentPage, maxPage),
                onChange: setCurrentPage,
            }
            : {}),
    }), [currentPage, maxPage, paginationResetKey, totalLabel]);

    const scrollConfig = useMemo(() => ({ y: scrollHeight }), [scrollHeight]);

    const resolvedRowSelection = useMemo(() => {
        if (providedRowSelection !== undefined) {
            return providedRowSelection;
        }
        if (!onSelectedRowKeysChange) {
            return undefined;
        }
        return {
            selectedRowKeys: selectedRowKeys ?? [],
            onChange: (keys: React.Key[]) => onSelectedRowKeysChange(keys),
            columnWidth: 34,
            preserveSelectedRowKeys: false,
        };
    }, [onSelectedRowKeysChange, providedRowSelection, selectedRowKeys]);

    const hasTableSelection = Boolean(selectedRowKeys && selectedRowKeys.length > 0);

    return (
        <div
            ref={shellRef}
            className={`redis-value-table-shell${hasTableSelection ? ' has-selection' : ''}`}
            data-redis-value-total={totalCount}
            tabIndex={onSelectRow ? 0 : undefined}
            onKeyDown={onSelectRow ? handleShellKeyDown : undefined}
            style={{ flex: 1, minHeight: 0, overflow: 'hidden', outline: 'none' }}
        >
            <Table<TRecord>
                {...tableProps}
                rowKey={rowKey}
                rowSelection={resolvedRowSelection}
                rowClassName={resolvedRowClassName}
                onRow={resolvedOnRow}
                dataSource={dataSource}
                size="small"
                pagination={paginationConfig}
                scroll={scrollConfig}
            />
        </div>
    );
}
