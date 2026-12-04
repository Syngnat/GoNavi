import React, { useCallback, useEffect, useRef, useState } from 'react';
import { message } from 'antd';
import { useOptionalI18n } from '../../i18n/provider';
import { t as defaultTranslate } from '../../i18n';
import { useStore } from '../../store';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import {
  OPEN_ONBOARDING_GUIDE_EVENT,
  type OnboardingGuideActionKind,
  type OpenOnboardingGuideDetail,
} from '../../utils/onboardingGuideCatalog';
import {
  markOnboardingStepsSeen,
  type OnboardingGuideSession,
  resolveAutoOnboardingSession,
  resolveManualOnboardingSession,
} from '../../utils/onboardingGuideState';
import { openPreferencePage } from '../settings/preferences/preferencePages';
import OnboardingGuideOverlay from './OnboardingGuideOverlay';

export interface OnboardingGuideHostProps {
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  surfaceOpacity?: number;
  isSecurityUpdateIntroOpen: boolean;
  isSecurityUpdateProgressOpen: boolean;
  isBuiltinAIAnnouncementOpen: boolean;
  isReleaseNotesOpen: boolean;
  modalZIndex: number;
}

const AUTO_OPEN_DELAY_MS = 400;

export const OnboardingGuideHost: React.FC<OnboardingGuideHostProps> = ({
  darkMode,
  overlayTheme,
  surfaceOpacity = 1,
  isSecurityUpdateIntroOpen,
  isSecurityUpdateProgressOpen,
  isBuiltinAIAnnouncementOpen,
  isReleaseNotesOpen,
  modalZIndex,
}) => {
  const t = useOptionalI18n()?.t ?? defaultTranslate;
  const [isHydrated, setIsHydrated] = useState<boolean>(
    () => (useStore as any).persist?.hasHydrated?.() ?? true,
  );
  const [session, setSession] = useState<OnboardingGuideSession | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const autoCheckedRef = useRef(false);

  useEffect(() => {
    const persistApi = (useStore as any).persist;
    if (!persistApi || persistApi.hasHydrated?.()) {
      setIsHydrated(true);
      return;
    }
    const unsub = persistApi.onFinishHydration?.(() => {
      setIsHydrated(true);
    });
    return () => {
      unsub?.();
    };
  }, []);

  useEffect(() => {
    if (autoCheckedRef.current) {
      return;
    }
    const candidate = resolveAutoOnboardingSession({
      isHydrated,
      isSecurityUpdateIntroOpen,
      isSecurityUpdateProgressOpen,
      isBuiltinAIAnnouncementOpen,
      isReleaseNotesOpen,
    });
    if (!candidate) {
      if (
        isHydrated
        && !isSecurityUpdateIntroOpen
        && !isSecurityUpdateProgressOpen
        && !isBuiltinAIAnnouncementOpen
        && !isReleaseNotesOpen
      ) {
        autoCheckedRef.current = true;
      }
      return;
    }

    const timer = window.setTimeout(() => {
      autoCheckedRef.current = true;
      setSession(candidate);
      setCurrentIndex(candidate.initialIndex);
    }, AUTO_OPEN_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    isHydrated,
    isSecurityUpdateIntroOpen,
    isSecurityUpdateProgressOpen,
    isBuiltinAIAnnouncementOpen,
    isReleaseNotesOpen,
  ]);

  useEffect(() => {
    const handleManualOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenOnboardingGuideDetail>).detail;
      const next = resolveManualOnboardingSession(
        detail?.mode ?? 'full',
        detail?.startStepId,
      );
      if (!next) return;
      autoCheckedRef.current = true;
      setSession(next);
      setCurrentIndex(next.initialIndex);
    };

    window.addEventListener(OPEN_ONBOARDING_GUIDE_EVENT, handleManualOpen);
    return () => {
      window.removeEventListener(OPEN_ONBOARDING_GUIDE_EVENT, handleManualOpen);
    };
  }, []);

  const persistActiveSession = useCallback((currentSession: OnboardingGuideSession | null) => {
    if (!currentSession) return;
    markOnboardingStepsSeen(
      currentSession.steps.map((item) => item.id),
      { markFullTourCompleted: currentSession.mode === 'full' },
    );
  }, []);

  const handleSkip = useCallback(() => {
    persistActiveSession(session);
    setSession(null);
    void message.info(t('onboarding.guide.message.skip_hint'));
  }, [persistActiveSession, session, t]);

  const handleComplete = useCallback(() => {
    persistActiveSession(session);
    setSession(null);
  }, [persistActiveSession, session]);

  const handleAction = useCallback(
    (action: OnboardingGuideActionKind) => {
      persistActiveSession(session);
      setSession(null);

      switch (action) {
        case 'open-layout-settings':
          openPreferencePage('layout-settings');
          break;
        case 'open-editor-settings':
          openPreferencePage('editor-settings');
          break;
        case 'create-query-tab':
          window.dispatchEvent(new CustomEvent('gonavi:create-query-tab'));
          break;
        case 'open-connection-groups':
          window.dispatchEvent(
            new CustomEvent('gonavi:open-connection-tag-form', { detail: {} }),
          );
          break;
        case 'open-ai-panel': {
          const state = useStore.getState();
          if (!state.aiPanelVisible) {
            state.setAIPanelVisible(true);
          }
          break;
        }
        case 'open-shortcut-settings':
          window.dispatchEvent(new CustomEvent('gonavi:open-shortcut-settings'));
          break;
      }
    },
    [persistActiveSession, session],
  );

  return (
    <OnboardingGuideOverlay
      open={Boolean(session)}
      mode={session?.mode ?? 'full'}
      steps={session?.steps ?? []}
      currentIndex={currentIndex}
      darkMode={darkMode}
      overlayTheme={overlayTheme}
      surfaceOpacity={surfaceOpacity}
      zIndex={modalZIndex}
      onStepChange={setCurrentIndex}
      onSkip={handleSkip}
      onComplete={handleComplete}
      onAction={handleAction}
    />
  );
};

export default OnboardingGuideHost;
