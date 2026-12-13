// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import useAlign from '@rc-component/trigger/es/hooks/useAlign';

const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 688;
const POPUP_WIDTH = 72;
const POPUP_HEIGHT = 96;

const SELECT_BUILTIN_PLACEMENTS = {
  bottomLeft: {
    points: ['tl', 'bl'],
    offset: [0, 4],
    overflow: { adjustX: true, adjustY: true, shiftY: true },
    htmlRegion: 'visible',
    dynamicInset: true,
  },
  bottomRight: {
    points: ['tr', 'br'],
    offset: [0, 4],
    overflow: { adjustX: true, adjustY: true, shiftY: true },
    htmlRegion: 'visible',
    dynamicInset: true,
  },
  topLeft: {
    points: ['bl', 'tl'],
    offset: [0, -4],
    overflow: { adjustX: true, adjustY: true, shiftY: true },
    htmlRegion: 'visible',
    dynamicInset: true,
  },
  topRight: {
    points: ['br', 'tr'],
    offset: [0, -4],
    overflow: { adjustX: true, adjustY: true, shiftY: true },
    htmlRegion: 'visible',
    dynamicInset: true,
  },
};

type RectBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type SimulatedPopupOptions = {
  initialBox: RectBox;
  initialInset?: string;
  initialLonghands?: Partial<Record<'left' | 'top' | 'right' | 'bottom', string>>;
  staleProbe1UntilFlush?: boolean;
  staleProbe2UntilFlush?: boolean;
  staleProbe2FlushesRequired?: number;
  staleProbe2Box?: RectBox;
  staleResetUntilFlush?: boolean;
};

function makeDomRect(box: RectBox): DOMRect {
  return {
    x: box.x,
    y: box.y,
    left: box.x,
    top: box.y,
    right: box.x + box.width,
    bottom: box.y + box.height,
    width: box.width,
    height: box.height,
    toJSON: () => box,
  } as DOMRect;
}

function resolveInsetBox(insetValue: string): RectBox | null {
  const normalized = insetValue.trim();
  if (normalized === '0 auto auto 0' || normalized === '0px auto auto 0px') {
    return { x: 0, y: 0, width: POPUP_WIDTH, height: POPUP_HEIGHT };
  }
  if (normalized === 'auto 0 0 auto' || normalized === 'auto 0px 0px auto') {
    return {
      x: VIEWPORT_WIDTH - POPUP_WIDTH,
      y: VIEWPORT_HEIGHT - POPUP_HEIGHT,
      width: POPUP_WIDTH,
      height: POPUP_HEIGHT,
    };
  }
  return null;
}

