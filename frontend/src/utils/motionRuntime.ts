export type GonaviMotionLevel = 'fluid' | 'snappy' | 'reduced';

interface ScopedViewTransitionHandle {
  ready?: Promise<unknown>;
  finished?: Promise<unknown>;
}

interface ScopedViewTransitionElement extends HTMLElement {
  startViewTransition?: (updateCallback: () => void) => ScopedViewTransitionHandle;
}

let cachedDisplayTransitionSupport: boolean | undefined;

export function isGonaviMotionLevel(value: unknown): value is GonaviMotionLevel {
  return value === 'fluid' || value === 'snappy' || value === 'reduced';
}

/** Reset lazy capability memoization in unit tests. */
export function resetMotionCapabilityCacheForTests(): void {
  cachedDisplayTransitionSupport = undefined;
}

/**
 * Lazily probes whether the current engine actually transitions `display` when
 * `transition-behavior: allow-discrete` is active (guards against engines that
 * parse `allow-discrete` without keeping `display` visible during exit).
 */
export function canTransitionDisplay(): boolean {
  if (cachedDisplayTransitionSupport !== undefined) {
    return cachedDisplayTransitionSupport;
  }
  if (
    typeof window === 'undefined'
    || typeof document === 'undefined'
    || !document.body
    || typeof window.CSS?.supports !== 'function'
  ) {
    return false;
  }
  if (!window.CSS.supports('transition-behavior', 'allow-discrete')) {
    cachedDisplayTransitionSupport = false;
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  try {
    void window.getComputedStyle(probe).display;
    probe.style.display = 'none';
    cachedDisplayTransitionSupport = window.getComputedStyle(probe).display === 'block';
    return cachedDisplayTransitionSupport;
  } finally {
    probe.remove();
  }
}

/** Detects whether top-layer (`overlay` + discrete `display`) exit transitions work natively. */
export function supportsTopLayerExit(): boolean {
  if (typeof window === 'undefined' || typeof window.CSS?.supports !== 'function') {
    return false;
  }
  return Boolean(window.CSS.supports('overlay', 'auto')) && canTransitionDisplay();
}

/**
 * Resolves the effective motion tier from `document.body.dataset.motionLevel`,
 * falling back to `prefers-reduced-motion: reduce` and finally `'snappy'`.
 */
export function readEffectiveBodyMotionLevel(): GonaviMotionLevel {
  if (typeof document !== 'undefined') {
    const bodyLevel = document.body?.dataset?.motionLevel;
    if (isGonaviMotionLevel(bodyLevel)) {
      return bodyLevel;
    }
  }
  if (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return 'reduced';
  }
  return 'snappy';
}

/** Resolves effective motion tier for an element (checking nearest `[data-motion-level]` first). */
export function readEffectiveElementMotionLevel(el?: Element | null): GonaviMotionLevel {
  if (el && typeof el.closest === 'function') {
    const scopedHost = el.closest('[data-motion-level]');
    const scopedLevel = scopedHost?.getAttribute('data-motion-level');
    if (isGonaviMotionLevel(scopedLevel)) {
      return scopedLevel;
    }
  }
  return readEffectiveBodyMotionLevel();
}

/**
 * Runs an element-scoped view transition (`Element.prototype.startViewTransition`)
 * when supported, connected, and motion is not reduced. Degrades gracefully to an
 * immediate `updateDOM()` call on Chrome 109, WebKit, detached nodes, synchronous
 * throws, or reduced motion; never falls back to `document.startViewTransition`.
 */
export function runScopedViewTransition(
  scopeEl: HTMLElement | null,
  updateDOM: () => void,
): void {
  if (
    !scopeEl
    || !scopeEl.isConnected
    || readEffectiveElementMotionLevel(scopeEl) === 'reduced'
    || typeof Element === 'undefined'
    || !('startViewTransition' in Element.prototype)
  ) {
    updateDOM();
    return;
  }
  const candidate = scopeEl as ScopedViewTransitionElement;
  if (typeof candidate.startViewTransition !== 'function') {
    updateDOM();
    return;
  }

  let didUpdate = false;
  const runUpdateOnce = () => {
    if (didUpdate) return;
    didUpdate = true;
    updateDOM();
  };

  try {
    const transition = candidate.startViewTransition(() => {
      runUpdateOnce();
    });
    transition?.ready?.catch(() => {});
    transition?.finished?.catch(() => {});
  } catch {
    runUpdateOnce();
  }
}

/**
 * Coordinates graceful exit animation using `[data-closing]` + `el.getAnimations()`
 * with a bounded timeout fallback, cleaning up `[data-closing]` before calling `onClosed()`.
 */
export async function closeAnimatedElement(
  el: HTMLElement | null,
  onClosed: () => void,
  timeoutMs = 400,
): Promise<void> {
  if (!el) {
    onClosed();
    return;
  }
  if (
    readEffectiveElementMotionLevel(el) === 'reduced'
    || timeoutMs <= 0
    || typeof el.getAnimations !== 'function'
  ) {
    el.removeAttribute('data-closing');
    onClosed();
    return;
  }

  el.setAttribute('data-closing', '');
  const animations = el.getAnimations();
  if (animations.length > 0) {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.allSettled(animations.map((animation) => animation.finished)),
        new Promise<void>((resolve) => {
          timeoutHandle = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      if (timeoutHandle !== undefined) {
        clearTimeout(timeoutHandle);
      }
    }
  }
  el.removeAttribute('data-closing');
  onClosed();
}
