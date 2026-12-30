import {
  findMatchingSlidingSurface,
  SLIDING_MUTATION_ATTRIBUTES,
  SLIDING_SURFACE_RULES,
  shouldSkipContainerForFlight,
  type MatchedSlidingSurface,
  type SlidingSurfaceRule,
} from './slidingSurfaceRegistry';
import {
  GLIDE_FLIGHT_LAYER_ID,
  isMotionReducedForElement,
  launchSurfaceFlight,
  readRectSnapshot,
  type ActiveFlightHandle,
  type RectSnapshot,
} from './slidingSurfaceFlight';
import { isSidebarResizeActive } from '../utils/sidebarResizeLifecycle';

interface TrackedSurfaceState {
  rule: SlidingSurfaceRule;
  activeEl: HTMLElement | null;
  rect: RectSnapshot | null;
}

interface DocumentEngineEntry {
  count: number;
  teardown: () => void;
}

const INTERACTIVE_KEYS = new Set([
  'Enter', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End',
]);

const controllersByDoc = new WeakMap<Document, DocumentEngineEntry>();

function findActiveInContainer(container: HTMLElement, rule: SlidingSurfaceRule): HTMLElement | null {
  const active = container.querySelector<HTMLElement>(rule.activeSelector);
  if (!active) return null;
  const nestedOwner = active.closest<HTMLElement>(rule.containerSelector);
  return nestedOwner && nestedOwner !== container ? null : active;
}

function primeMountedSurfaces(doc: Document, tracked: WeakMap<HTMLElement, TrackedSurfaceState>): void {
  if (!doc.body) return;
  for (const rule of SLIDING_SURFACE_RULES) {
    doc.body.querySelectorAll<HTMLElement>(rule.containerSelector).forEach((container) => {
      if (shouldSkipContainerForFlight(container)) return;
      const activeEl = findActiveInContainer(container, rule);
      const rect = activeEl ? readRectSnapshot(activeEl) : null;
      if (activeEl && rect) tracked.set(container, { rule, activeEl, rect });
    });
  }
}

function evaluateContainerSurface(
  doc: Document,
  container: HTMLElement,
  rule: SlidingSurfaceRule,
  tracked: WeakMap<HTMLElement, TrackedSurfaceState>,
  activeFlights: WeakMap<HTMLElement, ActiveFlightHandle>,
  activeFlightSet: Set<ActiveFlightHandle>,
  activePanelAnimations: WeakMap<HTMLElement, Animation>,
  activePanelAnimationSet: Set<Animation>,
): void {
  if (!container.isConnected || shouldSkipContainerForFlight(container)) return;
  const nextActiveEl = findActiveInContainer(container, rule);
  const prev = tracked.get(container);

  if (!nextActiveEl) {
    if (prev?.activeEl !== null) {
      tracked.set(container, { rule, activeEl: null, rect: null });
    }
    return;
  }

  // Skip forced layout reads when selection has not changed (e.g. virtualized tree scroll churn).
  if (prev?.activeEl === nextActiveEl && prev.rect) {
    return;
  }

  const nextRect = readRectSnapshot(nextActiveEl);

  if (
    nextRect
    && prev?.rect
    && prev.activeEl
    && prev.activeEl.isConnected
    && prev.activeEl !== nextActiveEl
  ) {
    launchSurfaceFlight({
      doc,
      container,
      rule,
      rawFromRect: prev.rect,
      nextActiveEl,
      toRect: nextRect,
      activeFlights,
      activeFlightSet,
      activePanelAnimations,
      activePanelAnimationSet,
    });
  }

  if (nextRect) {
    tracked.set(container, { rule, activeEl: nextActiveEl, rect: nextRect });
  } else {
    tracked.set(container, { rule, activeEl: null, rect: null });
  }
}

function attachSurfaceObserver(
  doc: Document,
  scheduleEvaluation: (match: MatchedSlidingSurface) => void,
): MutationObserver | null {
  if (typeof MutationObserver !== 'function' || !doc.body) return null;
  const observer = new MutationObserver((mutations) => {
    if (
      isSidebarResizeActive()
      || (doc.body && (doc.body.classList.contains('gn-reduce-motion') || doc.body.classList.contains('gn-low-spec')))
    ) {
      return;
    }
    const flightLayer = doc.getElementById(GLIDE_FLIGHT_LAYER_ID);
    const seenTargets = new Set<Element>();
    const seenContainers = new Set<HTMLElement>();
    for (const mutation of mutations) {
      const target = mutation.target;
      if (!(target instanceof Element) || seenTargets.has(target)) continue;
      seenTargets.add(target);
      if (flightLayer && (target === flightLayer || flightLayer.contains(target))) continue;
      const match = findMatchingSlidingSurface(target, { deferGeometryChecks: true });
      if (match && !seenContainers.has(match.container)) {
        seenContainers.add(match.container);
        scheduleEvaluation(match);
      }
    }
  });
  observer.observe(doc.body, {
    subtree: true,
    attributes: true,
    attributeFilter: [...SLIDING_MUTATION_ATTRIBUTES],
  });
  return observer;
}

