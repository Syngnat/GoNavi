import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { resolveAntdMotionTokens } from '../antdMotionTokens';
import { DEFAULT_APPEARANCE } from '../../store/storeConstants';
import { sanitizeAppearance } from '../../store/storeSettingsSanitizers';
import { resolveChartMotionConfig } from '../../utils/chartMotion';

const splitTopLevel = (input: string, delimiter: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === delimiter) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
};

describe('antd motion tokens', () => {
  it('keeps the motion lifecycle enabled with 1ms duration when animations should be reduced', () => {
    const expectedReduced = {
      motion: true,
      motionDurationFast: '1ms',
      motionDurationMid: '1ms',
      motionDurationSlow: '1ms',
    };
    expect(resolveAntdMotionTokens(true)).toEqual(expectedReduced);
    expect(resolveAntdMotionTokens('reduced')).toEqual(expectedReduced);
  });

  it('returns crisp snappy tokens for snappy tier', () => {
    const expectedSnappy = {
      motion: true,
      motionDurationFast: '0.12s',
      motionDurationMid: '0.17s',
      motionDurationSlow: '0.22s',
      motionEaseOut: 'cubic-bezier(0.2, 0, 0, 1)',
      motionEaseInOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
    };
    expect(resolveAntdMotionTokens('snappy')).toEqual(expectedSnappy);
  });

  it('returns expressive fluid tokens for fluid tier and false boolean fallback', () => {
    const expectedFluid = {
      motion: true,
      motionDurationFast: '0.2s',
      motionDurationMid: '0.28s',
      motionDurationSlow: '0.34s',
      motionEaseOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
      motionEaseInOut: 'cubic-bezier(0.32, 0.72, 0, 1)',
    };
    expect(resolveAntdMotionTokens(false)).toEqual(expectedFluid);
    expect(resolveAntdMotionTokens('fluid')).toEqual(expectedFluid);
  });

  it('avoids sub-millisecond 0.001ms durations in low-spec-runtime.css so WebKit fires animationend reliably', () => {
    const css = readFileSync(new URL('../../styles/low-spec-runtime.css', import.meta.url), 'utf8');
    expect(css).toContain('animation-duration: 1ms !important;');
    expect(css).toContain('transition-duration: 1ms !important;');
    expect(css).not.toContain('animation-duration: 0.001ms');
    expect(css).not.toContain('transition-duration: 0.001ms');
  });

  it('keeps shell and modular motion stylesheets compositor-safe with no transition:all or resting tabpane transform', () => {
    const motionFiles = [
      '../../styles/shellMotionEnhancements.css',
      '../../styles/motion/motionTokens.css',
      '../../styles/motion/motionPrimitives.css',
      '../../styles/motion/menuOverlayMotion.css',
      '../../styles/motion/workbenchPanelsMotion.css',
      '../../styles/motion/controlsAndWorkspacesMotion.css',
      '../../styles/motion/slidingIndicatorMotion.css',
      '../../styles/motion/liquidGlassControls.css',
      '../../styles/motion/liquidGlassShell.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-06-v2-redis-inspector.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-07-v2-redis-sidebar.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-08-v2-redis-motion.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-09-v2-redis-monitor.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-10-v2-redis-monitor-tables.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-11-v2-cloud-backup.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-12-v2-cloud-backup-controls.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-13-v2-cloud-backup-restore-modal.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-14-v2-update-release-notes-modal.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-15-v2-about-workbench.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-16-v2-about-inspector-glass.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-17-v2-redis-liquid-glass.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-18-v2-redis-partial-scan.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-19-v2-nacos-liquid-glass.css',
      '../../components/driverManager/DriverManagerLiquidGlass.css',
      '../../components/userManagement/UserManagementLiquidGlass.css',
      '../../components/sessionWorkbench/SessionWorkbenchLiquidGlass.css',
      '../../components/ai/AIProviderDirectoryGallery.css',
      '../../components/ai/AIProviderEditorWorkbench.css',
      '../../components/ai/AIProviderEditorInspector.css',
      '../../components/ai/AIProviderModelBubblePicker.css',
      '../../components/ai/AIProviderEditorControls.css',
      '../../components/ai/AIPluginProvider.css',
      '../../components/ai/AIPluginProviderBenefitsCard.css',
      '../../components/pluginManager/pluginManager.css',
      '../../components/pluginHub/pluginHubRail.css',
      '../../components/pluginHub/pluginHubDetail.css',
      '../../components/pluginHub/pluginHubReview.css',
      '../../components/pluginHub/pluginHubLiquidGlass.css',
      '../../components/dataGrid/columnValueCounts/dataGridColumnValueCounts.css',
      '../../motion/slidingSurfaceEngine.css',
      '../settings/motionLevelPreview.css',
    ];
    for (const relPath of motionFiles) {
      const css = readFileSync(new URL(relPath, import.meta.url), 'utf8');
      const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
      expect(stripped, relPath).not.toMatch(/transition\s*:\s*all\b/i);
    }

    const shellCss = readFileSync(new URL('../../styles/shellMotionEnhancements.css', import.meta.url), 'utf8');
    const strippedShell = shellCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(strippedShell).toContain('@keyframes gn-settings-pane-enter');
    expect(strippedShell).toContain("body[data-motion-level='fluid']");
    expect(strippedShell).toContain("body[data-motion-level='snappy']");
    expect(strippedShell).toContain("body[data-motion-level='reduced']");
    const tabPaneFadeMatch = strippedShell.match(/@keyframes\s+gn-workbench-tabpane-fade\s*\{([\s\S]*?)\}\s*\}/);
    expect(tabPaneFadeMatch).not.toBeNull();
    expect(tabPaneFadeMatch![1]).not.toContain('transform');
  });

  it('never animates or transforms rc-trigger popup root elements directly in motion stylesheets', () => {
    const popupRootClassPattern = /\.(?:ant-select-dropdown|ant-dropdown|ant-popover|ant-tooltip|ant-picker-dropdown|ant-cascader-dropdown|ant-menu-submenu-popup|ant-dropdown-menu-submenu-popup)(?![\w-])/;
    const motionFiles = [
      '../../styles/shellMotionEnhancements.css',
      '../../styles/motion/motionPrimitives.css',
      '../../styles/motion/menuOverlayMotion.css',
      '../../styles/motion/workbenchPanelsMotion.css',
      '../../styles/motion/controlsAndWorkspacesMotion.css',
      '../../styles/motion/slidingIndicatorMotion.css',
      '../../styles/motion/liquidGlassControls.css',
      '../../styles/motion/liquidGlassShell.css',
    ];

    const getSubjectCompound = (selector: string): string => {
      let depth = 0;
      let lastCombinatorEnd = 0;
      const trimmed = selector.trim();
      for (let i = 0; i < trimmed.length; i += 1) {
        const ch = trimmed[i];
        if (ch === '(' || ch === '[') depth += 1;
        else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
        else if (depth === 0 && /[\s>+~]/.test(ch)) {
          lastCombinatorEnd = i + 1;
        }
      }
      return trimmed.slice(lastCombinatorEnd);
    };

    const violations: string[] = [];
    for (const relPath of motionFiles) {
      const css = readFileSync(new URL(relPath, import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/@keyframes\s+[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
      const ruleRegex = /([^{}@]+)\{([^{}]+)\}/g;
      for (const match of css.matchAll(ruleRegex)) {
        const [, rawSelector, body] = match;
        if (!/\b(?:animation|animation-name|transform)\s*:/i.test(body)) continue;
        for (const sel of splitTopLevel(rawSelector, ',')) {
          const subject = getSubjectCompound(sel);
          if (popupRootClassPattern.test(subject)) {
            violations.push(`${relPath}: ${sel.trim()}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);

    const overlayCss = readFileSync(new URL('../../styles/motion/menuOverlayMotion.css', import.meta.url), 'utf8');
    expect(overlayCss).toContain('.ant-select-dropdown:not(.ant-select-dropdown-hidden):not(.ant-cascader-dropdown) > div');
  });

  it('never attaches a resting animation to rc-motion modal or drawer masks that replays after enter', () => {
    const maskClassPattern = /\.(?:ant-modal-mask|ant-drawer-mask)(?![\w-])/;
    const motionFiles = [
      '../../styles/shellMotionEnhancements.css',
      '../../styles/motion/motionPrimitives.css',
      '../../styles/motion/menuOverlayMotion.css',
      '../../styles/motion/workbenchPanelsMotion.css',
      '../../styles/motion/controlsAndWorkspacesMotion.css',
      '../../styles/motion/slidingIndicatorMotion.css',
      '../../styles/motion/liquidGlassControls.css',
      '../../styles/motion/liquidGlassShell.css',
    ];

    const violations: string[] = [];
    for (const relPath of motionFiles) {
      const css = readFileSync(new URL(relPath, import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/@keyframes\s+[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
      const ruleRegex = /([^{}@]+)\{([^{}]+)\}/g;
      for (const match of css.matchAll(ruleRegex)) {
        const [, rawSelector, body] = match;
        if (!/\b(?:animation|animation-name)\s*:/i.test(body)) continue;
        for (const sel of splitTopLevel(rawSelector, ',')) {
          if (maskClassPattern.test(sel)) {
            violations.push(`${relPath}: ${sel.trim()}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('enforces resolveChartMotionConfig (live mode disables per-tick re-animation), zero nested glass blur, and FRONTEND_STYLE handbook linkage', () => {
    expect(resolveChartMotionConfig('fluid')).toMatchObject({
      mode: 'static',
      isAnimationActive: true,
      animationDuration: 420,
    });
    expect(resolveChartMotionConfig('snappy')).toMatchObject({
      mode: 'static',
      isAnimationActive: true,
      animationDuration: 220,
    });
    expect(resolveChartMotionConfig('fluid', { mode: 'live' })).toMatchObject({
      mode: 'live',
      isAnimationActive: false,
      animationDuration: 0,
      showLiveTipPulse: false,
    });

    const redisChartsSource = readFileSync(
      new URL('../../components/redisMonitor/RedisMonitorCharts.tsx', import.meta.url),
      'utf8',
    );
    expect(redisChartsSource).toContain("resolveChartMotionConfig(motionLevel, { mode: 'live' })");
    expect(redisChartsSource).not.toContain('createLiveTipDot');
    expect(redisChartsSource).not.toMatch(/isAnimationActive\s*=\s*\{\s*false\s*\}/);

    // Ensure idle RollingNumber reels and sliding active pills do not hold permanent GPU will-change layers.
    const redisMotionCss = readFileSync(
      new URL('../../styles/v2ThemeWorkbench/v2-theme-workbench-08-v2-redis-motion.css', import.meta.url),
      'utf8',
    );
    expect(redisMotionCss).not.toMatch(/\.gn-rolling-number-reel\s*\{[^}]*will-change/s);
    expect(redisMotionCss).not.toContain('gn-redis-chart-tip-pulse');

    const slidingCss = readFileSync(
      new URL('../../styles/motion/slidingIndicatorMotion.css', import.meta.url),
      'utf8',
    );
    expect(slidingCss).not.toMatch(/\.gn-sliding-active-pill\s*\{[^}]*will-change/s);
    expect(slidingCss).not.toMatch(/transition-property\s*:[^;]*\b(?:width|height)\b/i);

    const monitorCss = readFileSync(
      new URL('../../styles/v2ThemeWorkbench/v2-theme-workbench-09-v2-redis-monitor.css', import.meta.url),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    const progressFillRule = monitorCss.match(/\.gn-v2-redis-monitor-progress-fill\s*\{([^}]+)\}/);
    expect(progressFillRule).not.toBeNull();
    expect(progressFillRule![1]).toContain('width: 100%;');
    expect(progressFillRule![1]).toContain('transform-origin: left center;');
    expect(progressFillRule![1]).toMatch(/transition-property\s*:\s*transform,\s*background-color/);
    const keyspaceSegRule = monitorCss.match(/\.gn-v2-redis-monitor-keyspace-seg\s*\{([^}]+)\}/);
    expect(keyspaceSegRule).not.toBeNull();
    expect(keyspaceSegRule![1]).not.toMatch(/transition-property\s*:[^;]*\bwidth\b/i);

    const cbControlsCss = readFileSync(
      new URL('../../styles/v2ThemeWorkbench/v2-theme-workbench-12-v2-cloud-backup-controls.css', import.meta.url),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(cbControlsCss).toMatch(/@property\s+--gn-cb-preview-height\s*\{[^}]*inherits\s*:\s*false/s);
    expect(cbControlsCss).toContain('[data-cb-preview-resizing="true"]');

    const app09Css = readFileSync(
      new URL('../../styles/app/app-09-provider-add-is.css', import.meta.url),
      'utf8',
    );
    expect(app09Css).not.toContain('0.01ms');

    const app08Css = readFileSync(
      new URL('../../styles/app/app-08-non-inherited-so.css', import.meta.url),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(app08Css).toMatch(/@property\s+--gonavi-sidebar-resize-width\s*\{[^}]*inherits\s*:\s*false/s);

    const nacosWorkbenchCss = readFileSync(
      new URL('../../styles/v2ThemeWorkbench/v2-theme-workbench-03-v2-redis-workbench.css', import.meta.url),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(nacosWorkbenchCss).toMatch(/@property\s+--gn-nacos-sidebar-width\s*\{[^}]*inherits\s*:\s*false/s);

    const flightEngineCss = readFileSync(
      new URL('../../motion/slidingSurfaceEngine.css', import.meta.url),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(flightEngineCss).not.toMatch(/will-change\s*:/i);

    // Ensure full-viewport interactive/scrolling/input Liquid Glass sheets do not apply backdrop-filter.
    const noFullSheetBlurFiles = [
      '../../components/driverManager/DriverManagerLiquidGlass.css',
      '../../components/userManagement/UserManagementLiquidGlass.css',
      '../../components/sessionWorkbench/SessionWorkbenchLiquidGlass.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-12-v2-cloud-backup-controls.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-10-v2-redis-monitor-tables.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-19-v2-nacos-liquid-glass.css',
      '../../components/ai/AIProviderDirectoryGallery.css',
      '../../components/ai/AIProviderEditorWorkbench.css',
      '../../components/ai/AIProviderEditorInspector.css',
      '../../components/ai/AIProviderModelBubblePicker.css',
      '../../components/ai/AIProviderEditorControls.css',
      '../../components/ai/AIPluginProvider.css',
      '../../components/ai/AIPluginProviderBenefitsCard.css',
      '../../components/pluginManager/pluginManager.css',
      '../../components/pluginHub/pluginHubRail.css',
      '../../components/pluginHub/pluginHubDetail.css',
      '../../components/pluginHub/pluginHubReview.css',
      '../../components/pluginHub/pluginHubLiquidGlass.css',
      '../../components/dataGrid/columnValueCounts/dataGridColumnValueCounts.css',
    ];
    for (const relPath of noFullSheetBlurFiles) {
      const sheetCss = readFileSync(new URL(relPath, import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '');
      expect(sheetCss, relPath).not.toMatch(/backdrop-filter:\s*(?!none\b)\S/i);
    }

    const agentsDoc = readFileSync(new URL('../../../../AGENTS.md', import.meta.url), 'utf8');
    expect(agentsDoc).toContain('FRONTEND_STYLE.md');
    const frontendStyleDoc = readFileSync(new URL('../../../../FRONTEND_STYLE.md', import.meta.url), 'utf8');
    expect(frontendStyleDoc).toContain('slidingSurfaceRegistry.ts');
    expect(frontendStyleDoc).toContain('resolveChartMotionConfig');
    expect(frontendStyleDoc).toContain('RollingNumber');
    expect(frontendStyleDoc).toContain('liquidGlassControls.css');
    expect(frontendStyleDoc).toContain('data-liquid-glass="on"');
  });

  it('defaults Liquid Glass off in appearance store and strictly gates all glass CSS behind data-liquid-glass="on"', () => {
    expect(DEFAULT_APPEARANCE.liquidGlass).toBe(false);
    expect(sanitizeAppearance(undefined, 99).liquidGlass).toBe(false);
    expect(sanitizeAppearance({ liquidGlass: false }, 99).liquidGlass).toBe(false);
    expect(sanitizeAppearance({ liquidGlass: true }, 99).liquidGlass).toBe(true);

    const glassCss = readFileSync(new URL('../../styles/motion/liquidGlassControls.css', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const shellGlassCss = readFileSync(new URL('../../styles/motion/liquidGlassShell.css', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const redisGlassCss = readFileSync(
      new URL('../../styles/v2ThemeWorkbench/v2-theme-workbench-17-v2-redis-liquid-glass.css', import.meta.url),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    const nacosGlassCss = readFileSync(
      new URL('../../styles/v2ThemeWorkbench/v2-theme-workbench-19-v2-nacos-liquid-glass.css', import.meta.url),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    const pluginHubGlassCss = readFileSync(
      new URL('../../components/pluginHub/pluginHubLiquidGlass.css', import.meta.url),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    const ruleRegex = /([^{}@]+)\{([^{}]+)\}/g;
    const ungatedGlobalSelectors: string[] = [];
    for (const cssSource of [glassCss, shellGlassCss, redisGlassCss, nacosGlassCss, pluginHubGlassCss]) {
      for (const match of cssSource.matchAll(ruleRegex)) {
        const [, rawSelector] = match;
        for (const sel of splitTopLevel(rawSelector, ',')) {
          const trimmed = sel.trim();
          if (!trimmed) continue;
          if (!trimmed.includes('[data-liquid-glass="on"]') && !trimmed.startsWith('body.gn-low-spec')) {
            ungatedGlobalSelectors.push(trimmed);
          }
        }
      }
    }
    expect(ungatedGlobalSelectors).toEqual([]);
    expect(shellGlassCss).not.toContain(':has(');
    expect(redisGlassCss).not.toContain(':has(');
    expect(glassCss).toContain('[data-window-blur="on"]');
    expect(glassCss).toContain('[data-sidebar-resizing="true"]');
    expect(glassCss).toContain('[data-ui-layout="navicat"][data-ui-version="v2"][data-liquid-glass="on"]');
    expect(glassCss).toMatch(/\.ant-btn-default:not\(:where\([^)]*\.ant-btn-dangerous[^)]*:disabled[^)]*\.ant-btn-disabled/);

    const monitorGlassFiles = [
      '../../styles/motion/liquidGlassShell.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-08-v2-redis-motion.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-09-v2-redis-monitor.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-10-v2-redis-monitor-tables.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-11-v2-cloud-backup.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-12-v2-cloud-backup-controls.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-13-v2-cloud-backup-restore-modal.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-14-v2-update-release-notes-modal.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-15-v2-about-workbench.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-16-v2-about-inspector-glass.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-17-v2-redis-liquid-glass.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-18-v2-redis-partial-scan.css',
      '../../styles/v2ThemeWorkbench/v2-theme-workbench-19-v2-nacos-liquid-glass.css',
      '../../components/driverManager/DriverManagerLiquidGlass.css',
      '../../components/userManagement/UserManagementLiquidGlass.css',
      '../../components/sessionWorkbench/SessionWorkbenchLiquidGlass.css',
    ];
    const ungatedBackdropSelectors: string[] = [];
    for (const relPath of monitorGlassFiles) {
      const css = readFileSync(new URL(relPath, import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '');
      for (const match of css.matchAll(ruleRegex)) {
        const [, rawSelector, body] = match;
        if (!/backdrop-filter\s*:/i.test(body)) continue;
        if (/backdrop-filter\s*:\s*none/i.test(body)) continue;
        for (const sel of splitTopLevel(rawSelector, ',')) {
          const trimmed = sel.trim();
          if (trimmed && !trimmed.includes('[data-liquid-glass="on"]')) {
            ungatedBackdropSelectors.push(`${relPath}: ${trimmed}`);
          }
        }
      }
    }
    expect(ungatedBackdropSelectors).toEqual([]);
  });
});