function createSimulatedPopup(options: SimulatedPopupOptions) {
  const popup = document.createElement('div');
  document.body.appendChild(popup);

  let currentInset = options.initialInset ?? '';
  let currentLeft = options.initialLonghands?.left ?? 'auto';
  let currentTop = options.initialLonghands?.top ?? 'auto';
  let currentRight = options.initialLonghands?.right ?? 'auto';
  let currentBottom = options.initialLonghands?.bottom ?? 'auto';
  let currentDisplay = '';
  let currentOverflow = '';
  let layoutBox: RectBox = { ...options.initialBox };
  let pendingBox: RectBox | null = null;
  let pendingFlushesRemaining = 0;
  let flushCount = 0;
  let insetWriteCount = 0;
  let sawDisplayNone = false;

  const updateFromInset = (value: string) => {
    insetWriteCount += 1;
    currentInset = value;
    const normalized = value.trim();
    if (normalized === '0 auto auto 0' || normalized === '0px auto auto 0px') {
      currentLeft = '0px';
      currentTop = '0px';
      currentRight = 'auto';
      currentBottom = 'auto';
    } else if (normalized === 'auto 0 0 auto' || normalized === 'auto 0px 0px auto') {
      currentLeft = 'auto';
      currentTop = 'auto';
      currentRight = '0px';
      currentBottom = '0px';
    } else if (normalized === '') {
      currentLeft = '';
      currentTop = '';
      currentRight = '';
      currentBottom = '';
    }

    const targetBox = resolveInsetBox(value);
    if (!targetBox) {
      if (options.staleResetUntilFlush && normalized === (options.initialInset ?? '').trim()) {
        pendingBox = { ...options.initialBox };
        pendingFlushesRemaining = 1;
        return;
      }
      if (normalized === (options.initialInset ?? '').trim()) {
        layoutBox = { ...options.initialBox };
      }
      pendingBox = null;
      pendingFlushesRemaining = 0;
      return;
    }

    const isProbe1 = normalized === '0 auto auto 0' || normalized === '0px auto auto 0px';
    const isProbe2 = normalized === 'auto 0 0 auto' || normalized === 'auto 0px 0px auto';
    if (isProbe1 && options.staleProbe1UntilFlush) {
      pendingBox = targetBox;
      pendingFlushesRemaining = 1;
      return;
    }
    if (isProbe2 && (options.staleProbe2UntilFlush || (options.staleProbe2FlushesRequired ?? 0) > 0)) {
      if (options.staleProbe2Box) {
        layoutBox = { ...options.staleProbe2Box };
      }
      pendingBox = targetBox;
      pendingFlushesRemaining = options.staleProbe2FlushesRequired ?? 1;
      return;
    }

    layoutBox = targetBox;
    pendingBox = null;
    pendingFlushesRemaining = 0;
  };

  const fakeStyle: Record<string, unknown> = {
    get inset() {
      return currentInset;
    },
    set inset(val: string) {
      updateFromInset(val);
    },
    get left() {
      return currentLeft;
    },
    set left(val: string) {
      currentLeft = val;
    },
    get top() {
      return currentTop;
    },
    set top(val: string) {
      currentTop = val;
    },
    get right() {
      return currentRight;
    },
    set right(val: string) {
      currentRight = val;
    },
    get bottom() {
      return currentBottom;
    },
    set bottom(val: string) {
      currentBottom = val;
    },
    get display() {
      return currentDisplay;
    },
    set display(val: string) {
      currentDisplay = val;
      if (val === 'none') {
        sawDisplayNone = true;
      } else if (sawDisplayNone) {
        sawDisplayNone = false;
        if (pendingBox) {
          pendingFlushesRemaining = Math.max(0, pendingFlushesRemaining - 1);
          if (pendingFlushesRemaining === 0) {
            layoutBox = pendingBox;
            pendingBox = null;
          }
        }
      }
    },
    get overflow() {
      return currentOverflow;
    },
    set overflow(val: string) {
      currentOverflow = val;
    },
  };

  Object.defineProperty(popup, 'style', {
    configurable: true,
    value: fakeStyle,
  });
  Object.defineProperty(popup, 'offsetLeft', {
    configurable: true,
    get: () => layoutBox.x,
  });
  Object.defineProperty(popup, 'offsetTop', {
    configurable: true,
    get: () => layoutBox.y,
  });
  Object.defineProperty(popup, 'offsetWidth', {
    configurable: true,
    get: () => layoutBox.width,
  });
  Object.defineProperty(popup, 'offsetHeight', {
    configurable: true,
    get: () => {
      if (sawDisplayNone) {
        flushCount += 1;
      }
      return layoutBox.height;
    },
  });
  Object.defineProperty(popup, 'offsetParent', {
    configurable: true,
    get: () => document.body,
  });
  popup.getBoundingClientRect = () => makeDomRect(layoutBox);

  return {
    popup,
    getFlushCount: () => flushCount,
    getInsetWriteCount: () => insetWriteCount,
    getLayoutBox: () => ({ ...layoutBox }),
    getComputed: () => ({
      position: 'absolute',
      transform: 'none',
      left: currentLeft,
      top: currentTop,
      right: currentRight,
      bottom: currentBottom,
      width: `${POPUP_WIDTH}px`,
      height: `${POPUP_HEIGHT}px`,
      marginLeft: '0px',
      marginTop: '0px',
      marginRight: '0px',
      marginBottom: '0px',
      overflow: 'visible',
      overflowX: 'visible',
      overflowY: 'visible',
    }),
  };
}

function stubViewportAndComputedStyle(
  popupComputed: () => Record<string, string>,
  popup: HTMLElement,
) {
  Object.defineProperty(document.documentElement, 'clientWidth', {
    configurable: true,
    value: VIEWPORT_WIDTH,
  });
  Object.defineProperty(document.documentElement, 'clientHeight', {
    configurable: true,
    value: VIEWPORT_HEIGHT,
  });
  Object.defineProperty(document.documentElement, 'scrollWidth', {
    configurable: true,
    value: VIEWPORT_WIDTH,
  });
  Object.defineProperty(document.documentElement, 'scrollHeight', {
    configurable: true,
    value: VIEWPORT_HEIGHT,
  });
  Object.defineProperty(document.documentElement, 'scrollLeft', {
    configurable: true,
    value: 0,
  });
  Object.defineProperty(document.documentElement, 'scrollTop', {
    configurable: true,
    value: 0,
  });

  const originalGetComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
    if (el === popup) {
      return popupComputed() as unknown as CSSStyleDeclaration;
    }
    return originalGetComputedStyle(el);
  });
}

