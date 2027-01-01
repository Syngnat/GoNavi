import React, { useEffect, useRef } from 'react';

type RedisResizableDividerProps = {
  onResizeEnd: (newWidth: number) => void;
  targetRef: React.RefObject<HTMLDivElement>;
  minWidth?: number;
  maxReservedWidth?: number;
  containerWidthCssVariable?: `--${string}`;
  title: string;
};

// Direct DOM updates keep the Redis workbench responsive during a drag.
const RedisResizableDivider: React.FC<RedisResizableDividerProps> = ({
  onResizeEnd,
  targetRef,
  minWidth = 300,
  maxReservedWidth = 350,
  containerWidthCssVariable,
  title,
}) => {
  const abortInteractionRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    abortInteractionRef.current?.();
    const parent = targetRef.current?.parentElement;
    if (typeof parent?.removeAttribute === 'function') {
      parent.removeAttribute('data-redis-divider-hover');
    }
  }, [targetRef]);

  const handleMouseDown = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();

    const target = targetRef.current;
    if (!target) return;

    abortInteractionRef.current?.();

    const startX = event.clientX;
    const startWidth = target.offsetWidth;
    const container = target.parentElement;
    const containerWidth = container?.offsetWidth || window.innerWidth;
    const maxWidth = containerWidth - maxReservedWidth;
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;cursor:col-resize;z-index:9999;';
    document.body.appendChild(overlay);

    const setResizingState = (active: boolean) => {
      if (typeof container?.setAttribute === 'function') {
        if (active) {
          container.setAttribute('data-redis-resizing', 'true');
        } else {
          container.removeAttribute('data-redis-resizing');
          container.removeAttribute('data-redis-divider-hover');
        }
      }
      if (!active && typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
        window.dispatchEvent(new Event('gonavi:redis-resize-settled'));
      }
    };

    let currentWidth = startWidth;
    let appliedWidth = startWidth;
    let rafId: number | null = null;
    const canRaf = typeof window.requestAnimationFrame === 'function';

    const applyWidth = (width: number) => {
      appliedWidth = width;
      if (containerWidthCssVariable && container) {
        container.style.setProperty(containerWidthCssVariable, `${width}px`);
      } else {
        target.style.width = `${width}px`;
        target.style.flexBasis = `${width}px`;
      }
    };

    setResizingState(true);

    const cancelScheduledFrame = () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      rafId = null;
    };

    const cleanup = (commit: boolean) => {
      if (abortInteractionRef.current !== abortInteraction) return;
      abortInteractionRef.current = null;
      cancelScheduledFrame();
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', finishInteraction);
      window.removeEventListener('blur', finishInteraction);
      if (overlay.isConnected) {
        overlay.remove();
      }
      if (commit) {
        if (currentWidth !== appliedWidth) {
          applyWidth(currentWidth);
        }
        setResizingState(false);
        onResizeEnd(currentWidth);
        return;
      }
      setResizingState(false);
    };

    const abortInteraction = () => cleanup(false);
    const finishInteraction = () => cleanup(true);
    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (moveEvent.buttons === 0) {
        finishInteraction();
        return;
      }
      moveEvent.preventDefault();
      const delta = moveEvent.clientX - startX;
      currentWidth = Math.max(minWidth, Math.min(maxWidth, startWidth + delta));
      if (!canRaf) {
        applyWidth(currentWidth);
        return;
      }
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        applyWidth(currentWidth);
      });
    };

    abortInteractionRef.current = abortInteraction;
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', finishInteraction);
    window.addEventListener('blur', finishInteraction);
  };

  return (
    <div
      className="redis-resizable-divider"
      onMouseDown={handleMouseDown}
      onMouseEnter={() => {
        const parent = targetRef.current?.parentElement;
        if (typeof parent?.setAttribute === 'function') {
          parent.setAttribute('data-redis-divider-hover', 'true');
        }
      }}
      onMouseLeave={() => {
        const parent = targetRef.current?.parentElement;
        if (typeof parent?.removeAttribute === 'function') {
          parent.removeAttribute('data-redis-divider-hover');
        }
      }}
      style={{
        width: 5,
        cursor: 'col-resize',
        background: 'transparent',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10,
      }}
      title={title}
    />
  );
};

export default RedisResizableDivider;
