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

interface MockAnimation {
  cancel: ReturnType<typeof vi.fn>;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
}

describe('slidingSurfaceEngine & registry', () => {
  let root: HTMLDivElement;
  let uninstallFns: Array<() => void> = [];
  let originalRaf: typeof window.requestAnimationFrame;
  let originalCancelRaf: typeof window.cancelAnimationFrame;
  let originalAnimate: typeof HTMLElement.prototype.animate;
  let rafQueue: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let cancelRafSpy: ReturnType<typeof vi.fn>;

  const flushRaf = () => {
    const callbacks = Array.from(rafQueue.entries());
    rafQueue.clear();
    callbacks.forEach(([, cb]) => cb(performance.now()));
  };

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    document.body.dataset.motionLevel = 'fluid';
    document.body.classList.remove('gn-reduce-motion', 'gn-low-spec');

    originalRaf = window.requestAnimationFrame;
    originalCancelRaf = window.cancelAnimationFrame;
    originalAnimate = HTMLElement.prototype.animate;

    rafQueue = new Map();
    nextRafId = 1;
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    }) as typeof window.requestAnimationFrame;
    cancelRafSpy = vi.fn((id: number) => {
      rafQueue.delete(id);
    });
    window.cancelAnimationFrame = cancelRafSpy as unknown as typeof window.cancelAnimationFrame;
  });

  afterEach(() => {
    uninstallFns.forEach((fn) => fn());
    uninstallFns = [];
    root.remove();
    delete document.body.dataset.motionLevel;
    document.body.classList.remove('gn-reduce-motion', 'gn-low-spec');
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCancelRaf;
    HTMLElement.prototype.animate = originalAnimate;
    vi.restoreAllMocks();
  });

  it('matches workbench tabs, toolbars, and generic ARIA tablists while skipping dedicated pills', () => {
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

    expect(findMatchingSlidingSurface(root.querySelector('.ant-tabs-tab'))?.rule.id).toBe('workbench-main-tabs');
    expect(findMatchingSlidingSurface(root.querySelector('.gn-titlebar-toolbar button'))?.rule.id).toBe('titlebar-feature-toolbar');
    expect(findMatchingSlidingSurface(root.querySelector('[data-has-sliding-indicator="true"] button'))).toBeNull();
    expect(findMatchingSlidingSurface(root.querySelector('[data-custom="generic"] button'))?.rule.id).toBe('generic-aria-or-opt-in-surface');
  });

  it('launches GPU WAAPI flight with directional panel keyframes and cancels cleanly on teardown', () => {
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

    const createdAnims: MockAnimation[] = [];
    const animateSpy = vi.fn().mockImplementation(() => {
      const anim: MockAnimation = { cancel: vi.fn(), onfinish: null, oncancel: null };
      createdAnims.push(anim);
      return anim;
    });
    HTMLElement.prototype.animate = animateSpy as unknown as typeof HTMLElement.prototype.animate;

    const release1 = installSlidingSurfaceEngine(document);
    const release2 = installSlidingSurfaceEngine(document);
    uninstallFns.push(release1, release2);

    tab2.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    flushRaf();
    tab1.classList.remove('ant-tabs-tab-active');
    tab2.classList.add('ant-tabs-tab-active');
    tab2.dispatchEvent(new Event('click', { bubbles: true }));
    flushRaf();

    // Expect wash + bar + directional panel animations.
    expect(animateSpy).toHaveBeenCalledTimes(3);
    const panelKeyframes = animateSpy.mock.calls[2][0] as Array<Record<string, unknown>>;
    expect(panelKeyframes[0].transform).toBe('translate3d(14px, 0px, 0)');
    expect(panelKeyframes[1].transform).toBe('none');
    expect(document.getElementById('gn-glide-flight-layer')).not.toBeNull();

    // First ref-counted release keeps engine alive; second tears down and cancels running animations.
    release1();
    expect(document.getElementById('gn-glide-flight-layer')).not.toBeNull();

    // Queue a pending rAF then release final mount to assert cancelAnimationFrame + flight cleanup.
    tab1.dispatchEvent(new Event('click', { bubbles: true }));
    release2();
    expect(cancelRafSpy).toHaveBeenCalled();
    expect(createdAnims[0].cancel).toHaveBeenCalled();
    expect(createdAnims[1].cancel).toHaveBeenCalled();
    expect(document.getElementById('gn-glide-flight-layer')).toBeNull();
  });

  it('retargets cleanly mid-flight and skips flights when previous node was detached by virtualization', () => {
    root.innerHTML = `
      <div class="gn-v2-main-tabs">
        <div class="ant-tabs-nav">
          <div class="ant-tabs-nav-list">
            <div class="ant-tabs-tab ant-tabs-tab-active" data-tab="1">Tab 1</div>
            <div class="ant-tabs-tab" data-tab="2">Tab 2</div>
            <div class="ant-tabs-tab" data-tab="3">Tab 3</div>
          </div>
        </div>
      </div>
    `;
    const navList = root.querySelector('.ant-tabs-nav-list') as HTMLElement;
    const tab1 = root.querySelector('[data-tab="1"]') as HTMLElement;
    const tab2 = root.querySelector('[data-tab="2"]') as HTMLElement;
    const tab3 = root.querySelector('[data-tab="3"]') as HTMLElement;
    vi.spyOn(navList, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 520, 36));
    vi.spyOn(tab1, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 140, 36));
    vi.spyOn(tab2, 'getBoundingClientRect').mockReturnValue(makeRect(144, 0, 140, 36));
    vi.spyOn(tab3, 'getBoundingClientRect').mockReturnValue(makeRect(288, 0, 140, 36));

    const anims: MockAnimation[] = [];
    HTMLElement.prototype.animate = vi.fn().mockImplementation(() => {
      const anim: MockAnimation = { cancel: vi.fn(), onfinish: null, oncancel: null };
      anims.push(anim);
      return anim;
    }) as unknown as typeof HTMLElement.prototype.animate;

    uninstallFns.push(installSlidingSurfaceEngine(document));

    // Switch 1 -> 2
    tab1.classList.remove('ant-tabs-tab-active');
    tab2.classList.add('ant-tabs-tab-active');
    tab2.dispatchEvent(new Event('click', { bubbles: true }));
    flushRaf();
    expect(anims).toHaveLength(2);

    // Mid-flight rapid switch 2 -> 3 cancels prior flight animations cleanly
    tab2.classList.remove('ant-tabs-tab-active');
    tab3.classList.add('ant-tabs-tab-active');
    tab3.dispatchEvent(new Event('click', { bubbles: true }));
    flushRaf();
    expect(anims[0].cancel).toHaveBeenCalled();
    expect(anims[1].cancel).toHaveBeenCalled();
    expect(anims).toHaveLength(4);

    // Detach active tab3 (simulating virtualized off-screen unmount) then activate tab1 -> no bogus flight
    tab3.remove();
    tab1.classList.add('ant-tabs-tab-active');
    tab1.dispatchEvent(new Event('click', { bubbles: true }));
    flushRaf();
    expect(anims).toHaveLength(4);
  });

  it('does nothing under reduced motion, gn-reduce-motion, or gn-low-spec classes', () => {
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
    uninstallFns.push(installSlidingSurfaceEngine(document));

    for (const setup of [
      () => { document.body.dataset.motionLevel = 'reduced'; },
      () => { document.body.dataset.motionLevel = 'fluid'; document.body.classList.add('gn-reduce-motion'); },
      () => { document.body.classList.remove('gn-reduce-motion'); document.body.classList.add('gn-low-spec'); },
    ]) {
      setup();
      btnA.setAttribute('aria-selected', 'true');
      btnB.setAttribute('aria-selected', 'false');
      btnB.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      flushRaf();
      btnA.setAttribute('aria-selected', 'false');
      btnB.setAttribute('aria-selected', 'true');
      btnB.dispatchEvent(new Event('click', { bubbles: true }));
      flushRaf();
    }

    expect(animateSpy).not.toHaveBeenCalled();
    expect(document.getElementById('gn-glide-flight-layer')).toBeNull();
  });
});
