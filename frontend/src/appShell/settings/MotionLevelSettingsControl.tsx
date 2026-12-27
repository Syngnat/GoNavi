import SettingsPills, { type PillOption } from '../../components/settings/SettingsPills';
import type { I18nParams } from '../../i18n/types';
import type { AppearanceSettings } from '../../store/storeStateTypes';
import {
  type AppearanceMotionLevel,
  resolveConfiguredMotionLevel,
} from '../../types/appearanceMotion';
import {
  detectRuntimeCapabilityCached,
  resolveEffectiveMotionLevel,
  resolveLowSpecModeActive,
} from '../../utils/runtimeCapability';

export type MotionSettingsTranslateFn = (key: string, params?: I18nParams) => string;

export const resolveTranslatedMotionText = (
  translated: string,
  key: string,
  fallback: string,
): string => (translated === key ? fallback : translated);

interface MotionLevelLocalizedCopy {
  controlAriaLabel: string;
  lowSpecOverrideHint: string;
  options: PillOption<AppearanceMotionLevel>[];
  previewLabelByLevel: Record<AppearanceMotionLevel, string>;
}

const buildMotionLevelLocalizedCopy = (
  t: MotionSettingsTranslateFn,
): MotionLevelLocalizedCopy => {
  const fluidLabel = resolveTranslatedMotionText(
    t('app.theme.appearance.motion_level.fluid', { defaultValue: 'Fluid' }),
    'app.theme.appearance.motion_level.fluid',
    'Fluid',
  );
  const snappyLabel = resolveTranslatedMotionText(
    t('app.theme.appearance.motion_level.snappy', { defaultValue: 'Snappy' }),
    'app.theme.appearance.motion_level.snappy',
    'Snappy',
  );
  const reducedLabel = resolveTranslatedMotionText(
    t('app.theme.appearance.motion_level.reduced', { defaultValue: 'Reduced Motion' }),
    'app.theme.appearance.motion_level.reduced',
    'Reduced Motion',
  );

  return {
    controlAriaLabel: resolveTranslatedMotionText(
      t('app.theme.appearance.motion_level', { defaultValue: 'Interface Motion' }),
      'app.theme.appearance.motion_level',
      'Interface Motion',
    ),
    lowSpecOverrideHint: resolveTranslatedMotionText(
      t('app.theme.appearance.motion_level.low_spec_override', {
        defaultValue: 'Low-spec mode is active; motion is currently overridden to Reduced Motion.',
      }),
      'app.theme.appearance.motion_level.low_spec_override',
      'Low-spec mode is active; motion is currently overridden to Reduced Motion.',
    ),
    options: [
      { value: 'fluid', label: fluidLabel },
      { value: 'snappy', label: snappyLabel },
      { value: 'reduced', label: reducedLabel },
    ],
    previewLabelByLevel: {
      fluid: resolveTranslatedMotionText(
        t('app.theme.appearance.motion_level.preview_fluid', {
          defaultValue: 'Fluid transitions (220ms)',
        }),
        'app.theme.appearance.motion_level.preview_fluid',
        'Fluid transitions (220ms)',
      ),
      snappy: resolveTranslatedMotionText(
        t('app.theme.appearance.motion_level.preview_snappy', {
          defaultValue: 'Snappy response (140ms)',
        }),
        'app.theme.appearance.motion_level.preview_snappy',
        'Snappy response (140ms)',
      ),
      reduced: resolveTranslatedMotionText(
        t('app.theme.appearance.motion_level.preview_reduced', {
          defaultValue: 'Minimal transitions (1ms)',
        }),
        'app.theme.appearance.motion_level.preview_reduced',
        'Minimal transitions (1ms)',
      ),
    },
  };
};

export interface MotionLevelSettingsControlProps {
  appearance: Pick<AppearanceSettings, 'motionLevel' | 'reduceMotion' | 'lowSpecMode'>;
  setAppearance: (appearance: Partial<AppearanceSettings>) => void;
  t: MotionSettingsTranslateFn;
  lowSpecAutoDetected?: boolean;
}

export const MotionLevelSettingsControl = ({
  appearance,
  setAppearance,
  t,
  lowSpecAutoDetected,
}: MotionLevelSettingsControlProps) => {
  const configuredLevel = resolveConfiguredMotionLevel(appearance);
  const autoLowSpec = lowSpecAutoDetected ?? detectRuntimeCapabilityCached().lowSpec;
  const lowSpecActive = resolveLowSpecModeActive(appearance.lowSpecMode, autoLowSpec);
  const effectiveLevel = resolveEffectiveMotionLevel({
    motionLevel: configuredLevel,
    reduceMotion: appearance.reduceMotion,
    lowSpecActive,
  });
  const copy = buildMotionLevelLocalizedCopy(t);

  const handleSelect = (next: AppearanceMotionLevel) => {
    setAppearance({
      motionLevel: next,
      reduceMotion: next === 'reduced',
    });
  };

  return (
    <div
      className="gn-motion-level-control"
      data-motion-configured={configuredLevel}
      data-motion-effective={effectiveLevel}
    >
      <div className="gn-motion-level-control-bar">
        <SettingsPills
          ariaLabel={copy.controlAriaLabel}
          dataAttribute="data-motion-level-option"
          options={copy.options}
          value={configuredLevel}
          onChange={handleSelect}
        />
        <div
          key={effectiveLevel}
          className="gn-motion-level-preview"
          data-motion-preview={effectiveLevel}
          aria-live="polite"
        >
          <span className="gn-motion-level-preview-track" aria-hidden="true">
            <span className="gn-motion-level-preview-dot" />
          </span>
          <span className="gn-motion-level-preview-label">
            {copy.previewLabelByLevel[effectiveLevel]}
          </span>
        </div>
      </div>
      {lowSpecActive && configuredLevel !== 'reduced' ? (
        <div
          className="gn-motion-level-override-hint"
          data-motion-low-spec-override="true"
          role="status"
        >
          {copy.lowSpecOverrideHint}
        </div>
      ) : null}
    </div>
  );
};

export default MotionLevelSettingsControl;
