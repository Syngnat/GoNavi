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

  it('returns crisp snappy tokens for snappy tier and false boolean fallback', () => {
    const expectedSnappy = {
      motion: true,
      motionDurationFast: '0.12s',
      motionDurationMid: '0.16s',
      motionDurationSlow: '0.2s',
      motionEaseOut: 'cubic-bezier(0.2, 0, 0, 1)',
      motionEaseInOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
    };
    expect(resolveAntdMotionTokens(false)).toEqual(expectedSnappy);
    expect(resolveAntdMotionTokens('snappy')).toEqual(expectedSnappy);
  });

  it('returns expressive fluid tokens for fluid tier', () => {
    expect(resolveAntdMotionTokens('fluid')).toEqual({
      motion: true,
      motionDurationFast: '0.18s',
      motionDurationMid: '0.24s',
      motionDurationSlow: '0.28s',
      motionEaseOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
      motionEaseInOut: 'cubic-bezier(0.32, 0.72, 0, 1)',
    });
  });

  it('avoids sub-millisecond 0.001ms durations in low-spec-runtime.css so WebKit fires animationend reliably', () => {
    const css = readFileSync(new URL('../../styles/low-spec-runtime.css', import.meta.url), 'utf8');
    expect(css).toContain('animation-duration: 1ms !important;');
    expect(css).toContain('transition-duration: 1ms !important;');
    expect(css).not.toContain('animation-duration: 0.001ms');
    expect(css).not.toContain('transition-duration: 0.001ms');
  });

  it('keeps shellMotionEnhancements.css compositor-safe with no transition:all or resting tabpane transform', () => {
    const css = readFileSync(new URL('../../styles/shellMotionEnhancements.css', import.meta.url), 'utf8');
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(stripped).toContain('@keyframes gn-settings-pane-enter');
    expect(stripped).toContain("body[data-motion-level='fluid']");
    expect(stripped).toContain("body[data-motion-level='snappy']");
    expect(stripped).toContain("body[data-motion-level='reduced']");
    expect(stripped).not.toMatch(/transition\s*:\s*all\b/i);
    const tabPaneFadeMatch = stripped.match(/@keyframes\s+gn-workbench-tabpane-fade\s*\{([\s\S]*?)\}\s*\}/);
    expect(tabPaneFadeMatch?.[1] ?? '').not.toContain('transform');
  });
});
