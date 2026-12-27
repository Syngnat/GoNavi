export type SlidingSurfaceEdge = 'top' | 'bottom' | 'left' | 'pill' | 'auto';

export interface SlidingSurfaceRule {
  id: string;
  containerSelector: string;
  activeSelector: string;
  edge: SlidingSurfaceEdge;
  maxDistancePx?: number;
  animateContentPanel?: boolean;
}

/**
 * Single declarative registry of interactive selection surfaces across GoNavi
 * (host workbench, AntD primitives, toolbars, trees, rails, settings, and plugins).
 * Any future surface using AntD Tabs/Menu/Radio, WAI-ARIA tablist/radiogroup/listbox,
 * or `[data-gn-glide-surface]` automatically inherits gliding selection transitions.
 */
export const SLIDING_SURFACE_RULES: readonly SlidingSurfaceRule[] = [
  {
    id: 'workbench-main-tabs',
    containerSelector: '.gn-v2-main-tabs > .ant-tabs-nav .ant-tabs-nav-list',
    activeSelector: '.ant-tabs-tab-active',
    edge: 'top',
    maxDistancePx: 1400,
    animateContentPanel: false,
  },
  {
    id: 'antd-tabs',
    containerSelector: '.ant-tabs-nav-list',
    activeSelector: '.ant-tabs-tab-active',
    edge: 'bottom',
    maxDistancePx: 1200,
    animateContentPanel: true,
  },
  {
    id: 'titlebar-feature-toolbar',
    containerSelector: '.gn-titlebar-toolbar',
    activeSelector: '[data-titlebar-toolbar-item-active="true"], .gn-titlebar-toolbar-item-active',
    edge: 'bottom',
    maxDistancePx: 1200,
  },
  {
    id: 'titlebar-inline-actions',
    containerSelector: '.gonavi-titlebar-leading',
    activeSelector: '[data-titlebar-toolbar-item-active="true"], .is-active',
    edge: 'bottom',
    maxDistancePx: 900,
  },
  {
    id: 'sidebar-connection-rail',
    containerSelector: '.gn-v2-rail-items',
    activeSelector: '.gn-v2-rail-item.is-active',
    edge: 'left',
    maxDistancePx: 700,
  },
  {
    id: 'sidebar-explorer-tree',
    containerSelector: '.gn-v2-explorer-tree-shell .ant-tree-list-holder-inner',
    activeSelector: '.ant-tree-node-content-wrapper.ant-tree-node-selected',
    edge: 'left',
    maxDistancePx: 520,
  },
  {
    id: 'antd-menu',
    containerSelector: '.ant-menu',
    activeSelector: '.ant-menu-item-selected',
    edge: 'auto',
    maxDistancePx: 800,
  },
  {
    id: 'antd-radio-group',
    containerSelector: '.ant-radio-group',
    activeSelector: '.ant-radio-button-wrapper-checked',
    edge: 'pill',
    maxDistancePx: 800,
  },
  {
    id: 'mcp-filter-pills',
    containerSelector: '.gonavi-ai-mcp-filter-pills',
    activeSelector: '.gonavi-ai-mcp-filter-pill.is-active',
    edge: 'pill',
    maxDistancePx: 720,
  },
  {
    id: 'language-settings-list',
    containerSelector: '.gonavi-language-list',
    activeSelector: '.gonavi-language-option.is-selected',
    edge: 'left',
    maxDistancePx: 600,
  },
  {
    id: 'plugin-view-dock-tabs',
    containerSelector: '.gn-plugin-view-dock-tabs',
    activeSelector: '.gn-plugin-view-dock-tab.is-active',
    edge: 'bottom',
    maxDistancePx: 900,
  },
  {
    id: 'ai-session-list',
    containerSelector: '.ai-session-list, .gonavi-ai-session-list',
    activeSelector: '.is-active, [aria-selected="true"]',
    edge: 'left',
    maxDistancePx: 640,
  },
  {
    id: 'generic-aria-or-opt-in-surface',
    containerSelector: '[data-gn-glide-surface], [role="tablist"], [role="radiogroup"], [role="listbox"]',
    activeSelector: '[aria-selected="true"], [aria-checked="true"], [aria-pressed="true"], [aria-current="page"], [data-active="true"], .is-active, .is-selected',
    edge: 'auto',
    maxDistancePx: 960,
    animateContentPanel: true,
  },
];

export const SLIDING_MUTATION_ATTRIBUTES: readonly string[] = [
  'class',
  'aria-selected',
  'aria-pressed',
  'aria-checked',
  'aria-current',
  'data-active',
  'data-selected',
  'data-state',
  'data-titlebar-toolbar-item-active',
];

/** Containers that already render their own dedicated sliding thumb/pill are skipped. */
export function shouldSkipContainerForFlight(container: HTMLElement): boolean {
  if (container.getAttribute('data-has-sliding-indicator') === 'true') {
    return true;
  }
  if (container.getAttribute('data-gn-glide-disabled') === 'true') {
    return true;
  }
  if (
    container.classList.contains('ant-segmented-group')
    || container.classList.contains('ant-segmented')
    || container.classList.contains('gn-segmented-switch')
  ) {
    return true;
  }
  // Skip AntD line-tab bars that already render a visible native .ant-tabs-ink-bar (e.g. Modal/Drawer tabs)
  // so two bottom bars never double-animate simultaneously.
  if (container.classList.contains('ant-tabs-nav-list')) {
    const inkBar = container.querySelector<HTMLElement>(':scope > .ant-tabs-ink-bar');
    if (inkBar && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(inkBar);
      if (style.display !== 'none' && style.visibility !== 'hidden' && inkBar.getBoundingClientRect().height > 0) {
        return true;
      }
    }
  }
  return Boolean(container.closest('.ant-segmented, .gn-segmented-switch'));
}

export interface MatchedSlidingSurface {
  container: HTMLElement;
  rule: SlidingSurfaceRule;
}

export function findMatchingSlidingSurface(target: EventTarget | Node | null): MatchedSlidingSurface | null {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!el) {
    return null;
  }
  for (const rule of SLIDING_SURFACE_RULES) {
    const container = el.closest<HTMLElement>(rule.containerSelector);
    if (!container) {
      continue;
    }
    if (shouldSkipContainerForFlight(container)) {
      return null;
    }
    return { container, rule };
  }
  return null;
}