function createTargetElement(box: RectBox): HTMLDivElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  Object.defineProperty(target, 'offsetWidth', { configurable: true, value: box.width });
  Object.defineProperty(target, 'offsetHeight', { configurable: true, value: box.height });
  target.getBoundingClientRect = () => makeDomRect(box);
  return target;
}

type AlignSnapshot = {
  ready: boolean;
  offsetX: number;
  offsetY: number;
  offsetR: number;
  offsetB: number;
  align: { points?: string[] };
  triggerAlign: () => void;
};

async function runUseAlign(
  popup: HTMLElement,
  target: HTMLElement,
  placement: keyof typeof SELECT_BUILTIN_PLACEMENTS = 'bottomLeft',
): Promise<AlignSnapshot> {
  let latest!: AlignSnapshot;

  function Harness() {
    const [
      ready,
      offsetX,
      offsetY,
      offsetR,
      offsetB,
      _arrowX,
      _arrowY,
      _scaleX,
      _scaleY,
      align,
      triggerAlign,
    ] = useAlign(true, popup, target, placement, SELECT_BUILTIN_PLACEMENTS, {}, undefined);
    latest = { ready, offsetX, offsetY, offsetR, offsetB, align, triggerAlign };
    return null;
  }

  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(React.createElement(Harness));
  });
  await act(async () => {
    latest.triggerAlign();
    await Promise.resolve();
    await Promise.resolve();
  });
  await act(async () => {
    renderer.unmount();
  });
  return latest;
}

