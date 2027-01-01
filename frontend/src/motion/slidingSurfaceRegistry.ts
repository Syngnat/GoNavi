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
    id: 'redis-key-view-switch',
    containerSelector: '.gn-v2-redis-key-view-switch',
    activeSelector: '.gn-v2-redis-key-view-switch-btn.is-active',
    edge: 'pill',
    maxDistancePx: 260,
  },
  {
    id: 'redis-layout-switch',
    containerSelector: '.gn-v2-redis-layout-switch',
    activeSelector: '.gn-v2-redis-layout-switch-btn.is-active',
    edge: 'pill',
    maxDistancePx: 260,
  },
  {
    id: 'redis-inspector-view-mode',
    containerSelector: '.gn-v2-redis-segmented',
    activeSelector: '.gn-v2-redis-segmented-btn.is-active',
    edge: 'pill',
    maxDistancePx: 420,
  },
  {
    id: 'redis-key-explorer-tree',
    containerSelector: '.gn-v2-redis-tree-shell .ant-tree-list-holder-inner',
    activeSelector: '.ant-tree-treenode.ant-tree-treenode-selected',
    edge: 'left',
    maxDistancePx: 520,
  },
  {
    id: 'redis-monitor-tabs',
    containerSelector: '.gn-v2-redis-monitor-tabs',
    activeSelector: '.gn-v2-redis-monitor-tab.is-active',
    edge: 'bottom',
    maxDistancePx: 900,
    animateContentPanel: false,
  },
  {
    id: 'redis-monitor-interval',
    containerSelector: '.gn-v2-redis-monitor-interval',
    activeSelector: '.gn-v2-redis-monitor-seg-btn.is-active',
    edge: 'pill',
    maxDistancePx: 260,
  },
  {
    id: 'redis-monitor-cpu-mode',
    containerSelector: '.gn-v2-redis-monitor-cpu-mode',
    activeSelector: '.gn-v2-redis-monitor-seg-btn.is-active',
    edge: 'pill',
    maxDistancePx: 260,
  },
  {
    id: 'redis-monitor-info-cats',
    containerSelector: '.gn-v2-redis-monitor-info-cats',
    activeSelector: '.gn-v2-redis-monitor-seg-btn.is-active',
    edge: 'pill',
    maxDistancePx: 880,
  },
  {
    id: 'redis-monitor-seg-group',
    containerSelector: '.gn-v2-redis-monitor-seg-group',
    activeSelector: '.gn-v2-redis-monitor-seg-btn.is-active',
    edge: 'pill',
    maxDistancePx: 420,
  },
  {
    id: 'cloud-backup-provider-switch',
    containerSelector: '.gn-v2-cloud-backup-provider-switch',
    activeSelector: '.gn-v2-cloud-backup-switch-btn.is-active',
    edge: 'pill',
    maxDistancePx: 360,
  },
  {
    id: 'cloud-backup-proxy-switch',
    containerSelector: '.gn-v2-cloud-backup-proxy-switch',
    activeSelector: '.gn-v2-cloud-backup-switch-btn.is-active',
    edge: 'pill',
    maxDistancePx: 360,
  },
  {
    id: 'cloud-backup-s3-addressing-switch',
    containerSelector: '.gn-v2-cloud-backup-s3-addressing-switch',
    activeSelector: '.gn-v2-cloud-backup-switch-btn.is-active',
    edge: 'pill',
    maxDistancePx: 420,
  },
  {
    id: 'driver-manager-filter-bar',
    containerSelector: '.driver-manager-filterbar',
    activeSelector: '.driver-manager-filter-chip.is-active',
    edge: 'pill',
    maxDistancePx: 420,
  },
  {
    id: 'driver-manager-list',
    containerSelector: '.driver-manager-list',
    activeSelector: '.driver-manager-list-item.is-selected',
    edge: 'left',
    maxDistancePx: 640,
  },
  {
    id: 'user-management-principal-list',
    containerSelector: '.gn-user-mgmt-list-items',
    activeSelector: '.gn-user-mgmt-list-item.is-selected',
    edge: 'left',
    maxDistancePx: 640,
    animateContentPanel: false,
  },
  {
    id: 'session-workbench-quick-slices',
    containerSelector: '.gn-session-slice-group',
    activeSelector: '.gn-session-slice-item.is-active',
    edge: 'pill',
    maxDistancePx: 720,
    animateContentPanel: false,
  },
  {
    id: 'about-update-channel-switch',
    containerSelector: '.gn-v2-about-channel-switch',
    activeSelector: '.gn-v2-about-channel-btn.is-active',
    edge: 'pill',
    maxDistancePx: 320,
    animateContentPanel: false,
  },
  {
    id: 'ai-provider-editor-mode-switch',
    containerSelector: '.gonavi-ai-editor-mode-switch',
    activeSelector: '.gonavi-ai-editor-mode-btn.is-active',
    edge: 'pill',
    maxDistancePx: 380,
    animateContentPanel: false,
  },
  {
    id: 'ai-provider-model-view-switch',
    containerSelector: '.gonavi-ai-model-view-switch',
    activeSelector: '.gonavi-ai-model-view-btn.is-active',
    edge: 'pill',
    maxDistancePx: 420,
    animateContentPanel: false,
  },
  {
    id: 'ai-provider-context-window-switch',
    containerSelector: '.gonavi-ai-context-tier-switch',
    activeSelector: '.gonavi-ai-context-tier-btn.is-active',
    edge: 'pill',
    maxDistancePx: 560,
    animateContentPanel: false,
  },
  {
    id: 'plugin-provider-context-tier-switch',
    containerSelector: '.gn-plugin-context-tier-switch',
    activeSelector: '.gn-context-chip.is-on',
    edge: 'pill',
    maxDistancePx: 560,
    animateContentPanel: false,
  },
  {
    id: 'plugin-provider-api-format-switch',
    containerSelector: '.gn-plugin-api-format-switch',
    activeSelector: '.gn-plugin-format-btn.is-active',
    edge: 'pill',
    maxDistancePx: 420,
    animateContentPanel: false,
  },
  {
    id: 'plugin-hub-mode-switch',
    containerSelector: '.gn-plugin-hub-mode-switch',
    activeSelector: '.gn-plugin-hub-mode-btn[data-active="true"]',
    edge: 'pill',
    maxDistancePx: 360,
    animateContentPanel: false,
  },
  {
    id: 'plugin-hub-capsules',
    containerSelector: '.gn-plugin-hub-capsules',
    activeSelector: '.gn-plugin-hub-capsule[data-active="true"]',
    edge: 'pill',
    maxDistancePx: 640,
    animateContentPanel: false,
  },
  {
    id: 'plugin-hub-detail-tabs',
    containerSelector: '.gn-plugin-hub-detail-tabs',
    activeSelector: '.gn-plugin-hub-detail-tab[data-active="true"]',
    edge: 'bottom',
    maxDistancePx: 640,
    animateContentPanel: false,
  },
  {
    id: 'plugin-hub-master-list',
    containerSelector: '.gn-plugin-hub-list',
    activeSelector: '.gn-plugin-hub-row.is-active',
    edge: 'left',
    maxDistancePx: 680,
    animateContentPanel: false,
  },
  {
    id: 'data-grid-column-filter-source-switch',
    containerSelector: '.gn-col-filter-source-switch',
    activeSelector: '.gn-col-filter-source-btn.is-active',
    edge: 'pill',
    maxDistancePx: 260,
    animateContentPanel: false,
  },
  {
    id: 'data-grid-column-filter-selection-mode',
    containerSelector: '.gn-col-filter-selection-mode',
    activeSelector: '.gn-col-filter-selection-mode-btn[aria-pressed="true"]',
    edge: 'pill',
    maxDistancePx: 220,
    animateContentPanel: false,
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

export const SLIDING_CONTAINER_UNION_SELECTOR: string = SLIDING_SURFACE_RULES
  .map((rule) => rule.containerSelector)
  .join(', ');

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

export interface FindSlidingSurfaceOptions {
  /** Skip layout-reading ink-bar checks during MutationObserver microtasks; re-checked in rAF flush. */
  deferGeometryChecks?: boolean;
}

/** Containers that already render their own dedicated sliding thumb/pill are skipped. */
export function shouldSkipContainerForFlight(
  container: HTMLElement,
  options?: FindSlidingSurfaceOptions,
): boolean {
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
  // so two bottom bars never double-animate simultaneously. Deferred during MutationObserver microtasks
  // to avoid synchronous style/layout flushes; re-checked inside the rAF flush.
  if (!options?.deferGeometryChecks && container.classList.contains('ant-tabs-nav-list')) {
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

export function findMatchingSlidingSurface(
  target: EventTarget | Node | null,
  options?: FindSlidingSurfaceOptions,
): MatchedSlidingSurface | null {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!el) {
    return null;
  }
  // Single ancestor walk fast-reject: ~99% of body class mutations exit immediately here.
  const container = el.closest<HTMLElement>(SLIDING_CONTAINER_UNION_SELECTOR);
  if (!container) {
    return null;
  }
  if (shouldSkipContainerForFlight(container, options)) {
    return null;
  }
  for (const rule of SLIDING_SURFACE_RULES) {
    if (container.matches(rule.containerSelector)) {
      return { container, rule };
    }
  }
  return null;
}
