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

  it('matches dedicated Redis workbench sliding surfaces for switches and key tree', () => {
    root.innerHTML = `
      <div class="gn-v2-redis-key-view-switch">
        <button class="gn-v2-redis-key-view-switch-btn is-active">Tree</button>
      </div>
      <div class="gn-v2-redis-layout-switch">
        <button class="gn-v2-redis-layout-switch-btn is-active">Split</button>
      </div>
      <div class="gn-v2-redis-segmented">
        <button class="gn-v2-redis-segmented-btn is-active">Auto</button>
      </div>
      <div class="gn-v2-redis-tree-shell">
        <div class="ant-tree-list-holder-inner">
          <div class="ant-tree-treenode ant-tree-treenode-selected"><span>Dialog:L66666</span></div>
        </div>
      </div>
      <div class="gn-v2-about-channel-switch">
        <button class="gn-v2-about-channel-btn is-active">dev</button>
      </div>
    `;

    expect(findMatchingSlidingSurface(root.querySelector('.gn-v2-about-channel-btn'))?.rule).toMatchObject({
      id: 'about-update-channel-switch',
      edge: 'pill',
    });

    expect(findMatchingSlidingSurface(root.querySelector('.gn-v2-redis-key-view-switch-btn'))?.rule).toMatchObject({
      id: 'redis-key-view-switch',
      edge: 'pill',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-v2-redis-layout-switch-btn'))?.rule).toMatchObject({
      id: 'redis-layout-switch',
      edge: 'pill',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-v2-redis-segmented-btn'))?.rule).toMatchObject({
      id: 'redis-inspector-view-mode',
      edge: 'pill',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.ant-tree-treenode span'))?.rule).toMatchObject({
      id: 'redis-key-explorer-tree',
      edge: 'left',
    });

    root.innerHTML = `
      <div class="gn-v2-redis-monitor-tabs">
        <button class="gn-v2-redis-monitor-tab is-active">Overview</button>
      </div>
      <div class="gn-v2-redis-monitor-interval">
        <button class="gn-v2-redis-monitor-seg-btn is-active">2s</button>
      </div>
      <div class="gn-v2-redis-monitor-info-cats">
        <button class="gn-v2-redis-monitor-seg-btn is-active">All</button>
      </div>
    `;

    expect(findMatchingSlidingSurface(root.querySelector('.gn-v2-redis-monitor-tab'))?.rule).toMatchObject({
      id: 'redis-monitor-tabs',
      edge: 'bottom',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-v2-redis-monitor-interval button'))?.rule).toMatchObject({
      id: 'redis-monitor-interval',
      edge: 'pill',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-v2-redis-monitor-info-cats button'))?.rule).toMatchObject({
      id: 'redis-monitor-info-cats',
      edge: 'pill',
    });

    root.innerHTML = `
      <div class="gn-v2-cloud-backup-provider-switch">
        <button class="gn-v2-cloud-backup-switch-btn is-active">WebDAV</button>
      </div>
      <div class="gn-v2-cloud-backup-proxy-switch">
        <button class="gn-v2-cloud-backup-switch-btn is-active">Direct</button>
      </div>
      <div class="gn-v2-cloud-backup-s3-addressing-switch">
        <button class="gn-v2-cloud-backup-switch-btn is-active">Auto</button>
      </div>
    `;

    expect(findMatchingSlidingSurface(root.querySelector('.gn-v2-cloud-backup-provider-switch button'))?.rule).toMatchObject({
      id: 'cloud-backup-provider-switch',
      edge: 'pill',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-v2-cloud-backup-proxy-switch button'))?.rule).toMatchObject({
      id: 'cloud-backup-proxy-switch',
      edge: 'pill',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-v2-cloud-backup-s3-addressing-switch button'))?.rule).toMatchObject({
      id: 'cloud-backup-s3-addressing-switch',
      edge: 'pill',
    });

    root.innerHTML = `
      <div class="driver-manager-filterbar">
        <button class="driver-manager-filter-chip is-active">All</button>
      </div>
      <div class="driver-manager-list">
        <button class="driver-manager-list-item is-selected">Hive</button>
      </div>
    `;

    expect(findMatchingSlidingSurface(root.querySelector('.driver-manager-filter-chip'))?.rule).toMatchObject({
      id: 'driver-manager-filter-bar',
      edge: 'pill',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.driver-manager-list-item'))?.rule).toMatchObject({
      id: 'driver-manager-list',
      edge: 'left',
    });

    root.innerHTML = `
      <div class="gn-user-mgmt-list-items" role="listbox">
        <div class="gn-user-mgmt-list-item is-selected" role="option" aria-selected="true">root@localhost</div>
      </div>
    `;
    expect(findMatchingSlidingSurface(root.querySelector('.gn-user-mgmt-list-item'))?.rule).toMatchObject({
      id: 'user-management-principal-list',
      edge: 'left',
      animateContentPanel: false,
    });

    root.innerHTML = `
      <div class="gn-session-slice-group">
        <div class="gn-session-slice-item is-active"><button class="gn-session-slice-btn">All</button></div>
      </div>
      <div class="gonavi-ai-editor-mode-switch" role="radiogroup">
        <button class="gonavi-ai-editor-mode-btn is-active" role="radio" aria-checked="true">API Key</button>
      </div>
      <div class="gonavi-ai-model-view-switch" role="tablist">
        <button class="gonavi-ai-model-view-btn is-active" role="tab" aria-selected="true">All</button>
      </div>
      <div class="gonavi-ai-context-tier-switch" role="radiogroup">
        <button class="gonavi-ai-context-tier-btn is-active" role="radio" aria-checked="true">1M</button>
      </div>
      <div class="gn-plugin-context-tier-switch" role="radiogroup">
        <button class="gn-context-chip is-on" role="radio" aria-checked="true">1M</button>
      </div>
      <div class="gn-plugin-api-format-switch" role="radiogroup">
        <button class="gn-plugin-format-btn is-active" role="radio" aria-checked="true">OpenAI Responses</button>
      </div>
      <div class="gn-col-filter-source-switch" role="tablist">
        <button class="gn-col-filter-source-btn is-active" role="tab" aria-selected="true">Current</button>
      </div>
      <div class="gn-col-filter-selection-mode" role="group">
        <button class="gn-col-filter-selection-mode-btn" aria-pressed="true">Include</button>
      </div>
    `;
    expect(findMatchingSlidingSurface(root.querySelector('.gn-session-slice-btn'))?.rule).toMatchObject({
      id: 'session-workbench-quick-slices',
      edge: 'pill',
      animateContentPanel: false,
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gonavi-ai-editor-mode-btn'))?.rule).toMatchObject({
      id: 'ai-provider-editor-mode-switch',
      edge: 'pill',
      animateContentPanel: false,
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gonavi-ai-model-view-btn'))?.rule).toMatchObject({
      id: 'ai-provider-model-view-switch',
      edge: 'pill',
      animateContentPanel: false,
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gonavi-ai-context-tier-btn'))?.rule).toMatchObject({
      id: 'ai-provider-context-window-switch',
      edge: 'pill',
      animateContentPanel: false,
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-plugin-context-tier-switch .gn-context-chip'))?.rule).toMatchObject({
      id: 'plugin-provider-context-tier-switch',
      edge: 'pill',
      animateContentPanel: false,
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-plugin-api-format-switch .gn-plugin-format-btn'))?.rule).toMatchObject({
      id: 'plugin-provider-api-format-switch',
      edge: 'pill',
      animateContentPanel: false,
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-col-filter-source-switch .gn-col-filter-source-btn'))?.rule).toMatchObject({
      id: 'data-grid-column-filter-source-switch',
      edge: 'pill',
      animateContentPanel: false,
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-col-filter-selection-mode .gn-col-filter-selection-mode-btn'))?.rule).toMatchObject({
      id: 'data-grid-column-filter-selection-mode',
      edge: 'pill',
      animateContentPanel: false,
    });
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

    // Expect compositor-only wash + bar + directional panel animations (no layout width/height keyframes).
    expect(animateSpy).toHaveBeenCalledTimes(3);
    const washKeyframes = animateSpy.mock.calls[0][0] as Array<Record<string, unknown>>;
    const barKeyframes = animateSpy.mock.calls[1][0] as Array<Record<string, unknown>>;
    for (const frame of [...washKeyframes, ...barKeyframes]) {
      expect(frame).not.toHaveProperty('width');
      expect(frame).not.toHaveProperty('height');
      expect(typeof frame.transform).toBe('string');
      expect(String(frame.transform)).toContain('scaleX(');
      expect(String(frame.transform)).toContain('scaleY(');
    }
    const panelKeyframes = animateSpy.mock.calls[2][0] as Array<Record<string, unknown>>;
    expect(panelKeyframes[0].transform).toBe('translate3d(14px, 0px, 0)');
    expect(panelKeyframes[1].transform).toBe('none');
    expect(document.getElementById('gn-glide-flight-layer')).not.toBeNull();

    // First ref-counted release keeps engine alive; second tears down and cancels wash, bar, and panel animations.
    release1();
    expect(document.getElementById('gn-glide-flight-layer')).not.toBeNull();

    // Queue a pending rAF then release final mount to assert cancelAnimationFrame + flight & panel cleanup.
    tab1.dispatchEvent(new Event('click', { bubbles: true }));
    release2();
    expect(cancelRafSpy).toHaveBeenCalled();
    expect(createdAnims[0].cancel).toHaveBeenCalled();
    expect(createdAnims[1].cancel).toHaveBeenCalled();
    expect(createdAnims[2].cancel).toHaveBeenCalled();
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

  it('never animates an enclosing workbench ant-tabs-tabpane when switching options in an embedded listbox', () => {
    root.innerHTML = `
      <div class="ant-tabs gn-v2-main-tabs">
        <div class="ant-tabs-content-holder">
          <div class="ant-tabs-content">
            <div class="ant-tabs-tabpane ant-tabs-tabpane-active" data-outer-pane="true">
              <div role="listbox" class="custom-embedded-listbox">
                <div role="option" aria-selected="true" data-opt="1">User A</div>
                <div role="option" aria-selected="false" data-opt="2">User B</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    const outerPane = root.querySelector('[data-outer-pane="true"]') as HTMLElement;
    const listbox = root.querySelector('.custom-embedded-listbox') as HTMLElement;
    const opt1 = root.querySelector('[data-opt="1"]') as HTMLElement;
    const opt2 = root.querySelector('[data-opt="2"]') as HTMLElement;
    vi.spyOn(listbox, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 260, 200));
    vi.spyOn(opt1, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 240, 34));
    vi.spyOn(opt2, 'getBoundingClientRect').mockReturnValue(makeRect(0, 40, 240, 34));

    const outerPaneAnimateSpy = vi.fn();
    outerPane.animate = outerPaneAnimateSpy as unknown as typeof HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn().mockImplementation(() => ({
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
    })) as unknown as typeof HTMLElement.prototype.animate;

    uninstallFns.push(installSlidingSurfaceEngine(document));

    opt2.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    flushRaf();
    opt1.setAttribute('aria-selected', 'false');
    opt2.setAttribute('aria-selected', 'true');
    opt2.dispatchEvent(new Event('click', { bubbles: true }));
    flushRaf();

    expect(outerPaneAnimateSpy).not.toHaveBeenCalled();
  });

  it('cancels prior directional panel animation on rapid tab switches and skips layout reads when active selection is unchanged', async () => {
    root.innerHTML = `
      <div class="ant-tabs">
        <div class="ant-tabs-nav">
          <div class="ant-tabs-nav-wrap">
            <div class="ant-tabs-nav-list">
              <div class="ant-tabs-tab ant-tabs-tab-active" data-tab="1">Tab 1</div>
              <div class="ant-tabs-tab" data-tab="2">Tab 2</div>
              <div class="ant-tabs-tab" data-tab="3">Tab 3</div>
            </div>
          </div>
        </div>
        <div class="ant-tabs-content-holder">
          <div class="ant-tabs-content">
            <div class="ant-tabs-tabpane ant-tabs-tabpane-active" data-panel="shared">Shared Panel</div>
          </div>
        </div>
      </div>
      <div class="gn-v2-redis-tree-shell">
        <div class="ant-tree-list-holder-inner">
          <div class="ant-tree-treenode ant-tree-treenode-selected" data-node="selected">Selected</div>
          <div class="ant-tree-treenode" data-node="hover">Hover Row</div>
        </div>
      </div>
    `;

    const navList = root.querySelector('.ant-tabs-nav-list') as HTMLElement;
    const tab1 = root.querySelector('[data-tab="1"]') as HTMLElement;
    const tab2 = root.querySelector('[data-tab="2"]') as HTMLElement;
    const tab3 = root.querySelector('[data-tab="3"]') as HTMLElement;
    const sharedPanel = root.querySelector('[data-panel="shared"]') as HTMLElement;
    const selectedNode = root.querySelector('[data-node="selected"]') as HTMLElement;
    const hoverNode = root.querySelector('[data-node="hover"]') as HTMLElement;

    vi.spyOn(navList, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 420, 36));
    vi.spyOn(tab1, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 120, 36));
    vi.spyOn(tab2, 'getBoundingClientRect').mockReturnValue(makeRect(130, 0, 120, 36));
    vi.spyOn(tab3, 'getBoundingClientRect').mockReturnValue(makeRect(260, 0, 120, 36));
    const selectedRectSpy = vi.spyOn(selectedNode, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 220, 28));

    const panelAnims: MockAnimation[] = [];
    sharedPanel.animate = vi.fn().mockImplementation(() => {
      const anim: MockAnimation = { cancel: vi.fn(), onfinish: null, oncancel: null };
      panelAnims.push(anim);
      return anim;
    }) as unknown as typeof HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn().mockImplementation(() => ({
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
    })) as unknown as typeof HTMLElement.prototype.animate;

    uninstallFns.push(installSlidingSurfaceEngine(document));

    // Rapid switch 1 -> 2 -> 3 cancels the first panel animation before starting the second.
    tab1.classList.remove('ant-tabs-tab-active');
    tab2.classList.add('ant-tabs-tab-active');
    tab2.dispatchEvent(new Event('click', { bubbles: true }));
    flushRaf();
    expect(panelAnims).toHaveLength(1);

    tab2.classList.remove('ant-tabs-tab-active');
    tab3.classList.add('ant-tabs-tab-active');
    tab3.dispatchEvent(new Event('click', { bubbles: true }));
    flushRaf();
    expect(panelAnims).toHaveLength(2);
    expect(panelAnims[0].cancel).toHaveBeenCalledTimes(1);

    // Non-selection class churn inside redis-key-explorer-tree must not trigger getBoundingClientRect on selected node.
    selectedRectSpy.mockClear();
    hoverNode.classList.add('ant-tree-treenode-hover');
    hoverNode.classList.remove('ant-tree-treenode-hover');
    await Promise.resolve();
    flushRaf();
    expect(selectedRectSpy).not.toHaveBeenCalled();
  });

  it('defers ant-tabs-ink-bar geometry checks out of MutationObserver into rAF flush', async () => {
    root.innerHTML = `
      <div class="ant-tabs">
        <div class="ant-tabs-nav">
          <div class="ant-tabs-nav-list">
            <div class="ant-tabs-tab ant-tabs-tab-active" data-tab="a">A</div>
            <div class="ant-tabs-tab" data-tab="b">B</div>
            <div class="ant-tabs-ink-bar" style="display: block; visibility: visible;"></div>
          </div>
        </div>
      </div>
    `;
    const tabB = root.querySelector('[data-tab="b"]') as HTMLElement;
    const inkBar = root.querySelector('.ant-tabs-ink-bar') as HTMLElement;
    const inkRectSpy = vi.spyOn(inkBar, 'getBoundingClientRect').mockReturnValue(makeRect(0, 34, 80, 2));

    uninstallFns.push(installSlidingSurfaceEngine(document));
    inkRectSpy.mockClear();

    // Mutate class inside ant-tabs-nav-list; MutationObserver microtask must NOT read inkBar geometry.
    tabB.classList.add('ant-tabs-tab-hover');
    await Promise.resolve();
    expect(inkRectSpy).not.toHaveBeenCalled();

    // Geometry check runs cleanly during the batched rAF flush.
    flushRaf();
    expect(inkRectSpy).toHaveBeenCalledTimes(1);
  });

  it('matches Scheme C Plugin Hub sliding surfaces (mode switch, capsules, detail tabs, master list)', () => {
    root.innerHTML = `
      <div class="gn-plugin-hub-mode-switch">
        <button class="gn-plugin-hub-mode-btn" data-active="true">Market</button>
      </div>
      <div class="gn-plugin-hub-capsules">
        <button class="gn-plugin-hub-capsule" data-active="true">All</button>
      </div>
      <div class="gn-plugin-hub-detail-tabs">
        <button class="gn-plugin-hub-detail-tab" data-active="true">Overview</button>
      </div>
      <div class="gn-plugin-hub-list">
        <button class="gn-plugin-hub-row is-active">A6API</button>
      </div>
    `;

    expect(findMatchingSlidingSurface(root.querySelector('.gn-plugin-hub-mode-btn'))?.rule).toMatchObject({
      id: 'plugin-hub-mode-switch',
      edge: 'pill',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-plugin-hub-capsule'))?.rule).toMatchObject({
      id: 'plugin-hub-capsules',
      edge: 'pill',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-plugin-hub-detail-tab'))?.rule).toMatchObject({
      id: 'plugin-hub-detail-tabs',
      edge: 'bottom',
    });
    expect(findMatchingSlidingSurface(root.querySelector('.gn-plugin-hub-row'))?.rule).toMatchObject({
      id: 'plugin-hub-master-list',
      edge: 'left',
    });
  });
});
