import { describe, expect, it } from 'vitest';
import { downgradeRuntimeColorMixCss, supportsCssColorMix } from './cssColorMixCompat';

describe('cssColorMixCompat', () => {
  it('detects CSS color-mix support from CSS.supports', () => {
    expect(supportsCssColorMix({ supports: () => true })).toBe(true);
    expect(supportsCssColorMix({ supports: () => false })).toBe(false);
    expect(supportsCssColorMix(undefined)).toBe(true);
  });

  it('leaves runtime theme CSS untouched on modern browsers supporting color-mix', () => {
    const css = '--gn-bg-app: color-mix(in srgb, #1b1d21 var(--gn-window-opacity-percent, 100%), transparent);';
    expect(downgradeRuntimeColorMixCss(css, true)).toBe(css);
  });

  it('downgrades window-opacity and status color-mix rules on Chromium 109', () => {
    const css = [
      '--gn-bg-app: color-mix(in srgb, #1b1d21 var(--gn-window-opacity-percent, 100%), transparent);',
      '--gn-bg-panel: color-mix(in srgb, #24272d var(--gn-window-opacity-percent, 100%), transparent);',
      'box-shadow: 0 0 0 2px color-mix(in srgb, var(--gn-status-connected) 22%, transparent) !important;',
    ].join('\n');

    const downgraded = downgradeRuntimeColorMixCss(css, false);
    expect(downgraded).toContain('--gn-bg-app: #1b1d21;');
    expect(downgraded).toContain('--gn-bg-panel: #24272d;');
    expect(downgraded).toContain('rgba(34, 197, 94, 0.22)');
    expect(downgraded).not.toContain('color-mix(');
  });
});
