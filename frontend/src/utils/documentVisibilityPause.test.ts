/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  getUserIdleDurationMs,
  isDocumentHidden,
  isUserIdle,
  markUserActivity,
  resetUserActivityTrackerForTests,
  startVisibilityAndIdlePolling,
  subscribeDocumentVisibility,
  subscribeUserActivity,
} from './documentVisibilityPause';

describe('documentVisibilityPause', () => {
  afterEach(() => {
    resetUserActivityTrackerForTests();
    vi.useRealTimers();
    delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
  });

  it('reports document visibility and fires visibility change callbacks', () => {
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    const observed: boolean[] = [];
    const unsubscribe = subscribeDocumentVisibility((hidden) => observed.push(hidden));

    expect(isDocumentHidden()).toBe(false);
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(isDocumentHidden()).toBe(true);

    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(isDocumentHidden()).toBe(false);
    expect(observed).toEqual([true, false]);

    unsubscribe();
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(observed).toEqual([true, false]);
  });

  it('tracks idle duration and resets on throttled document activity events', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));

    const onActivity = vi.fn();
    const unsubscribe = subscribeUserActivity(onActivity);
    markUserActivity();

    expect(isUserIdle(60_000)).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(getUserIdleDurationMs()).toBe(60_000);
    expect(isUserIdle(60_000)).toBe(true);

    document.dispatchEvent(new Event('keydown'));
    expect(onActivity).toHaveBeenCalledTimes(1);
    expect(isUserIdle(60_000)).toBe(false);

    // Events inside the 1s throttle window do not re-trigger subscribers.
    vi.advanceTimersByTime(500);
    document.dispatchEvent(new Event('pointerdown'));
    expect(onActivity).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(600);
    document.dispatchEvent(new Event('pointerdown'));
    expect(onActivity).toHaveBeenCalledTimes(2);

    unsubscribe();
  });

  it('resets baseline safely if system clock moves backward in tests', () => {
    markUserActivity(10_000);
    expect(getUserIdleDurationMs(5_000)).toBe(0);
    expect(isUserIdle(1_000, 5_000)).toBe(false);
  });

  it('does not let markUserActivity suppress real user event notifications and wakes on window focus', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));

    const onActivity = vi.fn();
    const unsubscribe = subscribeUserActivity(onActivity);
    // Calling markUserActivity right before a real click must not throttle subscribers.
    markUserActivity();
    document.dispatchEvent(new Event('pointerdown'));
    expect(onActivity).toHaveBeenCalledTimes(1);

    // Alt-Tabbing back to a visible unfocused window wakes subscribers via window focus.
    vi.advanceTimersByTime(150_000);
    expect(isUserIdle(120_000)).toBe(true);
    window.dispatchEvent(new Event('focus'));
    expect(onActivity).toHaveBeenCalledTimes(2);
    expect(isUserIdle(120_000)).toBe(false);
    unsubscribe();
  });

  it('startVisibilityAndIdlePolling clears interval on hidden/idle and resumes on focus/visibility', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });

    const onTick = vi.fn();
    const stop = startVisibilityAndIdlePolling({
      intervalMs: 1_000,
      idleSuspendMs: 5_000,
      onTick,
    });

    vi.advanceTimersByTime(4_000);
    expect(onTick).toHaveBeenCalledTimes(4);

    // Past 5s idle while visible: suspends completely across hours.
    vi.advanceTimersByTime(60 * 60 * 1_000);
    expect(onTick).toHaveBeenCalledTimes(4);

    // Window focus resumes immediately and restarts interval.
    window.dispatchEvent(new Event('focus'));
    expect(onTick).toHaveBeenCalledTimes(5);
    vi.advanceTimersByTime(2_000);
    expect(onTick).toHaveBeenCalledTimes(7);

    // Hidden pauses immediately.
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(60_000);
    expect(onTick).toHaveBeenCalledTimes(7);

    // Visible resumes immediately.
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onTick).toHaveBeenCalledTimes(8);

    stop();
  });
});
