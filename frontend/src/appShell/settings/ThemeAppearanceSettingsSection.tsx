import { WorkbenchSidebarAutoCollapseSetting } from './WorkbenchSidebarAutoCollapseSetting';
import {
  MotionLevelSettingsControl,
  resolveTranslatedMotionText,
} from './MotionLevelSettingsControl';
import { Switch } from 'antd';
import { FontFamilySettingsBlock } from './FontFamilySettingsBlock';
import { ThemeSettingsSlider } from '../ThemeSettingsSlider';
import {
  MIN_UI_SCALE,
  MAX_UI_SCALE,
  UI_SCALE_SLIDER_MARKS,
  MIN_FONT_SIZE,
  MAX_FONT_SIZE,
  FONT_SIZE_SLIDER_MARKS,
  SIDEBAR_RAIL_SCALE_SLIDER_MARKS,
  OPACITY_SLIDER_MARKS,
  BLUR_SLIDER_MARKS,
} from '../appSettingsConstants';
import {
  MIN_V2_SIDEBAR_RAIL_SCALE,
  MAX_V2_SIDEBAR_RAIL_SCALE,
  sanitizeV2SidebarRailScale,
} from '../../store';
import {
  detectRuntimeCapabilityCached,
  resolveLowSpecModeActive,
} from '../../utils/runtimeCapability';
import { isWindowsPlatform } from '../../utils/appearance';
import type { UseAppThemeSettingsRenderInput } from '../hooks/useAppThemeSettingsRender';

export interface ThemeAppearanceSettingsSectionProps {
  renderThemeSettingsSection: UseAppThemeSettingsRenderInput['renderThemeSettingsSection'];
  options: { hideSectionTabs?: boolean; page?: string } | undefined;
  t: UseAppThemeSettingsRenderInput['t'];
  renderThemeSettingsRow: UseAppThemeSettingsRenderInput['renderThemeSettingsRow'];
  effectiveUiScale: UseAppThemeSettingsRenderInput['effectiveUiScale'];
  setUiScale: UseAppThemeSettingsRenderInput['setUiScale'];
  effectiveFontSize: UseAppThemeSettingsRenderInput['effectiveFontSize'];
  setFontSize: UseAppThemeSettingsRenderInput['setFontSize'];
  effectiveSidebarRailScale: UseAppThemeSettingsRenderInput['effectiveSidebarRailScale'];
  setAppearance: UseAppThemeSettingsRenderInput['setAppearance'];
  appearance: UseAppThemeSettingsRenderInput['appearance'];
  isFontFamiliesLoading: UseAppThemeSettingsRenderInput['isFontFamiliesLoading'];
  uiFontOptions: UseAppThemeSettingsRenderInput['uiFontOptions'];
  fontFamiliesLoadError: UseAppThemeSettingsRenderInput['fontFamiliesLoadError'];
  installedFontFamilies: UseAppThemeSettingsRenderInput['installedFontFamilies'];
  linuxCJKFontInstallHint: UseAppThemeSettingsRenderInput['linuxCJKFontInstallHint'];
  hasLoadedInstalledFontsRef: UseAppThemeSettingsRenderInput['hasLoadedInstalledFontsRef'];
  darkMode: UseAppThemeSettingsRenderInput['darkMode'];
  monoFontOptions: UseAppThemeSettingsRenderInput['monoFontOptions'];
}

