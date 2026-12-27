/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installSlidingSurfaceEngine } from './slidingSurfaceEngine';
import { findMatchingSlidingSurface } from './slidingSurfaceRegistry';

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

describe('slidingSurfaceEngine & registry', () => {
  let root: HTMLDivElement;
  let uninstall: (() => void) | null = null;
  let originalRaf: typeof window.requestAnimationFrame;
  let originalCancelRaf: typeof window.cancelAnimationFrame;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    document.body.dataset.motionLevel = 'fluid';
    document.body.classList.remove('gn-reduce-motion', 'gn-low-spec');
    originalRaf = window.requestAnimationFrame;
    originalCancelRaf = window.cancelAnimationFrame;
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(performance.now());
      return 1;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = vi.fn();
  });

  afterEach(() => {
    uninstall?.();
    uninstall = null;
    root.remove();
    delete document.body.dataset.motionLevel;
    document.body.classList.remove('gn-reduce-motion', 'gn-low-spec');
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCancelRaf;
    vi.restoreAllMocks();
  });

  it('matches workbench tabs, toolbars, explorer trees, and generic ARIA tablists while skipping dedicated pills', () => {
    root.innerHTML = `
      <div class="gn-v2-main-tabs">
        <div class="ant-tabs-nav"><div class="ant-tabs-nav-list"><div class="ant-tabs-tab ant-tabs-tab-active">Tab1</div></div></div>
      </div>
      <div class="gn-titlebar-toolbar">
        <button data-titlebar-toolbar-item-active="true">DDL</button>
      </div>
      <div role="tablist" data-has-sliding-indicator="true">
        <button role="tab" aria-selected="true">Owned</button>
      </div>
      <div role="tablist" data-custom="generic">
        <button role="tab" aria-selected="true">Generic</button>
      </div>
    `;

    const wbTab = root.querySelector('.ant-tabs-tab');
    expect(findMatchingSlidingSurface(wbTab)?.rule.id).toBe('workbench-main-tabs');

    const toolbarBtn = root.querySelector('.gn-titlebar-toolbar button');
    expect(findMatchingSlidingSurface(toolbarBtn)?.rule.id).toBe('titlebar-feature-toolbar');

    const ownedTab = root.querySelector('[data-has-sliding-indicator="true"] button');
    expect(findMatchingSlidingSurface(ownedTab)).toBeNull();

    const genericTab = root.querySelector('[data-custom="generic"] button');
    expect(findMatchingSlidingSurface(genericTab)?.rule.id).toBe('generic-aria-or-opt-in-surface');
  });

  it('launches GPU WAAPI flight and directional tabpanel glide on user click', () => {
    root.innerHTML = `
      <div class="ant-tabs">
        <div class="ant-tabs-nav">
          <div class="ant-tabs-nav-wrap">
            <div class="ant-tabs-nav-list">
              <div class="ant-tabs-tab ant-tabs-tab-active" data-tab="1">Tab 1</div>
              <div class="ant-tabs-tab" data-tab="2">Tab 2</div>
            </div>
          </div>
        </div>
        <div class="ant-tabs-content-holder">
          <div class="ant-tabs-content">
            <div class="ant-tabs-tabpane ant-tabs-tabpane-active" data-panel="2">Panel 2</div>
          </div>
        </div>
      </div>
    `;

    const navList = root.querySelector('.ant-tabs-nav-list') as HTMLElement;
    const tab1 = root.querySelector('[data-tab="1"]') as HTMLElement;
    const tab2 = root.querySelector('[data-tab="2"]') as HTMLElement;

    vi.spyOn(navList, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 400, 36));
    vi.spyOn(tab1, 'getBoundingClientRect').mockReturnValue(makeRect(10, 0, 120, 36));
    vi.spyOn(tab2, 'getBoundingClientRect').mockReturnValue(makeRect(140, 0, 120, 36));

    const animateSpy = vi.fn().mockImplementation(() => ({
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
    }));
    HTMLElement.prototype.animate = animateSpy as unknown as typeof HTMLElement.prototype.animate;

    uninstall = installSlidingSurfaceEngine(document);

    tab2.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    tab1.classList.remove('ant-tabs-tab-active');
    tab2.classList.add('ant-tabs-tab-active');
    tab2.dispatchEvent(new Event('click', { bubbles: true }));

    // Expect wash + bar + directional panel animations (3 calls).
    expect(animateSpy).toHaveBeenCalledTimes(3);
    expect(document.getElementById('gn-glide-flight-layer')).not.toBeNull();
  });

  it('glides automatically on programmatic/keyboard active-state mutation without clicks', async () => {
    root.innerHTML = `
      <div class="gn-v2-main-tabs">
        <div class="ant-tabs-nav">
          <div class="ant-tabs-nav-list">
            <div class="ant-tabs-tab ant-tabs-tab-active" data-tab="1">Settings</div>
            <div class="ant-tabs-tab" data-tab="2">Driver</div>
          </div>
        </div>
      </div>
    `;

    const navList = root.querySelector('.ant-tabs-nav-list') as HTMLElement;
    const tab1 = root.querySelector('[data-tab="1"]') as HTMLElement;
    const tab2 = root.querySelector('[data-tab="2"]') as HTMLElement;

    vi.spyOn(navList, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 400, 36));
    vi.spyOn(tab1, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 160, 36));
    vi.spyOn(tab2, 'getBoundingClientRect').mockReturnValue(makeRect(164, 0, 160, 36));

    const animateSpy = vi.fn().mockImplementation(() => ({
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
    }));
    HTMLElement.prototype.animate = animateSpy as unknown as typeof HTMLElement.prototype.animate;

    uninstall = installSlidingSurfaceEngine(document);

    tab1.classList.remove('ant-tabs-tab-active');
    tab2.classList.add('ant-tabs-tab-active');
    await Promise.resolve();

    expect(animateSpy).toHaveBeenCalledTimes(2);
  });

  it('does nothing when motion level is reduced or low-spec mode is active', () => {
    document.body.dataset.motionLevel = 'reduced';
    root.innerHTML = `
      <div role="tablist">
        <button role="tab" aria-selected="true" data-k="a">A</button>
        <button role="tab" aria-selected="false" data-k="b">B</button>
      </div>
    `;
    const btnA = root.querySelector('[data-k="a"]') as HTMLElement;
    const btnB = root.querySelector('[data-k="b"]') as HTMLElement;
    vi.spyOn(btnA, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 80, 30));
    vi.spyOn(btnB, 'getBoundingClientRect').mockReturnValue(makeRect(90, 0, 80, 30));

    const animateSpy = vi.fn();
    HTMLElement.prototype.animate = animateSpy as unknown as typeof HTMLElement.prototype.animate;

    uninstall = installSlidingSurfaceEngine(document);
    btnB.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    btnA.setAttribute('aria-selected', 'false');
    btnB.setAttribute('aria-selected', 'true');
    btnB.dispatchEvent(new Event('click', { bubbles: true }));

    expect(animateSpy).not.toHaveBeenCalled();
    expect(document.getElementById('gn-glide-flight-layer')).toBeNull();
  });
});
