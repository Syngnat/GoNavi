import { describe, expect, it } from 'vitest';

import { resolveVisibleStartupWindowBounds } from './windowRestoreBounds';
import { clampToMainWindowMinSize, MIN_MAIN_WINDOW_HEIGHT, MIN_MAIN_WINDOW_WIDTH } from './windowMinSize';

describe('windowMinSize', () => {
  it('keeps the shell minimum aligned with the Go window guard', () => {
    expect(MIN_MAIN_WINDOW_WIDTH).toBe(900);
    expect(MIN_MAIN_WINDOW_HEIGHT).toBe(600);
  });

  it('raises sub-minimum sizes instead of lowering the window minimum', () => {
    expect(clampToMainWindowMinSize(400, 300)).toEqual({ width: 900, height: 600 });
    expect(clampToMainWindowMinSize(320, 1200)).toEqual({ width: 900, height: 1200 });
    expect(clampToMainWindowMinSize(1600, 320)).toEqual({ width: 1600, height: 600 });
    expect(clampToMainWindowMinSize(1440, 900)).toEqual({ width: 1440, height: 900 });
  });

  it('is the safety net when a small screen shrinks the restore bounds', () => {
    // A 800x600 work area legitimately shrinks the restored size to fit the
    // screen. That value must never reach Wails' SetSize unclamped, because v3
    // permanently lowers MinWidth/MinHeight to whatever it receives.
    const restored = resolveVisibleStartupWindowBounds(
      { width: 1440, height: 900, x: 0, y: 0 },
      { availWidth: 800, availHeight: 600, availLeft: 0, availTop: 0 },
    );
    const guarded = clampToMainWindowMinSize(restored.width, restored.height);
    expect(guarded.width).toBeGreaterThanOrEqual(MIN_MAIN_WINDOW_WIDTH);
    expect(guarded.height).toBeGreaterThanOrEqual(MIN_MAIN_WINDOW_HEIGHT);
  });
});