export const ThemeAppearanceSettingsSection = ({
  renderThemeSettingsSection, options, t, renderThemeSettingsRow, effectiveUiScale, setUiScale,
  effectiveFontSize, setFontSize, effectiveSidebarRailScale, setAppearance, appearance,
  isFontFamiliesLoading, uiFontOptions,
  fontFamiliesLoadError, installedFontFamilies, linuxCJKFontInstallHint, hasLoadedInstalledFontsRef,
  darkMode, monoFontOptions,
}: ThemeAppearanceSettingsSectionProps) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {renderThemeSettingsSection(
          // 设置中心侧栏已显示「显示与字体」，内容区不再重复分区标题
          options?.hideSectionTabs ? null : t('app.theme.nav.appearance.title'),
          <>
              {options?.page !== 'fonts-settings' && renderThemeSettingsRow({
                  label: t('app.theme.appearance.navicat_layout_title'),
                  hint: t('app.theme.appearance.navicat_layout_hint'),
                  stacked: true,
                  control: (
                      <Switch
                          checked={appearance.uiLayoutMode === 'navicat'}
                          onChange={(checked) => setAppearance({ uiLayoutMode: checked ? 'navicat' : 'classic' })}
                      />
                  ),
              })}
              {renderThemeSettingsRow({
                  label: t('app.theme.appearance.ui_scale_title'),
                  hint: t('app.theme.appearance.ui_scale_hint'),
                  stacked: true,
                  control: (
                      <ThemeSettingsSlider
                          min={MIN_UI_SCALE}
                          max={MAX_UI_SCALE}
                          step={0.05}
                          marks={UI_SCALE_SLIDER_MARKS}
                          value={effectiveUiScale}
                          unit="percent"
                          onChange={(v) => setUiScale(v)}
                      />
                  ),
              })}
              {renderThemeSettingsRow({
                  label: t('app.theme.appearance.font_size_title'),
                  stacked: true,
                  control: (
                      <ThemeSettingsSlider
                          min={MIN_FONT_SIZE}
                          max={MAX_FONT_SIZE}
                          step={1}
                          marks={FONT_SIZE_SLIDER_MARKS}
                          value={effectiveFontSize}
                          unit="px"
                          onChange={(v) => setFontSize(v)}
                      />
                  ),
              })}
              {renderThemeSettingsRow({
                  label: t('app.theme.appearance.sidebar_rail_scale_title'),
                  hint: t('app.theme.appearance.sidebar_rail_scale_hint'),
                  stacked: true,
                  control: (
                      <ThemeSettingsSlider
                          min={MIN_V2_SIDEBAR_RAIL_SCALE}
                          max={MAX_V2_SIDEBAR_RAIL_SCALE}
                          step={0.05}
                          marks={SIDEBAR_RAIL_SCALE_SLIDER_MARKS}
                          value={effectiveSidebarRailScale}
                          unit="percent"
                          onChange={(value) => setAppearance({
                              v2SidebarRailScale: sanitizeV2SidebarRailScale(value),
                          })}
                      />
                  ),
              })}
              {renderThemeSettingsRow({
                  label: resolveTranslatedMotionText(
                      t('app.theme.appearance.motion_level', { defaultValue: 'Interface Motion' }),
                      'app.theme.appearance.motion_level',
                      t('app.theme.appearance.reduce_motion'),
                  ),
                  hint: resolveTranslatedMotionText(
                      t('app.theme.appearance.motion_level_hint', {
                          defaultValue: 'Choose Fluid transitions, Snappy response, or Reduced Motion for minimal rendering overhead.',
                      }),
                      'app.theme.appearance.motion_level_hint',
                      t('app.theme.appearance.reduce_motion_hint'),
                  ),
                  stacked: true,
                  control: (
                      <MotionLevelSettingsControl
                          appearance={appearance}
                          setAppearance={setAppearance}
                          t={t}
                      />
                  ),
              })}
              {renderThemeSettingsRow({
                  label: t('app.theme.appearance.liquid_glass'),
                  hint: t('app.theme.appearance.liquid_glass_hint'),
                  control: (
                      <Switch
                          checked={appearance.liquidGlass === true}
                          onChange={(checked) => setAppearance({ liquidGlass: checked })}
                      />
                  ),
              })}
              {renderThemeSettingsRow({
                  label: t('app.theme.appearance.low_spec_mode'),
                  hint: t('app.theme.appearance.low_spec_mode_hint'),
                  // 三态回显：未显式设置（null）时显示自动检测结果，用户点击后才落库为布尔值。
                  control: (
                      <Switch
                          checked={resolveLowSpecModeActive(
                              appearance.lowSpecMode,
                              detectRuntimeCapabilityCached().lowSpec,
                          )}
                          onChange={(checked) => setAppearance({ lowSpecMode: checked })}
                      />
                  ),
              })}
              {options?.page !== 'fonts-settings' && <>
              <WorkbenchSidebarAutoCollapseSetting appearance={appearance} setAppearance={setAppearance} t={t} renderThemeSettingsRow={renderThemeSettingsRow} />
              {renderThemeSettingsRow({
                  label: t('app.theme.appearance.single_database_expansion_title'),
                  hint: t('app.theme.appearance.single_database_expansion_hint'),
                  control: (
                      <Switch
                          checked={appearance.sidebarSingleDatabaseExpansion === true}
                          onChange={(checked) => setAppearance({ sidebarSingleDatabaseExpansion: checked })}
                      />
                  ),
              })}
              {renderThemeSettingsRow({
                  label: t('app.theme.appearance.sidebar_auto_open_overview_title'),
                  hint: t('app.theme.appearance.sidebar_auto_open_overview_hint'),
                  control: (
                      <Switch
                          checked={appearance.sidebarAutoOpenObjectOverview === true}
                          onChange={(checked) => setAppearance({ sidebarAutoOpenObjectOverview: checked })}
                      />
                  ),
              })}
              </>}
          </>,
      )}
      {renderThemeSettingsSection(
          t('app.theme.font_family.title'),
          <FontFamilySettingsBlock
              t={t}
              appearance={appearance}
              setAppearance={setAppearance}
              isFontFamiliesLoading={isFontFamiliesLoading}
              uiFontOptions={uiFontOptions}
              monoFontOptions={monoFontOptions}
              fontFamiliesLoadError={fontFamiliesLoadError}
              installedFontFamilies={installedFontFamilies}
              linuxCJKFontInstallHint={linuxCJKFontInstallHint}
              hasLoadedInstalledFontsRef={hasLoadedInstalledFontsRef}
              darkMode={darkMode}
          />,
      )}
      {renderThemeSettingsSection(
          t('app.theme.appearance.transparency_blur_title'),
          <>
              {renderThemeSettingsRow({
                  label: t('app.theme.appearance.enable_transparency_blur'),
                  hint: t('app.theme.appearance.enable_transparency_blur_hint'),
                  control: (
                      <Switch
                          checked={appearance.enabled !== false}
                          onChange={(checked) => setAppearance({ enabled: checked })}
                      />
                  ),
              })}
              <div style={{ opacity: appearance.enabled !== false ? 1 : 0.55 }}>
                  {renderThemeSettingsRow({
                      label: t('app.theme.appearance.opacity_title'),
                      stacked: true,
                      control: (
                          <ThemeSettingsSlider
                              min={0.1}
                              max={1.0}
                              step={0.05}
                              marks={OPACITY_SLIDER_MARKS}
                              disabled={appearance.enabled === false}
                              value={appearance.opacity ?? 1.0}
                              unit="percent"
                              onChange={(v) => setAppearance({ opacity: v })}
                          />
                      ),
                  })}
                  {isWindowsPlatform() ? (
                      <div className="gonavi-settings-inline-meta">{t('app.theme.appearance.windows_acrylic_hint')}</div>
                  ) : (
                      renderThemeSettingsRow({
                          label: t('app.theme.appearance.blur_title'),
                          hint: t('app.theme.appearance.blur_hint'),
                          stacked: true,
                          control: (
                              <ThemeSettingsSlider
                                  min={0}
                                  max={20}
                                  step={1}
                                  marks={BLUR_SLIDER_MARKS}
                                  disabled={appearance.enabled === false}
                                  value={appearance.blur ?? 0}
                                  unit="px"
                                  onChange={(v) => setAppearance({ blur: v })}
                              />
                          ),
                      })
                  )}
              </div>
          </>,
      )}
  </div>
);