function createSlidingSurfaceController(doc: Document): () => void {
  const tracked = new WeakMap<HTMLElement, TrackedSurfaceState>();
  const activeFlights = new WeakMap<HTMLElement, ActiveFlightHandle>();
  const activeFlightSet = new Set<ActiveFlightHandle>();
  const activePanelAnimations = new WeakMap<HTMLElement, Animation>();
  const activePanelAnimationSet = new Set<Animation>();
  const pendingSurfaces = new Map<HTMLElement, SlidingSurfaceRule>();
  let framePending = false;
  let scheduledFrame: number | null = null;

  const flushPending = () => {
    framePending = false;
    scheduledFrame = null;
    const batch = Array.from(pendingSurfaces.entries());
    pendingSurfaces.clear();
    for (const [container, rule] of batch) {
      evaluateContainerSurface(
        doc,
        container,
        rule,
        tracked,
        activeFlights,
        activeFlightSet,
        activePanelAnimations,
        activePanelAnimationSet,
      );
    }
  };

  const scheduleEvaluation = (match: MatchedSlidingSurface) => {
    pendingSurfaces.set(match.container, match.rule);
    if (framePending) return;
    framePending = true;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      const id = window.requestAnimationFrame(flushPending);
      if (framePending) scheduledFrame = id;
    } else {
      flushPending();
    }
  };

  const isGloballySuppressed = () => (
    isSidebarResizeActive()
    || Boolean(doc.body && (doc.body.classList.contains('gn-reduce-motion') || doc.body.classList.contains('gn-low-spec')))
  );

  const capturePreInteractionSnapshot = (event: Event) => {
    if (isGloballySuppressed()) return;
    const match = findMatchingSlidingSurface(event.target);
    if (!match || isMotionReducedForElement(match.container)) return;
    const currentActive = findActiveInContainer(match.container, match.rule);
    const prev = tracked.get(match.container);
    if (!currentActive) {
      if (prev?.activeEl && !prev.activeEl.isConnected) {
        tracked.set(match.container, { rule: match.rule, activeEl: null, rect: null });
      }
    } else if (!prev || !prev.activeEl?.isConnected || prev.activeEl === currentActive) {
      const cachedRadius = prev?.activeEl === currentActive ? prev.rect?.radius : undefined;
      const rect = readRectSnapshot(currentActive, cachedRadius);
      if (rect) tracked.set(match.container, { rule: match.rule, activeEl: currentActive, rect });
    }
    scheduleEvaluation(match);
  };

  const handlePostClickEvaluation = (event: Event) => {
    if (isGloballySuppressed()) return;
    const match = findMatchingSlidingSurface(event.target);
    if (!match || isMotionReducedForElement(match.container)) return;
    scheduleEvaluation(match);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (INTERACTIVE_KEYS.has(event.key)) capturePreInteractionSnapshot(event);
  };

  doc.addEventListener('pointerdown', capturePreInteractionSnapshot, true);
  doc.addEventListener('click', handlePostClickEvaluation, true);
  doc.addEventListener('keydown', handleKeyDown, true);
  const observer = attachSurfaceObserver(doc, scheduleEvaluation);
  primeMountedSurfaces(doc, tracked);

  return () => {
    doc.removeEventListener('pointerdown', capturePreInteractionSnapshot, true);
    doc.removeEventListener('click', handlePostClickEvaluation, true);
    doc.removeEventListener('keydown', handleKeyDown, true);
    observer?.disconnect();
    framePending = false;
    if (scheduledFrame !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(scheduledFrame);
      scheduledFrame = null;
    }
    pendingSurfaces.clear();
    Array.from(activeFlightSet).forEach((handle) => handle.cleanup());
    activeFlightSet.clear();
    Array.from(activePanelAnimationSet).forEach((anim) => {
      try { anim.cancel(); } catch { /* ignore */ }
    });
    activePanelAnimationSet.clear();
    doc.getElementById(GLIDE_FLIGHT_LAYER_ID)?.remove();
  };
}

/**
 * Per-Document ref-counted installer so host shell and embedded/standalone plugin
 * documents each maintain a single lightweight sliding-surface flight controller.
 */
export function installSlidingSurfaceEngine(doc?: Document): () => void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc || !targetDoc.body) return () => {};
  let entry = controllersByDoc.get(targetDoc);
  if (!entry) {
    entry = { count: 0, teardown: createSlidingSurfaceController(targetDoc) };
    controllersByDoc.set(targetDoc, entry);
  }
  entry.count += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = controllersByDoc.get(targetDoc);
    if (!current) return;
    current.count = Math.max(0, current.count - 1);
    if (current.count === 0) {
      current.teardown();
      controllersByDoc.delete(targetDoc);
    }
  };
}
