import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { resolveAntdMotionTokens } from '../antdMotionTokens';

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
    ];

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
});
