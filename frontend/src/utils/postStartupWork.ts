/**
 * Defer non-critical startup work until after the first painted window has had
 * a chance to settle. If the window is still hidden (rAF paused), a bounded
 * timeout guarantees the work still runs.
 */
export const scheduleAfterStartupPaint = (callback: () => void): (() => void) => {
  if (typeof window === 'undefined') {
    callback();
    return () => {};
  }
  let cancelled = false;
  let started = false;
  let frameA: number | null = null;
  let frameB: number | null = null;
  let idleHandle: number | null = null;
  let safetyTimer: number | null = null;

  const clearFrames = () => {
    if (frameA !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(frameA);
    }
    if (frameB !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(frameB);
    }
    frameA = null;
    frameB = null;
  };

  const run = () => {
    if (cancelled || started) return;
    started = true;
    clearFrames();
    if (idleHandle !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleHandle);
    }
    if (safetyTimer !== null) {
      window.clearTimeout(safetyTimer);
    }
    idleHandle = null;
    safetyTimer = null;
    callback();
  };

  const scheduleIdle = () => {
    if (cancelled || started) return;
    if (typeof window.requestIdleCallback === 'function') {
      idleHandle = window.requestIdleCallback(run, { timeout: 1200 });
    } else {
      run();
    }
  };

  safetyTimer = window.setTimeout(run, 900);
  if (typeof window.requestAnimationFrame === 'function') {
    frameA = window.requestAnimationFrame(() => {
      frameA = null;
      if (cancelled || started) return;
      frameB = window.requestAnimationFrame(() => {
        frameB = null;
        if (cancelled || started) return;
        if (safetyTimer !== null) {
          window.clearTimeout(safetyTimer);
          safetyTimer = null;
        }
        scheduleIdle();
      });
    });
  } else {
    if (safetyTimer !== null) {
      window.clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    scheduleIdle();
  }

  return () => {
    cancelled = true;
    clearFrames();
    if (idleHandle !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleHandle);
    }
    if (safetyTimer !== null) {
      window.clearTimeout(safetyTimer);
    }
    idleHandle = null;
    safetyTimer = null;
  };
};
