import { readEffectiveElementMotionLevel } from '../utils/motionRuntime';
import type { SlidingSurfaceEdge, SlidingSurfaceRule } from './slidingSurfaceRegistry';

export interface RectSnapshot {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: string;
}

export interface ActiveFlightHandle {
  clipEl: HTMLElement;
  washEl: HTMLElement;
  animations: Animation[];
  cleanup: () => void;
}

export const GLIDE_FLIGHT_LAYER_ID = 'gn-glide-flight-layer';

export function isMotionReducedForElement(el: HTMLElement): boolean {
  if (typeof document !== 'undefined' && document.body) {
    if (
      document.body.classList.contains('gn-reduce-motion')
      || document.body.classList.contains('gn-low-spec')
    ) {
      return true;
    }
  }
  return readEffectiveElementMotionLevel(el) === 'reduced';
}

export function readRectSnapshot(el: HTMLElement, cachedRadius?: string): RectSnapshot | null {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  if (cachedRadius) {
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      radius: cachedRadius,
    };
  }
  const computed = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
    ? window.getComputedStyle(el)
    : null;
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    radius: computed?.borderRadius && computed.borderRadius !== '0px' ? computed.borderRadius : '6px',
  };
}

function resolveFlightEdge(
  container: HTMLElement,
  fromRect: RectSnapshot,
  toRect: RectSnapshot,
  edge: SlidingSurfaceEdge,
): Exclude<SlidingSurfaceEdge, 'auto'> {
  if (edge !== 'auto') return edge;
  const orientation = container.getAttribute('aria-orientation');
  if (orientation === 'vertical') return 'left';
  if (orientation === 'horizontal') return 'bottom';
  if (container.classList.contains('ant-menu-horizontal')) return 'bottom';
  if (container.classList.contains('ant-menu-vertical') || container.classList.contains('ant-menu-inline')) {
    return 'left';
  }
  return Math.abs(toRect.top - fromRect.top) > Math.abs(toRect.left - fromRect.left) ? 'left' : 'bottom';
}

function resolveMotionTiming(container: HTMLElement): { duration: number; easing: string; barEasing: string } {
  if (readEffectiveElementMotionLevel(container) === 'snappy') {
    return {
      duration: 185,
      easing: 'cubic-bezier(0.2, 0, 0, 1)',
      barEasing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    };
  }
  return {
    duration: 380,
    easing: 'cubic-bezier(0.22, 0.88, 0.32, 1)',
    barEasing: 'cubic-bezier(0.24, 1.12, 0.36, 1)',
  };
}

function resolveBarMetrics(rect: RectSnapshot, edge: Exclude<SlidingSurfaceEdge, 'auto'>): RectSnapshot {
  if (edge === 'left') {
    const inset = Math.min(4, Math.floor(rect.height / 5));
    return {
      left: rect.left,
      top: rect.top + inset,
      width: 3,
      height: Math.max(8, rect.height - inset * 2),
      radius: '999px',
    };
  }
  if (edge === 'top') {
    return { left: rect.left + 4, top: rect.top, width: Math.max(12, rect.width - 8), height: 2.5, radius: '999px' };
  }
  if (edge === 'bottom') {
    return {
      left: rect.left + 4,
      top: rect.top + rect.height - 2.5,
      width: Math.max(12, rect.width - 8),
      height: 2.5,
      radius: '999px',
    };
  }
  return rect;
}

function ensureFlightLayer(doc: Document): HTMLElement {
  const existing = doc.getElementById(GLIDE_FLIGHT_LAYER_ID);
  if (existing) return existing;
  const layer = doc.createElement('div');
  layer.id = GLIDE_FLIGHT_LAYER_ID;
  layer.className = 'gn-glide-flight-layer';
  layer.setAttribute('aria-hidden', 'true');
  doc.body.appendChild(layer);
  return layer;
}

function createClipContainer(doc: Document, container: HTMLElement): {
  clipEl: HTMLElement;
  originLeft: number;
  originTop: number;
} {
  const clipEl = doc.createElement('div');
  clipEl.className = 'gn-glide-flight-clip';
  const clipParent = container.closest<HTMLElement>('.ant-tabs-nav-wrap') ?? container;
  const clipRect = clipParent.getBoundingClientRect();
  const originLeft = clipRect.width > 0 ? Math.max(0, clipRect.left - 4) : 0;
  const originTop = clipRect.height > 0 ? Math.max(0, clipRect.top - 4) : 0;
  if (clipRect.width > 0 && clipRect.height > 0) {
    clipEl.style.left = `${originLeft}px`;
    clipEl.style.top = `${originTop}px`;
    clipEl.style.width = `${clipRect.width + 8}px`;
    clipEl.style.height = `${clipRect.height + 8}px`;
  } else {
    clipEl.style.inset = '0';
  }
  return { clipEl, originLeft, originTop };
}

