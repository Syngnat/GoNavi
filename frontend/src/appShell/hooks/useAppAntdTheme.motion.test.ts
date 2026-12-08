import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { resolveAntdMotionTokens } from '../antdMotionTokens';

describe('antd motion tokens', () => {
  it('keeps the motion lifecycle enabled with 1ms duration when animations should be reduced', () => {
    expect(resolveAntdMotionTokens(false)).toEqual({ motion: true });
    expect(resolveAntdMotionTokens(true)).toEqual({
      motion: true,
      motionDurationFast: '1ms',
      motionDurationMid: '1ms',
      motionDurationSlow: '1ms',
    });
  });

  it('avoids sub-millisecond 0.001ms durations in low-spec-runtime.css so WebKit fires animationend reliably', () => {
    const css = readFileSync(new URL('../../styles/low-spec-runtime.css', import.meta.url), 'utf8');
    expect(css).toContain('animation-duration: 1ms !important;');
    expect(css).toContain('transition-duration: 1ms !important;');
    expect(css).not.toContain('animation-duration: 0.001ms');
    expect(css).not.toContain('transition-duration: 0.001ms');
  });
});
