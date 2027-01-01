import React, { useEffect, useRef, useState } from 'react';

export type RedisInspectorLayoutMode = 'split-vertical' | 'split-horizontal' | 'table-only';

interface RedisMasterDetailSplitProps {
    layoutMode: RedisInspectorLayoutMode;
    master: React.ReactNode;
    detail: React.ReactNode;
    resizeTooltip: string;
}

const DEFAULT_VERTICAL_RATIO = 0.46;
const DEFAULT_HORIZONTAL_RATIO = 0.44;
const MIN_PANE_PX = 140;

export const RedisMasterDetailSplit: React.FC<RedisMasterDetailSplitProps> = ({
    layoutMode,
    master,
    detail,
    resizeTooltip,
}) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const masterPaneRef = useRef<HTMLDivElement>(null);
    const [verticalRatio, setVerticalRatio] = useState(DEFAULT_VERTICAL_RATIO);
    const [horizontalRatio, setHorizontalRatio] = useState(DEFAULT_HORIZONTAL_RATIO);
    const abortDragRef = useRef<(() => void) | null>(null);

    useEffect(() => () => {
        abortDragRef.current?.();
    }, []);

    if (layoutMode === 'table-only') {
        return (
            <div className="gn-v2-redis-master-detail is-table-only">
                <div className="gn-v2-redis-master-pane">{master}</div>
            </div>
        );
    }

    const isVertical = layoutMode === 'split-vertical';
    const activeRatio = isVertical ? verticalRatio : horizontalRatio;

    const handleDividerMouseDown = (event: React.MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        const container = containerRef.current;
        const masterPane = masterPaneRef.current;
        if (!container || !masterPane) return;

        abortDragRef.current?.();
        const rect = container.getBoundingClientRect();
        const totalSize = isVertical ? rect.height : rect.width;
        if (totalSize <= MIN_PANE_PX * 2) return;

        const workbench = container.closest?.('.gn-v2-redis-workbench') as HTMLElement | null;
        const resizingHost = workbench || container;
        resizingHost.setAttribute('data-redis-resizing', 'true');

        const overlay = document.createElement('div');
        overlay.style.cssText = `position:fixed;inset:0;cursor:${isVertical ? 'row-resize' : 'col-resize'};z-index:9999;`;
        document.body.appendChild(overlay);

        let latestRatio = activeRatio;
        let rafId: number | null = null;
        const canRaf = typeof window.requestAnimationFrame === 'function';

        const applyRatio = (ratio: number) => {
            masterPane.style.flexBasis = `${(ratio * 100).toFixed(2)}%`;
        };

        const cleanup = (commit: boolean) => {
            if (abortDragRef.current !== abort) return;
            abortDragRef.current = null;
            if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
                window.cancelAnimationFrame(rafId);
            }
            rafId = null;
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', finish);
            window.removeEventListener('blur', finish);
            if (overlay.isConnected) overlay.remove();
            resizingHost.removeAttribute('data-redis-resizing');
            if (typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
                window.dispatchEvent(new Event('gonavi:redis-resize-settled'));
            }
            if (commit) {
                applyRatio(latestRatio);
                if (isVertical) {
                    setVerticalRatio(latestRatio);
                } else {
                    setHorizontalRatio(latestRatio);
                }
            }
        };

        const abort = () => cleanup(false);
        const finish = () => cleanup(true);

        const handleMouseMove = (moveEvent: MouseEvent) => {
            if (moveEvent.buttons === 0) {
                finish();
                return;
            }
            const offset = isVertical ? moveEvent.clientY - rect.top : moveEvent.clientX - rect.left;
            const clamped = Math.max(MIN_PANE_PX, Math.min(totalSize - MIN_PANE_PX, offset));
            latestRatio = clamped / totalSize;
            if (!canRaf) {
                applyRatio(latestRatio);
                return;
            }
            if (rafId !== null) return;
            rafId = window.requestAnimationFrame(() => {
                rafId = null;
                applyRatio(latestRatio);
            });
        };

        abortDragRef.current = abort;
        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', finish);
        window.addEventListener('blur', finish);
    };

    return (
        <div
            ref={containerRef}
            className={`gn-v2-redis-master-detail ${isVertical ? 'is-split-vertical' : 'is-split-horizontal'}`}
            data-redis-inspector-layout={layoutMode}
        >
            <div
                ref={masterPaneRef}
                className="gn-v2-redis-master-pane"
                style={{
                    flex: `0 0 ${(activeRatio * 100).toFixed(2)}%`,
                }}
            >
                {master}
            </div>
            <div
                role="separator"
                aria-orientation={isVertical ? 'horizontal' : 'vertical'}
                title={resizeTooltip}
                className={`gn-v2-redis-split-divider ${isVertical ? 'is-horizontal-bar' : 'is-vertical-bar'}`}
                onMouseDown={handleDividerMouseDown}
            />
            <div className="gn-v2-redis-detail-pane">
                {detail}
            </div>
        </div>
    );
};
