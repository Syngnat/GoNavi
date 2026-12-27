/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canTransitionDisplay,
  closeAnimatedElement,
  readEffectiveBodyMotionLevel,
  resetMotionCapabilityCacheForTests,
  runScopedViewTransition,
  supportsTopLayerExit,
} from './motionRuntime';

describe('motionRuntime', () => {
  const originalMatchMedia = window.matchMedia;
  const originalCss = window.CSS;

  beforeEach(() => {
    resetMotionCapabilityCacheForTests();
    delete document.body.dataset.motionLevel;
  });

  afterEach(() => {
    resetMotionCapabilityCacheForTests();
    delete document.body.dataset.motionLevel;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    Object.defineProperty(window, 'CSS', {
      configurable: true,
      writable: true,
      value: originalCss,
    });
    delete (Element.prototype as unknown as Record<string, unknown>).startViewTransition;
    vi.restoreAllMocks();
  });

  describe('readEffectiveBodyMotionLevel', () => {
    it('defaults to snappy when unset and prefers-reduced-motion is false', () => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: vi.fn().mockReturnValue({ matches: false }),
      });
      expect(readEffectiveBodyMotionLevel()).toBe('snappy');
    });

    it('falls back to reduced when prefers-reduced-motion matches and body attribute is unset', () => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: vi.fn().mockReturnValue({ matches: true }),
      });
      expect(readEffectiveBodyMotionLevel()).toBe('reduced');
    });

    it('honors explicit body[data-motion-level] override over prefers-reduced-motion', () => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: vi.fn().mockReturnValue({ matches: true }),
      });
      document.body.dataset.motionLevel = 'fluid';
      expect(readEffectiveBodyMotionLevel()).toBe('fluid');

      document.body.dataset.motionLevel = 'snappy';
      expect(readEffectiveBodyMotionLevel()).toBe('snappy');

      document.body.dataset.motionLevel = 'reduced';
      expect(readEffectiveBodyMotionLevel()).toBe('reduced');
    });

    it('ignores invalid body[data-motion-level] values', () => {
      document.body.dataset.motionLevel = 'turbo';
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: vi.fn().mockReturnValue({ matches: false }),
      });
      expect(readEffectiveBodyMotionLevel()).toBe('snappy');
    });
  });

  describe('canTransitionDisplay & supportsTopLayerExit', () => {
    it('returns false safely when CSS.supports does not support allow-discrete', () => {
      Object.defineProperty(window, 'CSS', {
        configurable: true,
        writable: true,
        value: { supports: vi.fn().mockReturnValue(false) },
      });
      expect(canTransitionDisplay()).toBe(false);
      expect(supportsTopLayerExit()).toBe(false);
    });

    it('probes computed display transition and caches the result while cleaning up probe node', () => {
      const supportsMock = vi.fn((prop: string, val: string) => (
        (prop === 'transition-behavior' && val === 'allow-discrete')
        || (prop === 'overlay' && val === 'auto')
      ));
      Object.defineProperty(window, 'CSS', {
        configurable: true,
        writable: true,
        value: { supports: supportsMock },
      });

      const originalGetComputedStyle = window.getComputedStyle;
      const computedSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
        if (el instanceof HTMLElement && el.style.cssText.includes('allow-discrete')) {
          return { display: 'block' } as CSSStyleDeclaration;
        }
        return originalGetComputedStyle(el);
      });

      const childCountBefore = document.body.children.length;
      expect(canTransitionDisplay()).toBe(true);
      expect(document.body.children.length).toBe(childCountBefore);
      // Cached second call does not re-probe DOM.
      expect(canTransitionDisplay()).toBe(true);
      expect(computedSpy).toHaveBeenCalledTimes(2);
      expect(supportsTopLayerExit()).toBe(true);
    });
  });

  describe('runScopedViewTransition', () => {
    it('invokes updateDOM immediately when Element.prototype.startViewTransition is unavailable and never touches document.startViewTransition', () => {
      const docTransition = vi.fn();
      (document as unknown as Record<string, unknown>).startViewTransition = docTransition;
      try {
        const el = document.createElement('div');
        const updateDOM = vi.fn();
        runScopedViewTransition(el, updateDOM);
        expect(updateDOM).toHaveBeenCalledTimes(1);
        expect(docTransition).not.toHaveBeenCalled();
      } finally {
        delete (document as unknown as Record<string, unknown>).startViewTransition;
      }
    });

    it('uses Element.prototype.startViewTransition when supported and suppresses ready/finished rejections', async () => {
      const rejectedReady = Promise.reject(new Error('Transition skipped'));
      const rejectedFinished = Promise.reject(new Error('Transition aborted'));
      const startMock = vi.fn((cb: () => void) => {
        cb();
        return { ready: rejectedReady, finished: rejectedFinished };
      });
      (Element.prototype as unknown as Record<string, unknown>).startViewTransition = startMock;

      const el = document.createElement('div');
      document.body.appendChild(el);
      const updateDOM = vi.fn();
      runScopedViewTransition(el, updateDOM);

      expect(startMock).toHaveBeenCalledTimes(1);
      expect(updateDOM).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      el.remove();
    });

    it('falls back to immediate updateDOM when element is detached or startViewTransition throws synchronously', () => {
      const throwingMock = vi.fn(() => {
        throw new DOMException('InvalidStateError');
      });
      (Element.prototype as unknown as Record<string, unknown>).startViewTransition = throwingMock;

      // Detached element bypasses startViewTransition altogether
      const detached = document.createElement('div');
      const detachedUpdate = vi.fn();
      runScopedViewTransition(detached, detachedUpdate);
      expect(throwingMock).not.toHaveBeenCalled();
      expect(detachedUpdate).toHaveBeenCalledTimes(1);

      // Connected element catches synchronous throw and still runs updateDOM once
      const connected = document.createElement('div');
      document.body.appendChild(connected);
      const connectedUpdate = vi.fn();
      runScopedViewTransition(connected, connectedUpdate);
      expect(throwingMock).toHaveBeenCalledTimes(1);
      expect(connectedUpdate).toHaveBeenCalledTimes(1);
      connected.remove();
    });

    it('bypasses startViewTransition when motion level is reduced', () => {
      const startMock = vi.fn((cb: () => void) => {
        cb();
        return { ready: Promise.resolve() };
      });
      (Element.prototype as unknown as Record<string, unknown>).startViewTransition = startMock;
      document.body.dataset.motionLevel = 'reduced';

      const el = document.createElement('div');
      document.body.appendChild(el);
      const updateDOM = vi.fn();
      runScopedViewTransition(el, updateDOM);

      expect(startMock).not.toHaveBeenCalled();
      expect(updateDOM).toHaveBeenCalledTimes(1);
      el.remove();
    });
  });

  describe('closeAnimatedElement', () => {
    it('sets data-closing, awaits running animations, removes data-closing, and invokes onClosed', async () => {
      const el = document.createElement('div');
      document.body.appendChild(el);

      let resolveAnim!: () => void;
      const finished = new Promise<Animation>((resolve) => {
        resolveAnim = () => resolve({} as Animation);
      });
      el.getAnimations = vi.fn().mockReturnValue([{ finished } as unknown as Animation]);

      const onClosed = vi.fn();
      const promise = closeAnimatedElement(el, onClosed, 1000);

      expect(el.hasAttribute('data-closing')).toBe(true);
      expect(onClosed).not.toHaveBeenCalled();

      resolveAnim();
      await promise;

      expect(el.hasAttribute('data-closing')).toBe(false);
      expect(onClosed).toHaveBeenCalledTimes(1);
      el.remove();
    });

    it('falls back to timeoutMs when an animation never finishes', async () => {
      vi.useFakeTimers();
      try {
        const el = document.createElement('div');
        document.body.appendChild(el);
        const neverFinishes = new Promise<Animation>(() => {});
        el.getAnimations = vi.fn().mockReturnValue([{ finished: neverFinishes } as unknown as Animation]);

        const onClosed = vi.fn();
        const promise = closeAnimatedElement(el, onClosed, 120);
        expect(el.hasAttribute('data-closing')).toBe(true);

        await vi.advanceTimersByTimeAsync(125);
        await promise;

        expect(el.hasAttribute('data-closing')).toBe(false);
        expect(onClosed).toHaveBeenCalledTimes(1);
        el.remove();
      } finally {
        vi.useRealTimers();
      }
    });

    it('skips waiting when motion level is reduced', async () => {
      document.body.dataset.motionLevel = 'reduced';
      const el = document.createElement('div');
      el.setAttribute('data-closing', '');
      const getAnimations = vi.fn();
      el.getAnimations = getAnimations;

      const onClosed = vi.fn();
      await closeAnimatedElement(el, onClosed, 400);

      expect(getAnimations).not.toHaveBeenCalled();
      expect(el.hasAttribute('data-closing')).toBe(false);
      expect(onClosed).toHaveBeenCalledTimes(1);
    });
  });
});