describe('@rc-component/trigger useAlign macOS WebKit & double-flip regression', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('preserves vertical flip when a bottom-right popup flips on both axes', async () => {
    const sim = createSimulatedPopup({
      initialBox: { x: -12800, y: -6880, width: POPUP_WIDTH, height: POPUP_HEIGHT },
      initialInset: '-1000vh auto auto -1000vw',
    });
    stubViewportAndComputedStyle(sim.getComputed, sim.popup);
    const target = createTargetElement({ x: 1213, y: 645, width: 60, height: 24 });

    const result = await runUseAlign(sim.popup, target, 'bottomLeft');

    expect(result.ready).toBe(true);
    expect(result.align.points).toEqual(['br', 'tr']);
    expect(result.offsetR).toBe(7);
    expect(result.offsetB).toBe(47);
    expect(result.offsetY).toBe(545);
  });

  it('flushes stale Probe 1 layout when computed left is 0px but layout box stays at previous coordinates', async () => {
    const sim = createSimulatedPopup({
      initialBox: { x: 1208, y: 545, width: POPUP_WIDTH, height: POPUP_HEIGHT },
      initialInset: '545px 0px auto auto',
      initialLonghands: { left: 'auto', top: '545px', right: '0px', bottom: 'auto' },
      staleProbe1UntilFlush: true,
    });
    stubViewportAndComputedStyle(sim.getComputed, sim.popup);
    const target = createTargetElement({ x: 1213, y: 645, width: 60, height: 24 });

    const result = await runUseAlign(sim.popup, target, 'bottomLeft');

    expect(sim.getFlushCount()).toBeGreaterThanOrEqual(1);
    expect(result.align.points).toEqual(['br', 'tr']);
    expect(result.offsetY).toBe(545);
    expect(result.offsetR).toBe(7);
    expect(result.offsetB).toBe(47);
  });

  it('flushes stale Probe 2 mirror layout when Probe 1 succeeded without flushing', async () => {
    const sim = createSimulatedPopup({
      initialBox: { x: 1201, y: 545, width: POPUP_WIDTH, height: POPUP_HEIGHT },
      initialInset: '545px 7px auto auto',
      initialLonghands: { left: 'auto', top: '545px', right: '7px', bottom: 'auto' },
      staleProbe2UntilFlush: true,
      staleProbe2Box: { x: 1201, y: 545, width: POPUP_WIDTH, height: POPUP_HEIGHT },
    });
    stubViewportAndComputedStyle(sim.getComputed, sim.popup);
    const target = createTargetElement({ x: 1213, y: 645, width: 60, height: 24 });

    const result = await runUseAlign(sim.popup, target, 'bottomLeft');

    expect(sim.getFlushCount()).toBeGreaterThanOrEqual(1);
    expect(result.offsetR).toBe(7);
    expect(result.offsetB).toBe(47);
  });

  it('restores original longhands when originInset is empty and preserves focus inside popup on flush', async () => {
    const sim = createSimulatedPopup({
      initialBox: { x: 1208, y: 545, width: POPUP_WIDTH, height: POPUP_HEIGHT },
      initialInset: '',
      initialLonghands: { left: '12px', top: '34px', right: 'auto', bottom: 'auto' },
      staleProbe1UntilFlush: true,
    });
    const input = document.createElement('input');
    sim.popup.appendChild(input);
    const focusSpy = vi.spyOn(input, 'focus');
    input.focus();
    focusSpy.mockClear();

    stubViewportAndComputedStyle(sim.getComputed, sim.popup);
    const target = createTargetElement({ x: 1213, y: 645, width: 60, height: 24 });

    await runUseAlign(sim.popup, target, 'topRight');

    expect(sim.popup.style.left).toBe('12px');
    expect(sim.popup.style.top).toBe('34px');
    expect(document.activeElement).toBe(input);
  });

  it('uses fresh sibling probes without mutating live popup style when layout engine positions probes', async () => {
    const sim = createSimulatedPopup({
      initialBox: { x: 1201, y: 545, width: POPUP_WIDTH, height: POPUP_HEIGHT },
      initialInset: 'auto 7px 47px auto',
      initialLonghands: { left: 'auto', top: 'auto', right: '7px', bottom: '47px' },
    });
    stubViewportAndComputedStyle(sim.getComputed, sim.popup);

    // Simulate a real browser layout engine positioning newly inserted 0x0 sibling probes.
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const el = originalCreateElement(tagName);
      el.getBoundingClientRect = () => {
        const css = el.style.cssText;
        if (css.includes('right: 0px') || css.includes('right:0px') || el.style.right === '0px' || el.style.right === '0') {
          return makeDomRect({ x: VIEWPORT_WIDTH, y: VIEWPORT_HEIGHT, width: 0, height: 0 });
        }
        return makeDomRect({ x: 0, y: 0, width: 0, height: 0 });
      };
      return el;
    }) as typeof document.createElement);

    const target = createTargetElement({ x: 1213, y: 645, width: 60, height: 24 });

    const result = await runUseAlign(sim.popup, target, 'topRight');

    expect(result.ready).toBe(true);
    expect(result.align.points).toEqual(['br', 'tr']);
    expect(result.offsetR).toBe(7);
    expect(result.offsetB).toBe(47);
    expect(result.offsetX).toBe(1201);
    expect(result.offsetY).toBe(545);
    expect(sim.getInsetWriteCount()).toBe(0);
    expect(sim.getFlushCount()).toBe(0);
    expect(sim.getLayoutBox()).toEqual({ x: 1201, y: 545, width: POPUP_WIDTH, height: POPUP_HEIGHT });
  });

  it('falls back to live probe when a right-anchored popup is left-edge clamped or wider than its containing block', async () => {
    const mockSiblingProbes = (cbWidth: number, cbHeight: number) => {
      const originalCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
        const el = originalCreateElement(tagName);
        el.getBoundingClientRect = () => {
          const css = el.style.cssText;
          if (css.includes('right: 0px') || css.includes('right:0px') || el.style.right === '0px' || el.style.right === '0') {
            return makeDomRect({ x: cbWidth, y: cbHeight, width: 0, height: 0 });
          }
          return makeDomRect({ x: 0, y: 0, width: 0, height: 0 });
        };
        return el;
      }) as typeof document.createElement);
    };

    // Case 1: left-edge clamped (originRight near left edge, beforeRect.left === 0)
    const clampedSim = createSimulatedPopup({
      initialBox: { x: 0, y: 100, width: 40, height: 180 },
      initialInset: '100px 1240px auto auto',
      initialLonghands: { left: 'auto', top: '100px', right: '1240px', bottom: 'auto' },
    });
    stubViewportAndComputedStyle(clampedSim.getComputed, clampedSim.popup);
    mockSiblingProbes(VIEWPORT_WIDTH, VIEWPORT_HEIGHT);
    const target = createTargetElement({ x: 600, y: 300, width: 60, height: 24 });

    const clampedResult = await runUseAlign(clampedSim.popup, target, 'topRight');
    expect(clampedSim.getInsetWriteCount()).toBeGreaterThan(0);
    expect(clampedResult.ready).toBe(true);

    vi.restoreAllMocks();
    document.body.innerHTML = '';

    // Case 2: offscreen -1000vw popup wider than containing block (e.g. unwrapped text)
    const wideSim = createSimulatedPopup({
      initialBox: { x: -12800, y: -6880, width: VIEWPORT_WIDTH + 400, height: 24 },
      initialInset: '-1000vh auto auto -1000vw',
      initialLonghands: { left: '-1000vw', top: '-1000vh', right: 'auto', bottom: 'auto' },
    });
    stubViewportAndComputedStyle(wideSim.getComputed, wideSim.popup);
    mockSiblingProbes(VIEWPORT_WIDTH, VIEWPORT_HEIGHT);
    const target2 = createTargetElement({ x: 600, y: 300, width: 60, height: 24 });

    const wideResult = await runUseAlign(wideSim.popup, target2, 'topRight');
    expect(wideSim.getInsetWriteCount()).toBeGreaterThan(0);
    expect(wideResult.ready).toBe(true);
  });

  it('still detects and flushes stale Probe 2 mirror layout even when Probe 1 already set needsLayoutFlush', async () => {
    const sim = createSimulatedPopup({
      initialBox: { x: 1201, y: 545, width: POPUP_WIDTH, height: POPUP_HEIGHT },
      initialInset: 'auto 7px 47px auto',
      initialLonghands: { left: 'auto', top: 'auto', right: '7px', bottom: '47px' },
      staleProbe1UntilFlush: true,
      staleProbe2FlushesRequired: 2,
      staleProbe2Box: { x: 1201, y: 545, width: POPUP_WIDTH, height: POPUP_HEIGHT },
    });
    stubViewportAndComputedStyle(sim.getComputed, sim.popup);
    const target = createTargetElement({ x: 1213, y: 645, width: 60, height: 24 });

    const result = await runUseAlign(sim.popup, target, 'topRight');

    expect(result.offsetR).toBe(7);
    expect(result.offsetB).toBe(47);
  });

  it('flushes Reset Back if popup layout stays stuck at Probe 2 when Probe 1 and Probe 2 did not flush', async () => {
    const sim = createSimulatedPopup({
      initialBox: { x: 1201, y: 545, width: POPUP_WIDTH, height: POPUP_HEIGHT },
      initialInset: 'auto 7px 47px auto',
      initialLonghands: { left: 'auto', top: 'auto', right: '7px', bottom: '47px' },
      staleResetUntilFlush: true,
    });
    stubViewportAndComputedStyle(sim.getComputed, sim.popup);
    const target = createTargetElement({ x: 1213, y: 645, width: 60, height: 24 });

    const result = await runUseAlign(sim.popup, target, 'topRight');

    expect(result.offsetR).toBe(7);
    expect(result.offsetB).toBe(47);
    expect(sim.getLayoutBox()).toEqual({ x: 1201, y: 545, width: POPUP_WIDTH, height: POPUP_HEIGHT });
  });

  it('ships identical fixes in both es and lib hunks of the @rc-component/trigger patch', () => {
    const patch = readFileSync(
      resolve(process.cwd(), 'patches/@rc-component+trigger+2.3.1.patch'),
      'utf8',
    );
    expect(patch).toContain('a/node_modules/@rc-component/trigger/es/hooks/useAlign.js');
    expect(patch).toContain('a/node_modules/@rc-component/trigger/lib/hooks/useAlign.js');
    expect(patch).toContain('a/node_modules/@rc-component/trigger/es/Popup/index.js');
    expect(patch).toContain('a/node_modules/@rc-component/trigger/lib/Popup/index.js');
    expect(patch).toContain('flushPopupLayout');
    expect(patch).toContain('probeTL');
    expect(patch).toContain('probeBR');
    expect(patch).toContain('nextAlignInfo.points');
    expect(patch).toContain('motionDeadline: 500');
  });
});
