import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../store';
import { DEFAULT_APPEARANCE, PERSIST_VERSION } from '../store/storeConstants';
import { sanitizeAppearance } from '../store/storeSettingsSanitizers';
import { resolveEffectiveMotionLevel, shouldReduceMotion } from './runtimeCapability';

describe('resolveEffectiveMotionLevel', () => {
  it('forces reduced motion whenever low-spec mode is active', () => {
    expect(
      resolveEffectiveMotionLevel({
        motionLevel: 'fluid',
        reduceMotion: false,
        lowSpecActive: true,
        prefersReducedMotion: false,
      }),
    ).toBe('reduced');

    expect(
      resolveEffectiveMotionLevel({
        motionLevel: 'snappy',
        reduceMotion: false,
        lowSpecActive: true,
        prefersReducedMotion: false,
      }),
    ).toBe('reduced');
  });

  it('forces reduced motion when reduceMotion is true or motionLevel is reduced', () => {
    expect(
      resolveEffectiveMotionLevel({
        motionLevel: 'fluid',
        reduceMotion: true,
        lowSpecActive: false,
      }),
    ).toBe('reduced');

    expect(
      resolveEffectiveMotionLevel({
        motionLevel: 'reduced',
        reduceMotion: false,
        lowSpecActive: false,
      }),
    ).toBe('reduced');
  });

  it('honors OS prefersReducedMotion only when motionLevel is unset', () => {
    expect(
      resolveEffectiveMotionLevel({
        motionLevel: undefined,
        reduceMotion: false,
        lowSpecActive: false,
        prefersReducedMotion: true,
      }),
    ).toBe('reduced');

    expect(
      resolveEffectiveMotionLevel({
        motionLevel: null,
        reduceMotion: false,
        lowSpecActive: false,
        prefersReducedMotion: true,
      }),
    ).toBe('reduced');

    expect(
      resolveEffectiveMotionLevel({
        motionLevel: 'fluid',
        reduceMotion: false,
        lowSpecActive: false,
        prefersReducedMotion: true,
      }),
    ).toBe('fluid');

    expect(
      resolveEffectiveMotionLevel({
        motionLevel: 'snappy',
        reduceMotion: false,
        lowSpecActive: false,
        prefersReducedMotion: true,
      }),
    ).toBe('snappy');
  });

  it('returns snappy when explicitly configured and fluid by default', () => {
    expect(
      resolveEffectiveMotionLevel({
        motionLevel: 'fluid',
        reduceMotion: false,
        lowSpecActive: false,
        prefersReducedMotion: false,
      }),
    ).toBe('fluid');

    expect(
      resolveEffectiveMotionLevel({
        motionLevel: 'snappy',
        reduceMotion: false,
        lowSpecActive: false,
        prefersReducedMotion: false,
      }),
    ).toBe('snappy');

    expect(
      resolveEffectiveMotionLevel({
        motionLevel: undefined,
        reduceMotion: false,
        lowSpecActive: false,
        prefersReducedMotion: false,
      }),
    ).toBe('fluid');
  });

  it('keeps legacy shouldReduceMotion intact', () => {
    expect(shouldReduceMotion(true, false)).toBe(true);
    expect(shouldReduceMotion(false, true)).toBe(true);
    expect(shouldReduceMotion(false, false)).toBe(false);
  });
});

describe('sanitizeAppearance & store motionLevel backwards compatibility', () => {
  beforeEach(() => {
    useStore.setState({
      appearance: sanitizeAppearance({ ...DEFAULT_APPEARANCE }, PERSIST_VERSION),
    });
  });

  it('derives motionLevel cleanly when absent in legacy persisted storage', () => {
    const legacyDefault = sanitizeAppearance({}, PERSIST_VERSION);
    expect(legacyDefault.motionLevel).toBe('fluid');
    expect(legacyDefault.reduceMotion).toBe(false);

    const legacyReduced = sanitizeAppearance({ reduceMotion: true }, PERSIST_VERSION);
    expect(legacyReduced.motionLevel).toBe('reduced');
    expect(legacyReduced.reduceMotion).toBe(true);

    const legacyFull = sanitizeAppearance({ reduceMotion: false }, PERSIST_VERSION);
    expect(legacyFull.motionLevel).toBe('fluid');
    expect(legacyFull.reduceMotion).toBe(false);
  });

  it('preserves valid motionLevel and synchronizes reduceMotion boolean even if snapshot conflicts', () => {
    const fluid = sanitizeAppearance({ motionLevel: 'fluid' }, PERSIST_VERSION);
    expect(fluid.motionLevel).toBe('fluid');
    expect(fluid.reduceMotion).toBe(false);

    const fluidWithConflictingReduce = sanitizeAppearance(
      { motionLevel: 'fluid', reduceMotion: true },
      PERSIST_VERSION,
    );
    expect(fluidWithConflictingReduce.motionLevel).toBe('fluid');
    expect(fluidWithConflictingReduce.reduceMotion).toBe(false);

    const snappy = sanitizeAppearance({ motionLevel: 'snappy' }, PERSIST_VERSION);
    expect(snappy.motionLevel).toBe('snappy');
    expect(snappy.reduceMotion).toBe(false);

    const reduced = sanitizeAppearance({ motionLevel: 'reduced' }, PERSIST_VERSION);
    expect(reduced.motionLevel).toBe('reduced');
    expect(reduced.reduceMotion).toBe(true);

    const reducedWithConflictingBoolean = sanitizeAppearance(
      { motionLevel: 'reduced', reduceMotion: false },
      PERSIST_VERSION,
    );
    expect(reducedWithConflictingBoolean.motionLevel).toBe('reduced');
    expect(reducedWithConflictingBoolean.reduceMotion).toBe(true);
  });

  it('supports partial setAppearance({ motionLevel }) without reduceMotion and partial setAppearance({ reduceMotion }) without motionLevel', () => {
    // Starting from snappy/false, partial motionLevel-only patches update both fields
    useStore.getState().setAppearance({ motionLevel: 'fluid' });
    expect(useStore.getState().appearance.motionLevel).toBe('fluid');
    expect(useStore.getState().appearance.reduceMotion).toBe(false);

    useStore.getState().setAppearance({ motionLevel: 'reduced' });
    expect(useStore.getState().appearance.motionLevel).toBe('reduced');
    expect(useStore.getState().appearance.reduceMotion).toBe(true);

    useStore.getState().setAppearance({ motionLevel: 'snappy' });
    expect(useStore.getState().appearance.motionLevel).toBe('snappy');
    expect(useStore.getState().appearance.reduceMotion).toBe(false);

    // Partial reduceMotion-only patch from fluid preserves fluid when toggled back off
    useStore.getState().setAppearance({ motionLevel: 'fluid' });
    useStore.getState().setAppearance({ reduceMotion: true });
    expect(useStore.getState().appearance.motionLevel).toBe('reduced');
    expect(useStore.getState().appearance.reduceMotion).toBe(true);

    // From reduced, toggling reduceMotion: false returns to fluid default
    useStore.getState().setAppearance({ reduceMotion: false });
    expect(useStore.getState().appearance.motionLevel).toBe('fluid');
    expect(useStore.getState().appearance.reduceMotion).toBe(false);
  });

  it('rejects invalid persisted motionLevel values safely', () => {
    const dirty = sanitizeAppearance(
      { motionLevel: 'hyperdrive' as never, reduceMotion: false },
      PERSIST_VERSION,
    );
    expect(dirty.motionLevel).toBe('fluid');
    expect(dirty.reduceMotion).toBe(false);
  });
});
