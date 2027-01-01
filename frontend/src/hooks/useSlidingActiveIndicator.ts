import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { isSidebarResizeActive, SIDEBAR_RESIZE_SETTLED_EVENT } from '../utils/sidebarResizeLifecycle';

export interface SlidingIndicatorRect {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
  animate: boolean;
}

const HIDDEN_INDICATOR: SlidingIndicatorRect = {
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  visible: false,
  animate: false,
};

export interface UseSlidingActiveIndicatorOptions {
  containerRef: RefObject<HTMLElement | null>;
  activeSelector: string;
  deps: ReadonlyArray<unknown>;
  insetX?: number;
  insetY?: number;
}

export interface SlidingActiveIndicatorResult {
  rect: SlidingIndicatorRect;
  style: CSSProperties;
  visible: boolean;
  animate: boolean;
}

const roundHalfPixel = (value: number): number => Math.round(value * 2) / 2;

const rectsEqual = (a: SlidingIndicatorRect, b: SlidingIndicatorRect): boolean => (
  a.visible === b.visible
  && a.animate === b.animate
  && a.x === b.x
  && a.y === b.y
  && a.width === b.width
  && a.height === b.height
);

/**
 * Tracks the active item inside any vertical or horizontal menu/tab container
 * and exposes compositor-friendly transform coordinates for a gliding highlight pill.
 * Falls back cleanly to hidden when geometry is unavailable (e.g. collapsed leaf or jsdom).
 */
