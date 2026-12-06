import { describe, expect, it } from 'vitest';
import { computePopoverPlacement } from './useOnboardingTargetRect';

describe('computePopoverPlacement', () => {
  const viewport = { width: 1280, height: 800 };
  const cardSize = { width: 400, height: 320 };

  it('centers the card when targetRect is null', () => {
    const pos = computePopoverPlacement(null, cardSize, viewport, 'bottom');
    expect(pos.placement).toBe('center');
    expect(pos.left).toBe(Math.round((1280 - 400) / 2));
    expect(pos.top).toBe(Math.round((800 - 320) / 2));
  });

  it('places card below a top toolbar anchor without crossing titlebar safe top', () => {
    const pos = computePopoverPlacement(
      { top: 10, left: 200, width: 320, height: 32 },
      cardSize,
      viewport,
      'bottom',
    );
    expect(pos.placement).toBe('bottom');
    expect(pos.top).toBeGreaterThanOrEqual(42);
    expect(pos.left).toBeGreaterThanOrEqual(16);
  });

  it('falls back away from an edge when preferred side lacks vertical room', () => {
    const pos = computePopoverPlacement(
      { top: 720, left: 200, width: 320, height: 48 },
      cardSize,
      viewport,
      'bottom',
    );
    expect(pos.placement).toBe('top');
    expect(pos.top).toBeLessThan(720);
  });

  it('places card to the right of a sidebar anchor when width allows', () => {
    const pos = computePopoverPlacement(
      { top: 180, left: 12, width: 240, height: 300 },
      cardSize,
      viewport,
      'right',
    );
    expect(pos.placement).toBe('right');
    expect(pos.left).toBeGreaterThan(252);
  });
});
