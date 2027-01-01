// Shared document visibility and lightweight user-idle tracking helpers.
// Used to pause background polling and schedule idle memory reclamation when
// the desktop window is hidden or untouched overnight.

const ACTIVITY_UPDATE_THROTTLE_MS = 1_000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'input'] as const;

export const DEFAULT_BACKGROUND_POLL_IDLE_SUSPEND_MS = 120_000;

let lastActivityAt: number | null = null;
let lastSubscriberNotifyAt: number | null = null;
let listenersAttached = false;
let focusTargetAttached: Window | null = null;
const activitySubscribers = new Set<() => void>();

const emitActivitySubscribers = () => {
  activitySubscribers.forEach((listener) => {
    try {
      listener();
    } catch {
      // Listener errors must never break activity tracking.
    }
  });
};

const handleDocumentActivity = () => {
  const now = Date.now();
  lastActivityAt = now;
  if (
    lastSubscriberNotifyAt !== null
    && now >= lastSubscriberNotifyAt
    && now - lastSubscriberNotifyAt < ACTIVITY_UPDATE_THROTTLE_MS
  ) {
    return;
  }
  lastSubscriberNotifyAt = now;
  emitActivitySubscribers();
};

const handleDocumentVisibilityForActivity = () => {
  if (!isDocumentHidden()) {
    handleDocumentActivity();
  }
};

const ensureActivityListenersAttached = () => {
  if (listenersAttached || typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
    return;
  }
  listenersAttached = true;
  for (const eventName of ACTIVITY_EVENTS) {
    document.addEventListener(eventName, handleDocumentActivity, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', handleDocumentVisibilityForActivity);
  // Alt-Tabbing back to a visible unfocused window does not fire
  // visibilitychange; wake suspended pollers on window focus too.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    focusTargetAttached = window;
    window.addEventListener('focus', handleDocumentActivity);
  }
};

export const isDocumentHidden = (doc?: Document | null): boolean => {
  const target = doc ?? (typeof document === 'undefined' ? null : document);
  return Boolean(target && target.visibilityState === 'hidden');
};

export const subscribeDocumentVisibility = (
  onChange: (hidden: boolean) => void,
  doc?: Document | null,
): (() => void) => {
  const target = doc ?? (typeof document === 'undefined' ? null : document);
  if (!target || typeof target.addEventListener !== 'function') {
    return () => undefined;
  }
  const listener: EventListener = () => {
    onChange(target.visibilityState === 'hidden');
  };
  target.addEventListener('visibilitychange', listener);
  return () => {
    target.removeEventListener('visibilitychange', listener);
  };
};

export const markUserActivity = (now = Date.now()): void => {
  ensureActivityListenersAttached();
  lastActivityAt = now;
};

export const getUserIdleDurationMs = (now = Date.now()): number => {
  ensureActivityListenersAttached();
  if (lastActivityAt === null || now < lastActivityAt) {
    lastActivityAt = now;
    return 0;
  }
  return now - lastActivityAt;
};

export const isUserIdle = (thresholdMs: number, now = Date.now()): boolean => {
  if (thresholdMs <= 0) {
    return false;
  }
  return getUserIdleDurationMs(now) >= thresholdMs;
};

export const subscribeUserActivity = (listener: () => void): (() => void) => {
  ensureActivityListenersAttached();
  activitySubscribers.add(listener);
  return () => {
    activitySubscribers.delete(listener);
  };
};

// Runs a periodic background poll that completely clears its timer whenever
// the document is hidden or the user remains inactive past idleSuspendMs, then
// refreshes immediately and resumes when visibility or user activity returns.
export const startVisibilityAndIdlePolling = (options: {
  intervalMs: number;
  idleSuspendMs?: number;
  onTick: () => void;
  onResume?: () => void;
  shouldKeepRunning?: () => boolean;
}): (() => void) => {
  const idleSuspendMs = options.idleSuspendMs ?? DEFAULT_BACKGROUND_POLL_IDLE_SUSPEND_MS;
  markUserActivity();
  let disposed = false;
  let suspendedWhileIdle = false;
  let timer: ReturnType<typeof globalThis.setInterval> | undefined;

  const stop = () => {
    if (timer !== undefined) {
      globalThis.clearInterval(timer);
      timer = undefined;
    }
  };

  const start = () => {
    if (disposed || timer !== undefined || isDocumentHidden()) {
      return;
    }
    if (!options.shouldKeepRunning?.() && isUserIdle(idleSuspendMs)) {
      suspendedWhileIdle = true;
      return;
    }
    suspendedWhileIdle = false;
    timer = globalThis.setInterval(() => {
      if (disposed || isDocumentHidden()) {
        stop();
        return;
      }
      if (!options.shouldKeepRunning?.() && isUserIdle(idleSuspendMs)) {
        suspendedWhileIdle = true;
        stop();
        return;
      }
      options.onTick();
    }, options.intervalMs);
  };

  start();

  const unsubscribeVisibility = subscribeDocumentVisibility((hidden) => {
    if (disposed) return;
    if (hidden) {
      stop();
      return;
    }
    suspendedWhileIdle = false;
    (options.onResume ?? options.onTick)();
    start();
  });

  const unsubscribeActivity = subscribeUserActivity(() => {
    if (disposed || !suspendedWhileIdle || isDocumentHidden()) return;
    suspendedWhileIdle = false;
    (options.onResume ?? options.onTick)();
    start();
  });

  return () => {
    disposed = true;
    stop();
    unsubscribeVisibility();
    unsubscribeActivity();
  };
};

export const resetUserActivityTrackerForTests = (): void => {
  if (listenersAttached && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    for (const eventName of ACTIVITY_EVENTS) {
      document.removeEventListener(eventName, handleDocumentActivity, true);
    }
    document.removeEventListener('visibilitychange', handleDocumentVisibilityForActivity);
  }
  if (focusTargetAttached && typeof focusTargetAttached.removeEventListener === 'function') {
    focusTargetAttached.removeEventListener('focus', handleDocumentActivity);
  }
  focusTargetAttached = null;
  listenersAttached = false;
  lastActivityAt = null;
  lastSubscriberNotifyAt = null;
  activitySubscribers.clear();
};