export function useSlidingActiveIndicator({
  containerRef,
  activeSelector,
  deps,
  insetX = 0,
  insetY = 0,
}: UseSlidingActiveIndicatorOptions): SlidingActiveIndicatorResult {
  const [rect, setRect] = useState<SlidingIndicatorRect>(HIDDEN_INDICATOR);
  const hasVisibleMeasureRef = useRef(false);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const observedContainerRef = useRef<HTMLElement | null>(null);
  const observedTargetsRef = useRef<Set<Element>>(new Set());
  const pendingAfterResizeRef = useRef(false);

  const measure = useCallback((allowAnimate: boolean) => {
    const container = containerRef.current;
    if (!container || typeof container.querySelector !== 'function') {
      hasVisibleMeasureRef.current = false;
      setRect((prev) => (prev.visible ? HIDDEN_INDICATOR : prev));
      return;
    }

    const activeEl = container.querySelector<HTMLElement>(activeSelector);
    if (!activeEl) {
      hasVisibleMeasureRef.current = false;
      setRect((prev) => (prev.visible ? HIDDEN_INDICATOR : prev));
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const width = roundHalfPixel(activeRect.width - insetX * 2);
    const height = roundHalfPixel(activeRect.height - insetY * 2);

    if (width <= 0 || height <= 0) {
      hasVisibleMeasureRef.current = false;
      setRect((prev) => (prev.visible ? HIDDEN_INDICATOR : prev));
      return;
    }

    // Position relative to the container padding box so 1px bordered tracks never offset the pill.
    const x = roundHalfPixel(
      activeRect.left - containerRect.left - (container.clientLeft || 0) + container.scrollLeft + insetX,
    );
    const y = roundHalfPixel(
      activeRect.top - containerRect.top - (container.clientTop || 0) + container.scrollTop + insetY,
    );
    const shouldAnimate = allowAnimate && hasVisibleMeasureRef.current;
    hasVisibleMeasureRef.current = true;

    const next: SlidingIndicatorRect = {
      x,
      y,
      width,
      height,
      visible: true,
      animate: shouldAnimate,
    };
    setRect((prev) => {
      if (rectsEqual(prev, next)) {
        return prev;
      }
      // ResizeObserver fires immediately whenever observe(newActiveEl) runs after a tab/mode
      // switch. When geometry did not actually change, preserve prev.animate so the in-flight
      // CSS glide transition is not cancelled on frame 1.
      if (
        !allowAnimate
        && prev.visible === next.visible
        && prev.x === next.x
        && prev.y === next.y
        && prev.width === next.width
        && prev.height === next.height
      ) {
        return prev;
      }
      return next;
    });
  }, [activeSelector, containerRef, insetX, insetY]);

  const measureRef = useRef(measure);
  measureRef.current = measure;

  useLayoutEffect(() => {
    measure(true);
    // Only schedule a deferred rAF retry when synchronous measurement has not yet
    // produced visible geometry (e.g. fonts or parent ref not yet settled).
    if (
      hasVisibleMeasureRef.current
      || typeof window === 'undefined'
      || typeof window.requestAnimationFrame !== 'function'
    ) {
      return undefined;
    }
    const rafId = window.requestAnimationFrame(() => measure(true));
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, ...deps]);

  // Synchronize ResizeObserver whenever the container or active item changes.
  // Observes only the container and active element (never O(N) sibling lists)
  // and defers re-measurement during active sidebar or Redis divider drags.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      if (resizeObserverRef.current) {
        resizeObserverRef.current.disconnect();
        resizeObserverRef.current = null;
      }
      observedContainerRef.current = null;
      observedTargetsRef.current.clear();
      pendingAfterResizeRef.current = false;
      return undefined;
    }

    const containerChanged = observedContainerRef.current !== container;
    if (containerChanged) {
      observedContainerRef.current = container;
      if (!hasVisibleMeasureRef.current) {
        measureRef.current(true);
      }
    }

    if (typeof ResizeObserver !== 'function') {
      return undefined;
    }

    const isContainerResizing = () => (
      isSidebarResizeActive() || Boolean(container.closest?.('[data-redis-resizing="true"]'))
    );

    const handleResizeObserved = () => {
      if (isContainerResizing()) {
        pendingAfterResizeRef.current = true;
        return;
      }
      pendingAfterResizeRef.current = false;
      measureRef.current(false);
    };

    const handleResizeSettled = () => {
      if (!pendingAfterResizeRef.current) return;
      pendingAfterResizeRef.current = false;
      measureRef.current(false);
    };

    const desiredTargets = new Set<Element>([container]);
    const activeEl = typeof container.querySelector === 'function'
      ? container.querySelector<HTMLElement>(activeSelector)
      : null;
    if (activeEl) {
      desiredTargets.add(activeEl);
    }

    if (containerChanged || !resizeObserverRef.current) {
      resizeObserverRef.current?.disconnect();
      const observer = new ResizeObserver(handleResizeObserved);
      desiredTargets.forEach((target) => observer.observe(target));
      resizeObserverRef.current = observer;
      observedTargetsRef.current = desiredTargets;
    } else {
      const observer = resizeObserverRef.current;
      const prevTargets = observedTargetsRef.current;
      desiredTargets.forEach((target) => {
        if (!prevTargets.has(target)) {
          observer.observe(target);
        }
      });
      if (typeof observer.unobserve === 'function') {
        prevTargets.forEach((target) => {
          if (!desiredTargets.has(target)) {
            observer.unobserve(target);
          }
        });
      }
      observedTargetsRef.current = desiredTargets;
    }

    if (typeof window !== 'undefined') {
      window.addEventListener(SIDEBAR_RESIZE_SETTLED_EVENT, handleResizeSettled);
      window.addEventListener('gonavi:redis-resize-settled', handleResizeSettled);
      return () => {
        window.removeEventListener(SIDEBAR_RESIZE_SETTLED_EVENT, handleResizeSettled);
        window.removeEventListener('gonavi:redis-resize-settled', handleResizeSettled);
      };
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSelector, containerRef, ...deps]);

  useEffect(() => () => {
    hasVisibleMeasureRef.current = false;
    resizeObserverRef.current?.disconnect();
    resizeObserverRef.current = null;
    observedContainerRef.current = null;
    observedTargetsRef.current.clear();
    pendingAfterResizeRef.current = false;
  }, []);

  const style: CSSProperties = {
    transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    opacity: rect.visible ? 1 : 0,
  };

  return {
    rect,
    style,
    visible: rect.visible,
    animate: rect.animate,
  };
}
