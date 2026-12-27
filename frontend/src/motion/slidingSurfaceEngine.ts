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

interface TrackedSurfaceState {
  rule: SlidingSurfaceRule;
  activeEl: HTMLElement | null;
  rect: RectSnapshot | null;
}

const INTERACTIVE_KEYS = new Set([
  'Enter',
  ' ',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
]);

let activeMountCount = 0;
let teardownSingleton: (() => void) | null = null;

function findActiveInContainer(container: HTMLElement, rule: SlidingSurfaceRule): HTMLElement | null {
  const active = container.querySelector<HTMLElement>(rule.activeSelector);
  if (!active) {
    return null;
  }
  const nestedOwner = active.closest<HTMLElement>(rule.containerSelector);
  if (nestedOwner && nestedOwner !== container) {
    return null;
  }
  return active;
}

function primeMountedSurfaces(doc: Document, tracked: WeakMap<HTMLElement, TrackedSurfaceState>): void {
  if (!doc.body) return;
  for (const rule of SLIDING_SURFACE_RULES) {
    doc.body.querySelectorAll<HTMLElement>(rule.containerSelector).forEach((container) => {
      if (shouldSkipContainerForFlight(container)) return;
      const activeEl = findActiveInContainer(container, rule);
      const rect = activeEl ? readRectSnapshot(activeEl) : null;
      if (activeEl && rect) {
        tracked.set(container, { rule, activeEl, rect });
      }
    });
  }
}

function createSlidingSurfaceController(doc: Document): () => void {
  const tracked = new WeakMap<HTMLElement, TrackedSurfaceState>();
  const activeFlights = new WeakMap<HTMLElement, ActiveFlightHandle>();
  const pendingSurfaces = new Map<HTMLElement, SlidingSurfaceRule>();
  let framePending = false;
  let scheduledFrame: number | null = null;

  const evaluateSurface = (container: HTMLElement, rule: SlidingSurfaceRule) => {
    if (!container.isConnected || shouldSkipContainerForFlight(container)) {
      return;
    }
    const nextActiveEl = findActiveInContainer(container, rule);
    const nextRect = nextActiveEl ? readRectSnapshot(nextActiveEl) : null;
    const prev = tracked.get(container);

    if (nextActiveEl && nextRect && prev?.rect && prev.activeEl && prev.activeEl !== nextActiveEl) {
      launchSurfaceFlight({
        doc,
        container,
        rule,
        rawFromRect: prev.rect,
        nextActiveEl,
        toRect: nextRect,
        activeFlights,
      });
    }

    if (nextActiveEl && nextRect) {
      tracked.set(container, { rule, activeEl: nextActiveEl, rect: nextRect });
    } else if (!nextActiveEl) {
      tracked.set(container, { rule, activeEl: null, rect: null });
    }
  };

  const flushPending = () => {
    framePending = false;
    scheduledFrame = null;
    const batch = Array.from(pendingSurfaces.entries());
    pendingSurfaces.clear();
    for (const [container, rule] of batch) {
      evaluateSurface(container, rule);
    }
  };

  const scheduleEvaluation = (match: MatchedSlidingSurface) => {
    pendingSurfaces.set(match.container, match.rule);
    if (framePending) return;
    framePending = true;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      const id = window.requestAnimationFrame(flushPending);
      if (framePending) {
        scheduledFrame = id;
      }
    } else {
      flushPending();
    }
  };

  const capturePreInteractionSnapshot = (event: Event) => {
    const match = findMatchingSlidingSurface(event.target);
    if (!match || isMotionReducedForElement(match.container)) return;
    const currentActive = findActiveInContainer(match.container, match.rule);
    const prev = tracked.get(match.container);
    // Refresh rect for the currently tracked item, or seed when first interacted.
    // Never overwrite a stale prev.activeEl before evaluateSurface launches its flight.
    if (currentActive && (!prev || prev.activeEl === currentActive)) {
      const rect = readRectSnapshot(currentActive);
      if (rect) {
        tracked.set(match.container, { rule: match.rule, activeEl: currentActive, rect });
      }
    }
    scheduleEvaluation(match);
  };

  const handlePostClickEvaluation = (event: Event) => {
    const match = findMatchingSlidingSurface(event.target);
    if (!match || isMotionReducedForElement(match.container)) return;
    scheduleEvaluation(match);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (INTERACTIVE_KEYS.has(event.key)) {
      capturePreInteractionSnapshot(event);
    }
  };

  doc.addEventListener('pointerdown', capturePreInteractionSnapshot, true);
  doc.addEventListener('click', handlePostClickEvaluation, true);
  doc.addEventListener('keydown', handleKeyDown, true);

  let observer: MutationObserver | null = null;
  if (typeof MutationObserver === 'function' && doc.body) {
    observer = new MutationObserver((mutations) => {
      if (doc.body && (doc.body.classList.contains('gn-reduce-motion') || doc.body.classList.contains('gn-low-spec'))) {
        return;
      }
      for (const mutation of mutations) {
        const target = mutation.target;
        if (!(target instanceof Element)) continue;
        if (target.id === GLIDE_FLIGHT_LAYER_ID || target.closest(`#${GLIDE_FLIGHT_LAYER_ID}`)) continue;
        const match = findMatchingSlidingSurface(target);
        if (match) scheduleEvaluation(match);
      }
    });
    observer.observe(doc.body, {
      subtree: true,
      attributes: true,
      attributeFilter: [...SLIDING_MUTATION_ATTRIBUTES],
    });
  }

  primeMountedSurfaces(doc, tracked);

  return () => {
    doc.removeEventListener('pointerdown', capturePreInteractionSnapshot, true);
    doc.removeEventListener('click', handlePostClickEvaluation, true);
    doc.removeEventListener('keydown', handleKeyDown, true);
    observer?.disconnect();
    if (scheduledFrame !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(scheduledFrame);
      scheduledFrame = null;
    }
    pendingSurfaces.clear();
    doc.getElementById(GLIDE_FLIGHT_LAYER_ID)?.remove();
  };
}

/**
 * Ref-counted global installer so host shell and plugin theme roots share one
 * lightweight sliding-surface flight engine without duplicate observers.
 */
export function installSlidingSurfaceEngine(doc?: Document): () => void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc || !targetDoc.body) {
    return () => {};
  }
  activeMountCount += 1;
  if (!teardownSingleton) {
    teardownSingleton = createSlidingSurfaceController(targetDoc);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeMountCount = Math.max(0, activeMountCount - 1);
    if (activeMountCount === 0 && teardownSingleton) {
      teardownSingleton();
      teardownSingleton = null;
    }
  };
}
