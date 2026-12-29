import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';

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
    setRect((prev) => (rectsEqual(prev, next) ? prev : next));
  }, [activeSelector, containerRef, insetX, insetY]);

  useLayoutEffect(() => {
    measure(true);
    // Re-measure on next animation frame in case fonts or layout settle asynchronously.
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      return undefined;
    }
    const rafId = window.requestAnimationFrame(() => measure(true));
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, ...deps]);

  useEffect(() => {
    if (!hasVisibleMeasureRef.current) {
      measure(true);
    }
    return () => {
      hasVisibleMeasureRef.current = false;
    };
    // Run once after commit so child primitives (e.g. GonaviSlidingActivePill)
    // can measure once their parent containerRef has been attached.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver !== 'function') {
      return undefined;
    }
    const observer = new ResizeObserver(() => measure(false));
    observer.observe(container);
    return () => observer.disconnect();
  }, [containerRef, measure]);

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
