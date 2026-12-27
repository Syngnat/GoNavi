/** @vitest-environment jsdom */
import React, { useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GonaviSlidingActivePill } from '../ui-kit/primitives/SlidingActivePill';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface HarnessProps {
  activeKey: string;
  items: string[];
  mountPill?: boolean;
}

const Harness: React.FC<HarnessProps> = ({ activeKey, items, mountPill = true }) => {
  const ref = useRef<HTMLDivElement>(null);

  return (
    <div ref={ref} data-testid="menu">
      {mountPill ? (
        <GonaviSlidingActivePill
          containerRef={ref}
          activeSelector=".menu-item.is-active"
          deps={[activeKey, items.length]}
        />
      ) : null}
      {items.map((key) => (
        <button
          key={key}
          type="button"
          data-item={key}
          className={`menu-item${activeKey === key ? ' is-active' : ''}`}
        >
          {key}
        </button>
      ))}
    </div>
  );
};

describe('useSlidingActiveIndicator & GonaviSlidingActivePill', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it('stays hidden when layout bounds are 0x0 so jsdom/collapsed states retain native fallback', () => {
    act(() => {
      root.render(<Harness activeKey="a" items={['a', 'b', 'c']} />);
    });

    const menu = host.querySelector('[data-testid="menu"]') as HTMLElement;
    expect(menu.getAttribute('data-has-sliding-indicator')).toBeNull();
    expect(host.querySelector('.gn-sliding-active-pill')).toBeNull();
  });

  it('skips animation on initial paint, glides on subsequent switches, and cleans up parent attribute on unmount', () => {
    let resizeCallback: (() => void) | null = null;
    const disconnectSpy = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe() {}
      disconnect = disconnectSpy;
    });

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.testid === 'menu') {
        return { left: 20, top: 100, width: 200, height: 300, right: 220, bottom: 400, x: 20, y: 100, toJSON: () => ({}) };
      }
      const key = this.dataset.item;
      const index = key === 'a' ? 0 : key === 'b' ? 1 : 2;
      const top = 100 + index * 32 - 10;
      return { left: 24, top, width: 184, height: 28, right: 208, bottom: top + 28, x: 24, y: top, toJSON: () => ({}) };
    });

    // Initial mount: visible immediately with animate="false" (no first-paint fly-in jump).
    act(() => {
      root.render(<Harness activeKey="a" items={['a', 'b', 'c']} />);
    });

    const menu = host.querySelector('[data-testid="menu"]') as HTMLElement;
    const initialPill = host.querySelector('.gn-sliding-active-pill') as HTMLElement;
    expect(menu.getAttribute('data-has-sliding-indicator')).toBe('true');
    expect(initialPill).not.toBeNull();
    expect(initialPill.getAttribute('data-sliding-animate')).toBe('false');

    // Subsequent selection switch: animates smoothly with scroll offset factored in.
    Object.defineProperty(menu, 'scrollTop', { value: 10, configurable: true });
    Object.defineProperty(menu, 'scrollLeft', { value: 0, configurable: true });

    act(() => {
      root.render(<Harness activeKey="b" items={['a', 'b', 'c']} />);
    });

    const movedPill = host.querySelector('.gn-sliding-active-pill') as HTMLElement;
    expect(movedPill.getAttribute('data-sliding-animate')).toBe('true');
    expect(movedPill.style.transform).toBe('translate3d(4px, 32px, 0)');
    expect(movedPill.style.width).toBe('184px');
    expect(movedPill.style.height).toBe('28px');

    // ResizeObserver re-measure snaps without transition drift.
    act(() => {
      resizeCallback?.();
    });
    expect(movedPill.getAttribute('data-sliding-animate')).toBe('false');

    // Unmounting GonaviSlidingActivePill removes data-has-sliding-indicator and disconnects ResizeObserver.
    act(() => {
      root.render(<Harness activeKey="b" items={['a', 'b', 'c']} mountPill={false} />);
    });
    expect(menu.getAttribute('data-has-sliding-indicator')).toBeNull();
    expect(disconnectSpy).toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});
