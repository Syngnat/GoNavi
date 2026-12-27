export type AppearanceMotionLevel = 'fluid' | 'snappy' | 'reduced';

export const APPEARANCE_MOTION_LEVELS: readonly AppearanceMotionLevel[] = [
  'fluid',
  'snappy',
  'reduced',
] as const;

export const DEFAULT_APPEARANCE_MOTION_LEVEL: AppearanceMotionLevel = 'fluid';

export const isAppearanceMotionLevel = (
  value: unknown,
): value is AppearanceMotionLevel =>
  value === 'fluid' || value === 'snappy' || value === 'reduced';

export interface AppearanceMotionFieldInput {
  motionLevel?: unknown;
  reduceMotion?: unknown;
}

export const resolveConfiguredMotionLevel = (
  input: AppearanceMotionFieldInput | null | undefined,
): AppearanceMotionLevel => {
  if (input && isAppearanceMotionLevel(input.motionLevel)) {
    return input.motionLevel;
  }
  return input?.reduceMotion === true ? 'reduced' : DEFAULT_APPEARANCE_MOTION_LEVEL;
};

// Resolves partial setAppearance(patch) priority before merging with previous state.appearance:
// 1. Explicit valid patch.motionLevel drives both motionLevel and reduceMotion.
// 2. Explicit boolean patch.reduceMotion (without patch.motionLevel) maps true -> 'reduced'
//    and false -> previous non-reduced tier ('snappy' if prev was 'snappy', otherwise 'fluid').
export const resolveAppearanceMotionPatch = (
  prev: AppearanceMotionFieldInput | null | undefined,
  patch: AppearanceMotionFieldInput | null | undefined,
): Partial<{ motionLevel: AppearanceMotionLevel; reduceMotion: boolean }> => {
  if (!patch || typeof patch !== 'object') {
    return {};
  }
  if (isAppearanceMotionLevel(patch.motionLevel)) {
    return {
      motionLevel: patch.motionLevel,
      reduceMotion: patch.motionLevel === 'reduced',
    };
  }
  if (typeof patch.reduceMotion === 'boolean') {
    const fallbackActiveTier: AppearanceMotionLevel =
      prev && prev.motionLevel === 'snappy' ? 'snappy' : DEFAULT_APPEARANCE_MOTION_LEVEL;
    return {
      motionLevel: patch.reduceMotion ? 'reduced' : fallbackActiveTier,
      reduceMotion: patch.reduceMotion,
    };
  }
  return {};
};

// Sanitizes a single persisted/hydrated appearance snapshot:
// Valid raw.motionLevel always takes precedence and syncs reduceMotion;
// legacy snapshots without valid motionLevel derive it from raw.reduceMotion.
export const sanitizeAppearanceMotionFields = (
  raw: AppearanceMotionFieldInput | null | undefined,
  sanitizeReduceMotionFn: (value: unknown) => boolean = (value) => value === true,
): { motionLevel: AppearanceMotionLevel; reduceMotion: boolean } => {
  if (raw && isAppearanceMotionLevel(raw.motionLevel)) {
    return {
      motionLevel: raw.motionLevel,
      reduceMotion: raw.motionLevel === 'reduced',
    };
  }
  const reduceMotion = sanitizeReduceMotionFn(raw?.reduceMotion);
  return {
    motionLevel: reduceMotion ? 'reduced' : DEFAULT_APPEARANCE_MOTION_LEVEL,
    reduceMotion,
  };
};