function buildFlightAnimations(
  doc: Document,
  clipEl: HTMLElement,
  originLeft: number,
  originTop: number,
  fromRect: RectSnapshot,
  toRect: RectSnapshot,
  edge: Exclude<SlidingSurfaceEdge, 'auto'>,
  duration: number,
  easing: string,
  barEasing: string,
): { washEl: HTMLElement; animations: Animation[] } {
  const washEl = doc.createElement('div');
  washEl.className = 'gn-glide-flight-wash';
  washEl.style.width = `${toRect.width}px`;
  washEl.style.height = `${toRect.height}px`;
  washEl.style.borderRadius = toRect.radius;
  washEl.style.willChange = 'transform, opacity';
  clipEl.appendChild(washEl);
  const animations: Animation[] = [];

  if (typeof washEl.animate === 'function') {
    const washScaleX = toRect.width > 0 ? fromRect.width / toRect.width : 1;
    const washScaleY = toRect.height > 0 ? fromRect.height / toRect.height : 1;
    const fromX = fromRect.left - originLeft;
    const fromY = fromRect.top - originTop;
    const toX = toRect.left - originLeft;
    const toY = toRect.top - originTop;
    animations.push(
      washEl.animate(
        [
          { transform: `translate3d(${fromX}px, ${fromY}px, 0) scaleX(${washScaleX}) scaleY(${washScaleY})`, opacity: 0.92 },
          { transform: `translate3d(${toX}px, ${toY}px, 0) scaleX(1) scaleY(1)`, opacity: 0.55, offset: 0.72 },
          { transform: `translate3d(${toX}px, ${toY}px, 0) scaleX(1) scaleY(1)`, opacity: 0 },
        ],
        { duration, easing, fill: 'forwards' },
      ),
    );
  }

  if (edge !== 'pill') {
    const barEl = doc.createElement('div');
    barEl.className = 'gn-glide-flight-bar';
    const fromBar = resolveBarMetrics(fromRect, edge);
    const toBar = resolveBarMetrics(toRect, edge);
    barEl.style.width = `${toBar.width}px`;
    barEl.style.height = `${toBar.height}px`;
    barEl.style.borderRadius = toBar.radius;
    barEl.style.willChange = 'transform, opacity';
    clipEl.appendChild(barEl);
    if (typeof barEl.animate === 'function') {
      const barScaleX = toBar.width > 0 ? fromBar.width / toBar.width : 1;
      const barScaleY = toBar.height > 0 ? fromBar.height / toBar.height : 1;
      const fromBarX = fromBar.left - originLeft;
      const fromBarY = fromBar.top - originTop;
      const toBarX = toBar.left - originLeft;
      const toBarY = toBar.top - originTop;
      animations.push(
        barEl.animate(
          [
            { transform: `translate3d(${fromBarX}px, ${fromBarY}px, 0) scaleX(${barScaleX}) scaleY(${barScaleY})`, opacity: 1 },
            { transform: `translate3d(${toBarX}px, ${toBarY}px, 0) scaleX(1) scaleY(1)`, opacity: 0.95, offset: 0.82 },
            { transform: `translate3d(${toBarX}px, ${toBarY}px, 0) scaleX(1) scaleY(1)`, opacity: 0 },
          ],
          { duration, easing: barEasing, fill: 'forwards' },
        ),
      );
    }
  }

  return { washEl, animations };
}

