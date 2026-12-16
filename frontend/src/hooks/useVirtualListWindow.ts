import { useCallback, useEffect, useState, type UIEvent } from 'react';

export interface VirtualListWindowOptions {
  itemCount: number;
  itemHeight: number;
  overscan?: number;
  virtualizeThreshold?: number;
  fallbackViewportHeight?: number;
  /** Changing this key resets both DOM scrollTop and window state back to the top. */
  resetKey?: string | number;
}

export interface VirtualListWindowResult {
  containerRef: (node: HTMLElement | null) => void;
  startIndex: number;
  endIndex: number;
  paddingTop: number;
  paddingBottom: number;
  isVirtualized: boolean;
  onScroll: (event: UIEvent<HTMLElement>) => void;
}

const DEFAULT_OVERSCAN = 10;
const DEFAULT_VIRTUALIZE_THRESHOLD = 80;
const DEFAULT_FALLBACK_VIEWPORT_HEIGHT = 360;

// Lightweight fixed-row-height windowing hook for large-database object lists.
// Uses a callback ref so conditionally mounted or remounted scroll containers
// (e.g., modals opening or panels returning from a loading spinner) reliably
// re-attach ResizeObserver and stay in sync with DOM scrollTop.
export const useVirtualListWindow = ({
  itemCount,
  itemHeight,
  overscan = DEFAULT_OVERSCAN,
  virtualizeThreshold = DEFAULT_VIRTUALIZE_THRESHOLD,
  fallbackViewportHeight = DEFAULT_FALLBACK_VIEWPORT_HEIGHT,
  resetKey,
}: VirtualListWindowOptions): VirtualListWindowResult => {
  const safeItemCount = Math.max(0, Math.floor(itemCount));
  const safeItemHeight = Math.max(1, Math.floor(itemHeight));
  const isVirtualized = safeItemCount > virtualizeThreshold;

  const [containerEl, setContainerEl] = useState<HTMLElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(fallbackViewportHeight);

  const containerRef = useCallback((node: HTMLElement | null) => {
    setContainerEl(node);
  }, []);

  // Reset scroll position when switching database/filter/modal context.
  useEffect(() => {
    if (resetKey === undefined) return;
    if (containerEl && containerEl.scrollTop !== 0) {
      containerEl.scrollTop = 0;
    }
    setScrollTop(0);
  }, [containerEl, resetKey]);

  // Attach ResizeObserver and synchronize DOM scrollTop whenever the scroll
  // container mounts/remounts or virtualization turns on.
  useEffect(() => {
    if (!isVirtualized || !containerEl) return;

    const syncMetrics = () => {
      const measured = containerEl.clientHeight;
      if (measured > 0) {
        setViewportHeight(measured);
      }
      const domScrollTop = containerEl.scrollTop || 0;
      setScrollTop((prev) => (prev === domScrollTop ? prev : domScrollTop));
    };
    syncMetrics();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncMetrics);
    observer.observe(containerEl);
    return () => observer.disconnect();
  }, [containerEl, isVirtualized]);

  const effectiveViewport = viewportHeight > 0 ? viewportHeight : fallbackViewportHeight;
  const maxScrollTop = Math.max(0, safeItemCount * safeItemHeight - effectiveViewport);

  // Clamp DOM and state scrollTop if itemCount shrinks while scrolled deep down.
  useEffect(() => {
    if (!isVirtualized) return;
    if (scrollTop > maxScrollTop) {
      setScrollTop(maxScrollTop);
      if (containerEl && containerEl.scrollTop > maxScrollTop) {
        containerEl.scrollTop = maxScrollTop;
      }
    }
  }, [containerEl, isVirtualized, maxScrollTop, scrollTop]);

  const onScroll = useCallback((event: UIEvent<HTMLElement>) => {
    if (!isVirtualized) return;
    const nextScrollTop = event.currentTarget.scrollTop;
    setScrollTop((prev) => (Math.abs(prev - nextScrollTop) >= safeItemHeight / 2 || nextScrollTop === 0 ? nextScrollTop : prev));
  }, [isVirtualized, safeItemHeight]);

  if (!isVirtualized) {
    return {
      containerRef,
      startIndex: 0,
      endIndex: safeItemCount,
      paddingTop: 0,
      paddingBottom: 0,
      isVirtualized: false,
      onScroll,
    };
  }

  const clampedScrollTop = Math.min(Math.max(0, scrollTop), maxScrollTop);
  const visibleCount = Math.ceil(effectiveViewport / safeItemHeight);
  const startIndex = Math.max(0, Math.floor(clampedScrollTop / safeItemHeight) - overscan);
  const endIndex = Math.min(safeItemCount, startIndex + visibleCount + overscan * 2);

  return {
    containerRef,
    startIndex,
    endIndex,
    paddingTop: startIndex * safeItemHeight,
    paddingBottom: Math.max(0, (safeItemCount - endIndex) * safeItemHeight),
    isVirtualized: true,
    onScroll,
  };
};
