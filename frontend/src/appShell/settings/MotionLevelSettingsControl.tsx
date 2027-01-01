import SettingsPills, { type PillOption } from '../../components/settings/SettingsPills';
import type { I18nParams } from '../../i18n/types';
import type { AppearanceSettings } from '../../store/storeStateTypes';
import {
  type AppearanceMotionLevel,
  resolveConfiguredMotionLevel,
} from '../../types/appearanceMotion';
import {
  detectRuntimeCapabilityCached,
  readPrefersReducedMotion,
  resolveEffectiveMotionLevel,
  resolveLowSpecModeActive,
} from '../../utils/runtimeCapability';
import { MotionLevelPreviewStage } from './MotionLevelPreviewStage';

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
          defaultValue: '280ms · Spring fluid',
        }),
        'app.theme.appearance.motion_level.preview_fluid',
        '280ms · Spring fluid',
      ),
      snappy: resolveTranslatedMotionText(
        t('app.theme.appearance.motion_level.preview_snappy', {
          defaultValue: '150ms · Snappy crisp',
        }),
        'app.theme.appearance.motion_level.preview_snappy',
        '150ms · Snappy crisp',
      ),
      reduced: resolveTranslatedMotionText(
        t('app.theme.appearance.motion_level.preview_reduced', {
          defaultValue: '1ms · Instant settle',
        }),
        'app.theme.appearance.motion_level.preview_reduced',
        '1ms · Instant settle',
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
    motionLevel: appearance.motionLevel,
    reduceMotion: appearance.reduceMotion,
    lowSpecActive,
    prefersReducedMotion: readPrefersReducedMotion(),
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
          data-motion-preview-badge={effectiveLevel}
        >
          <span className="gn-motion-level-preview-track" aria-hidden="true">
            <span className="gn-motion-level-preview-dot" />
          </span>
          <span className="gn-motion-level-preview-label">
            {copy.previewLabelByLevel[effectiveLevel]}
          </span>
        </div>
      </div>

      <MotionLevelPreviewStage effectiveLevel={effectiveLevel} t={t} />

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