function animateDirectionalPanel(
  container: HTMLElement,
  activeEl: HTMLElement,
  fromRect: RectSnapshot,
  toRect: RectSnapshot,
  duration: number,
  easing: string,
  activePanelAnimations: WeakMap<HTMLElement, Animation>,
  activePanelAnimationSet: Set<Animation>,
): void {
  const controlsId = activeEl.getAttribute('aria-controls')
    ?? activeEl.querySelector<HTMLElement>('[aria-controls]')?.getAttribute('aria-controls');
  let panel: HTMLElement | null = controlsId && activeEl.ownerDocument
    ? activeEl.ownerDocument.getElementById(controlsId)
    : null;
  if (!panel) {
    // Only fall back to an enclosing AntD Tabs pane when the sliding container is actually
    // inside that Tabs instance's nav bar; otherwise an embedded listbox/radiogroup inside a
    // workbench tabpane would hijack and flash the outer main workbench tabpane on every click.
    const tabsNav = container.closest<HTMLElement>('.ant-tabs-nav');
    const tabsRoot = tabsNav?.closest<HTMLElement>('.ant-tabs') ?? null;
    const holder = tabsRoot?.querySelector<HTMLElement>(':scope > .ant-tabs-content-holder > .ant-tabs-content');
    panel = holder?.querySelector<HTMLElement>(':scope > .ant-tabs-tabpane-active') ?? null;
  }
  if (!panel || typeof panel.animate !== 'function' || panel.querySelector('.ant-modal-wrap, .ant-drawer-open')) {
    return;
  }
  const previousAnim = activePanelAnimations.get(panel);
  if (previousAnim) {
    activePanelAnimations.delete(panel);
    activePanelAnimationSet.delete(previousAnim);
    try { previousAnim.cancel(); } catch { /* ignore */ }
  }
  const dx = toRect.left - fromRect.left;
  const dy = toRect.top - fromRect.top;
  const isVertical = Math.abs(dy) > Math.abs(dx);
  const travel = duration >= 240 ? 14 : 7;
  const offsetX = isVertical ? 0 : (dx >= 0 ? travel : -travel);
  const offsetY = isVertical ? (dy >= 0 ? travel : -travel) : 0;
  try {
    const anim = panel.animate(
      [
        { opacity: 0.48, transform: `translate3d(${offsetX}px, ${offsetY}px, 0)` },
        { opacity: 1, transform: 'none' },
      ],
      { duration: Math.max(120, Math.round(duration * 0.9)), easing, fill: 'none' },
    );
    if (anim) {
      activePanelAnimations.set(panel, anim);
      activePanelAnimationSet.add(anim);
      const releaseAnim = () => {
        activePanelAnimationSet.delete(anim);
        if (activePanelAnimations.get(panel) === anim) {
          activePanelAnimations.delete(panel);
        }
      };
      anim.onfinish = releaseAnim;
      anim.oncancel = releaseAnim;
    }
  } catch {
    // Ignore environments without WAAPI support.
  }
}

export interface LaunchSurfaceFlightInput {
  doc: Document;
  container: HTMLElement;
  rule: SlidingSurfaceRule;
  rawFromRect: RectSnapshot;
  nextActiveEl: HTMLElement;
  toRect: RectSnapshot;
  activeFlights: WeakMap<HTMLElement, ActiveFlightHandle>;
  activeFlightSet: Set<ActiveFlightHandle>;
  activePanelAnimations: WeakMap<HTMLElement, Animation>;
  activePanelAnimationSet: Set<Animation>;
}

export function launchSurfaceFlight({
  doc,
  container,
  rule,
  rawFromRect,
  nextActiveEl,
  toRect,
  activeFlights,
  activeFlightSet,
  activePanelAnimations,
  activePanelAnimationSet,
}: LaunchSurfaceFlightInput): void {
  if (isMotionReducedForElement(container)) return;
  const existingFlight = activeFlights.get(container);
  let fromRect = rawFromRect;
  if (existingFlight) {
    fromRect = readRectSnapshot(existingFlight.washEl) ?? rawFromRect;
    existingFlight.cleanup();
    activeFlights.delete(container);
  }

  const distance = Math.hypot(toRect.left - fromRect.left, toRect.top - fromRect.top);
  if (distance < 2 || distance > (rule.maxDistancePx ?? 960)) return;

  const { duration, easing, barEasing } = resolveMotionTiming(container);
  const edge = resolveFlightEdge(container, fromRect, toRect, rule.edge);
  const { clipEl, originLeft, originTop } = createClipContainer(doc, container);
  const { washEl, animations } = buildFlightAnimations(
    doc, clipEl, originLeft, originTop, fromRect, toRect, edge, duration, easing, barEasing,
  );
  ensureFlightLayer(doc).appendChild(clipEl);

  let disposed = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
    animations.forEach((anim) => {
      try { anim.cancel(); } catch { /* ignore */ }
    });
    clipEl.remove();
    activeFlightSet.delete(handle);
    if (activeFlights.get(container) === handle) activeFlights.delete(container);
  };

  const handle: ActiveFlightHandle = { clipEl, washEl, animations, cleanup };
  activeFlights.set(container, handle);
  activeFlightSet.add(handle);

  const primaryAnim = animations[animations.length - 1];
  if (primaryAnim) {
    primaryAnim.onfinish = cleanup;
    primaryAnim.oncancel = cleanup;
    fallbackTimer = setTimeout(cleanup, duration + 250);
  } else {
    cleanup();
  }

  if (rule.animateContentPanel) {
    animateDirectionalPanel(
      container,
      nextActiveEl,
      fromRect,
      toRect,
      duration,
      easing,
      activePanelAnimations,
      activePanelAnimationSet,
    );
  }
}
