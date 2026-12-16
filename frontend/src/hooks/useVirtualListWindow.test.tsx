// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useVirtualListWindow } from './useVirtualListWindow';

const VirtualListHarness: React.FC<{
  count: number;
  itemHeight?: number;
  showList?: boolean;
  resetKey?: string;
}> = ({
  count,
  itemHeight = 24,
  showList = true,
  resetKey,
}) => {
  const windowState = useVirtualListWindow({
    itemCount: count,
    itemHeight,
    overscan: 5,
    fallbackViewportHeight: 240,
    resetKey,
  });
  if (!showList) {
    return <section className="loading">loading</section>;
  }
  const items = Array.from(
    { length: windowState.endIndex - windowState.startIndex },
    (_, offset) => windowState.startIndex + offset,
  );
  return (
    <div
      ref={windowState.containerRef}
      className="vlist-scroll"
      data-virtualized={String(windowState.isVirtualized)}
      data-start={windowState.startIndex}
      data-end={windowState.endIndex}
      onScroll={windowState.onScroll}
    >
      <div
        className="vlist-inner"
        style={windowState.isVirtualized
          ? { paddingTop: windowState.paddingTop, paddingBottom: windowState.paddingBottom }
          : undefined}
      >
        {items.map((idx) => (
          <div key={idx} className="vrow">{`row_${idx}`}</div>
        ))}
      </div>
    </div>
  );
};

describe('useVirtualListWindow', () => {
  let host: HTMLDivElement;
  let root: Root;
  let observedElements: Element[];

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    observedElements = [];
    (globalThis as any).ResizeObserver = class MockResizeObserver {
      observe(el: Element) {
        observedElements.push(el);
      }
      disconnect() {}
      unobserve() {}
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
  });

  it('renders all rows when list size is below virtualization threshold', () => {
    act(() => {
      root.render(<VirtualListHarness count={25} />);
    });
    expect(host.querySelectorAll('.vrow')).toHaveLength(25);
    expect(host.querySelector('.vlist-scroll')?.getAttribute('data-virtualized')).toBe('false');
  });

  it('caps DOM rows to a bounded visible window for 50,000 items', () => {
    act(() => {
      root.render(<VirtualListHarness count={50_000} itemHeight={24} />);
    });
    const renderedRows = host.querySelectorAll('.vrow').length;
    expect(renderedRows).toBeLessThan(40);
    expect(renderedRows).toBeGreaterThan(10);
    expect(host.querySelector('.vlist-scroll')?.getAttribute('data-virtualized')).toBe('true');
  });

  it('re-attaches ResizeObserver when scroll container mounts after loading or remounts while virtualized', () => {
    act(() => {
      root.render(<VirtualListHarness count={500} showList={false} />);
    });
    expect(observedElements).toHaveLength(0);

    act(() => {
      root.render(<VirtualListHarness count={500} showList={true} />);
    });
    const firstScrollEl = host.querySelector('.vlist-scroll') as HTMLDivElement;
    expect(firstScrollEl).not.toBeNull();
    expect(observedElements).toContain(firstScrollEl);

    // Remount cycle (e.g., refresh spinner) while itemCount stays > 80.
    act(() => {
      root.render(<VirtualListHarness count={500} showList={false} />);
    });
    act(() => {
      root.render(<VirtualListHarness count={500} showList={true} />);
    });
    const remountedScrollEl = host.querySelector('.vlist-scroll') as HTMLDivElement;
    expect(remountedScrollEl).not.toBe(firstScrollEl);
    expect(observedElements).toContain(remountedScrollEl);
  });

  it('syncs DOM scrollTop across threshold transitions (500 -> 50 -> 500) and resets on resetKey change', () => {
    act(() => {
      root.render(<VirtualListHarness count={500} itemHeight={24} resetKey="db1" />);
    });
    const scrollEl = host.querySelector('.vlist-scroll') as HTMLDivElement;
    Object.defineProperty(scrollEl, 'clientHeight', { value: 240, configurable: true });

    // Scroll down to row ~100 (scrollTop = 2400).
    act(() => {
      scrollEl.scrollTop = 2400;
      scrollEl.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    expect(Number(scrollEl.getAttribute('data-start'))).toBeGreaterThan(80);

    // Filter down below threshold (50 items), DOM scrollTop stays > 0.
    act(() => {
      root.render(<VirtualListHarness count={50} itemHeight={24} resetKey="db1" />);
    });
    expect(scrollEl.getAttribute('data-virtualized')).toBe('false');

    // Clear filter back to 500 items without changing resetKey: window must sync with DOM scrollTop, not blank out at 0.
    scrollEl.scrollTop = 1200;
    act(() => {
      root.render(<VirtualListHarness count={500} itemHeight={24} resetKey="db1" />);
    });
    expect(Number(scrollEl.getAttribute('data-start'))).toBeGreaterThan(35);

    // Switching context via resetKey resets both DOM scrollTop and window startIndex to 0.
    act(() => {
      root.render(<VirtualListHarness count={500} itemHeight={24} resetKey="db2" />);
    });
    expect(scrollEl.scrollTop).toBe(0);
    expect(Number(scrollEl.getAttribute('data-start'))).toBe(0);
  });
});
