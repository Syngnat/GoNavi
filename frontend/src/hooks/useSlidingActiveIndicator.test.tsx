/** @vitest-environment jsdom */
import React, { useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlidingActiveIndicator } from './useSlidingActiveIndicator';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface HarnessProps {
  activeKey: string;
  items: string[];
}

const Harness: React.FC<HarnessProps> = ({ activeKey, items }) => {
  const ref = useRef<HTMLDivElement>(null);
  const indicator = useSlidingActiveIndicator({
    containerRef: ref,
    activeSelector: '.menu-item.is-active',
    deps: [activeKey, items.length],
  });

  return (
    <div
      ref={ref}
      data-testid="menu"
      data-has-sliding-indicator={indicator.visible ? 'true' : undefined}
    >
      {indicator.visible ? (
        <span
          data-testid="pill"
          data-sliding-animate={indicator.animate ? 'true' : 'false'}
          style={indicator.style}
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

describe('useSlidingActiveIndicator', () => {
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
    expect(host.querySelector('[data-testid="pill"]')).toBeNull();
  });

  it('measures relative coordinates with scroll offset and animates only after initial paint', () => {
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.testid === 'menu') {
        return { left: 20, top: 100, width: 200, height: 300, right: 220, bottom: 400, x: 20, y: 100, toJSON: () => ({}) };
      }
      const key = this.dataset.item;
      const index = key === 'a' ? 0 : key === 'b' ? 1 : 2;
      const top = 100 + index * 32 - 10;
      return { left: 24, top, width: 184, height: 28, right: 208, bottom: top + 28, x: 24, y: top, toJSON: () => ({}) };
    });

    act(() => {
      root.render(<Harness activeKey="a" items={['a', 'b', 'c']} />);
    });

    const menu = host.querySelector('[data-testid="menu"]') as HTMLElement;
    Object.defineProperty(menu, 'scrollTop', { value: 10, configurable: true });
    Object.defineProperty(menu, 'scrollLeft', { value: 0, configurable: true });

    act(() => {
      root.render(<Harness activeKey="b" items={['a', 'b', 'c']} />);
    });

    const pill = host.querySelector('[data-testid="pill"]') as HTMLElement;
    expect(menu.getAttribute('data-has-sliding-indicator')).toBe('true');
    expect(pill).not.toBeNull();
    expect(pill.getAttribute('data-sliding-animate')).toBe('true');
    expect(pill.style.transform).toBe('translate3d(4px, 32px, 0)');
    expect(pill.style.width).toBe('184px');
    expect(pill.style.height).toBe('28px');

    act(() => {
      root.render(<Harness activeKey="c" items={['a', 'b', 'c']} />);
    });

    const movedPill = host.querySelector('[data-testid="pill"]') as HTMLElement;
    expect(movedPill.style.transform).toBe('translate3d(4px, 64px, 0)');
    expect(rectSpy).toHaveBeenCalled();
  });
});
