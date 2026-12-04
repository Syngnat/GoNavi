import React from 'react';
import { CheckOutlined, LockOutlined } from '@ant-design/icons';
import { useOptionalI18n } from '../../i18n/provider';
import { t as defaultTranslate } from '../../i18n';
import { useStore } from '../../store';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import type { OnboardingGuideControlPreset } from '../../utils/onboardingGuideCatalog';
import { DEFAULT_TOOLBAR_CUSTOMIZATION } from '../../utils/toolbarButtonConfig';
import { buildOnboardingControlGroups } from './onboardingStepControlGroups';

export interface OnboardingStepControlsProps {
  preset: OnboardingGuideControlPreset;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
}

export const OnboardingStepControls: React.FC<OnboardingStepControlsProps> = ({
  preset,
  darkMode,
  overlayTheme,
}) => {
  const t = useOptionalI18n()?.t ?? defaultTranslate;
  const appearance = useStore((state) => state.appearance);
  const queryOptions = useStore((state) => state.queryOptions);
  const themePreference = useStore((state) => state.themePreference);
  const aiPanelVisible = useStore((state) => state.aiPanelVisible);
  const aiChatOpenMode = useStore((state) => state.aiChatOpenMode);
  const setAppearance = useStore((state) => state.setAppearance);
  const setQueryOptions = useStore((state) => state.setQueryOptions);
  const setTheme = useStore((state) => state.setTheme);
  const setThemePreference = useStore((state) => state.setThemePreference);
  const setAIPanelVisible = useStore((state) => state.setAIPanelVisible);
  const setAIChatOpenMode = useStore((state) => state.setAIChatOpenMode);

  const topCustomization = appearance.topToolbarCustomization ?? DEFAULT_TOOLBAR_CUSTOMIZATION;
  const queryCustomization = appearance.queryToolbarCustomization ?? DEFAULT_TOOLBAR_CUSTOMIZATION;

  const groups = buildOnboardingControlGroups({
    preset,
    t,
    appearance,
    queryOptions,
    themePreference,
    aiPanelVisible,
    aiChatOpenMode,
    setAppearance,
    setQueryOptions,
    setTheme,
    setThemePreference,
    setAIPanelVisible,
    setAIChatOpenMode,
  });

  const canResetToolbar =
    (preset === 'top-toolbar' && topCustomization.hidden.length > 0)
    || (preset === 'query-toolbar' && queryCustomization.hidden.length > 0);

  const handleResetToolbar = () => {
    if (preset === 'top-toolbar') {
      setAppearance({ topToolbarCustomization: { ...topCustomization, hidden: [] } });
      return;
    }
    if (preset === 'query-toolbar') {
      setAppearance({ queryToolbarCustomization: { ...queryCustomization, hidden: [] } });
    }
  };

  return (
    <div
      className="gn-onboarding-controls"
      data-onboarding-controls={preset}
      data-dark={darkMode ? 'true' : 'false'}
    >
      <div className="gn-onboarding-controls-header">
        <span className="gn-onboarding-controls-hint" style={{ color: overlayTheme.mutedText }}>
          {t('onboarding.guide.controls.hint')}
        </span>
        {canResetToolbar && (
          <button
            type="button"
            className="gn-onboarding-controls-reset"
            data-onboarding-controls-reset={preset}
            style={{ color: overlayTheme.iconColor }}
            onClick={handleResetToolbar}
          >
            {t('settings.toolbar_customization.action.reset')}
          </button>
        )}
      </div>

      {groups.map((group) => (
        <div
          key={group.id}
          className="gn-onboarding-control-group"
          data-onboarding-control-group={group.id}
        >
          <span
            className="gn-onboarding-control-group-title"
            style={{ color: overlayTheme.mutedText }}
          >
            {group.label}
          </span>
          <div className="gn-onboarding-control-chips">
            {group.items.map((item) => (
              <button
                key={item.id}
                type="button"
                className="gn-onboarding-toggle-chip"
                aria-pressed={item.active}
                disabled={item.locked}
                data-onboarding-toggle={item.id}
                data-active={item.active ? 'true' : 'false'}
                data-locked={item.locked ? 'true' : 'false'}
                onClick={item.onToggle}
              >
                {item.locked ? (
                  <LockOutlined />
                ) : item.active ? (
                  <CheckOutlined />
                ) : (
                  <span className="gn-onboarding-toggle-dot" aria-hidden="true" />
                )}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

export default OnboardingStepControls;
