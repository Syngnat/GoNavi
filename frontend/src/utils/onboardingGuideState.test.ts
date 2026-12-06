// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ONBOARDING_GUIDE_STEPS,
  type OnboardingGuideStepDef,
} from './onboardingGuideCatalog';
import {
  loadOnboardingGuideProgress,
  markOnboardingStepsSeen,
  ONBOARDING_GUIDE_STORAGE_KEY,
  resetOnboardingGuideProgress,
  resolveAutoOnboardingSession,
  resolveManualOnboardingSession,
} from './onboardingGuideState';

const makeStep = (
  id: string,
  category: 'core' | 'feature' = 'core',
): OnboardingGuideStepDef => ({
  id,
  category,
  sinceVersion: '1.2.6',
  titleKey: `step.${id}.title`,
  descriptionKey: `step.${id}.desc`,
  bulletKeys: [],
  visual: 'welcome',
});

describe('onboardingGuideState', () => {
  beforeEach(() => {
    resetOnboardingGuideProgress();
  });

  it('starts the full tour on first launch when not blocked by higher-priority modals', () => {
    const session = resolveAutoOnboardingSession({
      isHydrated: true,
      isSecurityUpdateIntroOpen: false,
      isSecurityUpdateProgressOpen: false,
      isBuiltinAIAnnouncementOpen: false,
      isReleaseNotesOpen: false,
    });

    expect(session).not.toBeNull();
    expect(session?.mode).toBe('full');
    expect(session?.steps).toHaveLength(ONBOARDING_GUIDE_STEPS.length);
    expect(session?.steps.map((s) => s.id)).toContain('top-toolbar-customization');
    expect(session?.steps.map((s) => s.id)).toContain('query-toolbar-customization');
    expect(session?.steps.map((s) => s.id)).toContain('connection-profiles');
  });

  it('defers while store is unhydrated or any startup priority modal is open', () => {
    expect(
      resolveAutoOnboardingSession({
        isHydrated: false,
        isSecurityUpdateIntroOpen: false,
        isSecurityUpdateProgressOpen: false,
        isBuiltinAIAnnouncementOpen: false,
        isReleaseNotesOpen: false,
      }),
    ).toBeNull();

    expect(
      resolveAutoOnboardingSession({
        isHydrated: true,
        isSecurityUpdateIntroOpen: true,
        isSecurityUpdateProgressOpen: false,
        isBuiltinAIAnnouncementOpen: false,
        isReleaseNotesOpen: false,
      }),
    ).toBeNull();

    expect(
      resolveAutoOnboardingSession({
        isHydrated: true,
        isSecurityUpdateIntroOpen: false,
        isSecurityUpdateProgressOpen: false,
        isBuiltinAIAnnouncementOpen: true,
        isReleaseNotesOpen: false,
      }),
    ).toBeNull();

    expect(
      resolveAutoOnboardingSession({
        isHydrated: true,
        isSecurityUpdateIntroOpen: false,
        isSecurityUpdateProgressOpen: false,
        isBuiltinAIAnnouncementOpen: false,
        isReleaseNotesOpen: true,
      }),
    ).toBeNull();
  });

  it('does not re-trigger automatically once completed or skipped, and shows only unseen features on upgrade', () => {
    markOnboardingStepsSeen(
      ONBOARDING_GUIDE_STEPS.map((s) => s.id),
      { markFullTourCompleted: true },
    );

    expect(
      resolveAutoOnboardingSession({
        isHydrated: true,
        isSecurityUpdateIntroOpen: false,
        isSecurityUpdateProgressOpen: false,
        isBuiltinAIAnnouncementOpen: false,
        isReleaseNotesOpen: false,
      }),
    ).toBeNull();

    const upgradedSteps: OnboardingGuideStepDef[] = [
      ...ONBOARDING_GUIDE_STEPS,
      makeStep('new-feature-v127', 'feature'),
      makeStep('new-core-only', 'core'),
    ];
    const whatsNewSession = resolveAutoOnboardingSession({
      isHydrated: true,
      isSecurityUpdateIntroOpen: false,
      isSecurityUpdateProgressOpen: false,
      isBuiltinAIAnnouncementOpen: false,
      isReleaseNotesOpen: false,
      steps: upgradedSteps,
    });

    expect(whatsNewSession).not.toBeNull();
    expect(whatsNewSession?.mode).toBe('whats-new');
    expect(whatsNewSession?.steps.map((s) => s.id)).toEqual(['new-feature-v127']);
  });

  it('recovers gracefully from malformed localStorage payloads and resolves manual replay sessions', () => {
    localStorage.setItem(ONBOARDING_GUIDE_STORAGE_KEY, '{not-valid-json');
    expect(loadOnboardingGuideProgress()).toEqual({
      completedFullTour: false,
      seenStepIds: [],
    });

    const manual = resolveManualOnboardingSession('full', 'query-toolbar-customization');
    expect(manual?.mode).toBe('full');
    expect(manual?.initialIndex).toBe(
      ONBOARDING_GUIDE_STEPS.findIndex((s) => s.id === 'query-toolbar-customization'),
    );
  });
});
