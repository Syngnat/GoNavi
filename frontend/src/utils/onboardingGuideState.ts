import {
  ONBOARDING_GUIDE_STEPS,
  type OnboardingGuideMode,
  type OnboardingGuideStepDef,
} from './onboardingGuideCatalog';

export const ONBOARDING_GUIDE_STORAGE_KEY = 'gonavi.onboarding.guide.v1';
const MAX_SEEN_IDS = 120;

export interface OnboardingGuideProgress {
  completedFullTour: boolean;
  seenStepIds: string[];
  updatedAt?: number;
}

export interface AutoOnboardingSessionInput {
  isHydrated: boolean;
  isSecurityUpdateIntroOpen: boolean;
  isSecurityUpdateProgressOpen: boolean;
  isBuiltinAIAnnouncementOpen: boolean;
  isReleaseNotesOpen: boolean;
  progress?: OnboardingGuideProgress;
  steps?: readonly OnboardingGuideStepDef[];
}

export interface OnboardingGuideSession {
  mode: OnboardingGuideMode;
  steps: OnboardingGuideStepDef[];
  initialIndex: number;
}

const DEFAULT_PROGRESS: OnboardingGuideProgress = {
  completedFullTour: false,
  seenStepIds: [],
};

const normalizeSeenIds = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= MAX_SEEN_IDS) break;
  }
  return result;
};

export const loadOnboardingGuideProgress = (): OnboardingGuideProgress => {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_PROGRESS, seenStepIds: [] };
  }
  try {
    const raw = localStorage.getItem(ONBOARDING_GUIDE_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_PROGRESS, seenStepIds: [] };
    }
    const parsed = JSON.parse(raw) as Partial<OnboardingGuideProgress> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_PROGRESS, seenStepIds: [] };
    }
    return {
      completedFullTour: parsed.completedFullTour === true,
      seenStepIds: normalizeSeenIds(parsed.seenStepIds),
      updatedAt: typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
        ? parsed.updatedAt
        : undefined,
    };
  } catch {
    return { ...DEFAULT_PROGRESS, seenStepIds: [] };
  }
};

export const saveOnboardingGuideProgress = (progress: OnboardingGuideProgress): void => {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    const payload: OnboardingGuideProgress = {
      completedFullTour: Boolean(progress.completedFullTour),
      seenStepIds: normalizeSeenIds(progress.seenStepIds),
      updatedAt: typeof progress.updatedAt === 'number' ? progress.updatedAt : Date.now(),
    };
    localStorage.setItem(ONBOARDING_GUIDE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private mode restrictions.
  }
};

export const markOnboardingStepsSeen = (
  stepIds: readonly string[],
  options?: { markFullTourCompleted?: boolean },
): OnboardingGuideProgress => {
  const current = loadOnboardingGuideProgress();
  const merged = normalizeSeenIds([...stepIds, ...current.seenStepIds]);
  const next: OnboardingGuideProgress = {
    completedFullTour:
      current.completedFullTour || options?.markFullTourCompleted === true,
    seenStepIds: merged,
    updatedAt: Date.now(),
  };
  saveOnboardingGuideProgress(next);
  return next;
};

export const resetOnboardingGuideProgress = (): void => {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.removeItem(ONBOARDING_GUIDE_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
};

export const resolveAutoOnboardingSession = (
  input: AutoOnboardingSessionInput,
): OnboardingGuideSession | null => {
  if (!input.isHydrated) {
    return null;
  }
  if (
    input.isSecurityUpdateIntroOpen
    || input.isSecurityUpdateProgressOpen
    || input.isBuiltinAIAnnouncementOpen
    || input.isReleaseNotesOpen
  ) {
    return null;
  }

  const steps = input.steps ?? ONBOARDING_GUIDE_STEPS;
  if (steps.length === 0) {
    return null;
  }

  const progress = input.progress ?? loadOnboardingGuideProgress();
  if (!progress.completedFullTour) {
    return {
      mode: 'full',
      steps: [...steps],
      initialIndex: 0,
    };
  }

  const seenSet = new Set(progress.seenStepIds);
  const unseenFeatureSteps = steps.filter(
    (step) => step.category === 'feature' && !seenSet.has(step.id),
  );
  if (unseenFeatureSteps.length === 0) {
    return null;
  }

  return {
    mode: 'whats-new',
    steps: unseenFeatureSteps,
    initialIndex: 0,
  };
};

export const resolveManualOnboardingSession = (
  mode: OnboardingGuideMode = 'full',
  startStepId?: string,
  steps: readonly OnboardingGuideStepDef[] = ONBOARDING_GUIDE_STEPS,
): OnboardingGuideSession | null => {
  if (steps.length === 0) {
    return null;
  }
  const featureSteps = steps.filter((step) => step.category === 'feature');
  const resolvedSteps =
    mode === 'whats-new' && featureSteps.length > 0 ? featureSteps : [...steps];
  const resolvedMode: OnboardingGuideMode =
    mode === 'whats-new' && featureSteps.length > 0 ? 'whats-new' : 'full';
  const normalizedStartId = String(startStepId || '').trim();
  const matchedIndex = normalizedStartId
    ? resolvedSteps.findIndex((step) => step.id === normalizedStartId)
    : 0;
  return {
    mode: resolvedMode,
    steps: resolvedSteps,
    initialIndex: matchedIndex >= 0 ? matchedIndex : 0,
  };
};
